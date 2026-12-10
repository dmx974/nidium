/*
 * Orbital Foundry: the yard. A ring station of 60 units of radius (its axis is y), whose hull is a tube of 6.5
 * covered by 192 x 20 plates, on a truss (ribs, longerons, braces), with a hub and four spokes. Nothing here
 * draws: this is where things are, and when they happen.
 *
 * The plan: four sites build a quarter of the ring each, sector after sector. A plate leaves a port of the hub,
 * flies to its place, is tacked, welded along its edge, then coated. All these times are decided at once, for
 * the whole hull (about 12 minutes), and given to the GPU as two vec4 per plate: the vertex shader puts each
 * plate where it is at the time of the frame, nothing is sent while the ring is built. The CPU only follows the
 * plan to count, and to tell what happens (the welds that start, the sectors that are done).
 */
"use strict";

const RING = { R: 60, r: 6.5, S: 192, M: 20, SITES: 4, READY: 18, GAP: 0.07, THICK: 0.16 };
RING.PER = RING.S / RING.SITES;
RING.COUNT = RING.S * RING.M;

// The rotation that sends the axes x, y, z to three perpendicular unit vectors: [x, y, z, w]
function quatOf(x, y, z) {
    const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
    const tr = m00 + m11 + m22;
    let q;
    if (tr > 0) {
        const s = Math.sqrt(tr + 1) * 2;
        q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
    } else if (m00 > m11 && m00 > m22) {
        const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
        q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
    } else if (m11 > m22) {
        const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
        q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
    } else {
        const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
        q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
    }
    return q;
}

class Yard {
    constructor(seed) {
        this.rand = rng(seed);
        this.listeners = [];
        // Per instance: where (3), rotation (4), size (3), material (1)
        this.plates = new Float32Array(RING.COUNT * 11);
        // Per plate, the plan: arrival, start of the weld, its duration, start of the coating; departure, port, a
        // random number, its number (sector * 20 + row around the tube)
        this.times = new Float32Array(RING.COUNT * 8);
        this.statics = [];
        this.ports = [];
        this.lamps = [];
        this.layout();
        this.version = 0;
        // The film starts on a yard at work
        this.plan(-50);
    }

    // The frame of a place on the hull: theta around the ring, phi around the tube (0: the outer edge), at a radius
    frame(theta, phi, radius) {
        const c = Math.cos(theta), s = Math.sin(theta), cp = Math.cos(phi), sp = Math.sin(phi);
        const n = [cp * c, sp, cp * s];
        return {
            pos: [RING.R * c + radius * n[0], radius * n[1], RING.R * s + radius * n[2]],
            x: [s, 0, -c], y: [-sp * c, cp, -sp * s], n
        };
    }
    // The middle of the tube
    spine(theta) { return [RING.R * Math.cos(theta), 0, RING.R * Math.sin(theta)]; }
    theta(sector) { return sector / RING.S * Math.PI * 2; }
    // Where a plate is once in place: the middle of its outer face
    place(i) {
        const s = Math.floor(i / RING.M), m = i % RING.M;
        return this.frame((s + 0.5) / RING.S * Math.PI * 2, (m + 0.5) / RING.M * Math.PI * 2, RING.r);
    }

    box(list, pos, x, y, z, size, mat) {
        // A rotation, not a mirror
        if (V3.dot(V3.cross(x, y), z) < 0) x = V3.scale(x, -1);
        const q = quatOf(x, y, z);
        list.push(pos[0], pos[1], pos[2], q[0], q[1], q[2], q[3], size[0], size[1], size[2], mat);
    }
    // A beam between two points, its third axis towards `out`
    beam(a, b, out, thick, mat) {
        const d = V3.sub(b, a), len = V3.len(d), x = V3.scale(d, 1 / len);
        const z = V3.norm(V3.sub(out, V3.scale(x, V3.dot(out, x)))), y = V3.cross(z, x);
        this.box(this.statics, V3.lerp(a, b, 0.5), x, y, z, [len + thick * 0.6, thick, thick], mat);
    }

    layout() {
        const { R, r, S, M } = RING, TAU = Math.PI * 2;
        // The plates
        const P = [];
        for (let s = 0; s < S; s++) {
            for (let m = 0; m < M; m++) {
                const phi = (m + 0.5) / M * TAU, f = this.frame((s + 0.5) / S * TAU, phi, r - RING.THICK / 2);
                const w = 2 * (R + r * Math.cos(phi)) * Math.sin(Math.PI / S) - RING.GAP, h = 2 * r * Math.sin(Math.PI / M) - RING.GAP;
                this.box(P, f.pos, f.x, f.y, f.n, [w, h, RING.THICK], 10);
            }
        }
        this.plates.set(P);
        // The truss, under the plates: a rib every two sectors, 10 longerons, a brace in each bay
        const rt = r - 0.42, at = (s, m) => this.frame(s / S * TAU, m / M * TAU, rt);
        for (let s = 0; s < S; s += 2) {
            for (let m = 0; m < M; m++) {
                const a = at(s, m), b = at(s, m + 1);
                this.beam(a.pos, b.pos, a.n, 0.2, 0);
                if (m % 2 == 0) {
                    const c = at(s + 2, m);
                    this.beam(a.pos, c.pos, a.n, 0.16, 0);
                    const e = at(s + 2, m + ((s >> 1) % 2 ? 2 : -2));
                    this.beam(a.pos, e.pos, a.n, 0.09, 0);
                }
            }
        }
        // The hub: a drum of 24 x 6 panels, two end rings
        const HR = 7, HH = 9;
        for (let k = 0; k < 24; k++) {
            const a = (k + 0.5) / 24 * TAU, n = [Math.cos(a), 0, Math.sin(a)], x = [-Math.sin(a), 0, Math.cos(a)];
            for (let j = 0; j < 6; j++) {
                const y = -HH + (j + 0.5) * HH / 3;
                this.box(this.statics, [n[0] * HR, y, n[2] * HR], x, [0, 1, 0], n, [2 * HR * Math.sin(Math.PI / 24) - 0.05, HH / 3 - 0.05, 0.3], 1);
            }
        }
        /*
         * Its two ends, the decks the shuttles land on: rings of petals, every other one a step lower. Rectangles
         * around an axis overlap towards it: a petal is as wide as the space it has at its inner end, and the lower
         * ones fill what the higher ones leave further out, so no two faces are ever in the same plane.
         */
        const petals = (count, r0, r1, top, sign) => {
            const half = r0 * Math.tan(Math.PI * 2 / count);
            for (let k = 0; k < count; k++) {
                const a = (k + 0.5) / count * TAU, n = [Math.cos(a), 0, Math.sin(a)], x = [-Math.sin(a), 0, Math.cos(a)], r = (r0 + r1) / 2, low = k % 2 ? 0.07 : 0;
                this.box(this.statics, [n[0] * r, sign * (HH + top - low - 0.2), n[2] * r], x, V3.scale(n, -1), [0, sign, 0], [half * 2, r1 - r0, 0.4], 9);
            }
        };
        for (const sign of [-1, 1]) {
            petals(24, 3.6, 7.25, 0.15, sign);
            petals(12, 1.7, 3.62, 0.03, sign);
            this.box(this.statics, [0, sign * (HH - 0.15), 0], [1, 0, 0], [0, 0, sign], [0, sign, 0], [3.4, 3.4, 0.5], 9);
        }
        // The spokes: two rails and their ladder, from the hub to the inner edge of the tube
        for (let k = 0; k < 4; k++) {
            const a = k / 4 * TAU, n = [Math.cos(a), 0, Math.sin(a)], x = [-Math.sin(a), 0, Math.cos(a)], up = [0, 1, 0];
            const p = (d, side, y) => [n[0] * d + x[0] * side, y, n[2] * d + x[2] * side];
            for (const side of [-1.1, 1.1]) for (const y of [-0.9, 0.9]) this.beam(p(HR, side, y), p(R - r + 0.3, side, y), up, 0.3, 3);
            for (let d = HR + 2; d < R - r; d += 3.2) {
                const j = Math.round(d / 3.2) % 2 ? 1 : -1;
                this.beam(p(d, -1.1, 0.9 * j), p(d, 1.1, 0.9 * j), up, 0.14, 3);
                this.beam(p(d, 1.1 * j, -0.9), p(d, 1.1 * j, 0.9), n, 0.14, 3);
                this.beam(p(d, -1.1, -0.9 * j), p(d + 3.2, 1.1, -0.9 * j), up, 0.09, 3);
            }
        }
        // The ports: where the plates leave the hub, one per site, half way between two spokes
        for (let k = 0; k < 4; k++) {
            const a = (k + 0.5) / 4 * TAU, n = [Math.cos(a), 0, Math.sin(a)], x = [-Math.sin(a), 0, Math.cos(a)];
            const pos = [n[0] * (HR + 1.0), 0, n[2] * (HR + 1.0)];
            this.ports.push([n[0] * (HR + 2.4), 0, n[2] * (HR + 2.4)]);
            this.box(this.statics, pos, x, [0, 1, 0], n, [3.4, 3.4, 1.8], 2);
        }
        // The work lights: a mast on the inner side of the tube at each site, and its lamp
        for (let k = 0; k < 4; k++) {
            for (const j of [RING.READY + 2, RING.READY + 16]) {
                const f = this.frame((k * RING.PER + j) / S * TAU, Math.PI * 0.72, r);
                const top = V3.add(f.pos, V3.scale(f.n, 7));
                this.beam(f.pos, top, f.x, 0.14, 3);
                this.box(this.statics, top, f.x, f.y, f.n, [0.9, 0.9, 0.35], 4);
                this.lamps.push(V3.add(top, V3.scale(f.n, 0.4)));
            }
        }
        this.statics = new Float32Array(this.statics);
        this.staticCount = this.statics.length / 11;
    }

    /*
     * The plan from a time on: the first READY sectors of each site are done, the others are built in order, a
     * plate every 1.15 s per site (3.5 plates per second for the yard), the plates of a sector in a random order.
     */
    plan(start) {
        const { S, M, PER, READY } = RING, R = this.rand, T = this.times, ev = [];
        const order = [];
        for (let m = 0; m < M; m++) order.push(m);
        this.start = start;
        this.done = new Float32Array(S);
        this.begun = new Float32Array(S).fill(-1e6);
        for (let s = 0; s < S; s++) {
            const site = Math.floor(s / PER), j = s % PER;
            for (let k = M - 1; k > 0; k--) { const q = Math.floor(R() * (k + 1)), t = order[k]; order[k] = order[q]; order[q] = t; }
            let last = -1e6;
            for (let m = 0; m < M; m++) {
                const i = s * M + m, o = i * 8, seed = R();
                if (j < READY) {
                    T[o] = -1e6; T[o + 1] = -1e6; T[o + 2] = 10; T[o + 3] = -1e6; T[o + 4] = -2e6;
                } else {
                    const t0 = start + 1 + ((j - READY) * M + order[m]) * 1.15 + R() * 5;
                    const arrive = t0 + 15 + R() * 8, weld = arrive + 2 + R() * 5, dur = 9 + R() * 6, coat = weld + dur + 5 + R() * 10;
                    T[o] = arrive; T[o + 1] = weld; T[o + 2] = dur; T[o + 3] = coat; T[o + 4] = t0;
                    ev.push([t0, 0, i], [arrive, 1, i], [weld, 2, i], [weld + dur, 3, i], [coat + 3, 4, i]);
                    last = Math.max(last, coat + 3);
                    if (this.begun[s] < -1e5 || t0 < this.begun[s]) this.begun[s] = t0;
                }
                T[o + 5] = site; T[o + 6] = seed; T[o + 7] = i;
            }
            this.done[s] = last;
        }
        ev.sort((a, b) => a[0] - b[0]);
        this.events = ev;
        this.next = 0;
        this.end = ev.length ? ev[ev.length - 1][0] : start;
        const ready = RING.SITES * READY * M;
        this.count = { flying: 0, placed: ready, welding: 0, welded: ready, finished: ready };
        this.sectors = RING.SITES * READY;
        this.welds = new Map();
        this.version++;
    }

    on(fn) { this.listeners.push(fn); }
    tell(type, e) { for (const fn of this.listeners) fn(type, e); }

    // Follows the plan up to a time: the counts, the welds that burn, and what the listeners are told
    update(t) {
        const ev = this.events, C = this.count, T = this.times;
        this.now = t;
        while (this.next < ev.length && ev[this.next][0] <= t) {
            const [at, kind, i] = ev[this.next++];
            if (kind == 0) { C.flying++; this.tell("launch", { plate: i, site: T[i * 8 + 5] }); }
            else if (kind == 1) { C.flying--; C.placed++; this.tell("place", { plate: i }); }
            else if (kind == 2) { C.welding++; this.welds.set(i, { plate: i, start: T[i * 8 + 1], dur: T[i * 8 + 2] }); this.tell("weld", { plate: i }); }
            else if (kind == 3) { C.welding--; C.welded++; this.welds.delete(i); this.tell("welded", { plate: i }); }
            else {
                C.finished++;
                const s = Math.floor(i / RING.M);
                if (at >= this.done[s] - 1e-3) { this.sectors++; this.tell("sector", { sector: s, site: Math.floor(s / RING.PER), sectors: this.sectors }); }
            }
        }
        this.progress = C.finished / RING.COUNT;
        this.complete = this.next >= ev.length;
    }
    // The stage of a plate at a time: 0 not there, 1 flying, 2 in place, 3 being welded, 4 welded, 5 finished
    stage(i, t) {
        const T = this.times, o = i * 8;
        if (t < T[o + 4]) return 0;
        if (t < T[o]) return 1;
        if (t < T[o + 1]) return 2;
        if (t < T[o + 1] + T[o + 2]) return 3;
        if (t < T[o + 3] + 3) return 4;
        return 5;
    }
    // The sector a site works on: the first one that isn't done
    front(site, t) {
        for (let j = RING.READY; j < RING.PER; j++) if (this.done[site * RING.PER + j] > t) return site * RING.PER + j;
        return site * RING.PER + RING.PER - 1;
    }
    // Where the head of a weld is: it goes around the plate, from the middle of its left edge
    weldHead(w, t) {
        const u = clamp((t - w.start) / w.dur, 0, 1), a = (u - 0.5) * Math.PI * 2;
        const o = w.plate * 11, P = this.plates, f = this.place(w.plate);
        const c = Math.cos(a), s = Math.sin(a), k = 0.5 / Math.max(Math.abs(c), Math.abs(s));
        return V3.add(V3.add(f.pos, V3.scale(f.x, c * k * P[o + 7])), V3.scale(f.y, s * k * P[o + 8]));
    }
}
