/*
 * A small 3D rigid body solver: boxes and spheres over a ground plane, sequential impulses with warm starting,
 * Coulomb friction (two tangents), sleeping.
 *   - box against box: the corners of each box inside the other one (the face of the other box nearest to the corner
 *     gives the normal), after a separating axis test on the line between the centers. A face lying on a face gives 4
 *     contacts, which is what stacking needs; two edges crossing each other are missed
 *   - sphere against box and sphere against sphere: closest points
 *   - a box or a sphere on the ground: the lowest corners, the lowest point
 * Units are meters, kilograms (density 1000 -> a 1 m crate is 1000 kg), seconds, y up.
 *
 * Everything is in typed arrays and no object is allocated in a step. A body is a record of ST doubles in World3.B (index
 * 0 is the ground), a contact a record of CS doubles in World3.C plus 4 ints in World3.CI. Body3 is only a handle to
 * read and write the fields. The broadphase is a hash of cells in typed lists (a persistent one for the sleeping
 * bodies), the warm starting a hash table of the keys of the contacts.
 */
"use strict";

(() => {

// The fields of a body
const ST = 48;
const X = 0, Y = 1, Z = 2, QX = 3, QY = 4, QZ = 5, QW = 6, VX = 7, VY = 8, VZ = 9, WX = 10, WY = 11, WZ = 12;
const R0 = 13, IW0 = 22, IM = 31, HX = 32, HY = 33, HZ = 34, RAD = 35, TYPE = 36, FR = 37, REST = 38, SLP = 39, COOL = 40, ASL = 41;
const IIX = 42, IIY = 43, IIZ = 44;
// The fields of a contact
const CS = 32;
const NX = 3, NY = 4, NZ = 5, DEP = 6, R1 = 7, R2 = 10, T1 = 13, T2 = 16, KN = 19, KT1 = 20, KT2 = 21, MU = 22, BIAS = 23, JN = 24, JT1 = 25, JT2 = 26, IMA = 27, IMB = 28;
const GRID = 1 << 15, TABLE = 1 << 17, CELL = 1.8, BIG = 1.2;

const cellHash = (cx, cy, cz) => (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & (GRID - 1);
const cellKey = (cx, cy, cz) => ((cx + 512) << 20) | ((cy + 512) << 10) | (cz + 512);

// The inverse inertia in the world, R diag(ii) R^T, after the orientation of a body changed
function updateRot(B, o) {
    const x = B[o + QX], y = B[o + QY], z = B[o + QZ], w = B[o + QW], R = o + R0;
    const r0 = 1 - 2 * (y * y + z * z), r1 = 2 * (x * y - z * w), r2 = 2 * (x * z + y * w);
    const r3 = 2 * (x * y + z * w), r4 = 1 - 2 * (x * x + z * z), r5 = 2 * (y * z - x * w);
    const r6 = 2 * (x * z - y * w), r7 = 2 * (y * z + x * w), r8 = 1 - 2 * (x * x + y * y);
    B[R] = r0; B[R + 1] = r1; B[R + 2] = r2; B[R + 3] = r3; B[R + 4] = r4; B[R + 5] = r5; B[R + 6] = r6; B[R + 7] = r7; B[R + 8] = r8;
    const a = B[o + IIX], b = B[o + IIY], c = B[o + IIZ], I = o + IW0;
    B[I] = r0 * r0 * a + r1 * r1 * b + r2 * r2 * c;
    B[I + 1] = r0 * r3 * a + r1 * r4 * b + r2 * r5 * c;
    B[I + 2] = r0 * r6 * a + r1 * r7 * b + r2 * r8 * c;
    B[I + 3] = B[I + 1];
    B[I + 4] = r3 * r3 * a + r4 * r4 * b + r5 * r5 * c;
    B[I + 5] = r3 * r6 * a + r4 * r7 * b + r5 * r8 * c;
    B[I + 6] = B[I + 2]; B[I + 7] = B[I + 5];
    B[I + 8] = r6 * r6 * a + r7 * r7 * b + r8 * r8 * c;
}
// (r x n)^T IW (r x n)
function angEff(B, o, rx, ry, rz, x, y, z) {
    const cx = ry * z - rz * y, cy = rz * x - rx * z, cz = rx * y - ry * x, I = o + IW0;
    return cx * (B[I] * cx + B[I + 1] * cy + B[I + 2] * cz) + cy * (B[I + 3] * cx + B[I + 4] * cy + B[I + 5] * cz) + cz * (B[I + 6] * cx + B[I + 7] * cy + B[I + 8] * cz);
}
// The relative velocity of the contact points (b minus a) along (x, y, z)
function relVel(B, oa, ob, r1x, r1y, r1z, r2x, r2y, r2z, x, y, z) {
    const v2x = B[ob + VX] + B[ob + WY] * r2z - B[ob + WZ] * r2y, v2y = B[ob + VY] + B[ob + WZ] * r2x - B[ob + WX] * r2z, v2z = B[ob + VZ] + B[ob + WX] * r2y - B[ob + WY] * r2x;
    const v1x = B[oa + VX] + B[oa + WY] * r1z - B[oa + WZ] * r1y, v1y = B[oa + VY] + B[oa + WZ] * r1x - B[oa + WX] * r1z, v1z = B[oa + VZ] + B[oa + WX] * r1y - B[oa + WY] * r1x;
    return (v2x - v1x) * x + (v2y - v1y) * y + (v2z - v1z) * z;
}
// Applies the impulse j to b and -j to a (a static body has a null inverse mass)
function applyImpulse(B, oa, ob, ima, imb, r1x, r1y, r1z, r2x, r2y, r2z, jx, jy, jz) {
    if (ima) {
        B[oa + VX] -= jx * ima; B[oa + VY] -= jy * ima; B[oa + VZ] -= jz * ima;
        const tx = r1y * jz - r1z * jy, ty = r1z * jx - r1x * jz, tz = r1x * jy - r1y * jx, I = oa + IW0;
        B[oa + WX] -= B[I] * tx + B[I + 1] * ty + B[I + 2] * tz; B[oa + WY] -= B[I + 3] * tx + B[I + 4] * ty + B[I + 5] * tz; B[oa + WZ] -= B[I + 6] * tx + B[I + 7] * ty + B[I + 8] * tz;
    }
    if (imb) {
        B[ob + VX] += jx * imb; B[ob + VY] += jy * imb; B[ob + VZ] += jz * imb;
        const tx = r2y * jz - r2z * jy, ty = r2z * jx - r2x * jz, tz = r2x * jy - r2y * jx, I = ob + IW0;
        B[ob + WX] += B[I] * tx + B[I + 1] * ty + B[I + 2] * tz; B[ob + WY] += B[I + 3] * tx + B[I + 4] * ty + B[I + 5] * tz; B[ob + WZ] += B[I + 6] * tx + B[I + 7] * ty + B[I + 8] * tz;
    }
}

// A handle on a body of the world
class Body3 {
    constructor(w, i) { this.w = w; this.i = i; this.isBall = false; this.isGround = false; }
    get color() { const c = this.w.col, o = 3 * this.i; return [c[o], c[o + 1], c[o + 2]]; }
    set color(v) { const c = this.w.col, o = 3 * this.i; c[o] = v[0]; c[o + 1] = v[1]; c[o + 2] = v[2]; }
    get asleep() { return this.w.B[this.i * ST + ASL] != 0; }
    set asleep(v) { this.w.B[this.i * ST + ASL] = v ? 1 : 0; this.w.version++; }
    get type() { return this.w.B[this.i * ST + TYPE]; }
    updateR() { updateRot(this.w.B, this.i * ST); }
    setAngle(ax, ay, az, angle) {
        const B = this.w.B, o = this.i * ST, l = Math.hypot(ax, ay, az) || 1, s = Math.sin(angle / 2) / l;
        B[o + QX] = ax * s; B[o + QY] = ay * s; B[o + QZ] = az * s; B[o + QW] = Math.cos(angle / 2);
        updateRot(B, o);
    }
}
for (const [name, f] of [["x", X], ["y", Y], ["z", Z], ["vx", VX], ["vy", VY], ["vz", VZ], ["wx", WX], ["wy", WY], ["wz", WZ], ["hx", HX], ["hy", HY], ["hz", HZ], ["radius", RAD], ["friction", FR], ["restitution", REST], ["sleepT", SLP], ["cool", COOL], ["qx", QX], ["qy", QY], ["qz", QZ], ["qw", QW]]) {
    Object.defineProperty(Body3.prototype, name, { get() { return this.w.B[this.i * ST + f]; }, set(v) { this.w.B[this.i * ST + f] = v; } });
}

class World3 {
    constructor() {
        this.cap = 4096;
        this.B = new Float64Array(ST * this.cap);
        this.col = new Float32Array(3 * this.cap);
        this.handles = [];
        this.n = 1;                // the ground is the body 0
        this.free = [];
        this.version = 1; this.sleepBuilt = 0;
        this.gravity = 9.81;
        this.iterations = 10;
        this.margin = 0.02;
        this.awake = 0;
        this.onImpact = null;      // (a, b, x, y, z, approach speed) with the handles of the two bodies
        this.ccap = 0; this.nc = 0;
        this.growContacts(24576);
        this.jPrev = new Float64Array(3 * this.ccap);
        this.tKey = new Int32Array(TABLE).fill(-1); this.tVal = new Int32Array(TABLE);
        this.aHead = new Int32Array(GRID); this.sHead = new Int32Array(GRID).fill(-1);
        this.aNext = new Int32Array(this.cap); this.sNext = new Int32Array(this.cap);
        this.aCell = new Int32Array(this.cap); this.sCell = new Int32Array(this.cap);
        this.bigs = new Int32Array(256); this.nBigs = 0;
        this.P = { phase: 8, i: 0, it: 0, iters: 0, dt: 1 / 60 };
        this.nBox = 0; this.nBall = 0;
        const g = new Body3(this, 0); g.isGround = true; this.handles.push(g);
        const B = this.B; B[QW] = 1; B[TYPE] = 2; B[FR] = 0.6;
        updateRot(B, 0);
    }
    growContacts(n) {
        const old = this.ccap;
        this.ccap = n || old * 2;
        const C = new Float64Array(CS * this.ccap), CI = new Int32Array(4 * this.ccap);
        if (old) { C.set(this.C); CI.set(this.CI); }
        this.C = C; this.CI = CI;
    }
    growBodies() {
        const cap = this.cap * 2, B = new Float64Array(ST * cap); B.set(this.B); this.B = B;
        const col = new Float32Array(3 * cap); col.set(this.col); this.col = col;
        this.aNext = new Int32Array(cap); this.sNext = new Int32Array(cap); this.aCell = new Int32Array(cap); this.sCell = new Int32Array(cap);
        this.cap = cap;
    }
    alloc(type, hx, hy, hz, density) {
        let i;
        if (type == 1 && this.free.length) i = this.free.pop();
        else { if (this.n >= this.cap) this.growBodies(); i = this.n++; }
        const B = this.B, o = i * ST;
        B.fill(0, o, o + ST);
        B[o + QW] = 1; B[o + TYPE] = type; B[o + HX] = hx; B[o + HY] = hy; B[o + HZ] = hz;
        const m = density * (type == 1 ? 4 / 3 * Math.PI * hx * hx * hx : 8 * hx * hy * hz);
        B[o + IM] = m ? 1 / m : 0;
        if (type == 1) { const k = 1 / (0.4 * m * hx * hx); B[o + IIX] = B[o + IIY] = B[o + IIZ] = k; }
        else { B[o + IIX] = 3 / (m * (hy * hy + hz * hz)); B[o + IIY] = 3 / (m * (hx * hx + hz * hz)); B[o + IIZ] = 3 / (m * (hx * hx + hy * hy)); }
        B[o + RAD] = type == 1 ? hx : Math.sqrt(hx * hx + hy * hy + hz * hz);
        B[o + FR] = 0.6;
        updateRot(B, o);
        this.col[3 * i] = this.col[3 * i + 1] = this.col[3 * i + 2] = 1;
        let h = this.handles[i];
        if (!h) this.handles[i] = h = new Body3(this, i); else h.isBall = false;
        this.version++;
        return h;
    }
    addBox(hx, hy, hz, density) { return this.alloc(0, hx, hy, hz, density || 1000); }
    addSphere(r, density) { return this.alloc(1, r, r, r, density || 1000); }
    remove(h) { this.B[h.i * ST + ASL] = 2; this.B[h.i * ST + Y] = -1000; this.free.push(h.i); this.version++; }
    wake(i) { const B = this.B; B[i * ST + ASL] = 0; B[i * ST + SLP] = 0; this.version++; }

    // The instances of the boxes and of the balls for the renderer: position 3, rotation 4, half sizes 3, color 3
    fillInstances(box, ball) {
        const B = this.B, col = this.col, n = this.n;
        let nb = 0, ns = 0;
        const maxBox = Math.floor(box.length / 13), maxBall = Math.floor(ball.length / 13);
        for (let i = 1; i < n; i++) {
            const o = i * ST;
            if (B[o + ASL] == 2) continue;
            let arr, k;
            if (B[o + TYPE] == 0) { if (nb >= maxBox) continue; arr = box; k = 13 * nb++; }
            else { if (ns >= maxBall) continue; arr = ball; k = 13 * ns++; }
            arr[k] = B[o]; arr[k + 1] = B[o + 1]; arr[k + 2] = B[o + 2];
            arr[k + 3] = B[o + QX]; arr[k + 4] = B[o + QY]; arr[k + 5] = B[o + QZ]; arr[k + 6] = B[o + QW];
            arr[k + 7] = B[o + HX]; arr[k + 8] = B[o + HY]; arr[k + 9] = B[o + HZ];
            arr[k + 10] = col[3 * i]; arr[k + 11] = col[3 * i + 1]; arr[k + 12] = col[3 * i + 2];
        }
        this.nBox = nb; this.nBall = ns;
    }

    /* ------------------------------------------------------------------ contacts */
    add(b1, b2, px, py, pz, nx, ny, nz, depth, feature) {
        const n = this.nc;
        if (n >= this.ccap) this.growContacts();
        const C = this.C, o = n * CS, CI = this.CI;
        C[o] = px; C[o + 1] = py; C[o + 2] = pz; C[o + 3] = nx; C[o + 4] = ny; C[o + 5] = nz; C[o + 6] = depth;
        CI[4 * n] = b1; CI[4 * n + 1] = b2; CI[4 * n + 2] = (b1 * 4096 + b2) * 32 + feature;
        this.nc = n + 1;
    }
    // The corners of the box ia inside the box ib (the normal points out of ib, so the contact is (ib, ia))
    // (ux, uy, uz) points from ia to ib: only the corners on that side of ia can be inside ib
    cornersInside(ia, ib, ux, uy, uz) {
        const B = this.B, oa = ia * ST, ob = ib * ST, m = this.margin, Ra = oa + R0, Rb = ob + R0;
        const lux = B[Ra] * ux + B[Ra + 3] * uy + B[Ra + 6] * uz, luy = B[Ra + 1] * ux + B[Ra + 4] * uy + B[Ra + 7] * uz, luz = B[Ra + 2] * ux + B[Ra + 5] * uy + B[Ra + 8] * uz;
        const ahx = B[oa + HX], ahy = B[oa + HY], ahz = B[oa + HZ], bhx = B[ob + HX], bhy = B[ob + HY], bhz = B[ob + HZ];
        const bx = B[ob], by = B[ob + 1], bz = B[ob + 2];
        const b0 = B[Rb], b1 = B[Rb + 1], b2 = B[Rb + 2], b3 = B[Rb + 3], b4 = B[Rb + 4], b5 = B[Rb + 5], b6 = B[Rb + 6], b7 = B[Rb + 7], b8 = B[Rb + 8];
        for (let k = 0; k < 8; k++) {
            const sx = k & 1 ? ahx : -ahx, sy = k & 2 ? ahy : -ahy, sz = k & 4 ? ahz : -ahz;
            if (sx * lux + sy * luy + sz * luz < -1e-6) continue;
            const px = B[oa] + B[Ra] * sx + B[Ra + 1] * sy + B[Ra + 2] * sz, py = B[oa + 1] + B[Ra + 3] * sx + B[Ra + 4] * sy + B[Ra + 5] * sz, pz = B[oa + 2] + B[Ra + 6] * sx + B[Ra + 7] * sy + B[Ra + 8] * sz;
            const dx = px - bx, dy = py - by, dz = pz - bz;
            const lx = b0 * dx + b3 * dy + b6 * dz, ly = b1 * dx + b4 * dy + b7 * dz, lz = b2 * dx + b5 * dy + b8 * dz;
            const ox = bhx - Math.abs(lx), oy = bhy - Math.abs(ly), oz = bhz - Math.abs(lz);
            if (ox < -m || oy < -m || oz < -m) continue;
            let nx, ny, nz, d;
            if (ox <= oy && ox <= oz) { d = ox; const s = lx < 0 ? -1 : 1; nx = b0 * s; ny = b3 * s; nz = b6 * s; }
            else if (oy <= oz) { d = oy; const s = ly < 0 ? -1 : 1; nx = b1 * s; ny = b4 * s; nz = b7 * s; }
            else { d = oz; const s = lz < 0 ? -1 : 1; nx = b2 * s; ny = b5 * s; nz = b8 * s; }
            this.add(ib, ia, px, py, pz, nx, ny, nz, d, k + (ia > ib ? 8 : 0));
        }
    }
    // a < b
    narrow(a, b) {
        const B = this.B, oa = a * ST, ob = b * ST;
        const dx = B[ob] - B[oa], dy = B[ob + 1] - B[oa + 1], dz = B[ob + 2] - B[oa + 2], rr = B[oa + RAD] + B[ob + RAD] + this.margin;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > rr * rr) return;
        const ta = B[oa + TYPE], tb = B[ob + TYPE];
        if (ta == 1 && tb == 1) {
            const d = Math.sqrt(d2) || 1e-6, ra = B[oa + HX], depth = ra + B[ob + HX] - d;
            if (depth < -this.margin) return;
            const nx = dx / d, ny = dy / d, nz = dz / d, h = ra - depth / 2;
            this.add(a, b, B[oa] + nx * h, B[oa + 1] + ny * h, B[oa + 2] + nz * h, nx, ny, nz, depth, 0);
        } else if (ta == 1 || tb == 1) {
            const si = ta == 1 ? a : b, bi = ta == 1 ? b : a, os = si * ST, obx = bi * ST, R = obx + R0;
            const ex = B[os] - B[obx], ey = B[os + 1] - B[obx + 1], ez = B[os + 2] - B[obx + 2];
            const lx = B[R] * ex + B[R + 3] * ey + B[R + 6] * ez, ly = B[R + 1] * ex + B[R + 4] * ey + B[R + 7] * ez, lz = B[R + 2] * ex + B[R + 5] * ey + B[R + 8] * ez;
            const bhx = B[obx + HX], bhy = B[obx + HY], bhz = B[obx + HZ], sr = B[os + HX];
            const cx = Math.max(-bhx, Math.min(bhx, lx)), cy = Math.max(-bhy, Math.min(bhy, ly)), cz = Math.max(-bhz, Math.min(bhz, lz));
            let nx = lx - cx, ny = ly - cy, nz = lz - cz, d = Math.sqrt(nx * nx + ny * ny + nz * nz), depth;
            if (d < 1e-6) {
                const ox = bhx - Math.abs(lx), oy = bhy - Math.abs(ly), oz = bhz - Math.abs(lz);
                nx = ny = nz = 0;
                if (ox <= oy && ox <= oz) nx = lx < 0 ? -1 : 1; else if (oy <= oz) ny = ly < 0 ? -1 : 1; else nz = lz < 0 ? -1 : 1;
                depth = sr + Math.min(ox, oy, oz);
            } else { nx /= d; ny /= d; nz /= d; depth = sr - d; }
            if (depth < -this.margin) return;
            const wx = B[R] * nx + B[R + 1] * ny + B[R + 2] * nz, wy = B[R + 3] * nx + B[R + 4] * ny + B[R + 5] * nz, wz = B[R + 6] * nx + B[R + 7] * ny + B[R + 8] * nz;
            const px = B[obx] + B[R] * cx + B[R + 1] * cy + B[R + 2] * cz, py = B[obx + 1] + B[R + 3] * cx + B[R + 4] * cy + B[R + 5] * cz, pz = B[obx + 2] + B[R + 6] * cx + B[R + 7] * cy + B[R + 8] * cz;
            this.add(bi, si, px, py, pz, wx, wy, wz, depth, 1);
        } else {
            // Separated along the axis between the centers: no contact
            const d = Math.sqrt(d2) || 1e-6, ux = dx / d, uy = dy / d, uz = dz / d, Ra = oa + R0, Rb = ob + R0;
            const ea = B[oa + HX] * Math.abs(B[Ra] * ux + B[Ra + 3] * uy + B[Ra + 6] * uz) + B[oa + HY] * Math.abs(B[Ra + 1] * ux + B[Ra + 4] * uy + B[Ra + 7] * uz) + B[oa + HZ] * Math.abs(B[Ra + 2] * ux + B[Ra + 5] * uy + B[Ra + 8] * uz);
            const eb = B[ob + HX] * Math.abs(B[Rb] * ux + B[Rb + 3] * uy + B[Rb + 6] * uz) + B[ob + HY] * Math.abs(B[Rb + 1] * ux + B[Rb + 4] * uy + B[Rb + 7] * uz) + B[ob + HZ] * Math.abs(B[Rb + 2] * ux + B[Rb + 5] * uy + B[Rb + 8] * uz);
            if (d > ea + eb + this.margin) return;
            // A face lying on a face is found by the corners of either box: when four are in, the other box adds nothing
            const n0 = this.nc;
            this.cornersInside(a, b, ux, uy, uz);
            if (this.nc - n0 < 4) this.cornersInside(b, a, -ux, -uy, -uz);
        }
    }
    groundContacts(i) {
        const B = this.B, o = i * ST, m = this.margin;
        if (B[o + TYPE] == 1) {
            const d = B[o + HX] - B[o + 1];
            if (d > -m) this.add(0, i, B[o], 0, B[o + 2], 0, 1, 0, d, 0);
            return;
        }
        if (B[o + 1] - B[o + RAD] > m) return;
        const R = o + R0, hx = B[o + HX], hy = B[o + HY], hz = B[o + HZ];
        for (let k = 0; k < 8; k++) {
            const sx = k & 1 ? hx : -hx, sy = k & 2 ? hy : -hy, sz = k & 4 ? hz : -hz;
            const y = B[o + 1] + B[R + 3] * sx + B[R + 4] * sy + B[R + 5] * sz;
            if (y > m) continue;
            this.add(0, i, B[o] + B[R] * sx + B[R + 1] * sy + B[R + 2] * sz, 0, B[o + 2] + B[R + 6] * sx + B[R + 7] * sy + B[R + 8] * sz, 0, 1, 0, -y, k);
        }
    }

    /* ------------------------------------------------------------------ the step */
    // A step is a state machine so that a caller with a time budget can spread a heavy step over several frames:
    // begin(dt), then advance(n) until it returns true.
    step(dt) { this.begin(dt); while (!this.advance(1e9)); }
    begin(dt) {
        const B = this.B, n = this.n, g = this.gravity * dt, k = 1 - 0.05 * dt, kw = 1 - 0.3 * dt;
        let awake = 0;
        this.nBigs = 0;
        for (let i = 1; i < n; i++) {
            const o = i * ST;
            if (B[o + COOL] > 0) B[o + COOL] -= dt;
            const asl = B[o + ASL];
            if (asl != 0) { if (asl == 1 && B[o + RAD] > BIG && this.nBigs < 256) this.bigs[this.nBigs++] = i; continue; }
            awake++;
            B[o + VY] -= g;
            B[o + VX] *= k; B[o + VY] *= k; B[o + VZ] *= k; B[o + WX] *= kw; B[o + WY] *= kw; B[o + WZ] *= kw;
        }
        this.awake = awake;
        this.nc = 0;
        // The grid of the sleeping bodies is kept until one falls asleep or wakes
        if (this.sleepBuilt !== this.version) {
            this.sHead.fill(-1);
            for (let i = 1; i < n; i++) {
                const o = i * ST;
                if (B[o + ASL] != 1 || B[o + RAD] > BIG) continue;
                const cx = Math.floor(B[o] / CELL), cy = Math.floor(B[o + 1] / CELL), cz = Math.floor(B[o + 2] / CELL), h = cellHash(cx, cy, cz);
                this.sCell[i] = cellKey(cx, cy, cz); this.sNext[i] = this.sHead[h]; this.sHead[h] = i;
            }
            this.sleepBuilt = this.version;
        }
        this.aHead.fill(-1);
        const P = this.P; P.phase = 0; P.i = 1; P.it = 0; P.dt = dt;
    }
    // Does up to |n| units of work (a body or a contact each). True when the step is done.
    advance(n) {
        const P = this.P;
        switch (P.phase) {
        case 0: this.broad(n); break;
        case 1: this.bigPairs(n); break;
        case 2: this.ground(n); break;
        case 3: this.wakePass(n); break;
        case 4: this.setupRange(n); break;
        case 5: {
            const end = Math.min(this.nc, P.i + n);
            this.solve(P.i, end);
            P.i = end;
            if (end >= this.nc) { P.i = 0; if (++P.it >= P.iters) { this.remember(); P.phase = 6; P.i = 1; } }
            break;
        }
        case 6: {
            const end = Math.min(this.n, P.i + n);
            for (let i = P.i; i < end; i++) this.integrate(i, P.dt);
            P.i = end; if (end >= this.n) { P.phase = 7; return true; }
            break;
        }
        default: return true;
        }
        return false;
    }
    // Small bodies: the awake ones are tested against the awake ones already in the grid and against the sleeping ones
    broad(n) {
        const P = this.P, B = this.B, aHead = this.aHead, aNext = this.aNext, aCell = this.aCell, sHead = this.sHead, sNext = this.sNext, sCell = this.sCell;
        const end = Math.min(this.n, P.i + n), C = CELL;
        let i = P.i;
        for (; i < end; i++) {
            const o = i * ST;
            if (B[o + ASL] != 0) continue;
            if (B[o + RAD] > BIG) { if (this.nBigs < 256) this.bigs[this.nBigs++] = i; continue; }
            const x = B[o], y = B[o + 1], z = B[o + 2], ri = B[o + RAD] + this.margin;
            const cx = Math.floor(x / C), cy = Math.floor(y / C), cz = Math.floor(z / C);
            for (let u = cx - 1; u <= cx + 1; u++) for (let v = cy - 1; v <= cy + 1; v++) for (let w = cz - 1; w <= cz + 1; w++) {
                const h = cellHash(u, v, w), key = cellKey(u, v, w);
                for (let j = aHead[h]; j >= 0; j = aNext[j]) {
                    if (aCell[j] !== key) continue;
                    const q = j * ST;
                    { const dx = B[q] - x, dy = B[q + 1] - y, dz = B[q + 2] - z, rr = B[q + RAD] + ri; if (dx * dx + dy * dy + dz * dz < rr * rr) { if (j < i) this.narrow(j, i); else this.narrow(i, j); } }
                }
                for (let j = sHead[h]; j >= 0; j = sNext[j]) {
                    if (sCell[j] !== key) continue;
                    const q = j * ST;
                    { const dx = B[q] - x, dy = B[q + 1] - y, dz = B[q + 2] - z, rr = B[q + RAD] + ri; if (dx * dx + dy * dy + dz * dz < rr * rr) { if (j < i) this.narrow(j, i); else this.narrow(i, j); } }
                }
            }
            const h0 = cellHash(cx, cy, cz);
            aCell[i] = cellKey(cx, cy, cz); aNext[i] = aHead[h0]; aHead[h0] = i;
        }
        P.i = i;
        if (i >= this.n) { P.phase = 1; P.i = 0; }
    }
    // The big bodies (balls) against everything
    bigPairs(n) {
        const P = this.P, B = this.B, nb = this.nBigs, bigs = this.bigs, count = this.n;
        const end = Math.min(nb, P.i + Math.max(1, n >> 8));
        for (let t = P.i; t < end; t++) {
            const b = bigs[t], ob = b * ST, bAsleep = B[ob + ASL] == 1;
            for (let j = 1; j < count; j++) {
                if (j === b) continue;
                const q = j * ST, asl = B[q + ASL];
                if (asl == 2 || (bAsleep && asl == 1)) continue;
                if (B[q + RAD] > BIG && j < b && asl == 0 && !bAsleep) continue;   // two big ones, once
                const dx = B[q] - B[ob], dy = B[q + 1] - B[ob + 1], dz = B[q + 2] - B[ob + 2], rr = B[q + RAD] + B[ob + RAD] + this.margin;
                if (dx * dx + dy * dy + dz * dz > rr * rr) continue;
                if (j < b) this.narrow(j, b); else this.narrow(b, j);
            }
        }
        P.i = end;
        if (end >= nb) { P.phase = 2; P.i = 1; }
    }
    ground(n) {
        const P = this.P, B = this.B, end = Math.min(this.n, P.i + n);
        for (let i = P.i; i < end; i++) if (B[i * ST + ASL] == 0) this.groundContacts(i);
        P.i = end;
        if (end >= this.n) { P.phase = 3; P.i = 0; }
    }
    // A sleeping body that touches an awake one that moves wakes up
    wakePass(n) {
        const P = this.P, B = this.B, CI = this.CI, end = Math.min(this.nc, P.i + n);
        for (let i = P.i; i < end; i++) {
            const a = CI[4 * i], b = CI[4 * i + 1], oa = a * ST, ob = b * ST;
            if (B[oa + ASL] == 1 && a != 0 && B[ob + ASL] == 0 && B[ob + VX] * B[ob + VX] + B[ob + VY] * B[ob + VY] + B[ob + VZ] * B[ob + VZ] + B[ob + WX] * B[ob + WX] * 0.25 > 0.3) this.wake(a);
            else if (B[ob + ASL] == 1 && a != 0 && B[oa + ASL] == 0 && B[oa + VX] * B[oa + VX] + B[oa + VY] * B[oa + VY] + B[oa + VZ] * B[oa + VZ] + B[oa + WX] * B[oa + WX] * 0.25 > 0.3) this.wake(b);
        }
        P.i = end;
        if (end >= this.nc) { P.phase = 4; P.i = 0; P.iters = this.nc > 4000 ? 4 : this.nc > 2000 ? 6 : this.iterations; }
    }
    lookup(key) {
        const tKey = this.tKey, mask = TABLE - 1;
        let h = (Math.imul(key, 0x9E3779B1) >>> 15) & mask;
        while (true) {
            const k = tKey[h];
            if (k === key) return this.tVal[h];
            if (k === -1) return -1;
            h = (h + 1) & mask;
        }
    }
    setupRange(n) {
        const P = this.P, end = Math.min(this.nc, P.i + n);
        for (let i = P.i; i < end; i++) this.setup(i, P.dt);
        P.i = end;
        if (end >= this.nc) { P.phase = 5; P.i = 0; P.it = 0; }
    }
    setup(ci, dt) {
        const B = this.B, C = this.C, CI = this.CI, o = ci * CS;
        const a = CI[4 * ci], b = CI[4 * ci + 1], oa = a * ST, ob = b * ST;
        const ima = a == 0 || B[oa + ASL] != 0 ? 0 : B[oa + IM], imb = B[ob + ASL] != 0 ? 0 : B[ob + IM];
        C[o + IMA] = ima; C[o + IMB] = imb;
        const r1x = C[o] - B[oa], r1y = C[o + 1] - B[oa + 1], r1z = C[o + 2] - B[oa + 2], r2x = C[o] - B[ob], r2y = C[o + 1] - B[ob + 1], r2z = C[o + 2] - B[ob + 2];
        C[o + R1] = r1x; C[o + R1 + 1] = r1y; C[o + R1 + 2] = r1z; C[o + R2] = r2x; C[o + R2 + 1] = r2y; C[o + R2 + 2] = r2z;
        const nx = C[o + NX], ny = C[o + NY], nz = C[o + NZ];
        let tx, ty, tz;
        if (Math.abs(nx) > 0.6) { tx = -nz; ty = 0; tz = nx; } else { tx = 0; ty = nz; tz = -ny; }
        const l = Math.sqrt(tx * tx + ty * ty + tz * tz); tx /= l; ty /= l; tz /= l;
        const ux = ny * tz - nz * ty, uy = nz * tx - nx * tz, uz = nx * ty - ny * tx;
        C[o + T1] = tx; C[o + T1 + 1] = ty; C[o + T1 + 2] = tz; C[o + T2] = ux; C[o + T2 + 1] = uy; C[o + T2 + 2] = uz;
        let kn = ima + imb, k1 = kn, k2 = kn;
        if (ima) { kn += angEff(B, oa, r1x, r1y, r1z, nx, ny, nz); k1 += angEff(B, oa, r1x, r1y, r1z, tx, ty, tz); k2 += angEff(B, oa, r1x, r1y, r1z, ux, uy, uz); }
        if (imb) { kn += angEff(B, ob, r2x, r2y, r2z, nx, ny, nz); k1 += angEff(B, ob, r2x, r2y, r2z, tx, ty, tz); k2 += angEff(B, ob, r2x, r2y, r2z, ux, uy, uz); }
        C[o + KN] = 1 / (kn || 1e-9); C[o + KT1] = 1 / (k1 || 1e-9); C[o + KT2] = 1 / (k2 || 1e-9);
        C[o + MU] = Math.sqrt(B[oa + FR] * B[ob + FR]);
        const rv = relVel(B, oa, ob, r1x, r1y, r1z, r2x, r2y, r2z, nx, ny, nz);
        const e = Math.max(B[oa + REST], B[ob + REST]), depth = C[o + DEP];
        let bias = depth > 0.004 ? 0.18 * (depth - 0.004) / dt : (depth < 0 ? depth / dt : 0);
        if (e > 0 && rv < -1.5) bias = Math.max(bias, -e * rv);
        C[o + BIAS] = bias;
        const p = this.lookup(CI[4 * ci + 2]);
        let jn = 0, jt1 = 0, jt2 = 0;
        if (p >= 0) { const pj = this.jPrev; jn = pj[3 * p] * 0.9; jt1 = pj[3 * p + 1] * 0.9; jt2 = pj[3 * p + 2] * 0.9; }
        C[o + JN] = jn; C[o + JT1] = jt1; C[o + JT2] = jt2;
        if (rv < -1.2 && this.onImpact && p < 0) this.onImpact(this.handles[a], this.handles[b], C[o], C[o + 1], C[o + 2], -rv);
        if (jn || jt1 || jt2) applyImpulse(B, oa, ob, ima, imb, r1x, r1y, r1z, r2x, r2y, r2z, nx * jn + tx * jt1 + ux * jt2, ny * jn + ty * jt1 + uy * jt2, nz * jn + tz * jt1 + uz * jt2);
    }
    solve(i0, i1) {
        const B = this.B, C = this.C, CI = this.CI;
        for (let ci = i0; ci < i1; ci++) {
            const o = ci * CS, oa = CI[4 * ci] * ST, ob = CI[4 * ci + 1] * ST, ima = C[o + IMA], imb = C[o + IMB];
            const r1x = C[o + R1], r1y = C[o + R1 + 1], r1z = C[o + R1 + 2], r2x = C[o + R2], r2y = C[o + R2 + 1], r2z = C[o + R2 + 2];
            const mj = C[o + MU] * C[o + JN];
            // Friction first, bounded by the normal impulse, then the normal
            let tx = C[o + T1], ty = C[o + T1 + 1], tz = C[o + T1 + 2];
            let v = relVel(B, oa, ob, r1x, r1y, r1z, r2x, r2y, r2z, tx, ty, tz);
            let old = C[o + JT1], nw = Math.max(-mj, Math.min(mj, old - v * C[o + KT1])), d = nw - old; C[o + JT1] = nw;
            if (d) applyImpulse(B, oa, ob, ima, imb, r1x, r1y, r1z, r2x, r2y, r2z, tx * d, ty * d, tz * d);
            tx = C[o + T2]; ty = C[o + T2 + 1]; tz = C[o + T2 + 2];
            v = relVel(B, oa, ob, r1x, r1y, r1z, r2x, r2y, r2z, tx, ty, tz);
            old = C[o + JT2]; nw = Math.max(-mj, Math.min(mj, old - v * C[o + KT2])); d = nw - old; C[o + JT2] = nw;
            if (d) applyImpulse(B, oa, ob, ima, imb, r1x, r1y, r1z, r2x, r2y, r2z, tx * d, ty * d, tz * d);
            const nx = C[o + NX], ny = C[o + NY], nz = C[o + NZ];
            v = relVel(B, oa, ob, r1x, r1y, r1z, r2x, r2y, r2z, nx, ny, nz);
            old = C[o + JN]; nw = Math.max(0, old + (C[o + BIAS] - v) * C[o + KN]); d = nw - old; C[o + JN] = nw;
            if (d) applyImpulse(B, oa, ob, ima, imb, r1x, r1y, r1z, r2x, r2y, r2z, nx * d, ny * d, nz * d);
        }
    }
    // The impulses are remembered for the next step, by the key of their contact
    remember() {
        const C = this.C, CI = this.CI, nc = this.nc, tKey = this.tKey, tVal = this.tVal, mask = TABLE - 1;
        if (this.jPrev.length < 3 * nc) this.jPrev = new Float64Array(3 * this.ccap);
        const pj = this.jPrev;
        tKey.fill(-1);
        for (let i = 0; i < nc; i++) {
            pj[3 * i] = C[i * CS + JN]; pj[3 * i + 1] = C[i * CS + JT1]; pj[3 * i + 2] = C[i * CS + JT2];
            const key = CI[4 * i + 2];
            let h = (Math.imul(key, 0x9E3779B1) >>> 15) & mask;
            while (tKey[h] !== -1) h = (h + 1) & mask;
            tKey[h] = key; tVal[h] = i;
        }
    }
    integrate(i, dt) {
        const B = this.B, o = i * ST;
        if (B[o + ASL] != 0) return;
        let vx = B[o + VX], vy = B[o + VY], vz = B[o + VZ], wx = B[o + WX], wy = B[o + WY], wz = B[o + WZ];
        const sp = vx * vx + vy * vy + vz * vz;
        if (sp > 2500) { const k = 50 / Math.sqrt(sp); vx *= k; vy *= k; vz *= k; B[o + VX] = vx; B[o + VY] = vy; B[o + VZ] = vz; }
        B[o] += vx * dt; B[o + 1] += vy * dt; B[o + 2] += vz * dt;
        const w = Math.sqrt(wx * wx + wy * wy + wz * wz);
        if (w > 40) { const k = 40 / w; wx *= k; wy *= k; wz *= k; B[o + WX] = wx; B[o + WY] = wy; B[o + WZ] = wz; }
        const hx = 0.5 * dt * wx, hy = 0.5 * dt * wy, hz = 0.5 * dt * wz;
        const qx = B[o + QX], qy = B[o + QY], qz = B[o + QZ], qw = B[o + QW];
        const nx = qx + hx * qw + hy * qz - hz * qy, ny = qy - hx * qz + hy * qw + hz * qx, nz = qz + hx * qy - hy * qx + hz * qw, nw = qw - hx * qx - hy * qy - hz * qz;
        const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
        B[o + QX] = nx * l; B[o + QY] = ny * l; B[o + QZ] = nz * l; B[o + QW] = nw * l;
        updateRot(B, o);
        if (sp + 0.25 * (wx * wx + wy * wy + wz * wz) < 0.05) {
            const t = B[o + SLP] + dt; B[o + SLP] = t;
            if (t > 0.4) { B[o + ASL] = 1; B[o + VX] = B[o + VY] = B[o + VZ] = B[o + WX] = B[o + WY] = B[o + WZ] = 0; this.version++; }
        } else B[o + SLP] = 0;
    }
}

globalThis.World3 = World3;
})();
