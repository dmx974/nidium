/*
 * (A copy of demos/showcase/physics/physics.js, with circles, a rope and the hooks the lab needs.)
 * A small 2D rigid body engine for boxes (in pixels, y down):
 *   - oriented boxes with mass and rotational inertia, static boxes (walls, panels)
 *   - collisions by the separating axis theorem, contact points by clipping the incident edge
 *     against the reference face (as Box2D Lite), up to 2 contacts per pair
 *   - sequential impulses with accumulated clamping: restitution, Coulomb friction, position bias
 *   - a mouse joint (soft constraint) to grab a body by any point and throw it
 *   - sleeping: the world tells when everything is at rest, so the application can stop its loop
 */
"use strict";

class PBody {
    constructor(x, y, w, h, angle, isStatic) {
        this.x = x; this.y = y; this.w = w; this.h = h; this.angle = angle || 0;
        this.vx = 0; this.vy = 0; this.av = 0;
        const m = isStatic ? 0 : w * h * 0.001;
        this.invMass = m ? 1 / m : 0;
        this.invI = m ? 1 / (m * (w * w + h * h) / 12) : 0;
        this.friction = 0.55;
        this.restitution = 0.25;
        this.update();
    }
    // A disc: density is the one of the boxes times |density|
    static circle(x, y, r, density) {
        const b = new PBody(x, y, r * 2, r * 2, 0, false);
        const m = Math.PI * r * r * 0.001 * (density || 1);
        b.isCircle = true; b.r = r;
        b.invMass = 1 / m; b.invI = 1 / (m * r * r / 2);
        b.update();
        return b;
    }
    // World vertices, edge normals and bounding box
    update() {
        if (this.isCircle) {
            this.c = Math.cos(this.angle); this.s = Math.sin(this.angle);
            this.minX = this.x - this.r; this.maxX = this.x + this.r; this.minY = this.y - this.r; this.maxY = this.y + this.r;
            return;
        }
        const c = Math.cos(this.angle), s = Math.sin(this.angle), hw = this.w / 2, hh = this.h / 2;
        this.c = c; this.s = s;
        const v = this.v || (this.v = [[0, 0], [0, 0], [0, 0], [0, 0]]);
        const loc = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
        for (let i = 0; i < 4; i++) {
            v[i][0] = this.x + loc[i][0] * c - loc[i][1] * s;
            v[i][1] = this.y + loc[i][0] * s + loc[i][1] * c;
        }
        this.n = [[s, -c], [c, s], [-s, c], [-c, -s]];
        const ex = Math.abs(hw * c) + Math.abs(hh * s), ey = Math.abs(hw * s) + Math.abs(hh * c);
        this.minX = this.x - ex; this.maxX = this.x + ex; this.minY = this.y - ey; this.maxY = this.y + ey;
    }
    // A world point in the frame of the box (origin at its top left corner)
    toLocal(px, py) {
        const dx = px - this.x, dy = py - this.y;
        return [dx * this.c + dy * this.s + this.w / 2, -dx * this.s + dy * this.c + this.h / 2];
    }
    applyImpulse(jx, jy, rx, ry) {
        this.vx += jx * this.invMass; this.vy += jy * this.invMass;
        this.av += (rx * jy - ry * jx) * this.invI;
    }
}

function maxSeparation(a, b) {
    let best = -Infinity, index = 0;
    for (let i = 0; i < 4; i++) {
        const n = a.n[i], p = a.v[i];
        let min = Infinity;
        for (let j = 0; j < 4; j++) {
            const d = n[0] * (b.v[j][0] - p[0]) + n[1] * (b.v[j][1] - p[1]);
            if (d < min) min = d;
        }
        if (min > best) { best = min; index = i; }
    }
    return [best, index];
}

// A disc against a box: the contact with the normal from the box to the disc, or null
function circleBox(c, bx) {
    const dx = c.x - bx.x, dy = c.y - bx.y, co = bx.c, si = bx.s;
    const lx = dx * co + dy * si, ly = -dx * si + dy * co, hw = bx.w / 2, hh = bx.h / 2;
    const cx = Math.max(-hw, Math.min(hw, lx)), cy = Math.max(-hh, Math.min(hh, ly));
    let nx = lx - cx, ny = ly - cy, d = Math.hypot(nx, ny), pen, px = cx, py = cy;
    if (d > 1e-6) {
        if (d > c.r) return null;
        nx /= d; ny /= d; pen = c.r - d;
    } else {
        // The center is inside the box: out through the nearest face
        const ox = hw - Math.abs(lx), oy = hh - Math.abs(ly);
        if (ox < oy) { nx = lx < 0 ? -1 : 1; ny = 0; px = nx * hw; py = ly; pen = c.r + ox; }
        else { nx = 0; ny = ly < 0 ? -1 : 1; px = lx; py = ny * hh; pen = c.r + oy; }
    }
    // Back to the world
    const wx = nx * co - ny * si, wy = nx * si + ny * co;
    return { n: [wx, wy], points: [{ x: bx.x + px * co - py * si, y: bx.y + px * si + py * co, pen }] };
}

// Contacts between two bodies (boxes or discs): { n (from a to b), points: [{x, y, pen}] } or null
function collide(a, b) {
    if (a.isCircle || b.isCircle) {
        if (a.isCircle && b.isCircle) {
            const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), r = a.r + b.r;
            if (d >= r) return null;
            const nx = d ? dx / d : 1, ny = d ? dy / d : 0;
            return { n: [nx, ny], points: [{ x: a.x + nx * (a.r - (r - d) / 2), y: a.y + ny * (a.r - (r - d) / 2), pen: r - d }] };
        }
        if (a.isCircle) { const m = circleBox(a, b); return m && { n: [-m.n[0], -m.n[1]], points: m.points }; }
        return circleBox(b, a);
    }
    const [sa, ia] = maxSeparation(a, b);
    if (sa > 0) return null;
    const [sb, ib] = maxSeparation(b, a);
    if (sb > 0) return null;
    let ref = a, inc = b, ri = ia, flip = false;
    if (sb > sa + 0.1) { ref = b; inc = a; ri = ib; flip = true; }
    const n = ref.n[ri];
    // The incident edge: its normal is the most opposed to the reference one
    let ii = 0, min = Infinity;
    for (let i = 0; i < 4; i++) {
        const d = inc.n[i][0] * n[0] + inc.n[i][1] * n[1];
        if (d < min) { min = d; ii = i; }
    }
    let pts = [inc.v[ii], inc.v[(ii + 1) % 4]];
    const r1 = ref.v[ri], r2 = ref.v[(ri + 1) % 4];
    const tx = r2[0] - r1[0], ty = r2[1] - r1[1], tl = Math.hypot(tx, ty), ux = tx / tl, uy = ty / tl;
    // Clip the incident edge to the side planes of the reference face
    const clip = (pts, nx, ny, off) => {
        const out = [];
        const d0 = nx * pts[0][0] + ny * pts[0][1] - off, d1 = nx * pts[1][0] + ny * pts[1][1] - off;
        if (d0 <= 0) out.push(pts[0]);
        if (d1 <= 0) out.push(pts[1]);
        if (d0 * d1 < 0) {
            const k = d0 / (d0 - d1);
            out.push([pts[0][0] + (pts[1][0] - pts[0][0]) * k, pts[0][1] + (pts[1][1] - pts[0][1]) * k]);
        }
        return out;
    };
    pts = clip(pts, -ux, -uy, -(ux * r1[0] + uy * r1[1]));
    if (pts.length < 2) return null;
    pts = clip(pts, ux, uy, ux * r2[0] + uy * r2[1]);
    if (pts.length < 2) return null;
    const front = n[0] * r1[0] + n[1] * r1[1];
    const points = [];
    for (const p of pts) {
        const sep = n[0] * p[0] + n[1] * p[1] - front;
        if (sep <= 0.5) points.push({ x: p[0], y: p[1], pen: -sep });
    }
    if (!points.length) return null;
    return { n: flip ? [-n[0], -n[1]] : [n[0], n[1]], points };
}

class PWorld {
    constructor() {
        this.bodies = [];
        this.gravity = 2000;
        this.damping = 0;
        this.iterations = 10;
        this.grab = null;      // { body, lx, ly (local offset from the center), tx, ty (target) }
        this.restTime = 0;
        this.ropes = [];       // { body, px, py, pvx, pvy, len }: a rod from a moving pivot, that only pulls
        this.onContact = null; // (a, b, point, approachSpeed) for a new hit
        this.contacts = [];
    }
    add(b) { this.bodies.push(b); return b; }
    remove(b) { this.bodies.splice(this.bodies.indexOf(b), 1); }

    step(dt) {
        if (!(dt > 0)) return;
        const bodies = this.bodies;
        for (const b of bodies) {
            if (!b.invMass) continue;
            b.vy += this.gravity * dt;
            if (this.damping) { const k = Math.max(0, 1 - this.damping * dt); b.vx *= k; b.vy *= k; b.av *= k; }
            b.av *= 1 - 0.4 * dt;
        }
        // Contacts
        const contacts = [];
        for (let i = 0; i < bodies.length; i++) {
            const a = bodies[i];
            for (let j = i + 1; j < bodies.length; j++) {
                const b = bodies[j];
                if (!a.invMass && !b.invMass) continue;
                if (a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY) continue;
                const m = collide(a, b);
                if (!m) continue;
                const mu = Math.sqrt(a.friction * b.friction), e = Math.max(a.restitution, b.restitution);
                for (const p of m.points) {
                    const c = { a, b, nx: m.n[0], ny: m.n[1], mu, pn: 0, pt: 0 };
                    c.rax = p.x - a.x; c.ray = p.y - a.y; c.rbx = p.x - b.x; c.rby = p.y - b.y;
                    const rna = c.rax * c.ny - c.ray * c.nx, rnb = c.rbx * c.ny - c.rby * c.nx;
                    c.mn = 1 / (a.invMass + b.invMass + a.invI * rna * rna + b.invI * rnb * rnb);
                    const tx = -c.ny, ty = c.nx;
                    const rta = c.rax * ty - c.ray * tx, rtb = c.rbx * ty - c.rby * tx;
                    c.mt = 1 / (a.invMass + b.invMass + a.invI * rta * rta + b.invI * rtb * rtb);
                    const vn = this.relVel(c)[0];
                    c.px = p.x; c.py = p.y; c.vn = vn;
                    if (vn < -220 && this.onContact) this.onContact(a, b, p, -vn);
                    c.bias = 0.2 / dt * Math.max(0, p.pen - 0.6) + (vn < -80 ? -e * vn : 0);
                    contacts.push(c);
                }
            }
        }
        for (let it = 0; it < this.iterations; it++) {
            for (const c of contacts) {
                // Normal
                let [vn] = this.relVel(c);
                let dpn = c.mn * (-vn + c.bias);
                const pn0 = c.pn;
                c.pn = Math.max(pn0 + dpn, 0);
                dpn = c.pn - pn0;
                this.apply(c, c.nx * dpn, c.ny * dpn);
                // Friction
                const vt = this.relVel(c)[1];
                let dpt = c.mt * -vt;
                const maxPt = c.mu * c.pn, pt0 = c.pt;
                c.pt = Math.max(-maxPt, Math.min(maxPt, pt0 + dpt));
                dpt = c.pt - pt0;
                this.apply(c, -c.ny * dpt, c.nx * dpt);
            }
            this.solveGrab(dt);
            for (const r of this.ropes) this.solveRope(r);
        }
        this.contacts = contacts;
        let energy = 0;
        for (const b of bodies) {
            if (!b.invMass) continue;
            // A body pushed out of a deep overlap must not leave the world
            const v = Math.hypot(b.vx, b.vy);
            if (v > 6000) { b.vx *= 6000 / v; b.vy *= 6000 / v; }
            b.av = Math.max(-40, Math.min(40, b.av));
            b.x += b.vx * dt; b.y += b.vy * dt; b.angle += b.av * dt;
            b.update();
            energy = Math.max(energy, Math.abs(b.vx) + Math.abs(b.vy) + Math.abs(b.av) * 60);
        }
        this.maxSpeed = energy;
        this.restTime = energy < 25 && !this.grab ? this.restTime + dt : 0;
    }
    // The rope: when the body is farther than |len| from the pivot, the radial speed (relative to the pivot) is removed
    solveRope(r) {
        const b = r.body;
        const dx = b.x - r.px, dy = b.y - r.py, d = Math.hypot(dx, dy) || 1e-6;
        if (d < r.len) return;
        const nx = dx / d, ny = dy / d;
        const vn = (b.vx - r.pvx) * nx + (b.vy - r.pvy) * ny;
        if (vn > 0) b.applyImpulse(-nx * vn / b.invMass, -ny * vn / b.invMass, 0, 0);
        // And the position, so that it doesn't drift away
        const over = d - r.len;
        b.x -= nx * over * 0.5; b.y -= ny * over * 0.5;
    }
    // Velocity of b relative to a at the contact: [normal, tangent]
    relVel(c) {
        const a = c.a, b = c.b;
        const dvx = b.vx - b.av * c.rby - (a.vx - a.av * c.ray);
        const dvy = b.vy + b.av * c.rbx - (a.vy + a.av * c.rax);
        return [dvx * c.nx + dvy * c.ny, dvx * -c.ny + dvy * c.nx];
    }
    apply(c, jx, jy) {
        c.a.applyImpulse(-jx, -jy, c.rax, c.ray);
        c.b.applyImpulse(jx, jy, c.rbx, c.rby);
    }
    // The mouse joint: pulls the grabbed point towards the pointer, like a stiff spring with damping
    solveGrab(dt) {
        const g = this.grab;
        if (!g) return;
        const b = g.body;
        const rx = g.lx * b.c - g.ly * b.s, ry = g.lx * b.s + g.ly * b.c;
        const px = b.x + rx, py = b.y + ry;
        const vx = b.vx - b.av * ry, vy = b.vy + b.av * rx;
        // Target velocity of the point: reaches the pointer in a few steps
        const beta = 0.25 / dt;
        const cx = (g.tx - px) * beta - vx, cy = (g.ty - py) * beta - vy;
        // Effective mass (2x2), inverted
        const k11 = b.invMass + b.invI * ry * ry, k12 = -b.invI * rx * ry, k22 = b.invMass + b.invI * rx * rx;
        const det = k11 * k22 - k12 * k12;
        if (!det) return;
        const jx = (k22 * cx - k12 * cy) / det * 0.35, jy = (k11 * cy - k12 * cx) / det * 0.35;
        b.applyImpulse(jx, jy, rx, ry);
    }
    // The topmost body under a point (bodies are drawn in their order)
    bodyAt(x, y) {
        for (let i = this.bodies.length - 1; i >= 0; i--) {
            const b = this.bodies[i];
            if (!b.invMass || x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
            const [lx, ly] = b.toLocal(x, y);
            if (lx >= 0 && ly >= 0 && lx <= b.w && ly <= b.h) return b;
        }
        return null;
    }
}
