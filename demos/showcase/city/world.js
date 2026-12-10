/*
 * Neon Bay: the city, generated. x goes east, z south (toward the sea), y up, in meters.
 * A grid of roads (every PITCH meters, ROAD wide, two lanes each way) from the coast boulevard (z = 0) up to
 * z = -ROWS * PITCH; the beach from z = 10, the sea beyond the shore (z ~ 42).
 */
"use strict";

const CITY = {
    PITCH: 80, ROAD: 7, SIDEWALK: 3, COLS: 5, ROWS: 6,     // vertical roads at x = i * PITCH, |i| <= COLS
    LANE: [1.75, 5.25],                                     // lane centers, right of the road center
    WATER: -0.6, BEACH: 10, SLOPE: 0.02,                    // the ground goes down from the beach on
    groundY(z) { return z < this.BEACH ? 0 : -(z - this.BEACH) * this.SLOPE; },
    node(i, j) { return [i * this.PITCH, -j * this.PITCH]; },
    validNode(i, j) { return Math.abs(i) <= this.COLS && j >= 0 && j <= this.ROWS; }
};

const PALETTE = {
    pastel: ["#f6b8a8", "#f9d7a6", "#a8e0d2", "#c9b8f0", "#f3efe6", "#9fd3f0", "#ffc9de", "#e8e2c8"],
    glass: ["#5b7690", "#47657e", "#6a7f98", "#3f5a70", "#7d8fa6"],
    neon: ["#ff2bd6", "#22e5ff", "#ff7a1a", "#7cff4a", "#a04bff", "#ff2a3a", "#2a6bff", "#ffd21a"]
};

// The traffic signals: every crossing of 3 roads or more. A cycle of 26 s, shifted from one crossing to the next;
// the shader (style under -9.5 in meshFS) computes the same thing from u_time
const Signals = {
    CYCLE: 26,
    has(i, j) {
        if (!CITY.validNode(i, j)) return false;
        return (CITY.validNode(i + 1, j) ? 1 : 0) + (CITY.validNode(i - 1, j) ? 1 : 0) + (CITY.validNode(i, j + 1) ? 1 : 0) +
            (CITY.validNode(i, j - 1) ? 1 : 0) >= 3;
    },
    // 0 red, 1 yellow, 2 green, for the cars that go east-west (ew) or north-south
    state(i, j, ew, t) {
        const off = (((i * 7 + j * 13) % 26) + 26) % 26, p = (t + off) % this.CYCLE;
        if (ew) return p >= 0.5 && p < 10.5 ? 2 : p >= 10.5 && p < 12.5 ? 1 : 0;
        return p >= 13.5 && p < 23.5 ? 2 : p >= 23.5 && p < 25.5 ? 1 : 0;
    }
};

// The words of the signs (original: generic shop and hotel names)
const SIGN_WORDS = {
    shop: ["BAR", "DINER", "TACOS", "NOODLES", "PIZZA", "LIVE", "OPEN", "CLUB", "SURF", "JAZZ", "CAFE", "24H", "ARCADE",
        "LIQUOR", "DANCE", "SUSHI", "TATTOO", "MARKET", "VINYL", "RAMEN", "BURGERS", "KARAOKE", "PAWN", "LAUNDRY"],
    blade: ["HOTEL", "BAR", "OPEN", "JAZZ", "CLUB", "MOTEL", "EAT", "LIVE", "BOWL", "DRINKS"],
    hotel: ["HOTEL", "PALMS", "MARINA", "SEABREEZE", "OASIS", "BAYVIEW", "CORAL", "LAGOON", "SUNRISE", "VACANCY"],
    roof: ["RADIO", "PIER", "AUTO", "THEATER", "DISCO", "BOWLING", "CINEMA"]
};

// A stroke font for the tubes: each letter is polylines ("x,y x,y ..." separated by "|") on a 4 x 6 grid
const NEON_FONT = {
    A: "0,0 0,4 2,6 4,4 4,0|0,3 4,3", B: "0,0 0,6 3,6 4,5 4,4 3,3 0,3|3,3 4,2 4,1 3,0 0,0",
    C: "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1", D: "0,0 0,6 2,6 4,4 4,2 2,0 0,0", E: "4,6 0,6 0,0 4,0|0,3 3,3",
    F: "4,6 0,6 0,0|0,3 3,3", G: "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2,3", H: "0,0 0,6|4,0 4,6|0,3 4,3",
    I: "1,6 3,6|2,6 2,0|1,0 3,0", J: "4,6 4,1 3,0 1,0 0,1", K: "0,0 0,6|4,6 0,2|1.5,3.5 4,0", L: "0,6 0,0 4,0",
    M: "0,0 0,6 2,3 4,6 4,0", N: "0,0 0,6 4,0 4,6", O: "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0",
    P: "0,0 0,6 3,6 4,5 4,4 3,3 0,3", Q: "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2.5,1.5 4,-0.3",
    R: "0,0 0,6 3,6 4,5 4,4 3,3 0,3|2,3 4,0", S: "4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1",
    T: "0,6 4,6|2,6 2,0", U: "0,6 0,1 1,0 3,0 4,1 4,6", V: "0,6 2,0 4,6", W: "0,6 1,0 2,3 3,0 4,6",
    X: "0,0 4,6|0,6 4,0", Y: "0,6 2,3 4,6|2,3 2,0", Z: "0,6 4,6 0,0 4,0",
    "2": "0,5 1,6 3,6 4,5 4,4 0,0 4,0", "4": "3,0 3,6 0,2 4,2", " ": ""
};
function Neon_textWidth(word) { let w = 0; for (const ch of word) w += ch == " " ? 3 : 5.6; return w - 1.6; }

const World = {
    build() {
        const t0 = Date.now();
        const rnd = rng(20261210);
        const city = new MeshBuilder(), nature = new MeshBuilder();
        this.colliders = [];
        this.tiers = [];                // the boxes of the buildings, for details.js
        this.blades = [];               // the blade signs: { x, z, y0, y1 }
        this.signs = [];                // { p: [x, y, z] in front of it, col: [r, g, b], power }: the light they give
        this.srnd = rng(1985);          // the signs have their own numbers: they don't change the city
        const P = CITY.PITCH, inset = CITY.ROAD + CITY.SIDEWALK;

        // The lots between the roads
        for (let i = -CITY.COLS; i < CITY.COLS; i++) {
            for (let j = 0; j < CITY.ROWS; j++) {
                const x0 = i * P + inset, x1 = (i + 1) * P - inset;
                const z1 = -j * P - inset, z0 = -(j + 1) * P + inset;
                const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
                // Downtown is tall, the sea front is made of hotels
                const down = Math.exp(-((cx * cx) / (260 * 260) + ((cz + 270) * (cz + 270)) / (170 * 170)));
                const front = j == 0;
                if (!front && rnd() < 0.12) { this.park(nature, rnd, x0, z0, x1, z1); continue; }
                const split = front ? (rnd() < 0.5 ? 2 : 3) : (down > 0.5 ? (rnd() < 0.6 ? 1 : 2) : 2 + Math.floor(rnd() * 3));
                const parts = this.splitLot(x0, z0, x1, z1, split, rnd);
                for (const [a0, b0, a1, b1] of parts) {
                    let h;
                    if (front) h = 14 + rnd() * 30;
                    else h = 10 + rnd() * 20 + down * (40 + rnd() * 150);
                    this.building(city, rnd, a0, b0, a1, b1, h, down > 0.35 && h > 50, front);
                }
            }
        }
        // The beach: palms along the boulevard and lifeguard towers
        for (let x = -CITY.COLS * P - 60; x <= CITY.COLS * P + 60; x += 17) {
            if (Math.abs(x - Math.round(x / P) * P) < CITY.ROAD + 4) continue;
            this.palm(nature, rnd, x + rnd() * 3, 12 + rnd() * 4);
            if (rnd() < 0.5) this.palm(nature, rnd, x + 6 + rnd() * 4, -8.5 - rnd() * 0.5);
        }
        for (let x = -CITY.COLS * P; x <= CITY.COLS * P; x += 120) this.lifeguard(nature, rnd, x + 40, 30);
        // Palms along two avenues
        for (const ax of [-P * 2, P * 2]) {
            for (let z = -14; z > -CITY.ROWS * P; z -= 16) {
                if (Math.abs(z - Math.round(z / P) * P) < CITY.ROAD + 4) continue;
                this.palm(nature, rnd, ax - 8.5, z);
                this.palm(nature, rnd, ax + 8.5, z - 8);
            }
        }
        this.streetLights(city);
        this.trafficLights(city);
        this.hills(nature, rnd);
        let letters = 0;
        for (const sg of this.signs) letters += sg.letters;
        this.city = city.array();
        console.log("[city] " + this.signs.length + " neon signs, " + letters + " letters");
        this.nature = nature.array();
        console.log("[city] world: " + (this.city.length / 10) + " + " + (this.nature.length / 10) + " vertices, " +
            this.colliders.length + " buildings, " + (Date.now() - t0) + " ms");
    },

    splitLot(x0, z0, x1, z1, n, rnd) {
        const gap = 3, out = [];
        if (n == 1) return [[x0 + 2, z0 + 2, x1 - 2, z1 - 2]];
        if (n == 2) {
            if (rnd() < 0.5) { const m = x0 + (x1 - x0) * (0.4 + rnd() * 0.2); return [[x0, z0, m - gap / 2, z1], [m + gap / 2, z0, x1, z1]]; }
            const m = z0 + (z1 - z0) * (0.4 + rnd() * 0.2); return [[x0, z0, x1, m - gap / 2], [x0, m + gap / 2, x1, z1]];
        }
        if (n == 3) {
            const a = x0 + (x1 - x0) / 3, b = x0 + 2 * (x1 - x0) / 3;
            return [[x0, z0, a - gap / 2, z1], [a + gap / 2, z0, b - gap / 2, z1], [b + gap / 2, z0, x1, z1]];
        }
        const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        return [[x0, z0, mx - gap / 2, mz - gap / 2], [mx + gap / 2, z0, x1, mz - gap / 2],
            [x0, mz + gap / 2, mx - gap / 2, z1], [mx + gap / 2, mz + gap / 2, x1, z1]];
    },

    building(m, rnd, x0, z0, x1, z1, h, tower, front) {
        const col = hex(tower ? PALETTE.glass[Math.floor(rnd() * PALETTE.glass.length)] : PALETTE.pastel[Math.floor(rnd() * PALETTE.pastel.length)]);
        const seed = Math.floor(rnd() * 62 + 1) / 64;
        const roof = col.map((c) => c * 0.55);
        this.colliders.push([x0, z0, x1, z1, h]);
        // A plinth, then tiers that step back
        const tiers = tower ? 1 + Math.floor(rnd() * 3) : (rnd() < 0.4 ? 2 : 1);
        let y = 0, ax0 = x0, az0 = z0, ax1 = x1, az1 = z1;
        for (let t = 0; t < tiers; t++) {
            const top = t == tiers - 1 ? h : y + h * (0.45 + rnd() * 0.25) / tiers * (tiers - t);
            m.box(ax0, y, az0, ax1, top, az1, col, 1 + seed, roof);
            this.tiers.push({ id: this.colliders.length, x0: ax0, z0: az0, x1: ax1, z1: az1, y0: y, y1: top, seed, col, tower, front, base: t == 0 });
            y = top;
            const s = Math.min(ax1 - ax0, az1 - az0) * (0.12 + rnd() * 0.1);
            ax0 += s; az0 += s; ax1 -= s; az1 -= s;
            if (ax1 - ax0 < 6 || az1 - az0 < 6) break;
        }
        // Roof details, and a neon crown on some towers and hotels
        const n = 1 + Math.floor(rnd() * 3);
        for (let i = 0; i < n; i++) {
            const w = 2 + rnd() * 4, cx = ax0 + rnd() * Math.max(1, ax1 - ax0 - w), cz = az0 + rnd() * Math.max(1, az1 - az0 - w);
            m.box(cx, y, cz, cx + w, y + 1.5 + rnd() * 2, cz + w, [0.45, 0.45, 0.47], 0);
        }
        if ((tower && rnd() < 0.5) || (front && rnd() < 0.6)) {
            const neon = hex(PALETTE.neon[Math.floor(rnd() * PALETTE.neon.length)]).map((c) => c * 1.4);
            const e = 0.35;
            m.box(ax0 - 0.05, y - e - 0.6, az1 - 0.05, ax1 + 0.05, y - 0.6, az1 + 0.05, neon, -1);
            m.box(ax0 - 0.05, y - e - 0.6, az0 - 0.05, ax0 + 0.05, y - 0.6, az1 + 0.05, neon, -1);
            m.box(ax1 - 0.05, y - e - 0.6, az0 - 0.05, ax1 + 0.05, y - 0.6, az1 + 0.05, neon, -1);
        }
        this.buildingSigns(m, x0, z0, x1, z1, h, tiers == 1, front, tower);
    },

    /* ------------------------------------------------------------------------------------------ Neon signs */
    // The sides of a building that face a street: origin (left end, seen from the street), right vector, normal, width
    streetSides(x0, z0, x1, z1) {
        const P = CITY.PITCH, inset = CITY.ROAD + CITY.SIDEWALK;
        const onStreet = (v) => Math.abs(Math.abs(v - Math.round(v / P) * P) - inset) < 2.6;   // split lots are 2 m in
        const out = [];
        if (onStreet(z1)) out.push({ o: [x0, z1], r: [1, 0], n: [0, 1], w: x1 - x0 });
        if (onStreet(z0)) out.push({ o: [x1, z0], r: [-1, 0], n: [0, -1], w: x1 - x0 });
        if (onStreet(x1)) out.push({ o: [x1, z1], r: [0, -1], n: [1, 0], w: z1 - z0 });
        if (onStreet(x0)) out.push({ o: [x0, z0], r: [0, 1], n: [-1, 0], w: z1 - z0 });
        return out;
    },

    buildingSigns(m, x0, z0, x1, z1, h, flatRoof, front, tower) {
        const rnd = this.srnd, neon = () => hex(PALETTE.neon[Math.floor(rnd() * PALETTE.neon.length)]);
        const pick = (list) => list[Math.floor(rnd() * list.length)];
        const style = () => rnd() < 0.15 ? -2 - Math.floor(rnd() * 63 + 1) / 64 : -1;     // some flicker
        for (const sd of this.streetSides(x0, z0, x1, z1)) {
            const at = (u, y, out) => [sd.o[0] + sd.r[0] * u + sd.n[0] * out, y, sd.o[1] + sd.r[1] * u + sd.n[1] * out];
            // Over the shops: a word on a dark board, sometimes framed by a tube of another color
            if (rnd() < 0.65) {
                const word = pick(SIGN_WORDS.shop), H = 0.75 + rnd() * 0.35;
                let sc = H / 6, len = Neon_textWidth(word) * sc;
                if (len > sd.w - 3) { sc *= (sd.w - 3) / len; len = sd.w - 3; }
                const u0 = 1.5 + rnd() * (sd.w - 3 - len), y0 = 3.75;
                const col = neon(), c2 = neon();
                const pad = 0.25, bh = 6 * sc + 2 * pad;
                this.slab(m, at(u0 - pad, y0 - pad, 0), sd.r, sd.n, len + 2 * pad, bh, 0.14, [0.05, 0.05, 0.06]);
                const plane = { o: at(u0, y0, 0.2), r: [sd.r[0], 0, sd.r[1]], n: [sd.n[0], 0, sd.n[1]] };
                const st = style();
                this.text(m, word, plane, sc, sc * 0.32, col.map((c) => c * 1.3), st);
                if (rnd() < 0.5) this.rect(m, { o: at(u0 - pad * 0.6, y0 - pad * 0.6, 0.2), r: plane.r, n: plane.n }, len + 1.2 * pad, 6 * sc + 1.2 * pad, sc * 0.25, c2.map((c) => c * 1.1), st);
                this.signs.push({ p: at(u0 + len / 2, y0 + 3 * sc, 2.5), col, power: len * 6, letters: word.length });
            }
            // A blade sign at a corner: the letters stacked, on both faces of a board that stands out of the wall
            if (rnd() < 0.3 && h > 12) {
                const word = pick(SIGN_WORDS.blade), sc = 0.16, step = 7.4 * sc, bh = word.length * step + 0.5, y0 = 5 + rnd() * 3;
                const u = rnd() < 0.5 ? 1.2 : sd.w - 1.2, col = neon(), st = style();
                const base = at(u, y0, 0.3), d = [sd.n[0], 0, sd.n[1]], side = [sd.r[0], 0, sd.r[1]];
                // The board: from 0.3 to 1.7 m out of the wall, 0.24 thick
                this.slab(m, [base[0] - side[0] * 0.12, y0, base[2] - side[2] * 0.12], [sd.n[0], sd.n[1]], [sd.r[0], sd.r[1]], 1.4, bh, 0.24, [0.06, 0.05, 0.07]);
                for (const k of [-1, 1]) {
                    // Each face: its normal n, its right r = up x n; the letters top to bottom, centered on the board
                    const n = [side[0] * k, 0, side[2] * k], r = [n[2], 0, -n[0]];
                    const c = [base[0] + d[0] * 0.7, 0, base[2] + d[2] * 0.7];
                    for (let i = 0; i < word.length; i++) {
                        const ly = y0 + bh - 0.25 - (i + 1) * step + 0.6 * sc;
                        const lo = [c[0] - r[0] * 2 * sc + n[0] * 0.14, ly, c[2] - r[2] * 2 * sc + n[2] * 0.14];
                        this.text(m, word[i], { o: lo, r, n }, sc, sc * 0.32, col.map((v) => v * 1.3), st);
                    }
                }
                this.signs.push({ p: at(u, y0 + bh / 2, 2.2), col, power: bh * 5, letters: word.length * 2 });
                this.blades.push({ x: base[0], z: base[2], y0, y1: y0 + bh });
            }
        }
        // On the roof of the hotels of the sea front and of some low towers: big letters facing the street
        if (flatRoof && (front || (tower && h < 70)) && rnd() < (front ? 0.7 : 0.35)) {
            const sides = this.streetSides(x0, z0, x1, z1);
            const sd = front ? sides.find((s) => s.n[1] == 1) || sides[0] : sides[0];
            if (sd) {
                const word = pick(front ? SIGN_WORDS.hotel : SIGN_WORDS.roof);
                let sc = (front ? 2.4 : 3.0) / 6, len = Neon_textWidth(word) * sc;
                if (len > sd.w - 2) { sc *= (sd.w - 2) / len; len = sd.w - 2; }
                const u0 = (sd.w - len) / 2, y0 = h + 0.8, col = neon();
                const at = (u, y, out) => [sd.o[0] + sd.r[0] * u + sd.n[0] * out, y, sd.o[1] + sd.r[1] * u + sd.n[1] * out];
                // A frame: two rails and posts behind the letters
                for (const yy of [y0 + 0.5 * sc, y0 + 5 * sc]) this.slab(m, at(u0 - 0.3, yy, -1.2), sd.r, sd.n, len + 0.6, 0.12, 0.12, [0.12, 0.12, 0.13]);
                for (let u = u0; u <= u0 + len + 0.01; u += Math.max(2, len / 6)) this.slab(m, at(u, h, -1.2), sd.r, sd.n, 0.12, y0 + 6 * sc - h, 0.12, [0.12, 0.12, 0.13]);
                this.text(m, word, { o: at(u0, y0, -1.0), r: [sd.r[0], 0, sd.r[1]], n: [sd.n[0], 0, sd.n[1]] }, sc, sc * 0.28, col.map((c) => c * 1.5), style());
                this.signs.push({ p: at(u0 + len / 2, y0 + 3 * sc, 2), col, power: len * 12, letters: word.length });
            }
        }
    },

    // A box from a corner on the wall: along r (2D) for w, up for h, out along n for depth
    slab(m, o, r, n, w, h, depth, col) {
        const R = [r[0], 0, r[1]], N = [n[0], 0, n[1]];
        const P = (u, y, d) => [o[0] + R[0] * u + N[0] * d, o[1] + y, o[2] + R[2] * u + N[2] * d];
        const q = (a, b, c, d) => m.quad(a, b, c, d, col, 0);
        const A = P(0, 0, 0), B = P(w, 0, 0), C = P(w, h, 0), D = P(0, h, 0), E = P(0, 0, depth), F = P(w, 0, depth), G = P(w, h, depth), H = P(0, h, depth);
        q(E, F, G, H); q(B, A, D, C); q(F, B, C, G); q(A, E, H, D); q(H, G, C, D); q(A, B, F, E);
    },

    // A tube from a to b (4 faces), r thick, the faces turned by the normal n of its plane
    tube(m, a, b, r, n, col, st) {
        let d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const l = Math.hypot(d[0], d[1], d[2]) || 1;
        d = d.map((v) => v / l);
        a = a.map((v, i) => v - d[i] * r * 0.5); b = b.map((v, i) => v + d[i] * r * 0.5);
        const u = [d[1] * n[2] - d[2] * n[1], d[2] * n[0] - d[0] * n[2], d[0] * n[1] - d[1] * n[0]];
        const P = (p, su, sn) => [p[0] + (u[0] * su + n[0] * sn) * r, p[1] + (u[1] * su + n[1] * sn) * r, p[2] + (u[2] * su + n[2] * sn) * r];
        const k = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
        for (let i = 0; i < 4; i++) {
            const [s0, t0] = k[i], [s1, t1] = k[(i + 1) % 4];
            m.quad(P(a, s0, t0), P(b, s0, t0), P(b, s1, t1), P(a, s1, t1), col, st);
        }
    },

    // A word in tubes on a plane { o: left bottom, r: right, n: out of the plane }, letters 6 * sc high
    text(m, word, plane, sc, r, col, st) {
        let x = 0;
        for (const ch of word) {
            for (const line of (NEON_FONT[ch] || "").split("|")) {
                if (!line) continue;
                const pts = line.trim().split(" ").map((p) => p.split(",").map(Number));
                for (let i = 0; i + 1 < pts.length; i++) {
                    const P = ([px, py]) => [plane.o[0] + plane.r[0] * (x + px) * sc, plane.o[1] + py * sc, plane.o[2] + plane.r[2] * (x + px) * sc];
                    this.tube(m, P(pts[i]), P(pts[i + 1]), r, plane.n, col, st);
                }
            }
            x += ch == " " ? 3 : 5.6;
        }
    },

    // A rectangle of tube on a plane
    rect(m, plane, w, h, r, col, st) {
        if (!col) return;
        const P = (u, v) => [plane.o[0] + plane.r[0] * u, plane.o[1] + v, plane.o[2] + plane.r[2] * u];
        const c = [P(0, 0), P(w, 0), P(w, h), P(0, h)];
        for (let i = 0; i < 4; i++) this.tube(m, c[i], c[(i + 1) % 4], r, plane.n, col, st);
    },

    park(m, rnd, x0, z0, x1, z1) {
        for (let k = 0; k < 10; k++) this.palm(m, rnd, x0 + 4 + rnd() * (x1 - x0 - 8), z0 + 4 + rnd() * (z1 - z0 - 8));
        // A low pavilion
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        m.box(cx - 6, 0, cz - 4, cx + 6, 3.5, cz + 4, hex("#f3efe6"), 0, hex("#c86b4a"));
    },

    palm(m, rnd, x, z) {
        const h = 7 + rnd() * 5, lean = (rnd() - 0.5) * 0.25 + (z > 0 ? 0.18 : 0), dir = rnd() * Math.PI * 2;
        const trunk = [0.55, 0.42, 0.3], seg = 6, sides = 6;
        const ring = (k) => {
            const t = k / seg, r = 0.32 - 0.12 * t, off = lean * h * t * t;
            return { c: [x + Math.cos(dir) * off * 0.3, h * t, z + off], r };
        };
        for (let k = 0; k < seg; k++) {
            const a = ring(k), b = ring(k + 1);
            for (let s = 0; s < sides; s++) {
                const u0 = s / sides * Math.PI * 2, u1 = (s + 1) / sides * Math.PI * 2;
                const p = (rg, u) => [rg.c[0] + Math.cos(u) * rg.r, rg.c[1], rg.c[2] + Math.sin(u) * rg.r];
                m.quad(p(a, u0), p(a, u1), p(b, u1), p(b, u0), trunk.map((c) => c * (0.8 + 0.2 * (k % 2))), 0);
            }
        }
        const top = ring(seg).c;
        const fronds = 7 + Math.floor(rnd() * 3), green = [0.16 + rnd() * 0.06, 0.42 + rnd() * 0.1, 0.12];
        for (let f = 0; f < fronds; f++) {
            const a = f / fronds * Math.PI * 2 + rnd() * 0.3, len = 3.2 + rnd() * 1.2;
            const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
            let prev = null;
            for (let k = 0; k <= 5; k++) {
                const t = k / 5, w = Math.sin(t * Math.PI) * 0.55 + 0.05;
                const c = [top[0] + dx * len * t, top[1] + 0.6 * Math.sin(t * 2.2) - 2.2 * t * t, top[2] + dz * len * t];
                const l = [c[0] + px * w, c[1] - w * 0.3, c[2] + pz * w], r = [c[0] - px * w, c[1] - w * 0.3, c[2] - pz * w];
                if (prev) {
                    m.quad(prev.l, l, c, prev.c, green, 0); m.quad(prev.c, c, r, prev.r, green, 0);
                    m.quad(prev.c, c, l, prev.l, green, 0); m.quad(prev.r, r, c, prev.c, green, 0);
                }
                prev = { l, c, r };
            }
        }
    },

    lifeguard(m, rnd, x, z) {
        const y = CITY.groundY(z), col = hex(PALETTE.neon[Math.floor(rnd() * PALETTE.neon.length)]).map((c) => 0.4 + c * 0.5);
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.box(x + dx * 1.2 - 0.1, y - 1, z + dz * 1.2 - 0.1, x + dx * 1.2 + 0.1, y + 2.4, z + dz * 1.2 + 0.1, [0.9, 0.9, 0.9], 0);
        m.box(x - 1.5, y + 2.4, z - 1.5, x + 1.5, y + 4.6, z + 1.5, col, 0, [0.95, 0.95, 0.95]);
    },

    // Poles every 30 m on both sides of the roads, where the ground shader puts the pools of light
    // A pole with an arm over the road for each road that arrives at a crossing with signals. The lamps are
    // emissive with a code (style -10 - code: 3 * east-west + red 0 / yellow 1 / green 2) that the shader turns on
    // and off with Signals (the same timing as the traffic)
    trafficLights(m) {
        const R = CITY.ROAD, dark = [0.05, 0.05, 0.055], pole = [0.2, 0.21, 0.22];
        const colors = [[1.0, 0.02, 0.01], [1.0, 0.45, 0.0], [0.05, 1.0, 0.4]].map((c) => c.map((v) => v * 0.9));
        for (let i = -CITY.COLS; i <= CITY.COLS; i++) for (let j = 0; j <= CITY.ROWS; j++) {
            if (!Signals.has(i, j)) continue;
            const n = CITY.node(i, j);
            for (const din of Lanes.dirs) {
                if (!CITY.validNode(i - din[0], j - din[1])) continue;
                const w = Lanes.world(din), r = Lanes.right(din), ew = din[0] != 0 ? 1 : 0;
                const at = (back, side, y) => [n[0] - w[0] * back + r[0] * side, y, n[1] - w[1] * back + r[1] * side];
                const base = at(R + 2.2, R + 1.0, 0);
                m.box(base[0] - 0.1, 0, base[2] - 0.1, base[0] + 0.1, 6.0, base[2] + 0.1, pole, 0);
                // The arm, over the lanes, then the head above the middle of the two lanes
                const a0 = at(R + 2.2, R + 1.0, 5.75), a1 = at(R + 2.2, 1.0, 5.75);
                m.box(Math.min(a0[0], a1[0]) - 0.07, 5.68, Math.min(a0[2], a1[2]) - 0.07, Math.max(a0[0], a1[0]) + 0.07, 5.82, Math.max(a0[2], a1[2]) + 0.07, pole, 0);
                const h = at(R + 2.2, 3.5, 0);
                const hw = 0.22, hd = 0.17;
                const ex = Math.abs(w[0]) > 0 ? hd : hw, ez = Math.abs(w[0]) > 0 ? hw : hd;
                m.box(h[0] - ex, 4.45, h[2] - ez, h[0] + ex, 5.68, h[2] + ez, dark, 0);
                // The lamps face the cars that come (toward -w)
                const f = [-w[0] * (hd + 0.01), -w[1] * (hd + 0.01)], s = [r[0], r[1]], q = 0.13;
                for (let c = 0; c < 3; c++) {
                    const y = 5.42 - c * 0.38;
                    const P = (u, v) => [h[0] + f[0] + s[0] * u, y + v, h[2] + f[1] + s[1] * u];
                    m.quad(P(q, -q), P(-q, -q), P(-q, q), P(q, q), colors[c], -10 - (3 * ew + c));
                    m.quad(P(-q, -q), P(q, -q), P(q, q), P(-q, q), colors[c], -10 - (3 * ew + c));
                }
            }
        }
    },

    streetLights(m) {
        const P = CITY.PITCH, R = CITY.ROAD, off = R + 1, pole = [0.22, 0.23, 0.25], lamp = [2.2, 1.5, 0.8];
        const near = (v) => Math.abs(v - Math.round(v / P) * P) < R + CITY.SIDEWALK + 1;
        const put = (x, z, ax, az) => {
            m.box(x - 0.09, 0, z - 0.09, x + 0.09, 6.2, z + 0.09, pole, 0);
            const ex = x + ax * 1.6, ez = z + az * 1.6;
            m.box(Math.min(x, ex) - 0.06, 6.1, Math.min(z, ez) - 0.06, Math.max(x, ex) + 0.06, 6.25, Math.max(z, ez) + 0.06, pole, 0);
            m.box(ex - 0.3, 5.95, ez - 0.3, ex + 0.3, 6.1, ez + 0.3, lamp, -1);
        };
        for (let i = -CITY.COLS; i <= CITY.COLS; i++) {
            for (let z = -30; z > -CITY.ROWS * P; z -= 30) {
                if (near(z)) continue;
                put(i * P - off, z, 1, 0); put(i * P + off, z, -1, 0);
            }
        }
        for (let j = 0; j <= CITY.ROWS; j++) {
            for (let x = -CITY.COLS * P; x <= CITY.COLS * P; x += 30) {
                if (near(x)) continue;
                put(x, -j * P - off, 0, 1); put(x, -j * P + off, 0, -1);
            }
        }
    },

    // Hills behind the city, for the skyline
    hills(m, rnd) {
        const z0 = -1100, z1 = -1500, n = 90, x0 = -3200, x1 = 3200;
        let prev = null;
        for (let k = 0; k <= n; k++) {
            const x = x0 + (x1 - x0) * k / n;
            const h = 60 + 90 * Math.abs(Math.sin(k * 0.37)) + 70 * rnd() + 120 * Math.max(0, Math.sin(k * 0.11));
            const front = [x, -5, z0], peak = [x, h, (z0 + z1) / 2 + (rnd() - 0.5) * 80];
            if (prev) m.quad(prev.front, front, peak, prev.peak, [0.16, 0.22, 0.2], 0);
            prev = { front, peak };
        }
    },

    // Is the point (x, z) inside a building (with a margin)? Returns the box or null
    hit(x, z, margin) {
        for (const b of this.colliders) {
            if (x > b[0] - margin && x < b[2] + margin && z > b[1] - margin && z < b[3] + margin) return b;
        }
        return null;
    }
};

/* Routes along the lanes: from a node of the grid to a neighbor, turning at each node. Right hand traffic. */
const Lanes = {
    dirs: [[1, 0], [-1, 0], [0, 1], [0, -1]],   // in grid steps (i, j); j grows to the north (-z)
    world(d) { return [d[0], -d[1]]; },          // grid direction to world (x, z)
    right(d) { const w = this.world(d); return [-w[1], w[0]]; },
    // The next direction at node (i, j) coming with |d|: straight mostly, never back
    choose(i, j, d, rnd, bias) {
        const options = [];
        for (const o of this.dirs) {
            if (o[0] == -d[0] && o[1] == -d[1]) continue;
            if (!CITY.validNode(i + o[0], j + o[1])) continue;
            const straight = o[0] == d[0] && o[1] == d[1];
            let w = straight ? 2 : 1;
            if (bias && j == 0 && straight) w = 5;       // stay on the sea front
            if (bias && j > 2 && o[1] < 0) w += 1.5;      // come back to the sea
            options.push([o, w]);
        }
        let total = options.reduce((s, o) => s + o[1], 0), r = rnd() * total;
        for (const [o, w] of options) { r -= w; if (r <= 0) return o; }
        return options[0][0];
    },
    // Points (every ~1 m) from the middle of the road before node (i, j) to the middle of the next one, in |lane|
    segment(i, j, din, dout, lane) {
        const pts = [], P = CITY.PITCH;
        const n = CITY.node(i, j), wi = this.world(din), wo = this.world(dout), ri = this.right(din), ro = this.right(dout);
        const entry = [n[0] - wi[0] * 12 + ri[0] * lane, n[1] - wi[1] * 12 + ri[1] * lane];
        const exit = [n[0] + wo[0] * 12 + ro[0] * lane, n[1] + wo[1] * 12 + ro[1] * lane];
        const start = [n[0] - wi[0] * (P / 2) + ri[0] * lane, n[1] - wi[1] * (P / 2) + ri[1] * lane];
        const line = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.round(l)); for (let s = 0; s < k; s++) pts.push([a[0] + (b[0] - a[0]) * s / k, a[1] + (b[1] - a[1]) * s / k]); };
        line(start, entry);
        const entryIndex = pts.length;
        const straight = din[0] == dout[0] && din[1] == dout[1];
        const c = straight ? [(entry[0] + exit[0]) / 2, (entry[1] + exit[1]) / 2]
            : [n[0] + ri[0] * lane + ro[0] * lane, n[1] + ri[1] * lane + ro[1] * lane];
        const steps = 24;
        for (let s = 0; s < steps; s++) {
            const t = s / steps, u = 1 - t;
            pts.push([u * u * entry[0] + 2 * u * t * c[0] + t * t * exit[0], u * u * entry[1] + 2 * u * t * c[1] + t * t * exit[1]]);
        }
        const end = [n[0] + wo[0] * (P / 2) + ro[0] * lane, n[1] + wo[1] * (P / 2) + ro[1] * lane];
        line(exit, end);
        return { pts, turn: !straight, node: n, entryIndex };
    }
};

/* A route that grows as it is followed */
class Route {
    constructor(i, j, d, lane, seed, bias) {
        this.i = i; this.j = j; this.d = d; this.lane = lane; this.rnd = rng(seed); this.bias = bias;
        this.pts = []; this.turns = []; this.stops = [];   // stops: { k, i, j, ew }: where to wait for the signal
        // Start in the middle of the road that arrives at (i, j)
        while (this.pts.length < 300) this.extend();
    }
    extend() {
        const dout = Lanes.choose(this.i, this.j, this.d, this.rnd, this.bias);
        const seg = Lanes.segment(this.i, this.j, this.d, dout, this.lane);
        if (seg.turn) this.turns.push(this.pts.length + seg.pts.length / 2);
        if (Signals.has(this.i, this.j)) this.stops.push({ k: this.pts.length + seg.entryIndex - 4, i: this.i, j: this.j, ew: this.d[0] != 0 });
        for (const p of seg.pts) this.pts.push(p);
        this.i += dout[0]; this.j += dout[1]; this.d = dout;
    }
    // Drops what is behind index |k| (keeps a few points)
    trim(k) {
        if (k < 200) return k;
        const cut = k - 20;
        this.pts.splice(0, cut);
        this.turns = this.turns.map((t) => t - cut).filter((t) => t > -50);
        for (const s of this.stops) s.k -= cut;
        this.stops = this.stops.filter((s) => s.k > -50);
        return k - cut;
    }
}
