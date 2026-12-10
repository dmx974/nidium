/*
 * A small 3D rigid body solver: boxes and spheres over a ground plane, sequential impulses with warm starting,
 * Coulomb friction (two tangents), sleeping.
 *   - box against box: the corners of each box inside the other one (the face of the other box nearest to the corner
 *     gives the normal). That gives 4 contacts for a face lying on a face, which is what stacking needs, but misses
 *     two edges crossing each other
 *   - sphere against box and sphere against sphere: closest points
 *   - a box or a sphere on the ground: the lowest corners, the lowest point
 * Units are meters, kilograms (density 1000 -> a 1 m crate is 1000 kg), seconds, y up.
 */
"use strict";

const cellKey = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);

class Body3 {
    constructor(id, type, hx, hy, hz, density) {
        this.id = id; this.type = type;     // 0 box, 1 sphere (hx is the radius)
        this.hx = hx; this.hy = hy; this.hz = hz;
        this.x = 0; this.y = 0; this.z = 0;
        this.qx = 0; this.qy = 0; this.qz = 0; this.qw = 1;
        this.vx = 0; this.vy = 0; this.vz = 0; this.wx = 0; this.wy = 0; this.wz = 0;
        this.R = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
        this.IW = new Float64Array(9);      // inverse inertia in the world
        const vol = type == 1 ? 4 / 3 * Math.PI * hx * hx * hx : 8 * hx * hy * hz;
        const m = density * vol;
        this.mass = m; this.invMass = m ? 1 / m : 0;
        if (type == 1) { const i = 0.4 * m * hx * hx; this.ii = [1 / i, 1 / i, 1 / i]; }
        else this.ii = [3 / (m * (hy * hy + hz * hz)), 3 / (m * (hx * hx + hz * hz)), 3 / (m * (hx * hx + hy * hy))];
        this.radius = type == 1 ? hx : Math.sqrt(hx * hx + hy * hy + hz * hz);
        this.friction = 0.6; this.restitution = 0;
        this.asleep = false; this.sleepT = 0; this.cool = 0;
        this.color = [1, 1, 1];
        this.minx = 0; this.maxx = 0; this.minz = 0; this.maxz = 0; this.miny = 0; this.maxy = 0;
        this.updateR();
    }
    updateR() {
        const x = this.qx, y = this.qy, z = this.qz, w = this.qw, R = this.R;
        R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
        R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
        R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
        // R diag(ii) R^T
        const a = this.ii[0], b = this.ii[1], c = this.ii[2], I = this.IW;
        I[0] = R[0] * R[0] * a + R[1] * R[1] * b + R[2] * R[2] * c;
        I[1] = R[0] * R[3] * a + R[1] * R[4] * b + R[2] * R[5] * c;
        I[2] = R[0] * R[6] * a + R[1] * R[7] * b + R[2] * R[8] * c;
        I[3] = I[1];
        I[4] = R[3] * R[3] * a + R[4] * R[4] * b + R[5] * R[5] * c;
        I[5] = R[3] * R[6] * a + R[4] * R[7] * b + R[5] * R[8] * c;
        I[6] = I[2]; I[7] = I[5];
        I[8] = R[6] * R[6] * a + R[7] * R[7] * b + R[8] * R[8] * c;
        const r = this.radius;
        this.minx = this.x - r; this.maxx = this.x + r; this.miny = this.y - r; this.maxy = this.y + r; this.minz = this.z - r; this.maxz = this.z + r;
    }
    setAngle(ax, ay, az, angle) {
        const l = Math.hypot(ax, ay, az) || 1, s = Math.sin(angle / 2) / l;
        this.qx = ax * s; this.qy = ay * s; this.qz = az * s; this.qw = Math.cos(angle / 2);
        this.updateR();
    }
}

class World3 {
    constructor() {
        this.bodies = [];
        this.gravity = 9.81;
        this.iterations = 10;
        this.nextId = 1;
        this.ground = new Body3(0, 0, 1, 1, 1, 0);
        this.ground.invMass = 0; this.ground.ii = [0, 0, 0]; this.ground.updateR(); this.ground.isGround = true;
        this.prev = new Map();     // key -> index of its impulses in pj, from the last step
        this.prevNext = new Map();
        this.pj = new Float64Array(3 * 4096); this.pjNext = new Float64Array(3 * 4096);
        this.contacts = [];
        this.pool = [];
        this.onImpact = null;      // (a, b, point, approach speed)
        this.margin = 0.02;
        this.awake = 0; this.nn = 0;
    }
    addBox(hx, hy, hz, density) { const b = new Body3(this.nextId++, 0, hx, hy, hz, density || 1000); this.bodies.push(b); return b; }
    addSphere(r, density) { const b = new Body3(this.nextId++, 1, r, r, r, density || 1000); this.bodies.push(b); return b; }
    remove(b) { const i = this.bodies.indexOf(b); if (i >= 0) this.bodies.splice(i, 1); }
    wake(b) { b.asleep = false; b.sleepT = 0; }

    newContact() {
        const c = this.pool.pop() || { r1: [0, 0, 0], r2: [0, 0, 0], t1: [0, 0, 0], t2: [0, 0, 0] };
        return c;
    }
    sleepSignature() { let n = 0, h = 0; for (const b of this.bodies) if (b.asleep) { n++; h = (h * 31 + b.id) % 1000003; } return n * 1000003 + h; }
    insertUnused(grid, b, cell, key3) {
        const x0 = Math.floor(b.minx / cell), x1 = Math.floor(b.maxx / cell), y0 = Math.floor(b.miny / cell), y1 = Math.floor(b.maxy / cell), z0 = Math.floor(b.minz / cell), z1 = Math.floor(b.maxz / cell);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
            const key = key3(x, y, z);
            let l = grid.get(key);
            if (!l) grid.set(key, l = []);
            l.push(b);
        }
    }
    add(b1, b2, px, py, pz, nx, ny, nz, depth, feature) {
        const c = this.newContact();
        c.b1 = b1; c.b2 = b2; c.px = px; c.py = py; c.pz = pz; c.nx = nx; c.ny = ny; c.nz = nz; c.depth = depth;
        c.key = (b1.id * 4096 + b2.id) * 32 + feature;
        this.contacts.push(c);
    }

    // The corners of |a| inside |b| (normal out of b, so the contact is (b, a))
    cornersInside(a, b) {
        const Ra = a.R, Rb = b.R, m = this.margin;
        for (let k = 0; k < 8; k++) {
            const sx = k & 1 ? a.hx : -a.hx, sy = k & 2 ? a.hy : -a.hy, sz = k & 4 ? a.hz : -a.hz;
            const px = a.x + Ra[0] * sx + Ra[1] * sy + Ra[2] * sz, py = a.y + Ra[3] * sx + Ra[4] * sy + Ra[5] * sz, pz = a.z + Ra[6] * sx + Ra[7] * sy + Ra[8] * sz;
            const dx = px - b.x, dy = py - b.y, dz = pz - b.z;
            const lx = Rb[0] * dx + Rb[3] * dy + Rb[6] * dz, ly = Rb[1] * dx + Rb[4] * dy + Rb[7] * dz, lz = Rb[2] * dx + Rb[5] * dy + Rb[8] * dz;
            const ox = b.hx - Math.abs(lx), oy = b.hy - Math.abs(ly), oz = b.hz - Math.abs(lz);
            if (ox < -m || oy < -m || oz < -m) continue;
            // The nearest face
            let nx, ny, nz, d;
            if (ox <= oy && ox <= oz) { d = ox; const s = lx < 0 ? -1 : 1; nx = Rb[0] * s; ny = Rb[3] * s; nz = Rb[6] * s; }
            else if (oy <= oz) { d = oy; const s = ly < 0 ? -1 : 1; nx = Rb[1] * s; ny = Rb[4] * s; nz = Rb[7] * s; }
            else { d = oz; const s = lz < 0 ? -1 : 1; nx = Rb[2] * s; ny = Rb[5] * s; nz = Rb[8] * s; }
            this.add(b, a, px, py, pz, nx, ny, nz, d, k + (a.id > b.id ? 8 : 0) * 1);
        }
    }

    narrow(a, b) {
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, rr = a.radius + b.radius + this.margin;
        if (dx * dx + dy * dy + dz * dz > rr * rr) return;
        if (a.type == 1 && b.type == 1) {
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, depth = a.hx + b.hx - d;
            if (depth < -this.margin) return;
            const nx = dx / d, ny = dy / d, nz = dz / d;
            this.add(a, b, a.x + nx * (a.hx - depth / 2), a.y + ny * (a.hx - depth / 2), a.z + nz * (a.hx - depth / 2), nx, ny, nz, depth, 0);
        } else if (a.type == 1 || b.type == 1) {
            const s = a.type == 1 ? a : b, bx = a.type == 1 ? b : a, R = bx.R;
            const ex = s.x - bx.x, ey = s.y - bx.y, ez = s.z - bx.z;
            let lx = R[0] * ex + R[3] * ey + R[6] * ez, ly = R[1] * ex + R[4] * ey + R[7] * ez, lz = R[2] * ex + R[5] * ey + R[8] * ez;
            const cx = Math.max(-bx.hx, Math.min(bx.hx, lx)), cy = Math.max(-bx.hy, Math.min(bx.hy, ly)), cz = Math.max(-bx.hz, Math.min(bx.hz, lz));
            let nx = lx - cx, ny = ly - cy, nz = lz - cz, d = Math.hypot(nx, ny, nz), depth;
            if (d < 1e-6) {
                // The center is inside: out through the nearest face
                const ox = bx.hx - Math.abs(lx), oy = bx.hy - Math.abs(ly), oz = bx.hz - Math.abs(lz);
                nx = ny = nz = 0;
                if (ox <= oy && ox <= oz) nx = lx < 0 ? -1 : 1; else if (oy <= oz) ny = ly < 0 ? -1 : 1; else nz = lz < 0 ? -1 : 1;
                depth = s.hx + Math.min(ox, oy, oz);
            } else { nx /= d; ny /= d; nz /= d; depth = s.hx - d; }
            if (depth < -this.margin) return;
            // Normal from the box to the sphere, in the world
            const wx = R[0] * nx + R[1] * ny + R[2] * nz, wy = R[3] * nx + R[4] * ny + R[5] * nz, wz = R[6] * nx + R[7] * ny + R[8] * nz;
            const px = bx.x + R[0] * cx + R[1] * cy + R[2] * cz, py = bx.y + R[3] * cx + R[4] * cy + R[5] * cz, pz = bx.z + R[6] * cx + R[7] * cy + R[8] * cz;
            this.add(bx, s, px, py, pz, wx, wy, wz, depth, 1);
        } else {
            // Separated along the axis between the centers: no contact
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, ux = dx / d, uy = dy / d, uz = dz / d, Ra = a.R, Rb = b.R;
            const ea = a.hx * Math.abs(Ra[0] * ux + Ra[3] * uy + Ra[6] * uz) + a.hy * Math.abs(Ra[1] * ux + Ra[4] * uy + Ra[7] * uz) + a.hz * Math.abs(Ra[2] * ux + Ra[5] * uy + Ra[8] * uz);
            const eb = b.hx * Math.abs(Rb[0] * ux + Rb[3] * uy + Rb[6] * uz) + b.hy * Math.abs(Rb[1] * ux + Rb[4] * uy + Rb[7] * uz) + b.hz * Math.abs(Rb[2] * ux + Rb[5] * uy + Rb[8] * uz);
            if (d > ea + eb + this.margin) return;
            // A face lying on a face is found by the corners of either box: when four are in, the other box adds nothing
            const n0 = this.contacts.length;
            this.cornersInside(a, b);
            if (this.contacts.length - n0 < 4) this.cornersInside(b, a);
        }
    }

    groundContacts(b) {
        const m = this.margin, g = this.ground;
        if (b.type == 1) {
            const d = b.hx - b.y;
            if (d > -m) this.add(g, b, b.x, 0, b.z, 0, 1, 0, d, 0);
            return;
        }
        if (b.y - b.radius > m) return;
        const R = b.R;
        for (let k = 0; k < 8; k++) {
            const sx = k & 1 ? b.hx : -b.hx, sy = k & 2 ? b.hy : -b.hy, sz = k & 4 ? b.hz : -b.hz;
            const y = b.y + R[3] * sx + R[4] * sy + R[5] * sz;
            if (y > m) continue;
            this.add(g, b, b.x + R[0] * sx + R[1] * sy + R[2] * sz, 0, b.z + R[6] * sx + R[7] * sy + R[8] * sz, 0, 1, 0, -y, k);
        }
    }

    // A step is a state machine so that a caller with a time budget can spread a heavy step over several frames
    // (generators are not compiled by Ion, so they are no option here): begin(dt), then advance(n) until it returns true.
    step(dt) { this.begin(dt); while (!this.advance(1e9)); }
    begin(dt) {
        const bodies = this.bodies, g = this.gravity * dt;
        let awake = 0;
        for (const b of bodies) {
            if (b.cool > 0) b.cool -= dt;
            if (b.asleep) continue;
            awake++;
            b.vy -= g;
            const k = 1 - 0.05 * dt; b.vx *= k; b.vy *= k; b.vz *= k; b.wx *= 1 - 0.3 * dt; b.wy *= 1 - 0.3 * dt; b.wz *= 1 - 0.3 * dt;
        }
        this.awake = awake;
        // Broadphase: small bodies go in a grid by the cell of their center (a cell is wider than two radii, so
        // neighbors are in the 27 cells around), the big ones (balls) are tested against everything. The sleeping
        // bodies are in a grid kept between steps, rebuilt when one falls asleep or wakes.
        const C = 1.8, BIG = 1.2, cs = this.contacts;
        for (const c of cs) this.pool.push(c);
        cs.length = 0;
        const sig = this.sleepSignature();
        if (this.sleepVersion !== sig) {
            this.sleepGrid = new Map();
            for (const b of bodies) if (b.asleep && b.radius <= BIG) { const k = cellKey(Math.floor(b.x / C), Math.floor(b.y / C), Math.floor(b.z / C)); let l = this.sleepGrid.get(k); if (!l) this.sleepGrid.set(k, l = []); l.push(b); }
            this.sleepVersion = sig;
        }
        this.S = { dt, phase: 0, i: 0, it: 0, grid: new Map(), bigs: [], iters: 0, C, BIG };
    }
    // Does up to |n| units of work (a body or a contact each). True when the step is done.
    advance(n) {
        const S = this.S, bodies = this.bodies, cs = this.contacts;
        let end;
        switch (S.phase) {
        case 0: {   // the grid and the pairs of the small bodies
            const C = S.C, BIG = S.BIG, grid = S.grid, sg = this.sleepGrid;
            end = Math.min(bodies.length, S.i + n);
            for (; S.i < end; S.i++) {
                const b = bodies[S.i];
                if (b.asleep) continue;
                if (b.radius > BIG) { S.bigs.push(b); continue; }
                const cx = Math.floor(b.x / C), cy = Math.floor(b.y / C), cz = Math.floor(b.z / C);
                for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
                    const k = cellKey(x, y, z), l = grid.get(k), sl = sg.get(k);
                    if (l) for (let i = 0; i < l.length; i++) { const o = l[i]; if (Math.abs(o.x - b.x) < C && Math.abs(o.y - b.y) < C && Math.abs(o.z - b.z) < C) this.pair(o, b); }
                    if (sl) for (let i = 0; i < sl.length; i++) { const o = sl[i]; if (Math.abs(o.x - b.x) < C && Math.abs(o.y - b.y) < C && Math.abs(o.z - b.z) < C) this.pair(o, b); }
                }
                const k = cellKey(cx, cy, cz); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(b);
            }
            if (S.i >= bodies.length) { S.phase = 1; S.i = 0; }
            return false;
        }
        case 1: {   // the big bodies against everything
            const bigs = S.bigs;
            end = Math.min(bigs.length, S.i + Math.max(1, n >> 8));
            for (; S.i < end; S.i++) {
                const b = bigs[S.i];
                for (const o of bodies) {
                    if (o === b || (o.radius > S.BIG && o.id < b.id && !o.asleep)) continue;
                    if (o.maxx < b.minx || b.maxx < o.minx || o.maxy < b.miny || b.maxy < o.miny || o.maxz < b.minz || b.maxz < o.minz) continue;
                    this.pair(o, b);
                }
            }
            if (S.i >= bigs.length) { S.phase = 2; S.i = 0; }
            return false;
        }
        case 2: {   // the ground
            end = Math.min(bodies.length, S.i + n);
            for (; S.i < end; S.i++) if (!bodies[S.i].asleep) this.groundContacts(bodies[S.i]);
            if (S.i >= bodies.length) { S.phase = 3; S.i = 0; }
            return false;
        }
        case 3: {   // a sleeping body that touches an awake one moving wakes up
            end = Math.min(cs.length, S.i + n);
            for (; S.i < end; S.i++) {
                const c = cs[S.i], a = c.b1, b = c.b2;
                if (a.asleep && !b.asleep && !b.isGround && b.vx * b.vx + b.vy * b.vy + b.vz * b.vz + b.wx * b.wx * 0.25 > 0.01) this.wake(a);
                else if (b.asleep && !a.asleep && !a.isGround && a.vx * a.vx + a.vy * a.vy + a.vz * a.vz + a.wx * a.wx * 0.25 > 0.01) this.wake(b);
            }
            if (S.i >= cs.length) { S.phase = 4; S.i = 0; S.iters = cs.length > 4000 ? 5 : cs.length > 2000 ? 7 : this.iterations; }
            return false;
        }
        case 4: {   // the constraints
            end = Math.min(cs.length, S.i + n);
            for (; S.i < end; S.i++) this.setup(cs[S.i], S.dt);
            if (S.i >= cs.length) { S.phase = 5; S.i = 0; S.it = 0; }
            return false;
        }
        case 5: {   // the iterations
            end = Math.min(cs.length, S.i + n);
            for (; S.i < end; S.i++) this.solve(cs[S.i]);
            if (S.i >= cs.length) { S.i = 0; if (++S.it >= S.iters) { S.phase = 6; this.prevNext.clear(); if (this.pjNext.length < 3 * cs.length) this.pjNext = new Float64Array(3 * cs.length * 2); } }
            return false;
        }
        case 6: {   // the impulses are remembered for the next step
            const prev = this.prevNext, pn = this.pjNext;
            end = Math.min(cs.length, S.i + n);
            for (; S.i < end; S.i++) { const c = cs[S.i]; pn[3 * S.i] = c.jn; pn[3 * S.i + 1] = c.jt1; pn[3 * S.i + 2] = c.jt2; prev.set(c.key, 3 * S.i); }
            if (S.i >= cs.length) { const p = this.prev; this.prev = prev; this.prevNext = p; const t = this.pj; this.pj = pn; this.pjNext = t; S.phase = 7; S.i = 0; }
            return false;
        }
        default: {  // the bodies move
            end = Math.min(bodies.length, S.i + n);
            for (; S.i < end; S.i++) this.integrate(bodies[S.i], S.dt);
            if (S.i >= bodies.length) { S.phase = 8; return true; }
            return false;
        }
        }
    }
    pair(o, b) { this.nn++; if (o.id < b.id) this.narrow(o, b); else this.narrow(b, o); }
    setup(c, dt) {
        const inv = 1 / dt, slop = 0.004, beta = 0.18;
        const a = c.b1, b = c.b2;
        const ima = a.asleep || a.isGround ? 0 : a.invMass, imb = b.asleep ? 0 : b.invMass;
        c.ima = ima; c.imb = imb;
        c.ra = a.asleep || a.isGround ? null : a.IW; c.rb = b.asleep ? null : b.IW;
        c.r1[0] = c.px - a.x; c.r1[1] = c.py - a.y; c.r1[2] = c.pz - a.z;
        c.r2[0] = c.px - b.x; c.r2[1] = c.py - b.y; c.r2[2] = c.pz - b.z;
        const nx = c.nx, ny = c.ny, nz = c.nz;
        let tx, ty, tz;
        if (Math.abs(nx) > 0.6) { tx = -nz; ty = 0; tz = nx; } else { tx = 0; ty = nz; tz = -ny; }
        const l = Math.hypot(tx, ty, tz); tx /= l; ty /= l; tz /= l;
        c.t1[0] = tx; c.t1[1] = ty; c.t1[2] = tz;
        c.t2[0] = ny * tz - nz * ty; c.t2[1] = nz * tx - nx * tz; c.t2[2] = nx * ty - ny * tx;
        c.kn = 1 / this.eff(c, nx, ny, nz);
        c.kt1 = 1 / this.eff(c, c.t1[0], c.t1[1], c.t1[2]);
        c.kt2 = 1 / this.eff(c, c.t2[0], c.t2[1], c.t2[2]);
        c.mu = Math.sqrt(a.friction * b.friction);
        const rv = this.relVel(c, nx, ny, nz);
        c.vn0 = rv;
        const e = Math.max(a.restitution, b.restitution);
        c.bias = c.depth > slop ? beta * (c.depth - slop) * inv : (c.depth < 0 ? c.depth * inv : 0);
        if (e > 0 && rv < -1.5) c.bias = Math.max(c.bias, -e * rv);
        const p = this.prev.get(c.key);
        if (p !== undefined) { const pj = this.pj; c.jn = pj[p] * 0.9; c.jt1 = pj[p + 1] * 0.9; c.jt2 = pj[p + 2] * 0.9; } else { c.jn = c.jt1 = c.jt2 = 0; }
        if (rv < -1.2 && this.onImpact && p === undefined) this.onImpact(a, b, c, -rv);
        this.applyImpulse(c, nx * c.jn + c.t1[0] * c.jt1 + c.t2[0] * c.jt2, ny * c.jn + c.t1[1] * c.jt1 + c.t2[1] * c.jt2, nz * c.jn + c.t1[2] * c.jt1 + c.t2[2] * c.jt2);
    }
    solve(c) {
        // Friction first, bounded by the normal impulse, then the normal
        const mj = c.mu * c.jn;
        let v = this.relVel(c, c.t1[0], c.t1[1], c.t1[2]);
        let d = -v * c.kt1, o = c.jt1, n = Math.max(-mj, Math.min(mj, o + d)); d = n - o; c.jt1 = n;
        if (d) this.applyImpulse(c, c.t1[0] * d, c.t1[1] * d, c.t1[2] * d);
        v = this.relVel(c, c.t2[0], c.t2[1], c.t2[2]);
        d = -v * c.kt2; o = c.jt2; n = Math.max(-mj, Math.min(mj, o + d)); d = n - o; c.jt2 = n;
        if (d) this.applyImpulse(c, c.t2[0] * d, c.t2[1] * d, c.t2[2] * d);
        v = this.relVel(c, c.nx, c.ny, c.nz);
        d = (c.bias - v) * c.kn; o = c.jn; n = Math.max(0, o + d); d = n - o; c.jn = n;
        if (d) this.applyImpulse(c, c.nx * d, c.ny * d, c.nz * d);
    }
    integrate(b, dt) {
        if (b.asleep) return;
        const sp = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
        if (sp > 2500) { const k = 50 / Math.sqrt(sp); b.vx *= k; b.vy *= k; b.vz *= k; }
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        const w = Math.hypot(b.wx, b.wy, b.wz);
        if (w > 40) { const k = 40 / w; b.wx *= k; b.wy *= k; b.wz *= k; }
        const hx = 0.5 * dt * b.wx, hy = 0.5 * dt * b.wy, hz = 0.5 * dt * b.wz;
        const qx = b.qx, qy = b.qy, qz = b.qz, qw = b.qw;
        b.qx += hx * qw + hy * qz - hz * qy; b.qy += -hx * qz + hy * qw + hz * qx; b.qz += hx * qy - hy * qx + hz * qw; b.qw += -hx * qx - hy * qy - hz * qz;
        const l = 1 / Math.hypot(b.qx, b.qy, b.qz, b.qw);
        b.qx *= l; b.qy *= l; b.qz *= l; b.qw *= l;
        b.updateR();
        if (sp + 0.25 * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz) < 0.05) { b.sleepT += dt; if (b.sleepT > 0.4) { b.asleep = true; b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0; } }
        else b.sleepT = 0;
    }
    // Inverse effective mass along a direction
    eff(c, x, y, z) {
        let k = c.ima + c.imb;
        if (c.ra) { const r = c.r1, I = c.ra; const cx = r[1] * z - r[2] * y, cy = r[2] * x - r[0] * z, cz = r[0] * y - r[1] * x; const ix = I[0] * cx + I[1] * cy + I[2] * cz, iy = I[3] * cx + I[4] * cy + I[5] * cz, iz = I[6] * cx + I[7] * cy + I[8] * cz; k += (iy * r[2] - iz * r[1]) * x + (iz * r[0] - ix * r[2]) * y + (ix * r[1] - iy * r[0]) * z; }
        if (c.rb) { const r = c.r2, I = c.rb; const cx = r[1] * z - r[2] * y, cy = r[2] * x - r[0] * z, cz = r[0] * y - r[1] * x; const ix = I[0] * cx + I[1] * cy + I[2] * cz, iy = I[3] * cx + I[4] * cy + I[5] * cz, iz = I[6] * cx + I[7] * cy + I[8] * cz; k += (iy * r[2] - iz * r[1]) * x + (iz * r[0] - ix * r[2]) * y + (ix * r[1] - iy * r[0]) * z; }
        return k || 1e-9;
    }
    relVel(c, x, y, z) {
        const a = c.b1, b = c.b2, r1 = c.r1, r2 = c.r2;
        const v2x = c.imb ? b.vx + b.wy * r2[2] - b.wz * r2[1] : 0, v2y = c.imb ? b.vy + b.wz * r2[0] - b.wx * r2[2] : 0, v2z = c.imb ? b.vz + b.wx * r2[1] - b.wy * r2[0] : 0;
        const v1x = c.ima ? a.vx + a.wy * r1[2] - a.wz * r1[1] : 0, v1y = c.ima ? a.vy + a.wz * r1[0] - a.wx * r1[2] : 0, v1z = c.ima ? a.vz + a.wx * r1[1] - a.wy * r1[0] : 0;
        return (v2x - v1x) * x + (v2y - v1y) * y + (v2z - v1z) * z;
    }
    applyImpulse(c, jx, jy, jz) {
        const a = c.b1, b = c.b2;
        if (c.ima) {
            a.vx -= jx * c.ima; a.vy -= jy * c.ima; a.vz -= jz * c.ima;
            const r = c.r1, I = c.ra, tx = r[1] * jz - r[2] * jy, ty = r[2] * jx - r[0] * jz, tz = r[0] * jy - r[1] * jx;
            a.wx -= I[0] * tx + I[1] * ty + I[2] * tz; a.wy -= I[3] * tx + I[4] * ty + I[5] * tz; a.wz -= I[6] * tx + I[7] * ty + I[8] * tz;
        }
        if (c.imb) {
            b.vx += jx * c.imb; b.vy += jy * c.imb; b.vz += jz * c.imb;
            const r = c.r2, I = c.rb, tx = r[1] * jz - r[2] * jy, ty = r[2] * jx - r[0] * jz, tz = r[0] * jy - r[1] * jx;
            b.wx += I[0] * tx + I[1] * ty + I[2] * tz; b.wy += I[3] * tx + I[4] * ty + I[5] * tz; b.wz += I[6] * tx + I[7] * ty + I[8] * tz;
        }
    }
}
