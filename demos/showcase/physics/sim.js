/*
 * Gravity UI 3D: the rigid bodies, solved by the GPU.
 *
 * A body is a thin box. Its state is 4 texels (where it is, how it is turned, its two velocities) in textures of
 * 128 x 128, so 16 384 bodies at most, and the CPU never reads it back to draw: the vertex shader of the scene
 * reads the same textures.
 *
 * A box collides as what covers it: a grid of spheres as thick as the box, 6 for a badge and 50 for a card,
 * 13 on average (190 000 for 15 000 bodies). A step is four passes:
 *   1. each sphere, where its body would take it if nothing was in the way (gravity, the velocities);
 *   2. the spheres are sorted in a grid of cells of their size: drawn as points in a texture where a cell is a
 *      texel, 4 times, the stencil counting what falls in each cell so that the first four spheres of a cell
 *      go to the four channels of its texel;
 *   3. each sphere looks at the 27 cells around it, and moves half the way out of each sphere of another body
 *      that it touches (the other one moves the other half), a part of the sliding is taken back (friction),
 *      and the floor and the walls push it back in;
 *   4. each body takes the box that fits its spheres best where they went (shape matching: their mean, and the
 *      rotation that turns the box onto them, found from the one it had by a few steps of the method of Mueller,
 *      Bender, Chentanez and Macklin). Its velocities are what it moved by.
 * Nothing is integrated from forces, so nothing explodes: a pile is stiff because the steps are small
 * (1/720 s, 4 or 5 per frame), not because a spring is.
 *
 * A body that touches something and stays slow for an eighth of a second (or rather slow for a second) falls asleep: it doesn't move at all
 * anymore, so a pile at rest is still. What moves fast enough wakes what it touches, and so does any change of
 * the world (wake()).
 *
 * Units: 1 is 100 pixels of the components. The tray is 30 x 30, its floor at y = 0.
 */
"use strict";

const SIM = {
    BT: 128,            // bodies per row of the state textures
    PT: 512,            // spheres per row
    D: 0.24,            // the diameter of a sphere, the thickness of a body and the size of a cell
    NX: 125, NY: 96, NZ: 125, TX: 12,
    HALF: 15,           // the tray: x and z from -15 to 15
    STEP: 1 / 720,
    SLEEP: 90           // steps a body stays slow before it sleeps
};
SIM.TOP = SIM.NY * SIM.D;
SIM.GW = SIM.NX * SIM.TX;
SIM.GH = SIM.NZ * Math.ceil(SIM.NY / SIM.TX);
SIM.CAPACITY = SIM.BT * SIM.BT;

const SIM_GLSL = `
const int BT = ${SIM.BT}, PT = ${SIM.PT}, TX = ${SIM.TX};
const ivec3 GN = ivec3(${SIM.NX}, ${SIM.NY}, ${SIM.NZ});
const float D = ${SIM.D}, HALF = ${SIM.HALF.toFixed(1)}, TOP = ${SIM.TOP.toFixed(3)}, SLEEP = ${SIM.SLEEP}.0;
const vec3 ORIGIN = vec3(-HALF, 0.0, -HALF);
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec4 qmul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
// Where a sphere is in its body: info is (width, height, columns, rows), ij its column and row
vec3 local(vec4 info, vec2 ij) {
    return vec3(-0.5 * info.xy + 0.5 * D + ij * (info.xy - D) / max(info.zw - 1.0, vec2(1.0)), 0.0);
}
ivec2 cellTexel(ivec3 c) { return ivec2(c.x + (c.y % TX) * GN.x, c.z + (c.y / TX) * GN.z); }
`;

const SIM_QUAD_VS = `
void main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0); }
`;

// 1. Where each sphere goes
const SIM_PREDICT_FS = SIM_GLSL + `
uniform sampler2D u_map, u_info, u_pos, u_quat, u_vel, u_ang;
uniform float u_dt;
uniform vec3 u_gravity;
layout(location = 0) out vec4 o_pos;
layout(location = 1) out vec4 o_move;
void main() {
    vec4 m = texelFetch(u_map, ivec2(gl_FragCoord.xy), 0);
    int b = int(m.x);
    ivec2 t = ivec2(b % BT, b / BT);
    vec4 P = texelFetch(u_pos, t, 0);
    // No sphere here, or its body is not in the world yet
    if (m.w < 0.5 || P.w < 0.5) { o_pos = vec4(1e5, 1e5, 1e5, -1.0); o_move = vec4(0.0); return; }
    vec4 info = texelFetch(u_info, t, 0), Q = texelFetch(u_quat, t, 0);
    vec4 Vr = texelFetch(u_vel, t, 0);
    vec3 r = local(info, m.yz), p0 = P.xyz + rot(Q, r);
    // Asleep: where it is
    if (Vr.w >= SLEEP) { o_pos = vec4(p0, float(b)); o_move = vec4(0.0, 0.0, 0.0, 1.0); return; }
    vec3 V = Vr.xyz + u_gravity * u_dt, W = texelFetch(u_ang, t, 0).xyz;
    vec4 Q1 = normalize(Q + 0.5 * u_dt * qmul(vec4(W, 0.0), Q));
    vec3 p1 = P.xyz + V * u_dt + rot(Q1, r);
    o_pos = vec4(p1, float(b));
    o_move = vec4(p1 - p0, 0.0);
}
`;

// 2. The grid: a sphere is a point in the texel of its cell
const SIM_GRID_VS = SIM_GLSL + `
uniform sampler2D u_ppos;
flat out float v_index;
void main() {
    vec4 p = texelFetch(u_ppos, ivec2(gl_VertexID % PT, gl_VertexID / PT), 0);
    ivec3 c = ivec3(floor((p.xyz - ORIGIN) / D));
    gl_PointSize = 1.0;
    v_index = float(gl_VertexID) + 1.0;
    if (p.w < 0.0 || any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, GN))) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    gl_Position = vec4((vec2(cellTexel(c)) + 0.5) / vec2(${SIM.GW}.0, ${SIM.GH}.0) * 2.0 - 1.0, 0.0, 1.0);
}
`;
const SIM_GRID_FS = `
flat in float v_index;
out vec4 o_index;
void main() { o_index = vec4(v_index); }
`;

// 3. What each sphere has to move by
const SIM_CONTACT_FS = SIM_GLSL + `
uniform sampler2D u_ppos, u_pmove, u_grid;
uniform float u_friction;
out vec4 o_fix;
void main() {
    ivec2 me = ivec2(gl_FragCoord.xy);
    vec4 p = texelFetch(u_ppos, me, 0);
    if (p.w < 0.0) { o_fix = vec4(0.0); return; }
    vec3 mv = texelFetch(u_pmove, me, 0).xyz, fix = vec3(0.0);
    int self = me.x + me.y * PT;
    float n = 0.0, fast = 0.0;
    ivec3 c = ivec3(floor((p.xyz - ORIGIN) / D));
    for (int dy = -1; dy <= 1; dy++) for (int dz = -1; dz <= 1; dz++) for (int dx = -1; dx <= 1; dx++) {
        ivec3 cc = c + ivec3(dx, dy, dz);
        if (any(lessThan(cc, ivec3(0))) || any(greaterThanEqual(cc, GN))) continue;
        vec4 ids = texelFetch(u_grid, cellTexel(cc), 0);
        for (int k = 0; k < 4; k++) {
            int id = int(ids[k]) - 1;
            if (id < 0) break;
            if (id == self) continue;
            ivec2 ot = ivec2(id % PT, id / PT);
            vec4 q = texelFetch(u_ppos, ot, 0);
            if (q.w == p.w) continue;
            vec3 d = p.xyz - q.xyz;
            float l2 = dot(d, d);
            if (l2 >= D * D || l2 < 1e-12) continue;
            float l = sqrt(l2), pen = D - l;
            vec3 other = texelFetch(u_pmove, ot, 0).xyz;
            // Something that moves (a unit per second) touches it: that wakes a body. Much more than what a
            // body does while it falls asleep: two that tremble against each other must not keep each other awake
            if (dot(other, other) > 1.93e-6) fast = 1000.0;
            vec3 nrm = d / l, rel = mv - other, slide = rel - nrm * dot(rel, nrm);
            float sl = length(slide);
            vec3 f = nrm * pen * 0.5;
            if (sl > 1e-9) f -= slide * 0.5 * min(1.0, u_friction * pen / sl);
            fix += f;
            n += 1.0;
        }
    }
    if (n > 0.0) fix /= n;
    // The tray, after the rest: nothing is ever averaged with it
    vec3 at = p.xyz + fix;
    float R = 0.5 * D, pen = R - at.y;
    if (pen > 0.0) {
        vec3 slide = vec3(mv.x + fix.x, 0.0, mv.z + fix.z);
        float sl = length(slide);
        fix.y += pen;
        if (sl > 1e-9) fix -= slide * min(1.0, u_friction * pen / sl);
        n += 1.0;
    }
    pen = abs(at.x) + R - HALF;
    if (pen > 0.0) { fix.x -= sign(at.x) * pen; n += 1.0; }
    pen = abs(at.z) + R - HALF;
    if (pen > 0.0) { fix.z -= sign(at.z) * pen; n += 1.0; }
    pen = at.y + R - TOP;
    if (pen > 0.0) { fix.y -= pen; n += 1.0; }
    o_fix = vec4(fix, n + fast);
}
`;

// 4. The box that fits the spheres of a body, and what it moved by
const SIM_SHAPE_FS = SIM_GLSL + `
uniform sampler2D u_info, u_info2, u_pos, u_quat, u_vel, u_ang, u_ppos, u_fix;
uniform float u_dt, u_time, u_damp, u_stir, u_wake, u_sleep;
uniform vec3 u_gravity;
uniform vec4 u_blast, u_grab, u_kick;
layout(location = 0) out vec4 o_pos;
layout(location = 1) out vec4 o_quat;
layout(location = 2) out vec4 o_vel;
layout(location = 3) out vec4 o_ang;
vec3 hash3(float n) { return fract(sin(vec3(n, n + 17.3, n + 41.7) * vec3(12.9898, 78.233, 37.719)) * 43758.5453) - 0.5; }
void main() {
    ivec2 t = ivec2(gl_FragCoord.xy);
    int b = t.x + t.y * BT;
    vec4 P = texelFetch(u_pos, t, 0), Q = texelFetch(u_quat, t, 0), V = texelFetch(u_vel, t, 0), W = texelFetch(u_ang, t, 0);
    vec4 info = texelFetch(u_info, t, 0), info2 = texelFetch(u_info2, t, 0);
    if (P.w < 0.5) {
        // It waits for its time
        o_pos = vec4(P.xyz, info.x > 0.0 && u_time >= info2.y ? 1.0 : 0.0);
        o_quat = Q; o_vel = V; o_ang = W;
        return;
    }
    int nx = int(info.z), n = nx * int(info.w), start = int(info2.x);
    bool asleep = V.w >= SLEEP, held = float(b) == u_grab.w || float(b) == u_kick.w;
    vec3 P1 = asleep ? P.xyz : P.xyz + (V.xyz + u_gravity * u_dt) * u_dt;
    vec4 Q1 = asleep ? Q : normalize(Q + 0.5 * u_dt * qmul(vec4(W.xyz, 0.0), Q));
    // The mean of the spheres, and the sum of (where a sphere is) x (where it is in the box): the spheres are
    // symmetric around the center, so the mean needs not be taken out of it. Relative to P1, for the precision
    vec3 c = vec3(0.0), ax = vec3(0.0), ay = vec3(0.0);
    float touch = 0.0;
    bool woken = held || u_wake > 0.5 || u_blast.w > 0.0 || u_stir > 0.0;
    for (int i = 0; i < 64; i++) {
        if (i >= n) break;
        int id = start + i;
        ivec2 pt = ivec2(id % PT, id / PT);
        vec4 f = texelFetch(u_fix, pt, 0);
        vec3 p = texelFetch(u_ppos, pt, 0).xyz + f.xyz - P1, r = local(info, vec2(float(i % nx), float(i / nx)));
        c += p;
        ax += p * r.x;
        ay += p * r.y;
        touch += mod(f.w, 1000.0);
        if (f.w >= 1000.0) woken = true;
    }
    if (asleep && !woken) {
        o_pos = P; o_quat = Q; o_vel = vec4(0.0, 0.0, 0.0, V.w); o_ang = vec4(0.0);
        return;
    }
    vec3 P2 = P1 + c / float(n);
    vec4 Q2 = Q1;
    if (touch > 0.0) {
        for (int k = 0; k < 6; k++) {
            vec3 rx = rot(Q2, vec3(1.0, 0.0, 0.0)), ry = rot(Q2, vec3(0.0, 1.0, 0.0));
            vec3 om = (cross(rx, ax) + cross(ry, ay)) / (abs(dot(rx, ax) + dot(ry, ay)) + 1e-9);
            float w = length(om);
            if (w < 1e-7) break;
            Q2 = normalize(qmul(vec4(om / w * sin(0.5 * w), cos(0.5 * w)), Q2));
        }
    }
    vec3 V2 = (P2 - P.xyz) / u_dt;
    vec4 dq = qmul(Q2, vec4(-Q.xyz, Q.w));
    vec3 W2 = 2.0 * dq.xyz / u_dt * (dq.w < 0.0 ? -1.0 : 1.0);
    V2 *= 1.0 - u_damp * u_dt;
    W2 *= 1.0 - (u_damp + 0.3) * u_dt;
    // What touches something and hardly moves comes to rest
    if (touch > 0.0 && dot(V2, V2) + 0.01 * dot(W2, W2) < 0.0025) { V2 *= 0.92; W2 *= 0.92; }
    // A blast: away from a point, stronger near it, and up
    if (u_blast.w > 0.0) {
        vec3 d = P2 - u_blast.xyz;
        float l = max(length(d), 0.3);
        V2 += (d / l + vec3(0.0, 0.6, 0.0)) * u_blast.w / (1.0 + 0.08 * l * l);
        W2 += hash3(float(b)) * u_blast.w * 1.5 / (1.0 + 0.08 * l * l);
    }
    // A push for each in its own direction (when the weight goes)
    if (u_stir > 0.0) { V2 += hash3(float(b) + 3.0) * u_stir + vec3(0.0, 0.6 * u_stir, 0.0); W2 += hash3(float(b) + 9.0) * u_stir; }
    // The one that is held follows its target; the one that is kicked jumps
    if (float(b) == u_grab.w) { V2 = mix(V2, clamp((u_grab.xyz - P2) * 14.0, -40.0, 40.0), 0.25); W2 *= 0.97; }
    if (float(b) == u_kick.w) { V2 += u_kick.xyz; W2 += hash3(u_time + float(b)) * 14.0; }
    float sp = length(V2);
    if (sp > 50.0) V2 *= 50.0 / sp;
    sp = length(W2);
    if (sp > 60.0) W2 *= 60.0 / sp;
    // Never out of the tray, whatever happened
    if (!(dot(P2, P2) < 1e8) || !(dot(Q2, Q2) < 4.0)) { P2 = vec3(hash3(float(b)).xz * 20.0, TOP - 2.0).xzy; Q2 = vec4(0.0, 0.0, 0.0, 1.0); V2 = vec3(0.0); W2 = vec3(0.0); }
    P2 = clamp(P2, vec3(-HALF, 0.0, -HALF), vec3(HALF, TOP, HALF));
    o_pos = vec4(P2, 1.0);
    o_quat = Q2;
    // How long it has been slow, against something: a step that is not slow takes four back (the solver
    // trembles: waiting for 90 slow steps in a row would keep one body in a hundred awake for ever)
    bool slow = touch > 0.0 && dot(V2, V2) < 0.02 && dot(W2, W2) < 0.3;
    // A few bodies wedged between sleeping ones tremble for ever, a little faster than that: what stays under
    // half a unit per second for a whole second sleeps too
    bool calm = touch > 0.0 && dot(V2, V2) < 0.25 && dot(W2, W2) < 6.25;
    float still = woken ? 0.0 : calm ? W.w + 1.0 : max(W.w - 2.0, 0.0);
    // (u_sleep: the application saw that only a handful is left awake, and nothing else happens)
    o_vel = vec4(V2, woken ? 0.0 : still >= 720.0 || (u_sleep > 0.5 && calm) ? SLEEP : slow ? V.w + 1.0 : max(V.w - 4.0, 0.0));
    o_ang = vec4(W2, still);
}
`;

class GravitySim {
    constructor(gl) {
        this.gl = gl;
        gl.getExtension("EXT_color_buffer_float");
        const { BT, PT, GW, GH } = SIM;
        this.count = 0;         // bodies
        this.particles = 0;     // spheres
        // What the CPU knows of each body: its size and its spheres (it reads the rest back when it has to)
        this.spec = [];
        this.cpu = {
            pos: new Float32Array(BT * BT * 4), quat: new Float32Array(BT * BT * 4), vel: new Float32Array(BT * BT * 4), ang: new Float32Array(BT * BT * 4),
            info: new Float32Array(BT * BT * 4), info2: new Float32Array(BT * BT * 4), map: new Float32Array(PT * PT * 4)
        };
        this.map = GPU.data(gl, PT, PT);
        this.info = GPU.data(gl, BT, BT);
        this.info2 = GPU.data(gl, BT, BT);
        this.ppos = GPU.data(gl, PT, PT);
        this.pmove = GPU.data(gl, PT, PT);
        this.pfix = GPU.data(gl, PT, PT);
        this.grid = GPU.data(gl, GW, GH);
        this.state = [0, 1].map(() => {
            const tex = [0, 1, 2, 3].map(() => GPU.data(gl, BT, BT));
            return { tex, target: GPU.target(gl, tex, BT, BT) };
        });
        this.cur = 0;
        this.partTarget = GPU.target(gl, [this.ppos, this.pmove], PT, PT);
        this.fixTarget = GPU.target(gl, [this.pfix], PT, PT);
        this.gridTarget = GPU.target(gl, [this.grid], GW, GH, true);
        this.predict = GPU.program(gl, SIM_QUAD_VS, SIM_PREDICT_FS, "predict");
        this.gridProg = GPU.program(gl, SIM_GRID_VS, SIM_GRID_FS, "grid");
        this.contact = GPU.program(gl, SIM_QUAD_VS, SIM_CONTACT_FS, "contact");
        this.shape = GPU.program(gl, SIM_QUAD_VS, SIM_SHAPE_FS, "shape");
        // The units of the textures, the same for the four programs
        const units = { u_map: 0, u_info: 1, u_info2: 2, u_ppos: 3, u_pmove: 4, u_grid: 5, u_fix: 6, u_pos: 7, u_quat: 8, u_vel: 9, u_ang: 10 };
        for (const p of [this.predict, this.gridProg, this.contact, this.shape]) GPU.units(gl, p, units);
        this.vao = gl.createVertexArray();
        this.gravity = [0, -9.8, 0];
        this.friction = 0.5;
        this.damp = 0;
        this.time = 0;
        this.owed = 0;
        this.steps = 0;
        this.grab = null;       // { body, target: [x, y, z] }
        this.once = {};         // what the next step does once: blast [x, y, z, strength], kick [vx, vy, vz, body], stir, wake, sleep
    }
    // Everything that sleeps wakes at the next step (the world changed)
    wake() { this.once.wake = true; }
    get pos() { return this.state[this.cur].tex[0]; }
    get quat() { return this.state[this.cur].tex[1]; }

    /*
     * New bodies: [{ w, h, pos: [x, y, z], quat: [x, y, z, w], vel, ang, at }] (at: when it enters the world,
     * in seconds of the simulation; it waits where it is until then). Returns the index of the first one.
     */
    add(list) {
        const { BT, PT, D, CAPACITY } = SIM, C = this.cpu, gl = this.gl, first = this.count, firstParticle = this.particles;
        // The state of the bodies that are already there is on the GPU: only the rows of the new ones are sent,
        // and a row that has both is read back first
        if (first % BT) this.read(Math.floor(first / BT), 1);
        for (const o of list) {
            if (this.count >= CAPACITY) break;
            const nx = Math.max(2, Math.ceil(o.w / D - 0.25)), ny = Math.max(2, Math.ceil(o.h / D - 0.25)), n = nx * ny;
            if (this.particles + n > PT * PT) break;
            const b = this.count++, k = b * 4;
            C.pos.set(o.pos, k); C.pos[k + 3] = 0;
            C.quat.set(o.quat || [0, 0, 0, 1], k);
            C.vel.set(o.vel || [0, 0, 0], k); C.vel[k + 3] = 0;
            C.ang.set(o.ang || [0, 0, 0], k); C.ang[k + 3] = 0;
            C.info.set([o.w, o.h, nx, ny], k);
            C.info2.set([this.particles, o.at || 0, 0, 0], k);
            for (let i = 0; i < n; i++) C.map.set([b, i % nx, Math.floor(i / nx), 1], (this.particles + i) * 4);
            this.spec.push({ w: o.w, h: o.h, nx, ny, start: this.particles, n });
            this.particles += n;
        }
        if (this.count == first) return -1;
        // The rows that changed
        const rows = (tex, data, width, a, b) => {
            const r0 = Math.floor(a / width), r1 = Math.floor((b - 1) / width) + 1;
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r0, width, r1 - r0, gl.RGBA, gl.FLOAT, data.subarray(r0 * width * 4, r1 * width * 4));
        };
        gl.activeTexture(gl.TEXTURE0);
        const r0 = Math.floor(first / BT);
        const cur = this.state[this.cur].tex;
        [C.pos, C.quat, C.vel, C.ang].forEach((data, i) => rows(cur[i], data, BT, r0 * BT, this.count));
        rows(this.info, C.info, BT, first, this.count);
        rows(this.info2, C.info2, BT, first, this.count);
        rows(this.map, C.map, PT, firstParticle, this.particles);
        return first;
    }

    // No body anymore
    clear() {
        const gl = this.gl, { BT, PT } = SIM, C = this.cpu;
        for (const k in C) C[k].fill(0);
        gl.activeTexture(gl.TEXTURE0);
        const all = (tex, data, size) => { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGBA, gl.FLOAT, data); };
        [C.pos, C.quat, C.vel, C.ang].forEach((data, i) => all(this.state[this.cur].tex[i], data, BT));
        all(this.info, C.info, BT); all(this.info2, C.info2, BT); all(this.map, C.map, PT);
        this.count = 0; this.particles = 0; this.spec = [];
        this.grab = null; this.once = {};
    }

    // Reads the state of the bodies back into this.cpu (the CPU waits for the GPU: on a click, not at each frame)
    read(row, rows) {
        const gl = this.gl, { BT } = SIM, C = this.cpu;
        row = row || 0;
        rows = rows || Math.ceil(this.count / BT) - row;
        if (rows <= 0) return;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.state[this.cur].target.fbo);
        [C.pos, C.quat, C.vel, C.ang].forEach((data, i) => {
            gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
            gl.readPixels(0, row, BT, rows, gl.RGBA, gl.FLOAT, data.subarray(row * BT * 4, (row + rows) * BT * 4));
        });
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    // One body: [x, y, z, active], [qx, qy, qz, qw] (a readback of one texel each)
    readBody(b) {
        const gl = this.gl, { BT } = SIM, out = new Float32Array(8);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.state[this.cur].target.fbo);
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
        gl.readPixels(b % BT, Math.floor(b / BT), 1, 1, gl.RGBA, gl.FLOAT, out.subarray(0, 4));
        gl.readBuffer(gl.COLOR_ATTACHMENT1);
        gl.readPixels(b % BT, Math.floor(b / BT), 1, 1, gl.RGBA, gl.FLOAT, out.subarray(4, 8));
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return out;
    }

    // As many steps as a frame of dt seconds needs (8 at most: slower than 90 frames per second, the time slows down)
    advance(dt) {
        this.owed = Math.min(this.owed + dt / SIM.STEP, 8);
        const n = Math.floor(this.owed);
        this.owed -= n;
        if (n > 0) this.run(n);
        return n;
    }
    run(n) {
        const gl = this.gl, { BT, PT, GW, GH, STEP } = SIM;
        if (!this.count) return;
        const prow = Math.ceil(this.particles / PT), brow = Math.ceil(this.count / BT);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.SCISSOR_TEST);
        gl.depthMask(false);
        gl.bindVertexArray(this.vao);
        [this.map, this.info, this.info2, this.ppos, this.pmove, this.grid, this.pfix].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
        for (let s = 0; s < n; s++) {
            const src = this.state[this.cur], dst = this.state[1 - this.cur], once = this.once;
            this.once = {};
            for (let i = 0; i < 4; i++) { gl.activeTexture(gl.TEXTURE7 + i); gl.bindTexture(gl.TEXTURE_2D, src.tex[i]); }
            // 1
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.partTarget.fbo);
            gl.viewport(0, 0, PT, prow);
            gl.useProgram(this.predict.p);
            GPU.set(gl, this.predict, { u_dt: STEP, u_gravity: this.gravity });
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            // 2
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.gridTarget.fbo);
            gl.viewport(0, 0, GW, GH);
            gl.clearColor(0, 0, 0, 0);
            gl.clearStencil(0);
            gl.stencilMask(0xff);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
            gl.enable(gl.STENCIL_TEST);
            gl.stencilOp(gl.INCR, gl.INCR, gl.INCR);
            gl.useProgram(this.gridProg.p);
            for (let k = 0; k < 4; k++) {
                if (k) gl.clear(gl.STENCIL_BUFFER_BIT);
                gl.colorMask(k == 0, k == 1, k == 2, k == 3);
                gl.stencilFunc(gl.EQUAL, k, 0xff);
                gl.drawArrays(gl.POINTS, 0, this.particles);
            }
            gl.disable(gl.STENCIL_TEST);
            gl.colorMask(true, true, true, true);
            // 3
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fixTarget.fbo);
            gl.viewport(0, 0, PT, prow);
            gl.useProgram(this.contact.p);
            GPU.set(gl, this.contact, { u_friction: this.friction });
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            // 4
            gl.bindFramebuffer(gl.FRAMEBUFFER, dst.target.fbo);
            gl.viewport(0, 0, BT, brow);
            gl.useProgram(this.shape.p);
            const g = this.grab;
            GPU.set(gl, this.shape, { u_dt: STEP, u_time: this.time, u_gravity: this.gravity, u_damp: this.damp, u_stir: once.stir || 0, u_wake: once.wake ? 1 : 0, u_sleep: once.sleep && !once.wake ? 1 : 0,
                u_blast: once.blast || [0, 0, 0, 0], u_kick: once.kick || [0, 0, 0, -1], u_grab: g ? [g.target[0], g.target[1], g.target[2], g.body] : [0, 0, 0, -1] });
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            this.cur = 1 - this.cur;
            this.time += STEP;
            this.steps++;
        }
        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.depthMask(true);
        gl.activeTexture(gl.TEXTURE0);
    }
}
