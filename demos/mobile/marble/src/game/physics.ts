/*
 * The simulation: one glass marble (a solid sphere with linear and angular velocity) against rounded boxes,
 * stepped at a fixed rate. Pure JavaScript, nothing allocated per step, so it runs in the game, in the self
 * test and without a window.
 *
 * Every solid is the same shape: a box whose edges are rounded by a radius "bevel". A platform has a small one,
 * a column or a rail a big one (a box whose half width is its bevel is a capsule), so one collision function
 * does everything.
 */

import type { Marble, MaterialName, PhysicsListener, Solid, SolidOptions, Wind, Magnet, World } from "./world.ts";

export const STEP = 1 / 120;
export const GRAVITY = 22;
export const MAX_TILT = 0.38;          // radians: how far the world leans for a full drag
export const RADIUS = 0.4;
const JUMP = 7.6, COYOTE = 0.12, BUFFER = 0.13, MAX_FALL = 30, MAX_RUN = 13;

/* Friction and rolling resistance per material */
export const MATERIALS: Record<MaterialName, { mu: number; drag: number; sound: string }> = {
    stone: { mu: 0.8, drag: 0.45, sound: "stone" },
    ice: { mu: 0.035, drag: 0.02, sound: "glass" },
    neon: { mu: 0.8, drag: 0.4, sound: "plastic" },
    metal: { mu: 0.6, drag: 0.3, sound: "metal" },
    spring: { mu: 0.8, drag: 0.4, sound: "rubber" },
    crumble: { mu: 0.8, drag: 0.45, sound: "wood" }
};

/* A box, centered at x, y, z, of half sizes hx, hy, hz, turned by yaw (about y), pitch (about x) and roll */
export function solid(x: number, y: number, z: number, hx: number, hy: number, hz: number, opts: SolidOptions = {}): Solid {
    const s: Solid = {
        x, y, z, hx, hy, hz,
        bevel: Math.min(opts.bevel ?? 0.12, hx, hy, hz),
        mat: opts.mat ?? "stone",
        yaw: opts.yaw ?? 0, pitch: opts.pitch ?? 0, roll: opts.roll ?? 0,
        bx: x, by: y, bz: z,                       // where it starts
        vx: 0, vy: 0, vz: 0, spin: 0,
        move: opts.move ?? null,                   // { dx, dy, dz, period, phase } : to and fro
        turn: opts.turn ?? 0,                      // radians per second about y
        breaks: !!opts.breaks, broken: 0, fall: 0, // crumbles once touched
        spring: opts.spring ?? null,               // { up, fwd }
        active: true, dynamic: false, hidden: !!opts.hidden, tint: opts.tint ?? null,
        q: new Float32Array(4), m: new Float64Array(9), bound: 0, s: 0, ds: 0, hit: -10, look: null
    };
    s.dynamic = !!(s.move || s.turn || s.breaks);
    orient(s);
    return s;
}

/* Quaternion (yaw * pitch * roll) and matrix (columns: the local axes in the world) of a solid */
export function orient(s: Solid): void {
    const cy = Math.cos(s.yaw / 2), sy = Math.sin(s.yaw / 2);
    const cx = Math.cos(s.pitch / 2), sx = Math.sin(s.pitch / 2);
    const cz = Math.cos(s.roll / 2), sz = Math.sin(s.roll / 2);
    const x = cy * sx * cz + sy * cx * sz;
    const y = sy * cx * cz - cy * sx * sz;
    const z = cy * cx * sz - sy * sx * cz;
    const w = cy * cx * cz + sy * sx * sz;
    s.q[0] = x; s.q[1] = y; s.q[2] = z; s.q[3] = w;
    const m = s.m;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + w * z); m[2] = 2 * (x * z - w * y);
    m[3] = 2 * (x * y - w * z); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + w * x);
    m[6] = 2 * (x * z + w * y); m[7] = 2 * (y * z - w * x); m[8] = 1 - 2 * (x * x + y * y);
    s.bound = Math.sqrt(s.hx * s.hx + s.hy * s.hy + s.hz * s.hz);
}

/* Moves what moves to where it is at time t */
export function animate(world: World, t: number): void {
    const list = world.dynamic;
    for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.move) {
            const mv = s.move, a = 2 * Math.PI * (t / mv.period + mv.phase);
            const k = 0.5 - 0.5 * Math.cos(a), dk = Math.PI / mv.period * Math.sin(a);
            s.s = k; s.ds = dk;
            s.x = s.bx + mv.dx * k; s.y = s.by + mv.dy * k; s.z = s.bz + mv.dz * k;
            s.vx = mv.dx * dk; s.vy = mv.dy * dk; s.vz = mv.dz * dk;
        }
        if (s.turn) {
            s.yaw = s.turn * t; s.spin = s.turn;
            orient(s);
        }
    }
}

export function createMarble(): Marble {
    return {
        x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
        // orientation, for what is inside the glass
        q: new Float32Array([0, 0, 0, 1]),
        grounded: false, air: 1, coyote: 0, buffer: 0, ground: null,
        portalCool: 0, impact: 0, inx: 0, iny: 1, inz: 0, speed: 0
    };
}

export function place(m: Marble, x: number, y: number, z: number): void {
    m.x = x; m.y = y; m.z = z;
    m.vx = m.vy = m.vz = m.wx = m.wy = m.wz = 0;
    m.coyote = m.buffer = m.portalCool = m.impact = 0;
    m.grounded = false; m.ground = null;
}

/* One step of STEP seconds. tx, tz : the tilt asked, -1 to 1 (x to the right, z towards the camera).
 * emit(type, value, solid) reports what happens. */
export function step(world: World, m: Marble, tx: number, tz: number, emit: PhysicsListener): void {
    const dt = STEP;
    world.t += dt;
    animate(world, world.t);

    // Gravity leans with the world
    const ax = tx * MAX_TILT, az = tz * MAX_TILT;
    const sx = Math.sin(ax), sz = Math.sin(az);
    let fx = GRAVITY * sx, fz = GRAVITY * sz, fy = -GRAVITY * Math.sqrt(Math.max(0, 1 - sx * sx - sz * sz));

    for (let i = 0; i < world.winds.length; i++) {
        const w = world.winds[i];
        if (Math.abs(m.x - w.x) < w.hx && Math.abs(m.y - w.y) < w.hy && Math.abs(m.z - w.z) < w.hz) {
            const k = windStrength(w, world.t);
            fx += w.fx * k; fy += w.fy * k; fz += w.fz * k;
        }
    }
    for (let i = 0; i < world.magnets.length; i++) {
        const g = world.magnets[i], k = magnetStrength(g, world.t);
        if (k <= 0) continue;
        const dx = g.x - m.x, dy = g.y - m.y, dz = g.z - m.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < g.radius && d > 0.001) {
            const p = k * g.power * (1 - d / g.radius * 0.6) / d;
            fx += dx * p; fy += dy * p; fz += dz * p;
        }
    }

    m.vx += fx * dt; m.vy += fy * dt; m.vz += fz * dt;

    if (m.buffer > 0) m.buffer -= dt;
    if (m.coyote > 0) m.coyote -= dt;
    if (m.buffer > 0 && m.coyote > 0) {
        m.vy = Math.max(m.vy, m.ground ? Math.max(0, m.ground.vy) : 0) + JUMP;
        m.buffer = m.coyote = 0;
        m.grounded = false; m.ground = null;
        emit("jump", 1);
    }

    if (m.vy < -MAX_FALL) m.vy = -MAX_FALL;
    const run = Math.sqrt(m.vx * m.vx + m.vz * m.vz);
    if (run > MAX_RUN) { m.vx *= MAX_RUN / run; m.vz *= MAX_RUN / run; }

    m.x += m.vx * dt; m.y += m.vy * dt; m.z += m.vz * dt;

    m.grounded = false;
    const solids = world.solids;
    for (let i = 0; i < solids.length; i++) {
        const s = solids[i];
        if (!s.active) continue;
        const dx = m.x - s.x, dy = m.y - s.y, dz = m.z - s.z, reach = s.bound + RADIUS;
        if (dx > reach || dx < -reach || dz > reach || dz < -reach || dy > reach || dy < -reach) continue;
        collide(world, m, s, dx, dy, dz, emit);
    }
    m.air = m.grounded ? 0 : m.air + dt;

    crumble(world, dt);
    portals(world, m, dt, emit);

    // The orientation follows the spin
    const q = m.q, hx = m.wx * dt / 2, hy = m.wy * dt / 2, hz = m.wz * dt / 2;
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
    let nx = qx + hx * qw + hy * qz - hz * qy;
    let ny = qy + hy * qw + hz * qx - hx * qz;
    let nz = qz + hz * qw + hx * qy - hy * qx;
    let nw = qw - hx * qx - hy * qy - hz * qz;
    const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    q[0] = nx * l; q[1] = ny * l; q[2] = nz * l; q[3] = nw * l;
    m.speed = Math.sqrt(m.vx * m.vx + m.vy * m.vy + m.vz * m.vz);
}

/* Sphere against a rounded box: the closest point of the box shrunk by its bevel, then distances */
function collide(world: World, m: Marble, s: Solid, dx: number, dy: number, dz: number, emit: PhysicsListener): void {
    const R = s.m, b = s.bevel;
    const lx = R[0] * dx + R[1] * dy + R[2] * dz;
    const ly = R[3] * dx + R[4] * dy + R[5] * dz;
    const lz = R[6] * dx + R[7] * dy + R[8] * dz;
    const ex = s.hx - b, ey = s.hy - b, ez = s.hz - b;
    let cx = lx < -ex ? -ex : lx > ex ? ex : lx;
    let cy = ly < -ey ? -ey : ly > ey ? ey : ly;
    let cz = lz < -ez ? -ez : lz > ez ? ez : lz;
    let nx = lx - cx, ny = ly - cy, nz = lz - cz;
    let d = Math.sqrt(nx * nx + ny * ny + nz * nz), pen;
    if (d > 1e-6) {
        pen = RADIUS + b - d;
        if (pen <= 0) return;
        nx /= d; ny /= d; nz /= d;
    } else {
        // The center is inside: out by the closest face
        const px = ex - Math.abs(lx), py = ey - Math.abs(ly), pz = ez - Math.abs(lz);
        nx = ny = nz = 0;
        if (py <= px && py <= pz) { ny = ly < 0 ? -1 : 1; pen = py + b + RADIUS; }
        else if (px <= pz) { nx = lx < 0 ? -1 : 1; pen = px + b + RADIUS; }
        else { nz = lz < 0 ? -1 : 1; pen = pz + b + RADIUS; }
    }
    // Back to the world
    const wx = R[0] * nx + R[3] * ny + R[6] * nz;
    const wy = R[1] * nx + R[4] * ny + R[7] * nz;
    const wz = R[2] * nx + R[5] * ny + R[8] * nz;
    m.x += wx * pen; m.y += wy * pen; m.z += wz * pen;

    // Velocity of the surface where it's touched
    let svx = s.vx, svy = s.vy, svz = s.vz;
    if (s.spin) {
        const rx = m.x - wx * RADIUS - s.x, rz = m.z - wz * RADIUS - s.z;
        svx += s.spin * rz; svz -= s.spin * rx;
    }
    const mat = MATERIALS[s.mat];
    const vn = (m.vx - svx) * wx + (m.vy - svy) * wy + (m.vz - svz) * wz;
    let jn = 0;
    if (vn < 0) {
        const bounce = vn < -4 ? 0.28 : 0;
        jn = -(1 + bounce) * vn;
        m.vx += wx * jn; m.vy += wy * jn; m.vz += wz * jn;
        if (vn < -3 && -vn > m.impact) { m.impact = -vn; m.inx = wx; m.iny = wy; m.inz = wz; emit("impact", -vn, s); }
    }

    // Friction at the contact point : what slips is turned into spin, as far as the surface grips
    const rx = -wx * RADIUS, ry = -wy * RADIUS, rz = -wz * RADIUS;
    let ux = m.vx + m.wy * rz - m.wz * ry - svx;
    let uy = m.vy + m.wz * rx - m.wx * rz - svy;
    let uz = m.vz + m.wx * ry - m.wy * rx - svz;
    const un = ux * wx + uy * wy + uz * wz;
    ux -= un * wx; uy -= un * wy; uz -= un * wz;
    const slip = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (slip > 1e-5) {
        const k = Math.min(2 / 7, mat.mu * jn / slip);
        const jx = -ux * k, jy = -uy * k, jz = -uz * k;
        m.vx += jx; m.vy += jy; m.vz += jz;
        const a = -2.5 / RADIUS;
        m.wx += a * (wy * jz - wz * jy);
        m.wy += a * (wz * jx - wx * jz);
        m.wz += a * (wx * jy - wy * jx);
    }

    if (wy > 0.55) {
        m.grounded = true; m.coyote = COYOTE; m.ground = s;
        // Rolling resistance, and what moves carries the marble
        const grip = s.move || s.turn ? 1.2 : mat.drag;
        const k = 1 - grip * STEP;
        m.vx = svx + (m.vx - svx) * k; m.vz = svz + (m.vz - svz) * k;
        m.wx *= k; m.wz *= k; m.wy *= 0.99;
        if (s.breaks && !s.broken) { s.broken = 1e-6; emit("crack", 1, s); }
        if (s.spring && vn < 0.5) {
            m.vy = s.spring.up;
            if (s.spring.fwd) { m.vz = -s.spring.fwd; m.vx *= 0.3; }
            m.grounded = false; m.coyote = 0; m.ground = null;
            s.hit = world.t;
            emit("spring", 1, s);
        }
    }
}

function crumble(world: World, dt: number): void {
    const list = world.dynamic;
    for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s.breaks || !s.broken) continue;
        s.broken += dt;
        if (s.broken > 0.55) {
            s.active = false;
            s.fall += 14 * dt;
            s.y -= s.fall * dt;
        }
        if (s.broken > 4) restore(s);
    }
}

export function restore(s: Solid): void {
    s.broken = 0; s.fall = 0; s.active = true; s.y = s.by;
}

function portals(world: World, m: Marble, dt: number, emit: PhysicsListener): void {
    if (m.portalCool > 0) { m.portalCool -= dt; return; }
    for (let i = 0; i < world.portals.length; i++) {
        const p = world.portals[i];
        const dx = m.x - p.x, dy = m.y - p.y, dz = m.z - p.z;
        if (dx * dx + dy * dy + dz * dz > 0.75) continue;
        const v = Math.max(3.5, Math.min(8, Math.sqrt(m.vx * m.vx + m.vz * m.vz)));
        const ox = -Math.sin(p.outYaw), oz = -Math.cos(p.outYaw);
        m.x = p.tx + ox * 0.7; m.y = p.ty; m.z = p.tz + oz * 0.7;
        m.vx = ox * v; m.vz = oz * v; m.vy = 1;
        m.wx = m.wz = 0;
        m.portalCool = 0.6;
        emit("portal", 1, p);
        return;
    }
}

export function windStrength(w: Wind, t: number): number {
    if (!w.gust) return 1;
    // A gust is on for a part of its period, and comes and goes softly
    const k = ((t / w.gust + w.phase) % 1 + 1) % 1;
    return k < 0.55 ? Math.min(1, k / 0.08, (0.55 - k) / 0.08) : 0;
}

export function magnetStrength(g: Magnet, t: number): number {
    if (!g.pulse) return 1;
    const k = ((t / g.pulse + g.phase) % 1 + 1) % 1;
    return k < 0.55 ? 1 : 0;
}
