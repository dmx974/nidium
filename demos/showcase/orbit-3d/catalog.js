/*
 * Kessler Watch: the catalog. Up to 65 536 objects in orbit around the Earth, each one six orbital elements
 * (two-body motion, with the drift of the node and of the perigee due to the flattening of the Earth, J2). Nothing
 * here draws: the vertex shader of field.js propagates the same elements on the GPU, from the buffer `gpu`.
 * What the CPU does:
 *   - a snapshot of all the positions and velocities, a few thousand objects per frame (screen());
 *   - with it, the screening: the objects of the low orbits go in a grid of 256 km, the pairs of neighbours are
 *     extrapolated in a straight line (two objects that close fall the same way: the error is under 1 km in a
 *     minute) and the ones that will pass within 8 km in the next minute are the conjunctions;
 *   - the breakups: an object becomes a cloud of fragments, each with the state of its parent plus a kick, turned
 *     back into elements. When the cascade is armed, two objects that pass within HIT km break up.
 * Distances are in km, times in seconds, angles in radians. The world of the scene has the Earth at the origin,
 * its axis along y, and 10 units for its radius (KM units per km).
 * The catalog is invented (statistically like the real one: constellations in shells, clouds of old breakups,
 * navigation satellites, the geostationary belt, transfer orbits), not real tracking data.
 */
"use strict";

const MU = 398600.4418, RE = 6378.137, J2 = 1.08263e-3, KM = 10 / RE, EARTH_RATE = 7.2921159e-5, GEO_A = 42164.2;
const TAU = Math.PI * 2, DEG = Math.PI / 180;
const CAP = 65536, STRIDE = 12, CELL = 256, AHEAD = 60, NEAR = 8, HIT = 0.1;
// The grid covers what is under GRID_ALT km of altitude, with one empty cell around
const GRID_ALT = 2600, GRID_OFF = Math.ceil((RE + GRID_ALT) / CELL) + 1, GRID = GRID_OFF * 2;
const KINDS = ["PAYLOAD", "ROCKET BODY", "DEBRIS", "FRAGMENT"];
const WARPS = [1, 10, 60, 600, 3600];

class Catalog {
    constructor(seed) {
        this.rand = rng(seed);
        // Per object, for the vertex shader: a, e, i, n (mean motion), node, its rate, perigee, its rate, mean anomaly
        // at the epoch, kind, when it appeared (seconds of the application), a random number. a = 0: no object
        this.gpu = new Float32Array(CAP * STRIDE);
        this.group = new Uint16Array(CAP);
        this.serial = new Uint16Array(CAP);
        // When each object appeared (time of the catalog): a fragment is screened once it has left its cloud
        this.birth = new Float64Array(CAP);
        this.groups = [];
        this.count = 0;
        this.kinds = [0, 0, 0, 0];
        this.dirty = [CAP, 0];
        this.epoch = 0;
        this.time = 0;
        this.clock = 0;
        this.warp = 1;
        this.rate = 1;
        // The snapshot: where everything was at snapTime (world axes, km), and the one being computed
        this.pos = new Float32Array(CAP * 3);
        this.vel = new Float32Array(CAP * 3);
        this.snapTime = 0;
        this.work = { pos: new Float32Array(CAP * 3), vel: new Float32Array(CAP * 3), time: 0, phase: 0, at: 0, low: [], found: [] };
        // The grid of the screening: the first object of each cell, then the next one of the same cell
        this.heads = new Int32Array(GRID * GRID * GRID);
        this.next = new Int32Array(CAP);
        this.conjunctions = [];
        this.known = new Map();
        this.pending = [];
        this.armed = false;
        this.said = -10;
        this.stats = { passes: 0, nearest: 99, breakups: 0, collisions: 0, reentered: 0, screened: 0 };
        // Objects per 50 km of altitude, from 200 to 2000 km (all, and the fragments), and per 5 degrees along the belt
        this.profile = { all: new Float32Array(36), fragments: new Float32Array(36), belt: new Float32Array(72) };
        this.lastBreakup = null;
        this.populate();
        this.screenAll();
    }

    gauss() { const r = this.rand; return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(TAU * r()); }

    /* ------------------------------------------------------------------------------------ Elements */
    // A new object, from its elements now. Returns its index, or -1 when the catalog is full
    add(group, kind, a, e, inc, node, perigee, anomaly, born) {
        if (this.count >= CAP) return -1;
        const i = this.count++, o = i * STRIDE, g = this.gpu, dt = this.time - this.epoch;
        const n = Math.sqrt(MU / (a * a * a)), p = a * (1 - e * e), k = 1.5 * J2 * (RE / p) * (RE / p) * n;
        const nodeRate = -k * Math.cos(inc), perigeeRate = k * (2 - 2.5 * Math.sin(inc) * Math.sin(inc));
        g[o] = a; g[o + 1] = e; g[o + 2] = inc; g[o + 3] = n;
        g[o + 4] = node - nodeRate * dt; g[o + 5] = nodeRate;
        g[o + 6] = perigee - perigeeRate * dt; g[o + 7] = perigeeRate;
        g[o + 8] = anomaly - n * dt; g[o + 9] = kind; g[o + 10] = born === undefined ? -100 : born; g[o + 11] = this.rand();
        this.group[i] = group;
        this.birth[i] = born === undefined ? -1e9 : this.time;
        this.serial[i] = ++this.groups[group].n;
        this.kinds[kind]++;
        this.touch(i);
        return i;
    }
    remove(i) {
        const o = i * STRIDE;
        if (!this.gpu[o]) return;
        this.kinds[this.gpu[o + 9]]--;
        this.gpu[o] = 0;
        this.touch(i);
    }
    touch(i) { this.dirty[0] = Math.min(this.dirty[0], i); this.dirty[1] = Math.max(this.dirty[1], i + 1); }
    alive(i) { return this.gpu[i * STRIDE] > 0; }
    kind(i) { return this.gpu[i * STRIDE + 9]; }
    name(i) { return this.groups[this.group[i]].name + "-" + String(this.serial[i]).padStart(4, "0"); }
    get tracked() { return this.kinds[0] + this.kinds[1] + this.kinds[2] + this.kinds[3]; }
    // No room left for the fragments of a breakup: nothing breaks up anymore
    get full() { return this.count > CAP - 16; }
    // Perigee and apogee (altitudes, km), inclination (degrees), period (minutes)
    describe(i) {
        const o = i * STRIDE, g = this.gpu, a = g[o], e = g[o + 1];
        return { perigee: a * (1 - e) - RE, apogee: a * (1 + e) - RE, inclination: g[o + 2] / DEG, period: TAU / g[o + 3] / 60, e, a, kind: g[o + 9] };
    }
    // The elements as they are at time t: [a, e, i, node, perigee, mean anomaly]
    elements(i, t) {
        const o = i * STRIDE, g = this.gpu, dt = t - this.epoch;
        return [g[o], g[o + 1], g[o + 2], g[o + 4] + g[o + 5] * dt, g[o + 6] + g[o + 7] * dt, g[o + 8] + g[o + 3] * dt];
    }
    // Position and velocity at time t, written in pos and vel at index k (world axes, km and km/s)
    state(i, t, pos, vel, k) {
        const o = i * STRIDE, g = this.gpu, a = g[o], e = g[o + 1], dt = t - this.epoch;
        const M = g[o + 8] + g[o + 3] * dt, node = g[o + 4] + g[o + 5] * dt, w = g[o + 6] + g[o + 7] * dt;
        // Kepler's equation, by Newton: two rounds for the nearly round orbits, up to seven for the long ellipses
        let E = M + e * Math.sin(M), cE = Math.cos(E), sE = Math.sin(E);
        for (let it = 0; it < 7; it++) {
            const d = (E - e * sE - M) / (1 - e * cE);
            E -= d;
            cE = Math.cos(E);
            sE = Math.sin(E);
            if (d < 1e-7 && d > -1e-7) break;
        }
        const b = Math.sqrt(1 - e * e), r = a * (1 - e * cE);
        const x = a * (cE - e), y = a * b * sE, vx = -a * a * g[o + 3] * sE / r, vy = a * a * g[o + 3] * b * cE / r;
        const cn = Math.cos(node), sn = Math.sin(node), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(g[o + 2]), si = Math.sin(g[o + 2]);
        const px = cn * cw - sn * sw * ci, py = sn * cw + cn * sw * ci, pz = sw * si;
        const qx = -cn * sw - sn * cw * ci, qy = -sn * sw + cn * cw * ci, qz = cw * si;
        // Inertial (x, y, z) is (x, z, -y) in the world: its y is the axis of the Earth
        pos[k] = x * px + y * qx; pos[k + 1] = x * pz + y * qz; pos[k + 2] = -(x * py + y * qy);
        vel[k] = vx * px + vy * qx; vel[k + 1] = vx * pz + vy * qz; vel[k + 2] = -(vx * py + vy * qy);
    }
    // Where an object is now, in the scene: the snapshot, carried in a straight line to now
    where(i) {
        const k = i * 3, dt = this.time - this.snapTime, p = this.pos, v = this.vel;
        return [(p[k] + v[k] * dt) * KM, (p[k + 1] + v[k + 1] * dt) * KM, (p[k + 2] + v[k + 2] * dt) * KM];
    }
    // The same, exact (a few of them per frame: what is selected, what the camera follows)
    exact(i, t) {
        const p = [0, 0, 0], v = [0, 0, 0];
        this.state(i, t === undefined ? this.time : t, p, v, 0);
        return { pos: [p[0] * KM, p[1] * KM, p[2] * KM], vel: v, km: p };
    }
    // The elements of a state (world axes, km and km/s), or null when it isn't an orbit that stays up
    fromState(p, v) {
        const r = [p[0], -p[2], p[1]], u = [v[0], -v[2], v[1]];
        const rl = V3.len(r), v2 = V3.dot(u, u), energy = v2 / 2 - MU / rl;
        if (energy >= -1) return null;
        const a = -MU / (2 * energy), h = V3.cross(r, u), hl = V3.len(h), rv = V3.dot(r, u);
        const ev = [((v2 - MU / rl) * r[0] - rv * u[0]) / MU, ((v2 - MU / rl) * r[1] - rv * u[1]) / MU, ((v2 - MU / rl) * r[2] - rv * u[2]) / MU];
        const e = V3.len(ev);
        if (e >= 0.98 || a * (1 - e) < RE + 140) return null;
        const inc = Math.acos(clamp(h[2] / hl, -1, 1)), nx = -h[1], ny = h[0], nl = Math.hypot(nx, ny);
        const node = nl > 1e-9 ? Math.atan2(ny, nx) : 0;
        // The perigee is measured from the node, in the plane of the orbit: axes (node, h x node)
        const cn = nl > 1e-9 ? nx / nl : 1, sn = nl > 1e-9 ? ny / nl : 0, m = V3.cross(h, [cn, sn, 0]);
        const along = (q) => Math.atan2(V3.dot(q, m) / hl, q[0] * cn + q[1] * sn);
        const w = e > 1e-7 ? along(ev) : 0, nu = along(r) - w;
        const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
        return [a, e, inc, node, w, E - e * Math.sin(E)];
    }

    /* ------------------------------------------------------------------------------------- The catalog */
    populate() {
        const R = this.rand, G = () => this.gauss();
        const group = (name) => { this.groups.push({ name, n: 0 }); return this.groups.length - 1; };
        // From the altitudes of the perigee and of the apogee
        const put = (g, kind, lo, hi, inc, node, perigee, anomaly) => {
            const rp = RE + Math.min(lo, hi), ra = RE + Math.max(lo, hi);
            return this.add(g, kind, (rp + ra) / 2, (ra - rp) / (ra + rp), inc * DEG, node, perigee, anomaly);
        };
        // Constellations: planes spread around the equator, satellites spread around each plane
        const walker = (name, alt, inc, planes, per, half) => {
            const g = group(name);
            for (let p = 0; p < planes; p++) {
                for (let s = 0; s < per; s++) {
                    const h = alt + G() * 0.6;
                    put(g, 0, h, h + R() * 1.5, inc + G() * 0.01, p / planes * (half ? Math.PI : TAU), R() * TAU, (s + p * 0.37) / per * TAU + G() * 0.002);
                }
            }
        };
        walker("LATTICE", 550, 53, 72, 22);
        walker("LATTICE-P", 570, 70, 36, 20);
        walker("LATTICE-S", 560, 97.6, 10, 43);
        walker("MERIDIAN", 630, 51.9, 34, 34);
        walker("HALO", 1200, 87.9, 18, 36, true);
        walker("IRIS", 780, 86.4, 6, 11, true);
        // Sun-synchronous payloads: the inclination follows the altitude, the planes gather around a few local times
        let g = group("SSO");
        for (let i = 0; i < 1500; i++) {
            const h = 450 + R() * 420, a = RE + h, inc = Math.acos(-Math.pow(a / 12352, 3.5)) / DEG;
            put(g, 0, h, h + R() * 12, inc + G() * 0.15, [0.4, 1.3, 2.9, 4.1][Math.floor(R() * 4)] + G() * 0.22, R() * TAU, R() * TAU);
        }
        const peaks = [28.5, 51.6, 65, 71, 74, 81.2, 82.9, 86.4, 90, 98.2, 98.8];
        const peak = () => peaks[Math.floor(R() * peaks.length)] + G() * 0.8;
        // Where things are in the low orbits: two bumps, around 800 and 1400 km
        const low = () => { const u = R(); return u < 0.6 ? 780 + G() * 130 : u < 0.85 ? 1420 + G() * 110 : 350 + R() * 1600; };
        g = group("SAT");
        for (let i = 0; i < 1200; i++) { const h = clamp(low(), 300, 1900); put(g, 0, h, h + R() * 20, peak(), R() * TAU, R() * TAU, R() * TAU); }
        g = group("R/B");
        for (let i = 0; i < 900; i++) { const h = clamp(low(), 320, 1900); put(g, 1, h, h + R() * 180, peak(), R() * TAU, R() * TAU, R() * TAU); }
        // The clouds of old breakups: around one orbit, spread by the years
        const cloud = (name, n, alt, inc, node, spread, width) => {
            const c = group(name);
            for (let i = 0; i < n; i++) {
                const h = alt + G() * width;
                put(c, 2, clamp(h - Math.abs(G()) * width * 0.8, 200, 1900), clamp(h + Math.abs(G()) * width, 220, 2400), inc + G() * 0.6,
                    node + G() * spread, R() * TAU, R() * TAU);
            }
        };
        cloud("DEB-A", 3200, 850, 98.8, 1.1, 0.7, 150);
        cloud("DEB-B", 1400, 790, 74, 0, 3.5, 90);
        cloud("DEB-C", 600, 780, 86.4, 2.4, 1.6, 80);
        cloud("DEB-D", 1200, 480, 82.9, 4.6, 0.35, 110);
        g = group("DEB");
        for (let i = 0; i < 7000; i++) { const h = clamp(low(), 300, 1950); put(g, 2, h - R() * 60, h + R() * 140, peak(), R() * TAU, R() * TAU, R() * TAU); }
        // Navigation satellites, half way up
        for (const [name, alt, inc, planes, per] of [["NAVSTAR", 20182, 55, 6, 5], ["GALAX", 23222, 56, 3, 9], ["GLONA", 19130, 64.8, 3, 8], ["COMPASS", 21528, 55, 3, 9]]) walker(name, alt, inc, planes, per);
        g = group("MEO");
        for (let i = 0; i < 150; i++) { const h = 8000 + R() * 16000; put(g, R() < 0.5 ? 1 : 2, h, h + R() * 2000, 50 + R() * 20, R() * TAU, R() * TAU, R() * TAU); }
        // The geostationary belt: the satellites kept in their slot, the old ones that drift and nod, the graveyard above
        g = group("GEO");
        for (let i = 0; i < 580; i++) { const h = GEO_A - RE + G() * 0.5; put(g, 0, h, h + R() * 8, R() * 0.08, R() * TAU, R() * TAU, Math.floor(R() * 120) / 120 * TAU + G() * 0.004); }
        g = group("GEO-D");
        for (let i = 0; i < 300; i++) { const inc = R() * 15, h = GEO_A - RE + G() * 40; put(g, R() < 0.6 ? 0 : 2, h, h + R() * 60, inc, (1 - inc / 15) * 1.5 + G() * 0.15, R() * TAU, R() * TAU); }
        g = group("GYD");
        for (let i = 0; i < 250; i++) { const h = GEO_A - RE + 250 + R() * 250; put(g, R() < 0.4 ? 1 : 2, h, h + R() * 50, R() * 12, R() * TAU, R() * TAU, R() * TAU); }
        // Upper stages left on their transfer orbit, and the long ellipses of the high latitudes
        g = group("GTO");
        for (let i = 0; i < 450; i++) put(g, 1, 200 + R() * 400, 35786 - R() * 1500, [6, 7, 18, 27, 28.5, 51.6][Math.floor(R() * 6)] + G() * 0.3, R() * TAU, R() < 0.5 ? 0 : Math.PI + G() * 0.4, R() * TAU);
        g = group("HEO");
        for (let i = 0; i < 120; i++) put(g, R() < 0.6 ? 0 : 1, 600 + R() * 900, 39300 + G() * 300, 63.4 + G() * 0.3, Math.floor(R() * 8) / 8 * TAU, 270 * DEG + G() * 0.05, R() * TAU);
    }

    /* --------------------------------------------------------------------------------------- Each frame */
    // dt: seconds of the application. The time of the catalog runs `warp` times faster, the change of rate is eased
    update(dt, now) {
        this.clock = now;
        this.rate += (this.warp - this.rate) * (1 - Math.exp(-dt * 3));
        if (Math.abs(this.rate - this.warp) < this.warp * 0.002) this.rate = this.warp;
        this.time += dt * this.rate;
        // The elements are kept close to their epoch: the floats of the GPU lose their digits far from it
        if (this.time - this.epoch > 30000) this.rebase();
        while (this.pending.length && this.pending[0].at <= this.time) {
            const c = this.pending.shift();
            if (this.alive(c.a) && this.alive(c.b) && !this.full) this.collide(c);
        }
        // A pass every 1.5 s at most, and faster with the rate of the time: what closes at 10 km/s is only seen 25 s
        // ahead (a cell of the grid). Each frame does a slice of it
        this.screen(Catalog.BUDGET[WARPS.indexOf(this.warp)] || 400);
    }
    rebase() {
        const g = this.gpu, dt = this.time - this.epoch;
        for (let i = 0, o = 0; i < this.count; i++, o += STRIDE) {
            g[o + 4] = (g[o + 4] + g[o + 5] * dt) % TAU;
            g[o + 6] = (g[o + 6] + g[o + 7] * dt) % TAU;
            g[o + 8] = (g[o + 8] + g[o + 3] * dt) % TAU;
        }
        this.epoch = this.time;
        this.dirty = [0, this.count];
        // What was computed with the old epoch is thrown away
        this.work.phase = 0;
    }

    /* ---------------------------------------------------------------------------------------- Screening */
    // One slice of the work: `budget` objects. A whole pass costs about 3 slices per object
    screen(budget) {
        const W = this.work, g = this.gpu;
        if (W.phase == 0) {
            W.time = this.time;
            W.at = 0;
            W.phase = 1;
        }
        if (W.phase == 1) {
            const end = Math.min(this.count, W.at + budget);
            for (let i = W.at; i < end; i++) {
                if (g[i * STRIDE]) this.state(i, W.time, W.pos, W.vel, i * 3);
            }
            W.at = end;
            if (end < this.count) return;
            // The snapshot is complete: it becomes the current one
            const p = this.pos, v = this.vel;
            this.pos = W.pos; this.vel = W.vel; W.pos = p; W.vel = v;
            this.snapTime = W.time;
            this.grid();
            W.at = 0;
            W.found = [];
            W.phase = 2;
            return;
        }
        // The pairs: each object of the low orbits against the rest of its cell and half of the 26 cells around
        // (the other half sees it from its side)
        const low = W.low, end = Math.min(low.length, W.at + (budget >> 1)), p = this.pos, v = this.vel, heads = this.heads, next = this.next;
        const around = Catalog.AROUND, grp = this.group, birth = this.birth, near2 = NEAR * NEAR, cell2 = CELL * CELL;
        for (let q = W.at; q < end; q++) {
            const i = low[q], k = i * 3, x = p[k], y = p[k + 1], z = p[k + 2], vx = v[k], vy = v[k + 1], vz = v[k + 2];
            const home = Math.floor(x / CELL) + GRID_OFF + (Math.floor(y / CELL) + GRID_OFF) * GRID + (Math.floor(z / CELL) + GRID_OFF) * GRID * GRID;
            for (let c = 0; c < 14; c++) {
                for (let j = heads[home + around[c]], n = 0; j >= 0 && n < 96; j = next[j], n++) {
                    if (c == 0 && j <= i) continue;
                    const m = j * 3, dx = p[m] - x, dy = p[m + 1] - y, dz = p[m + 2] - z, d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 > cell2) continue;
                    const ux = v[m] - vx, uy = v[m + 1] - vy, uz = v[m + 2] - vz, u2 = ux * ux + uy * uy + uz * uz;
                    // Things that fly together aren't conjunctions
                    if (u2 < 0.01) continue;
                    const tca = -(dx * ux + dy * uy + dz * uz) / u2;
                    if (tca < 0 || tca > AHEAD) continue;
                    const miss2 = d2 - tca * tca * u2;
                    // Nor are the fragments of a breakup, as long as they are in its cloud (2 minutes), or each other's
                    if (miss2 >= near2 || W.time - birth[i] < 120 || W.time - birth[j] < 120 || (grp[i] == grp[j] && g[i * STRIDE + 9] == 3)) continue;
                    const lo = Math.min(i, j), hi = Math.max(i, j);
                    W.found.push({ a: lo, b: hi, miss: Math.sqrt(Math.max(0, miss2)), at: W.time + tca, speed: Math.sqrt(u2), id: lo * CAP + hi });
                }
            }
        }
        W.at = end;
        if (end < low.length) return;
        this.report(W.found);
        W.phase = 0;
    }
    // The whole pass at once (at start)
    screenAll() { for (let n = 0; n < 4 && (n == 0 || this.work.phase); n++) { this.screen(CAP * 2); } }
    // The objects of the low orbits in the cells of the grid, and what is counted on the way
    grid() {
        const W = this.work, p = this.pos, g = this.gpu, P = this.profile, heads = this.heads;
        heads.fill(-1);
        W.low.length = 0;
        P.all.fill(0); P.fragments.fill(0); P.belt.fill(0);
        const turn = W.time * EARTH_RATE, top = RE + GRID_ALT;
        for (let i = 0, o = 0, k = 0; i < this.count; i++, o += STRIDE, k += 3) {
            const a = g[o];
            if (!a) continue;
            const x = p[k], y = p[k + 1], z = p[k + 2], r2 = x * x + y * y + z * z;
            if (r2 > top * top) {
                if (Math.abs(a - GEO_A) < 600) {
                    // The longitude over the Earth, which has turned
                    const lon = ((Math.atan2(-z, x) - turn) % TAU + TAU) % TAU;
                    P.belt[Math.min(71, Math.floor(lon / TAU * 72))]++;
                }
                continue;
            }
            const alt = Math.sqrt(r2) - RE;
            if (alt >= 200 && alt < 2000) {
                const bin = Math.floor((alt - 200) / 50);
                P.all[bin]++;
                if (g[o + 9] == 3) P.fragments[bin]++;
            }
            W.low.push(i);
            const c = Math.floor(x / CELL) + GRID_OFF + (Math.floor(y / CELL) + GRID_OFF) * GRID + (Math.floor(z / CELL) + GRID_OFF) * GRID * GRID;
            this.next[i] = heads[c];
            heads[c] = i;
        }
        this.stats.screened = W.low.length;
    }
    // The result of a pass: the list, what is new, what will hit
    report(found) {
        found.sort((a, b) => a.miss - b.miss);
        const S = this.stats, seen = new Map();
        S.passes++;
        S.nearest = found.length ? found[0].miss : 99;
        for (const c of found) {
            seen.set(c.id, c);
            const old = this.known.get(c.id);
            c.fresh = !old;
            c.told = old ? old.told : false;
            if (this.armed && c.miss < HIT && !this.pending.some((q) => q.id == c.id)) {
                this.pending.push(c);
                this.pending.sort((a, b) => a.at - b.at);
            }
        }
        // The ones that are gone had their closest approach
        let passed = null;
        for (const [id, c] of this.known) if (!seen.has(id) && c.miss < 2 && (!passed || c.miss < passed.miss)) passed = c;
        if (passed) Helios.emit("pass", { a: this.name(passed.a), b: this.name(passed.b), miss: passed.miss, speed: passed.speed });
        this.known = seen;
        this.conjunctions = found.slice(0, 12);
        // One per pass, and no more than one per second unless it is a hit: at a high rate they come by dozens
        for (const c of this.conjunctions) {
            if (c.told || c.miss > 2) continue;
            c.told = true;
            if (this.clock - this.said < 1 && c.miss > HIT) continue;
            this.said = this.clock;
            Helios.emit("conjunction", { a: this.name(c.a), b: this.name(c.b), miss: c.miss, speed: c.speed, eta: c.at - this.time, ia: c.a, ib: c.b });
        }
    }

    /* ----------------------------------------------------------------------------------------- Breakups */
    /*
     * An object breaks up: `pieces` fragments leave from where it is, each with its velocity plus a kick in a random
     * direction (80 m/s for most, a few up to 600). The ones whose perigee would be in the atmosphere, or that
     * escape, are counted as lost. Returns what happened, or null (also when the catalog is full).
     */
    breakup(i, cause, pieces) {
        if (!this.alive(i) || this.full) return null;
        const R = this.rand, kind = this.kind(i), parent = this.name(i), d = this.describe(i);
        const p = [0, 0, 0], v = [0, 0, 0];
        this.state(i, this.time, p, v, 0);
        pieces = pieces || [900, 600, 60, 14][kind];
        this.groups.push({ name: "FRG" + (this.stats.breakups + 1), n: 0 });
        const g = this.groups.length - 1, first = this.count, list = [];
        let lost = 0;
        this.remove(i);
        for (let n = 0; n < pieces && this.count < CAP; n++) {
            const z = R() * 2 - 1, a = R() * TAU, s = Math.sqrt(1 - z * z), kick = Math.min(0.6, 0.08 * Math.exp(this.gauss() * 0.7));
            const el = this.fromState(p, [v[0] + s * Math.cos(a) * kick, v[1] + z * kick, v[2] + s * Math.sin(a) * kick]);
            if (!el) { lost++; continue; }
            const k = this.add(g, 3, el[0], el[1], el[2], el[3], el[4], el[5], this.clock);
            // Until the next snapshot they are where their parent was
            this.pos.set(p, k * 3);
            this.vel.set(v, k * 3);
            list.push(k);
        }
        const S = this.stats;
        S.breakups++;
        S.reentered += lost;
        const e = { name: parent, kind: KINDS[kind], cause, fragments: list.length, lost, altitude: V3.len(p) - RE, pos: [p[0] * KM, p[1] * KM, p[2] * KM],
            first, count: this.count - first, group: g, time: this.time, clock: this.clock, parent: d };
        this.lastBreakup = e;
        Helios.emit("breakup", { name: e.name, kind: e.kind, cause, fragments: e.fragments, lost, altitude: e.altitude, full: this.full });
        return e;
    }
    collide(c) {
        this.stats.collisions++;
        Helios.emit("collision", { a: this.name(c.a), b: this.name(c.b), miss: c.miss, speed: c.speed });
        // Two clouds, smaller than the one of an explosion: the catalog has to last
        const k = this.tracked > 50000 ? 0.15 : 0.4;
        const first = this.breakup(c.a, "collision", Math.round([900, 600, 60, 14][this.kind(c.a)] * k));
        this.breakup(c.b, "collision", Math.round([900, 600, 60, 14][this.kind(c.b)] * k));
        return first;
    }
    // Apogee and perigee against the period, for each fragment of a breakup: the plot that tells how violent it was
    gabbard(e) {
        const out = [];
        for (let i = e.first; i < e.first + e.count; i++) {
            if (!this.alive(i) || this.group[i] != e.group) continue;
            const d = this.describe(i);
            out.push([d.period, d.perigee, d.apogee]);
        }
        return out;
    }
    // Something worth breaking up: a big object in the crowded low orbits
    candidate() {
        const low = this.work.low;
        for (let n = 0; n < 400 && low.length; n++) {
            const i = low[Math.floor(this.rand() * low.length)];
            if (!this.alive(i) || this.kind(i) > 1) continue;
            const d = this.describe(i);
            if (d.perigee > 600 && d.apogee < 1100) return i;
        }
        return -1;
    }
    // The points of an orbit as it is now (scene units), for the lines
    path(i, n) {
        const el = this.elements(i, this.time), a = el[0], e = el[1], b = Math.sqrt(1 - e * e), pts = [];
        const cn = Math.cos(el[3]), sn = Math.sin(el[3]), cw = Math.cos(el[4]), sw = Math.sin(el[4]), ci = Math.cos(el[2]), si = Math.sin(el[2]);
        const px = cn * cw - sn * sw * ci, py = sn * cw + cn * sw * ci, pz = sw * si, qx = -cn * sw - sn * cw * ci, qy = -sn * sw + cn * cw * ci, qz = cw * si;
        for (let k = 0; k <= n; k++) {
            const E = k / n * TAU, x = a * (Math.cos(E) - e) * KM, y = a * b * Math.sin(E) * KM;
            pts.push([x * px + y * qx, x * pz + y * qz, -(x * py + y * qy)]);
        }
        return pts;
    }
}
// 13 of the 26 cells around a cell (the ones "after" it), and the cell itself first
Catalog.AROUND = (() => {
    const out = [0];
    for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        if (z > 0 || (z == 0 && (y > 0 || (y == 0 && x > 0)))) out.push(x + y * GRID + z * GRID * GRID);
    }
    return out;
})();
// Objects per frame for the screening, for each rate of the time
Catalog.BUDGET = [400, 700, 1800, 3600, 3600];
