/*
 * Orbital Foundry: the cargo shuttles. Twelve of them bring the plates to the hub: each one comes from far away
 * on a curve that ends above (or under) its dock, slower and slower, stays 22 seconds while its pallet is
 * unloaded, and leaves the way it came. A cycle is 96 seconds, the shuttles are 8 seconds apart, and two of them
 * share each of the 8 docks (the 4 sites, on both ends of the hub).
 * A shuttle is 9 boxes, placed by the CPU at each frame (108 instances for the program of the hull, which lights
 * them and gives them their shadow).
 */
"use strict";

const SHUTTLE = { COUNT: 12, CYCLE: 96, APPROACH: 30, DOCKED: 22, LEAVE: 30 };
// What a shuttle is made of: center, size, material (5 hull, 5.4 hull without its line, 6 nozzle, 7 pallet, 8 dark)
const SHUTTLE_BOXES = [
    [0, 0, 0, 6.4, 1.5, 1.7, 5], [3.7, -0.1, 0, 1.2, 1.1, 1.3, 8], [2.7, 0.62, 0, 1.3, 0.35, 1.0, 8], [-0.4, 1.06, 0, 3.4, 0.6, 1.5, 7],
    [-2.6, 0, 1.25, 2.0, 0.9, 0.8, 5], [-2.6, 0, -1.25, 2.0, 0.9, 0.8, 5], [-3.7, 0, 1.25, 0.3, 0.6, 0.55, 6], [-3.7, 0, -1.25, 0.3, 0.6, 0.55, 6],
    [-1.0, -0.1, 0, 1.5, 0.07, 4.6, 5.4]
];

class Shuttles {
    constructor(gl, seed) {
        this.gl = gl;
        const R = rng(seed || 3), TAU = Math.PI * 2;
        this.list = [];
        for (let j = 0; j < SHUTTLE.COUNT; j++) {
            const slot = j % 8, site = slot % 4, sign = slot < 4 ? 1 : -1, a = (site + 0.5) / 4 * TAU + 0.5;
            const out = [Math.cos(a), 0, Math.sin(a)];
            const dock = [out[0] * 3.9, sign * 9.95, out[2] * 3.9];
            // Where it comes from: far, on its side of the ring, each one its own way
            const b = a + (R() - 0.5) * 1.6, far = [Math.cos(b) * 330, sign * (90 + R() * 120), Math.sin(b) * 330];
            const gate = [dock[0] + out[0] * 16, dock[1] + sign * 46, dock[2] + out[2] * 16];
            this.list.push({ id: j, name: "S-" + (j < 9 ? "0" : "") + (j + 1), slot, site, sign, out, dock, far, gate, offset: j * 8, state: "", pos: far, fwd: [1, 0, 0], cargo: 1, eta: 0 });
        }
        this.data = new Float32Array(SHUTTLE.COUNT * SHUTTLE_BOXES.length * 11);
        this.count = this.data.length / 11;
        this.buf = GX.buffer(gl, this.data, true);
    }
    // Where a shuttle is at a time, and what it does
    place(s, t) {
        const u = (((t + s.offset) % SHUTTLE.CYCLE) + SHUTTLE.CYCLE) % SHUTTLE.CYCLE, A = SHUTTLE.APPROACH, D = A + SHUTTLE.DOCKED, L = D + SHUTTLE.LEAVE;
        let e, state;
        if (u < A) { e = 1 - Math.pow(1 - u / A, 2.4); state = "approach"; s.eta = A - u; s.cargo = 1; }
        else if (u < D) { e = 1; state = "docked"; s.eta = D - u; s.cargo = 1 - (u - A) / SHUTTLE.DOCKED; }
        else if (u < L) { e = 1 - Math.pow((u - D) / SHUTTLE.LEAVE, 2.4); state = "leave"; s.eta = A + SHUTTLE.CYCLE - u; s.cargo = 0; }
        else { e = 0; state = "away"; s.eta = A + SHUTTLE.CYCLE - u; s.cargo = 1; }
        const p0 = V3.lerp(s.far, s.gate, e), p1 = V3.lerp(s.gate, s.dock, e);
        s.pos = V3.lerp(p0, p1, e);
        // It looks where it goes, flat, and turns towards the axis as it comes down on its dock
        const tan = V3.sub(p1, p0), flat = V3.norm([tan[0] + 1e-4, 0, tan[2]]), k = smooth(0.55, 1, e), way = state == "leave" ? -1 : 1;
        s.fwd = V3.norm(V3.lerp(V3.scale(flat, way), V3.scale(s.out, -1), k));
        s.speed = state == "docked" || state == "away" ? 0 : 1;
        return state;
    }
    // Where they all are at a time, without a word (before the first frame)
    settle(t) { for (const s of this.list) s.state = this.place(s, t); }
    // heard(pos): where a place is heard from, added to the events
    update(t, heard) {
        const D = this.data;
        let o = 0;
        for (const s of this.list) {
            const state = this.place(s, t);
            if (state != s.state) {
                const was = s.state;
                s.state = state;
                if (was && state == "docked") Helios.emit("dock", Object.assign({ shuttle: s.name, dock: s.slot, site: s.site }, heard(s.dock)));
                if (was && state == "leave") Helios.emit("undock", Object.assign({ shuttle: s.name, dock: s.slot, site: s.site }, heard(s.dock)));
            }
            const x = s.fwd, y = [0, s.sign, 0], z = V3.cross(x, y), q = quatOf(x, y, z), hide = state == "away" ? 0 : 1;
            for (const b of SHUTTLE_BOXES) {
                let k = hide, mat = b[6];
                if (mat == 7) k *= s.cargo > 0.02 ? 0.35 + 0.65 * s.cargo : 0;
                if (mat == 6 && !s.speed) mat = 8;
                D[o] = s.pos[0] + x[0] * b[0] + y[0] * b[1] + z[0] * b[2];
                D[o + 1] = s.pos[1] + x[1] * b[0] + y[1] * b[1] + z[1] * b[2];
                D[o + 2] = s.pos[2] + x[2] * b[0] + y[2] * b[1] + z[2] * b[2];
                D[o + 3] = q[0]; D[o + 4] = q[1]; D[o + 5] = q[2]; D[o + 6] = q[3];
                D[o + 7] = Math.max(b[3] * k, 1e-4); D[o + 8] = Math.max(b[4] * k, 1e-4); D[o + 9] = Math.max(b[5] * k, 1e-4); D[o + 10] = mat;
                o += 11;
            }
        }
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, D);
    }
    // The next one to dock, not sooner than in so many seconds
    next(least) {
        let best = null;
        for (const s of this.list) if (s.state == "approach" && s.eta >= (least || 0) && (!best || s.eta < best.eta)) best = s;
        return best;
    }
}
