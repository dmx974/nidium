/*
 * Demolition: a building of 6 floors made of concrete pieces held by welds that break, brought down by charges or a wrecking ball.
 *   - a floor is a slab cut in 1.2 m pieces and columns cut in three, all boxes of the solver (physics3d.js)
 *   - the pieces are tied by welds (a ball joint that also keeps the orientation) that break when the load they carry goes
 *     over a limit, so a charge that blows a column out lets the slabs above fall, and the fall breaks the rest
 *   - a charge breaks the welds around it and pushes the pieces away; the wrecking ball is a chain of capsules on ball joints
 *   - drawing: instanced boxes, the shadow map and the 4x multisampled scene of the stunt scene
 *   - dust and fire: GPU particles, the CPU only writes where and when each one is born (a ring of 65536); the vertex
 *     shader computes the position from the age, so no particle is ever updated
 *   - the replay: the last 5 s of the simulation are recorded (the pose of the bodies that moved, once for the sleeping
 *     ones) and played again slowly, with the dust, from the same ring
 * Click a piece to place a charge, "Detonate" fires them in order, drag to look around. Auto demo: charges, then the ball.
 */
"use strict";

(() => {
    const { mul, perspective, ortho, norm, cross, lookAt, program, makeVAO, cubeMesh, sphereMesh, SKY_VS, SKY_FS } = Lab3D;
    const { ST, X, Y, Z, QX, QY, QZ, QW, VX, VY, VZ, WX, WY, WZ, R0, IM, ASL, HX, HY, HZ } = PHYS3;
    const DT = 1 / 60, SMAP = 4096, BUDGET = 4;
    // The building
    const FX = 18, FZ = 10, SC = 1.2, TH = 0.35, H = 3.2, FLOORS = 6, CW = 0.35, PIECES = 3;
    const COLS_I = [2, 6, 11, 15], COLS_K = [2, 5, 7];
    const G = 9.81 * DT;
    // Slots of instances: 0 slabs, 1 columns, 2 props (charges, the crane), 3 the ball, 4 the links of the chain
    const SLOTS = [1100, 300, 16, 4, 12, 400];
    const NP = 65536, REC = 300, MAXREC = 1500;
    const STAT = process.argv.indexOf("--statdemo") != -1;
    const st = { w: 0, h: 0, canvas: null, gl: null, ready: false, t: 0, steps: 0, cycle: 0, tick: 0, down: null, moved: 0, yawOff: 0, pitchOff: 0, yaw: 0.65, pp: false, phase: 0, lastEv: -1, evFrame: 0, collapsed: false, still: 0, lastCharge: -9, replay: null, rate: 1 };
    let world = null, slabs = [], cols = [], panels = [], charges = [], props = [], links = [], ball = null, roof = null, roofY0 = 0, totalMass = 0;
    let prog, shadowProg, skyProg, postProg, dustProg, fbo, shadowTex, skyVAO, vaos = [], insts = [], arrs = [], counts = new Int32Array(SLOTS.length), target = null, groundVAO = null;
    let pending = false, owed = 0, viewProj = null, eye = [0, 10, 50], tgtP = [0, 8, 0], fov = 0.8, ring = null, dustBuf = null, gpuMs = 0, queries = [];
    // Dust: a ring of births, the part not uploaded yet is between dirtyA and head
    const dust = { a: new Float32Array(NP * 8), head: 0, total: 0, up: 0, frame: 0 };
    let rec = null;

    /* ----------------------------------------------------------------------- shaders */
    const VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec3 a_nrm; layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 i_pos; layout(location = 4) in vec4 i_rot; layout(location = 5) in vec3 i_half; layout(location = 6) in vec3 i_col;
uniform mat4 u_vp; uniform mat4 u_lvp; uniform float u_cap;
out vec3 v_nrm; out vec2 v_uv; out vec3 v_col; out vec4 v_ls; out vec3 v_pos; out vec3 v_half;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
    vec3 l = u_cap > 0.5 ? vec3(a_pos.x * i_half.x, a_pos.y * i_half.x + a_uv.x * i_half.y, a_pos.z * i_half.x) : a_pos * i_half;
    vec3 p = i_pos + rot(i_rot, l);
    v_nrm = rot(i_rot, a_nrm); v_uv = a_uv; v_col = i_col; v_pos = p; v_half = i_half;
    v_ls = u_lvp * vec4(p, 1.0);
    gl_Position = u_vp * vec4(p, 1.0);
}`;
    const FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 v_nrm; in vec2 v_uv; in vec3 v_col; in vec4 v_ls; in vec3 v_pos; in vec3 v_half;
uniform sampler2DShadow u_shadow; uniform vec3 u_eye; uniform vec3 u_light; uniform float u_mode; uniform float u_texel;
out vec4 o_col;
float shadowAt(vec3 n) {
    vec3 p = v_ls.xyz * 0.5 + 0.5;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
    float bias = 0.0010 + 0.0016 * (1.0 - max(dot(n, u_light), 0.0));
    float s = 0.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += texture(u_shadow, vec3(p.xy + vec2(float(i), float(j)) * u_texel * 0.8, p.z - bias));
    return s / 9.0;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
    vec3 n = normalize(v_nrm);
    vec3 col = v_col;
    float spec = 0.0, rim = 0.0, shin = 24.0, emit = 0.0;
    if (u_mode < 0.5) {
        // concrete: the seams of the pieces, a fine grain, rebar showing on the faces that were broken (the darker ones)
        vec2 uv = v_uv;
        float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        float grain = hash(floor(uv * 40.0 + v_col.xy * 90.0));
        col *= 0.92 + 0.14 * grain;
        col *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.05, e));
        spec = 0.05;
    } else if (u_mode < 1.5) {
        // the plaza
        vec2 g = abs(fract(v_pos.xz / 6.0 - 0.5) - 0.5) * 2.0;
        float line = 1.0 - smoothstep(0.0, 0.02 + length(u_eye - v_pos) * 0.0004, min(g.x, g.y));
        float n1 = hash(floor(v_pos.xz * 2.0));
        col = vec3(0.2, 0.19, 0.21) + 0.02 * n1;
        col += vec3(0.06) * line;
        float cx = max(abs(v_pos.x) - 14.0, abs(v_pos.z) - 9.0);
        col = mix(col, vec3(0.35, 0.3, 0.12), (1.0 - smoothstep(0.0, 0.25, abs(cx - 6.0))) * 0.8);
        col = mix(col, vec3(0.1, 0.09, 0.14), smoothstep(70.0, 220.0, length(v_pos.xz - u_eye.xz)));
        spec = 0.03;
    } else if (u_mode < 2.5) {
        // props: charges blink, the crane is yellow steel
        spec = 0.4; shin = 40.0;
        if (v_col.r > 0.9 && v_col.g < 0.4) emit = 1.0;
    } else if (u_mode < 4.5) {
        spec = 0.9; rim = 0.4; shin = 60.0;          // steel
    } else {
        // glass: a dark pane reflecting the sky, in a frame with a transom
        vec2 uv = v_uv;
        float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        vec3 vw = normalize(u_eye - v_pos);
        float fr = pow(1.0 - max(dot(n, vw), 0.0), 2.0);
        vec3 refl = mix(vec3(0.30, 0.34, 0.5), vec3(1.0, 0.62, 0.4), clamp(reflect(-vw, n).y * 1.5 + 0.3, 0.0, 1.0));
        col = mix(vec3(0.04, 0.09, 0.13), refl, 0.25 + 0.6 * fr);
        float frame = max(1.0 - smoothstep(0.0, 0.05, e), 1.0 - smoothstep(0.0, 0.012, abs(uv.y - 0.62)));
        frame = max(frame, 1.0 - smoothstep(0.0, 0.012, abs(uv.x - 0.5)));
        col = mix(col, vec3(0.12, 0.13, 0.15), frame * (abs(n.y) < 0.5 ? 1.0 : 0.0));
        spec = 1.0; shin = 90.0;
    }
    float sh = shadowAt(n);
    float diff = max(dot(n, u_light), 0.0);
    vec3 hemi = mix(vec3(0.16, 0.14, 0.2), vec3(0.34, 0.38, 0.55), n.y * 0.5 + 0.5);
    vec3 view = normalize(u_eye - v_pos);
    vec3 hv = normalize(u_light + view);
    float sp = pow(max(dot(n, hv), 0.0), shin) * spec;
    vec3 lit = col * (hemi + vec3(1.0, 0.9, 0.75) * diff * sh * 1.05) + vec3(1.0, 0.95, 0.85) * sp * sh;
    lit += vec3(0.25, 0.35, 0.6) * pow(1.0 - max(dot(n, view), 0.0), 3.0) * rim;
    lit += col * emit * 1.5;
    float d = length(u_eye - v_pos);
    lit = mix(lit, vec3(0.16, 0.12, 0.24), smoothstep(90.0, 260.0, d));
    o_col = vec4(pow(lit, vec3(0.9)), 1.0);
}`;
    const SVS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 2) in vec2 a_uv; layout(location = 3) in vec3 i_pos; layout(location = 4) in vec4 i_rot; layout(location = 5) in vec3 i_half;
uniform mat4 u_lvp; uniform float u_cap;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
    vec3 l = u_cap > 0.5 ? vec3(a_pos.x * i_half.x, a_pos.y * i_half.x + a_uv.x * i_half.y, a_pos.z * i_half.x) : a_pos * i_half;
    gl_Position = u_lvp * vec4(i_pos + rot(i_rot, l), 1.0);
}`;
    const SFS = `#version 300 es
precision highp float; out vec4 o; void main() { o = vec4(1.0); }`;
    const POST_VS = `#version 300 es
layout(location = 0) in vec2 a_pos; out vec2 v_uv; void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;
    // The last pass: vignette, grain, and a darker, colder picture in the replay (u_replay)
    const POST_FS = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex; uniform float u_flash; uniform float u_time; uniform float u_replay; uniform float u_ratio; out vec4 o;
void main() {
    vec2 c = v_uv - vec2(0.5, 0.5);
    vec3 col = texture(u_tex, v_uv).rgb;
    col += vec3(1.0, 0.7, 0.4) * u_flash * (1.0 - dot(c, c) * 2.5) * 0.35;
    col *= 1.0 - 0.6 * dot(c, c);
    col = mix(col, col * vec3(1.06, 1.0, 0.94), 0.5);
    float l = dot(col, vec3(0.3, 0.55, 0.15));
    col = mix(col, vec3(l) * vec3(0.85, 0.95, 1.1), u_replay * 0.55);
    // (a grain is a point wide, whatever the pixels of the display)
    vec2 gp = u_ratio > 1.0 ? (floor(gl_FragCoord.xy / u_ratio) + 0.5) * u_ratio / vec2(textureSize(u_tex, 0)) : v_uv;
    float g = fract(sin(dot(gp * 900.0 + u_time, vec2(12.9, 78.2))) * 43758.5);
    col += (g - 0.5) * 0.02;
    o = vec4(col, 1.0);
}`;
    // The births are in a vertex buffer (position + birth time, velocity + life); the sign of the life says fire (negative),
    // and a life over 50 says glass (life - 100): the position, the size and the opacity are computed from the age
    const DUST_VS = `#version 300 es
layout(location = 0) in vec4 a_a; layout(location = 1) in vec4 a_b;
uniform mat4 u_vp; uniform mat4 u_lvp; uniform float u_time; uniform float u_scale; uniform float u_ratio;
out float v_a; out float v_age; out float v_kind; out float v_h; out vec4 v_ls; out float v_seed;
void main() {
    float life = abs(a_b.w), age = u_time - a_a.w;
    float kind = life > 50.0 ? 2.0 : (a_b.w < 0.0 ? 1.0 : 0.0);
    if (kind == 2.0) life -= 100.0;
    v_kind = kind;
    if (age < 0.0 || age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; v_a = 0.0; v_age = 0.0; v_h = 0.0; v_ls = vec4(0.0); v_seed = 0.0; return; }
    float rnd = fract(a_a.w * 91.7 + a_a.x * 3.1 + a_a.z * 7.3), t = age / life;
    vec3 p;
    float size;
    if (kind == 2.0) {
        // glass: ballistic, bounces once on the ground
        p = a_a.xyz + a_b.xyz * age + vec3(0.0, -4.9 * age * age, 0.0);
        if (p.y < 0.03) p.y = 0.03 + (0.03 - p.y) * 0.3;
        size = 0.04 + 0.05 * rnd;
        v_a = 0.8 * (1.0 - smoothstep(0.6, 1.0, t));
    } else if (kind == 1.0) {
        p = a_a.xyz + a_b.xyz * (1.0 - exp(-3.0 * age)) / 3.0 + vec3(0.0, 2.0 * age, 0.0);
        size = 0.5 + 1.6 * t;
        v_a = (1.0 - t) * 0.9;
    } else {
        // dust: thrown out, slowed by the air, then a billow that rises, swirls a little and spreads
        float k = 1.3;
        p = a_a.xyz + a_b.xyz * (1.0 - exp(-k * age)) / k;
        float rise = 0.35 * age + 0.22 * age * age * smoothstep(0.0, 3.0, age);
        p.y += min(rise, 7.0);
        p.xz += vec2(sin(age * 0.9 + rnd * 6.28), cos(age * 0.7 + rnd * 9.0)) * 0.5 * sqrt(age);
        size = (0.7 + 0.9 * rnd) * (1.0 + 3.4 * sqrt(t));
        // thin as it spreads: the opacity falls as the cloud grows
        v_a = min(age * 6.0, 1.0) * (1.0 - t) * 0.3 / (1.0 + 2.2 * t);
    }
    vec4 c = u_vp * vec4(p, 1.0);
    gl_Position = c;
    gl_PointSize = clamp(size * u_scale / max(c.w, 0.1), kind == 2.0 ? 1.5 : 1.0, 110.0) * u_ratio;
    v_age = t; v_h = p.y; v_ls = u_lvp * vec4(p, 1.0); v_seed = rnd;
}`;
    const DUST_FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in float v_a; in float v_age; in float v_kind; in float v_h; in vec4 v_ls; in float v_seed; out vec4 o;
uniform sampler2DShadow u_shadow; uniform vec3 u_ldir; uniform float u_time;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(d, d);
    if (v_kind > 1.5) {
        // a shard of glass: a glint
        if (r2 > 1.0) discard;
        float tw = 0.55 + 0.45 * sin(u_time * 30.0 + v_seed * 60.0);
        o = vec4(mix(vec3(0.35, 0.55, 0.75), vec3(0.9, 0.97, 1.0), tw), v_a);
        return;
    }
    // A lumpy edge: the sprite is a blob, not a disc
    float nz = vn(gl_PointCoord * 4.0 + v_seed * 17.0) * 0.6 + vn(gl_PointCoord * 9.0 - v_seed * 5.0) * 0.4;
    float edge = 0.72 + 0.28 * nz;
    if (r2 > edge * edge) discard;
    float s = 1.0 - r2 / (edge * edge); s *= s;
    if (v_kind > 0.5) {
        vec3 firec = mix(vec3(1.0, 0.8, 0.35), vec3(0.45, 0.12, 0.06), v_age);
        o = vec4(firec, v_a * s);
        return;
    }
    // Lit as a ball: a normal from the sprite, the sun in the view space, wrapped; the shadow map says whether the sun reaches it
    vec3 n = vec3(d.x, -d.y, sqrt(max(1.0 - r2, 0.0)));
    float wrap = clamp(dot(n, u_ldir) * 0.5 + 0.55, 0.0, 1.0);
    vec3 p = v_ls.xyz * 0.5 + 0.5;
    float sh = 1.0;
    if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0 && p.z < 1.0) sh = texture(u_shadow, vec3(p.xy, p.z - 0.002));
    float lit = wrap * mix(0.35, 1.0, sh);
    vec3 dark = vec3(0.26, 0.25, 0.31), sun = vec3(0.98, 0.84, 0.66);
    vec3 col = mix(dark, sun, lit) * mix(vec3(0.82, 0.78, 0.74), vec3(0.6, 0.58, 0.58), v_age);
    o = vec4(col, v_a * (0.35 + 0.65 * s) * (0.75 + 0.5 * nz));
}`;

    /* ----------------------------------------------------------------------- meshes */
    // Unit sphere rings; a_uv.x is +1 on the upper half and -1 on the lower one: the shader moves each half along the segment
    function capsuleMesh(seg) {
        const v = [], idx = [], rings = [], Hh = seg / 2, around = 12;
        for (let i = 0; i <= Hh; i++) rings.push([i / seg * Math.PI, 1]);
        for (let i = Hh; i <= seg; i++) rings.push([i / seg * Math.PI, -1]);
        for (const [th, sg] of rings) for (let j = 0; j <= around; j++) {
            const ph = j / around * Math.PI * 2, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
            v.push(x, y, z, x, y, z, sg, 0);
        }
        for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < around; j++) { const a = i * (around + 1) + j, b = a + around + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
        return { v: new Float32Array(v), idx: new Uint16Array(idx) };
    }

    /* ----------------------------------------------------------------------- the world */
    function concrete(i, dark) {
        const v = 0.58 + 0.1 * Math.sin(i * 12.9898) * Math.cos(i * 4.1) + (dark ? -0.1 : 0);
        return [v, v * 0.98, v * 0.94];
    }
    // The ground has the handle { i: 0 } for a weld
    const GROUND = { i: 0 };
    const sx = (i) => (i - (FX - 1) / 2) * SC, sz = (k) => (k - (FZ - 1) / 2) * SC;
    const CRANE = [-24, 18.5, 0], CHAIN_LEN = 4.6, ARM = 4;

    function build() {
        world = new World3();
        world.iterations = 10; world.cascade = false; world.sleepEps = 0.25;
        world.onBreak = onBreak; world.onImpact = onImpact;
        slabs = []; cols = []; panels = []; charges = []; props = []; links = []; ball = null; st.t = 0; st.steps = 0; st.collapsed = false; st.still = 0; st.phase = 0; st.lastCharge = -9; st.fired = false; st.flash = 0;
        pending = false; owed = 0; st.replay = null;
        dust.head = 0; dust.total = 0; dust.up = 0; dust.a.fill(0);
        const ph = (H - TH) / PIECES;
        let n = 0;
        for (let f = 0; f < FLOORS; f++) {
            const y = (f + 1) * H - TH / 2, row = [];
            for (let i = 0; i < FX; i++) { row.push([]); for (let k = 0; k < FZ; k++) {
                const b = world.addBox(SC / 2 - 0.004, TH / 2 - 0.002, SC / 2 - 0.004, 2400);
                b.x = sx(i); b.z = sz(k); b.y = y; b.color = concrete(n++, false); b.friction = 0.6; b.kind = 0; b.updateR(); b.asleep = true;
                row[i].push(b);
            } }
            slabs.push(row);
        }
        // The curtain wall: a pane hangs under each slab piece of the edge, and follows it
        for (let f = 0; f < FLOORS; f++) for (let i = 0; i < FX; i++) for (let k = 0; k < FZ; k++) {
            const sides = [];
            if (i == 0) sides.push([-1, 0]); if (i == FX - 1) sides.push([1, 0]); if (k == 0) sides.push([0, -1]); if (k == FZ - 1) sides.push([0, 1]);
            for (const [dx, dz] of sides) {
                const par = slabs[f][i][k];
                panels.push({ par, ox: dx * (SC / 2 - 0.05), oy: -H / 2, oz: dz * (SC / 2 - 0.05), hx: dx ? 0.03 : SC / 2 - 0.05, hy: (H - TH) / 2 - 0.03, hz: dz ? 0.03 : SC / 2 - 0.05, dead: -1, x0: sx(i), y0: (f + 1) * H - TH / 2, z0: sz(k) });
            }
        }
        for (let f = 0; f < FLOORS; f++) for (const ci of COLS_I) for (const ck of COLS_K) {
            const col = [];
            for (let j = 0; j < PIECES; j++) {
                const b = world.addBox(CW, ph / 2 - 0.002, CW, 2400);
                b.x = sx(ci); b.z = sz(ck); b.y = f * H + (j + 0.5) * ph; b.color = concrete(n++, true); b.friction = 0.6; b.kind = 1; b.updateR(); b.asleep = true;
                col.push(b);
            }
            cols.push({ f, ci, ck, col });
        }
        const w = (a, b, x, y, z, k) => { const m = 1 / Math.max(world.B[a.i * ST + IM], world.B[b.i * ST + IM], 1e-9); world.addWeld(a, b, x, y, z, k * m * G); };
        for (let f = 0; f < FLOORS; f++) {
            const y = (f + 1) * H - TH / 2, S = slabs[f];
            for (let i = 0; i < FX; i++) for (let k = 0; k < FZ; k++) {
                if (i + 1 < FX) w(S[i][k], S[i + 1][k], sx(i) + SC / 2, y, sz(k), 6);
                if (k + 1 < FZ) w(S[i][k], S[i][k + 1], sx(i), y, sz(k) + SC / 2, 6);
            }
        }
        for (const c of cols) {
            const f = c.f, x = sx(c.ci), z = sz(c.ck);
            for (let j = 0; j + 1 < PIECES; j++) w(c.col[j], c.col[j + 1], x, f * H + (j + 1) * ph, z, 30);
            w(c.col[0], f == 0 ? GROUND : slabs[f - 1][c.ci][c.ck], x, f * H, z, 30);
            w(c.col[PIECES - 1], slabs[f][c.ci][c.ck], x, (f + 1) * H - TH, z, 30);
        }
        roof = slabs[FLOORS - 1][FX >> 1][FZ >> 1]; roofY0 = world.B[roof.i * ST + Y];
        totalMass = 0; for (let i = 1; i < world.n; i++) totalMass += 1 / world.B[i * ST + IM];
        makeChain();
        recInit();
    }
    // The wrecking ball: a chain of capsules on ball joints from the tip of the crane, held out to the side
    function makeChain() {
        const th0 = -1.48, d = [Math.sin(th0), -Math.cos(th0)];
        const L = CHAIN_LEN, N = 3;
        let prev = GROUND, ax = CRANE[0], ay = CRANE[1];
        for (let i = 0; i < N; i++) {
            const hl = L / 2 - 0.2;
            const b = world.addCapsule(0.16, hl, 4000);
            b.x = ax + d[0] * L / 2; b.y = ay + d[1] * L / 2; b.z = 0; b.setAngle(0, 0, 1, th0 + Math.PI);
            b.kind = 4; b.color = [0.3, 0.3, 0.33]; b.friction = 0.3; b.asleep = true;
            world.addBall(prev, b, ax, ay, 0);
            links.push(b); prev = b; ax += d[0] * L; ay += d[1] * L;
        }
        const r = 1.0, bb = world.addSphere(r, 3400);
        bb.x = ax + d[0] * r; bb.y = ay + d[1] * r; bb.z = 0; bb.kind = 3; bb.color = [0.22, 0.22, 0.25]; bb.friction = 0.4; bb.asleep = true;
        world.addBall(prev, bb, ax, ay, 0);
        ball = bb;
        // The crane: a mast and an arm, drawn only
        props.push({ x: CRANE[0] - 1.5, y: CRANE[1] / 2, z: 0, hx: 0.6, hy: CRANE[1] / 2, hz: 0.6, c: [0.9, 0.7, 0.1] });
        props.push({ x: CRANE[0] - 0.7, y: CRANE[1] + 0.1, z: 0, hx: 1.6, hy: 0.25, hz: 0.25, c: [0.9, 0.7, 0.1] });
    }
    function releaseBall() {
        if (st.released) return;
        st.released = true; st.relT = st.t;
        for (const b of links.concat([ball])) world.wake(b.i);
        Lab.emit("charge", { x: st.w / 2, y: st.h / 2, phase: "ball", power: 1 });
    }

    // A charge: where, and when it goes off
    function placeCharge(x, y, z) {
        if (charges.length >= 14) return;
        charges.push({ x, y, z, fire: -1, done: false });
        const p = project(x, y, z);
        Lab.emit("charge", { x: p[0], y: p[1], phase: "placed", power: 0.3 });
    }
    function detonate(delay) {
        let t = delay || 0;
        for (const c of charges) if (c.fire < 0) { c.fire = st.t + t; t += 0.12; }
        st.fired = true;
    }
    // A blast: breaks the welds within r and pushes the pieces within 2.5 r away
    function blast(x, y, z, r, v0) {
        world.breakWelds(x, y, z, r);
        const B = world.B, R = r * 2.5;
        for (let i = 1; i < world.n; i++) {
            const o = i * ST;
            if (B[o + ASL] == 2 || B[o + IM] == 0) continue;
            const dx = B[o + X] - x, dy = B[o + Y] - y, dz = B[o + Z] - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (d > R) continue;
            world.wake(i);
            const k = 1 - d / R, s = v0 * k * k / (d + 0.3);
            B[o + VX] += dx * s; B[o + VY] += dy * s + v0 * 0.15 * k; B[o + VZ] += dz * s;
            B[o + WX] += (dz * 0.2 - dy * 0.1) * s; B[o + WZ] += (dx * 0.1 - dz * 0.2) * s;
        }
        // Fire and a first cloud
        for (let i = 0; i < 60; i++) { const a = Math.random() * 6.28, e = Math.random() * 2 - 0.6, sp = 2 + Math.random() * 7; spawn(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 1, Math.sin(a) * Math.cos(e) * sp, -(0.5 + Math.random() * 0.5)); }
        for (let i = 0; i < 140; i++) { const a = Math.random() * 6.28, e = Math.random() * 2 - 0.5, sp = 1 + Math.random() * 6; spawn(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp, Math.sin(a) * Math.cos(e) * sp, 3 + Math.random() * 4); }
        for (const p of panels) { if (p.dead >= 0) continue; const o = p.par.i * ST; const dx = world.B[o] - x, dy = world.B[o + 1] - y, dz = world.B[o + 2] - z; if (dx * dx + dy * dy + dz * dz < 64) shatter(p, 4); }
        st.flash = 1;
        const p = project(x, y, z);
        Lab.emit("charge", { x: p[0], y: p[1], phase: "fired", power: 1 });
    }

    // A pane breaks into shards (particles, not bodies) that fly out along its normal and fall
    function shatter(p, speed) {
        if (p.dead >= 0 || st.replay) return;
        p.dead = st.t;
        const B = world.B, o = p.par.i * ST, qx = B[o + QX], qy = B[o + QY], qz = B[o + QZ], qw = B[o + QW];
        const c = rotate(qx, qy, qz, qw, p.ox, p.oy, p.oz), x = B[o] + c[0], y = B[o + 1] + c[1], z = B[o + 2] + c[2];
        const nx = p.hx < 0.1 ? Math.sign(p.ox) : 0, nz = p.hz < 0.1 ? Math.sign(p.oz) : 0, sp = 1.5 + Math.min(6, speed || 0);
        for (let i = 0; i < 12; i++) {
            const u = (Math.random() * 2 - 1), v = (Math.random() * 2 - 1);
            spawn(x + (nz ? u * p.hx : 0), y + v * p.hy, z + (nx ? u * p.hz : 0), nx * sp * (0.4 + Math.random()) + (Math.random() - 0.5) * 2, Math.random() * 2.5, nz * sp * (0.4 + Math.random()) + (Math.random() - 0.5) * 2, 102 + Math.random() * 2);
        }
        if (st.glassEv < 3) { st.glassEv++; const q = project(x, y, z); Lab.emit("break", { x: q[0], y: q[1], speed: 300 + Math.min(1200, (speed || 0) * 120), size: 0.2, material: "glass" }); }
    }
    function rotate(qx, qy, qz, qw, x, y, z) {
        const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
        return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
    }
    // The panes of this frame, from the pose of their slab piece (live, or interpolated in the replay)
    function fillPanes(rp) {
        const B = world.B, a = rp ? rp.f - Math.floor(rp.f) : 0, GL = [0.9, 0.95, 1];
        for (const p of panels) {
            if (rp ? (p.dead >= 0 && rp.clock >= p.dead) : p.dead >= 0) continue;
            const i = p.par.i, o = i * ST;
            let x, y, z, qx, qy, qz, qw;
            if (!rp) { x = B[o]; y = B[o + 1]; z = B[o + 2]; qx = B[o + QX]; qy = B[o + QY]; qz = B[o + QZ]; qw = B[o + QW]; }
            else {
                const q = 7 * i, p0 = rp.p0, p1 = rp.p1, sg = (p0[q + 3] * p1[q + 3] + p0[q + 4] * p1[q + 4] + p0[q + 5] * p1[q + 5] + p0[q + 6] * p1[q + 6]) < 0 ? -1 : 1;
                x = p0[q] + (p1[q] - p0[q]) * a; y = p0[q + 1] + (p1[q + 1] - p0[q + 1]) * a; z = p0[q + 2] + (p1[q + 2] - p0[q + 2]) * a;
                qx = p0[q + 3] + (sg * p1[q + 3] - p0[q + 3]) * a; qy = p0[q + 4] + (sg * p1[q + 4] - p0[q + 4]) * a; qz = p0[q + 5] + (sg * p1[q + 5] - p0[q + 5]) * a; qw = p0[q + 6] + (sg * p1[q + 6] - p0[q + 6]) * a;
                const l = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw); qx *= l; qy *= l; qz *= l; qw *= l;
            }
            const c = rotate(qx, qy, qz, qw, p.ox, p.oy, p.oz);
            putQ(5, x + c[0], y + c[1], z + c[2], qx, qy, qz, qw, p.hx, p.hy, p.hz, GL);
        }
    }
    // Panes whose slab moved shatter; a blast shatters the ones near it
    function checkPanes() {
        const B = world.B;
        for (const p of panels) {
            if (p.dead >= 0) continue;
            const o = p.par.i * ST, dx = B[o] - p.x0, dy = B[o + 1] - p.y0, dz = B[o + 2] - p.z0, d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > 0.012) shatter(p, Math.sqrt(B[o + VX] * B[o + VX] + B[o + VY] * B[o + VY] + B[o + VZ] * B[o + VZ]));
        }
    }

    /* ----------------------------------------------------------------------- dust */
    function spawn(x, y, z, vx, vy, vz, life) {
        if (st.replay) return;
        const a = dust.a, k = dust.head * 8;
        a[k] = x; a[k + 1] = y; a[k + 2] = z; a[k + 3] = st.t; a[k + 4] = vx; a[k + 5] = vy; a[k + 6] = vz; a[k + 7] = life;
        dust.head = (dust.head + 1) % NP; dust.total++;
    }
    function onBreak(a, b, x, y, z, load) {
        if (!st.glassEv) st.glassEv = 0;
        const k = Math.min(1, load / 4000);
        for (let i = 0; i < 2; i++) spawn(x + Math.random() * 0.3 - 0.15, y, z + Math.random() * 0.3 - 0.15, Math.random() * 3 - 1.5, Math.random() * 2, Math.random() * 3 - 1.5, 3 + Math.random() * 4 + k * 2);
        if (st.evFrame < 5) {
            st.evFrame++;
            const p = project(x, y, z);
            Lab.emit("break", { x: p[0], y: p[1], speed: 200 + k * 1500, size: 0.4 + 0.6 * k, material: "concrete" });
        }
    }
    function onImpact(a, b, x, y, z, speed) {
        if (speed < 3.5) return;
        if (st.dustBudget <= 0) return;
        const n = Math.min(8, 2 + (speed | 0) / 3);
        st.dustBudget -= n;
        for (let i = 0; i < n; i++) spawn(x + Math.random() - 0.5, y + 0.1, z + Math.random() - 0.5, Math.random() * 5 - 2.5, Math.random() * 1.5 + 0.3, Math.random() * 5 - 2.5, 4 + Math.random() * 5);
        if (speed > 6 && st.t - st.lastEv > 0.05) {
            st.lastEv = st.t;
            const p = project(x, y, z), ball_ = a === ball || b === ball;
            Lab.emit("impact", { x: p[0], y: p[1], speed: speed * 60, kind: ball_ ? "ball" : a.isGround || b.isGround ? "ground" : "slab", material: ball_ ? "metal" : "stone" });
        }
    }
    function project(x, y, z) {
        if (!viewProj) return [st.w / 2, st.h / 2];
        const m = viewProj, cx = m[0] * x + m[4] * y + m[8] * z + m[12], cw = m[3] * x + m[7] * y + m[11] * z + m[15], cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        if (cw <= 0.01) return [st.w / 2, st.h / 2];
        return [(cx / cw * 0.5 + 0.5) * st.w, (1 - (cy / cw * 0.5 + 0.5)) * st.h];
    }

    /* ----------------------------------------------------------------------- the replay */
    // Frames of the last 5 s: the pose (7 floats, Float32) of the bodies that were awake; `base` is the pose of everyone
    // before the oldest frame, and what a frame drops from the ring is folded into it
    function recInit() {
        const n = world.n, cap = Math.max(n, 1);
        rec = { n, base: new Float32Array(7 * cap), frames: [], head: 0, count: 0, cap };
        const B = world.B;
        for (let i = 1; i < n; i++) { const o = i * ST, k = 7 * i; rec.base[k] = B[o + X]; rec.base[k + 1] = B[o + Y]; rec.base[k + 2] = B[o + Z]; rec.base[k + 3] = B[o + QX]; rec.base[k + 4] = B[o + QY]; rec.base[k + 5] = B[o + QZ]; rec.base[k + 6] = B[o + QW]; }
        for (let f = 0; f < REC; f++) rec.frames.push({ ids: new Uint16Array(cap), data: new Float32Array(7 * cap), n: 0, t: 0 });
    }
    function recFrame() {
        const B = world.B, n = rec.n;
        let fr;
        if (rec.count < REC) fr = rec.frames[(rec.head + rec.count++) % REC];
        else {
            // The oldest frame goes into the base
            fr = rec.frames[rec.head]; rec.head = (rec.head + 1) % REC;
            for (let j = 0; j < fr.n; j++) { const id = fr.ids[j]; for (let c = 0; c < 7; c++) rec.base[7 * id + c] = fr.data[7 * j + c]; }
        }
        let m = 0;
        for (let i = 1; i < n; i++) {
            const o = i * ST;
            if (B[o + ASL] != 0) continue;
            fr.ids[m] = i; const k = 7 * m++;
            fr.data[k] = B[o + X]; fr.data[k + 1] = B[o + Y]; fr.data[k + 2] = B[o + Z]; fr.data[k + 3] = B[o + QX]; fr.data[k + 4] = B[o + QY]; fr.data[k + 5] = B[o + QZ]; fr.data[k + 6] = B[o + QW];
        }
        fr.n = m; fr.t = st.t;
    }
    function startReplay(speed) {
        if (!rec || rec.count < 10 || st.replay) return;
        const p0 = new Float32Array(rec.base), p1 = new Float32Array(rec.base);
        st.replay = { f: 0, k: -1, p0, p1, speed: speed || 0.3, yaw: st.yaw + 2.2, t: rec.frames[rec.head].t };
        applyFrame(st.replay, 0);
        st.replay.k = 0;
        Lab.emit("replay", { x: st.w / 2, y: st.h / 2, phase: "start", frames: rec.count });
    }
    function applyFrame(rp, f) {
        const fr = rec.frames[(rec.head + f) % REC], P = rp.p1;
        rp.p0.set(P);
        for (let j = 0; j < fr.n; j++) { const id = fr.ids[j]; for (let c = 0; c < 7; c++) P[7 * id + c] = fr.data[7 * j + c]; }
        rp.tk = fr.t;
    }
    function replayStep(dt) {
        const rp = st.replay;
        rp.f += dt * 60 * rp.speed;
        while (rp.k + 1 <= Math.floor(rp.f) && rp.k + 1 < rec.count) { rp.k++; applyFrame(rp, rp.k); }
        if (rp.f >= rec.count - 1) { st.replay = null; st.replayDone = st.t; Lab.emit("replay", { x: st.w / 2, y: st.h / 2, phase: "end" }); return; }
        const fr = rec.frames[(rec.head + rp.k) % REC], fr0 = rec.frames[(rec.head + Math.max(0, rp.k - 1)) % REC];
        rp.clock = fr0.t + (fr.t - fr0.t) * (rp.f - Math.floor(rp.f));
    }
    // Writes the instances of a replay: the interpolated pose of every body
    function fillReplay() {
        const rp = st.replay, B = world.B, n = rec.n, a = rp.f - Math.floor(rp.f), p0 = rp.p0, p1 = rp.p1, col = world.col;
        counts.fill(0);
        for (let i = 1; i < n; i++) {
            const o = i * ST, s = B[o + 47], arr = arrs[s], k = 13 * counts[s];
            if (!arr || k + 13 > arr.length) continue;
            counts[s]++;
            const q = 7 * i;
            arr[k] = p0[q] + (p1[q] - p0[q]) * a; arr[k + 1] = p0[q + 1] + (p1[q + 1] - p0[q + 1]) * a; arr[k + 2] = p0[q + 2] + (p1[q + 2] - p0[q + 2]) * a;
            let dot = p0[q + 3] * p1[q + 3] + p0[q + 4] * p1[q + 4] + p0[q + 5] * p1[q + 5] + p0[q + 6] * p1[q + 6]; const sg = dot < 0 ? -1 : 1;
            let x = p0[q + 3] + (sg * p1[q + 3] - p0[q + 3]) * a, y = p0[q + 4] + (sg * p1[q + 4] - p0[q + 4]) * a, z = p0[q + 5] + (sg * p1[q + 5] - p0[q + 5]) * a, w = p0[q + 6] + (sg * p1[q + 6] - p0[q + 6]) * a;
            const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
            arr[k + 3] = x * l; arr[k + 4] = y * l; arr[k + 5] = z * l; arr[k + 6] = w * l;
            arr[k + 7] = B[o + HX]; arr[k + 8] = B[o + HY]; arr[k + 9] = B[o + HZ];
            arr[k + 10] = col[3 * i]; arr[k + 11] = col[3 * i + 1]; arr[k + 12] = col[3 * i + 2];
        }
    }

    /* ----------------------------------------------------------------------- picking */
    // The piece under a point of the view: the ray against every box
    function pick(px, py) {
        if (!viewProj) return null;
        const w = st.w, h = st.h, asp = w / h, th = Math.tan(fov / 2);
        const f = norm([tgtP[0] - eye[0], tgtP[1] - eye[1], tgtP[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f);
        const nx = (px / w * 2 - 1) * th * asp, ny = (1 - py / h * 2) * th;
        const d = norm([f[0] + rt[0] * nx + up[0] * ny, f[1] + rt[1] * nx + up[1] * ny, f[2] + rt[2] * nx + up[2] * ny]);
        const B = world.B;
        let best = 1e9, bn = null;
        for (let i = 1; i < world.n; i++) {
            const o = i * ST, kd = B[o + 47];
            if (kd > 1 || B[o + ASL] == 2) continue;
            const R = o + R0, rx = B[o] - eye[0], ry = B[o + 1] - eye[1], rz = B[o + 2] - eye[2];
            // The ray in the frame of the box
            const ox = -(B[R] * rx + B[R + 3] * ry + B[R + 6] * rz), oy = -(B[R + 1] * rx + B[R + 4] * ry + B[R + 7] * rz), oz = -(B[R + 2] * rx + B[R + 5] * ry + B[R + 8] * rz);
            const dx = B[R] * d[0] + B[R + 3] * d[1] + B[R + 6] * d[2], dy = B[R + 1] * d[0] + B[R + 4] * d[1] + B[R + 7] * d[2], dz = B[R + 2] * d[0] + B[R + 5] * d[1] + B[R + 8] * d[2];
            let t0 = 0, t1 = best;
            for (let a = 0; a < 3; a++) {
                const o_ = a == 0 ? ox : a == 1 ? oy : oz, d_ = a == 0 ? dx : a == 1 ? dy : dz, hh = B[o + HX + a];
                if (Math.abs(d_) < 1e-9) { if (Math.abs(o_) > hh) { t1 = -1; break; } continue; }
                let ta = (-hh - o_) / d_, tb = (hh - o_) / d_; if (ta > tb) { const s = ta; ta = tb; tb = s; }
                if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
                if (t0 > t1) break;
            }
            if (t0 <= t1 && t1 > 0 && t0 < best) { best = t0; bn = i; }
        }
        // The ground
        if (d[1] < -1e-4) { const t = -eye[1] / d[1]; if (t > 0 && t < best) { best = t; bn = 0; } }
        if (bn === null) return null;
        return [eye[0] + d[0] * best, eye[1] + d[1] * best, eye[2] + d[2] * best, bn];
    }

    /* ----------------------------------------------------------------------- GL */
    function makeTargets(gl, w, h) {
        st.pp = false;
        try {
            if (target) { gl.deleteFramebuffer(target.msaa); gl.deleteFramebuffer(target.res); gl.deleteRenderbuffer(target.rc); gl.deleteRenderbuffer(target.rd); gl.deleteTexture(target.tex); }
            const rc = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rc); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, w, h);
            const rd = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rd); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, w, h);
            const msaa = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, msaa);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rc);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rd);
            const s1 = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            const res = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, res);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            const s2 = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            target = { msaa, res, rc, rd, tex, w, h };
            st.pp = s1 == gl.FRAMEBUFFER_COMPLETE && s2 == gl.FRAMEBUFFER_COMPLETE;
            if (!st.pp) console.log("[demolition] post targets incomplete: " + s1 + " " + s2);
        } catch (e) { console.log("[demolition] post targets: " + e); }
    }
    function enter(view) {
        if (!st.canvas) {
            const c = new Canvas(800, 600);
            c.position = "relative"; c.left = 0; c.top = 0;
            st.canvas = c;
            const gl = st.gl = c.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });
            prog = program(gl, VS, FS, ["u_vp", "u_lvp", "u_shadow", "u_eye", "u_light", "u_mode", "u_texel", "u_cap"], "main");
            shadowProg = program(gl, SVS, SFS, ["u_lvp", "u_cap"], "shadow");
            skyProg = program(gl, SKY_VS, SKY_FS, ["u_fwd", "u_right", "u_up", "u_scale"], "sky");
            postProg = program(gl, POST_VS, POST_FS, ["u_tex", "u_flash", "u_time", "u_replay", "u_ratio"], "post");
            dustProg = program(gl, DUST_VS, DUST_FS, ["u_vp", "u_lvp", "u_time", "u_scale", "u_ratio", "u_shadow", "u_ldir"], "dust");
            const meshes = [cubeMesh(), cubeMesh(), cubeMesh(), sphereMesh(20), capsuleMesh(12), cubeMesh()];
            for (let i = 0; i < SLOTS.length; i++) {
                arrs[i] = new Float32Array(13 * SLOTS[i]);
                const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arrs[i].byteLength, gl.DYNAMIC_DRAW);
                insts[i] = b; vaos[i] = makeVAO(gl, meshes[i], b);
            }
            const gq = { v: new Float32Array([-1, 0, -1, 0, 1, 0, 0, 0, 1, 0, -1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, -1, 0, 1, 0, 1, 0, 0, 1]), idx: new Uint16Array([0, 2, 1, 0, 3, 2]) };
            const gi = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, gi);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, 0, 0, 1, 600, 1, 600, 1, 1, 1]), gl.STATIC_DRAW);
            groundVAO = makeVAO(gl, gq, gi);
            const q = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            skyVAO = gl.createVertexArray(); gl.bindVertexArray(skyVAO);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(null);
            // The ring of births of the dust
            dustBuf = { vao: gl.createVertexArray(), buf: gl.createBuffer() };
            gl.bindVertexArray(dustBuf.vao); gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf.buf);
            gl.bufferData(gl.ARRAY_BUFFER, dust.a.byteLength, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
            gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
            gl.bindVertexArray(null);
            shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SMAP, SMAP, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
            gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            st.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
            console.log("[demolition] webgl2, depth shadow map " + SMAP + ", gpu timer " + (st.timer ? "yes" : "no"));
        }
        view.add(st.canvas);
    }
    function leave() { if (st.canvas && st.canvas.getParent()) st.canvas.getParent().remove(st.canvas); }
    function init(w, h) {
        st.w = w; st.h = h;
        st.canvas.width = w; st.canvas.height = h;
        // The pixels of the picture (the layout, the mouse and project() are in points)
        st.pw = st.gl.drawingBufferWidth; st.ph = st.gl.drawingBufferHeight; st.ratio = st.pw / w;
        makeTargets(st.gl, st.pw, st.ph);
        if (!st.ready) build();      // a resize keeps the scene
        st.ready = true;
    }
    function putQ(slot, x, y, z, qx, qy, qz, qw, hx, hy, hz, c) {
        const k = 13 * counts[slot], a = arrs[slot];
        if (k + 13 > a.length) return;
        a[k] = x; a[k + 1] = y; a[k + 2] = z; a[k + 3] = qx; a[k + 4] = qy; a[k + 5] = qz; a[k + 6] = qw; a[k + 7] = hx; a[k + 8] = hy; a[k + 9] = hz; a[k + 10] = c[0]; a[k + 11] = c[1]; a[k + 12] = c[2];
        counts[slot]++;
    }
    function put(slot, x, y, z, hx, hy, hz, c) {
        const k = 13 * counts[slot], a = arrs[slot];
        if (k + 13 > a.length) return;
        a[k] = x; a[k + 1] = y; a[k + 2] = z; a[k + 3] = 0; a[k + 4] = 0; a[k + 5] = 0; a[k + 6] = 1; a[k + 7] = hx; a[k + 8] = hy; a[k + 9] = hz; a[k + 10] = c[0]; a[k + 11] = c[1]; a[k + 12] = c[2];
        counts[slot]++;
    }

    function render(dt) {
        if (!st.ready) return;
        const gl = st.gl, w = st.w, h = st.h, rp = st.replay;
        if (st.timer) {
            const q = queries[0];
            if (q && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
                if (!gl.getParameter(st.timer.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gpuMs = gpuMs ? gpuMs * 0.95 + ms * 0.05 : ms; }
                gl.deleteQuery(q); queries.shift();
            }
        }
        let timing = null;
        if (st.timer && queries.length == 0) { timing = gl.createQuery(); gl.beginQuery(st.timer.TIME_ELAPSED_EXT, timing); }
        if (rp) replayStep(dt);
        const live = !st.replay;
        if (live) world.fillSlots(arrs, counts); else fillReplay();
        // Props and charges (the charges blink)
        const blink = 0.5 + 0.5 * Math.sin(st.t * 16);
        fillPanes(rp);
        for (const p of props) put(2, p.x, p.y, p.z, p.hx, p.hy, p.hz, p.c);
        for (const c of charges) if (!c.done) put(2, c.x, c.y, c.z, 0.2, 0.12, 0.2, [1, 0.12 + 0.2 * blink, 0.1]);
        for (let i = 0; i < SLOTS.length; i++) if (counts[i]) { gl.bindBuffer(gl.ARRAY_BUFFER, insts[i]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arrs[i].subarray(0, 13 * counts[i])); }
        // The dust that was born since the last frame
        if (dust.up != dust.total) {
            gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf.buf);
            const n = Math.min(NP, dust.total - dust.up), end = dust.head, start = ((end - n) % NP + NP) % NP;
            if (start < end || n == 0) gl.bufferSubData(gl.ARRAY_BUFFER, start * 32, dust.a.subarray(start * 8, end * 8));
            else { gl.bufferSubData(gl.ARRAY_BUFFER, start * 32, dust.a.subarray(start * 8, NP * 8)); gl.bufferSubData(gl.ARRAY_BUFFER, 0, dust.a.subarray(0, end * 8)); }
            dust.up = dust.total;
        }
        // The camera orbits the building; in the replay it is lower and goes the other way
        let yaw, dist, ele, ty;
        if (rp) { rp.yaw -= dt * 0.12; yaw = rp.yaw + st.yawOff; dist = 40; ele = 0.12 + st.pitchOff; ty = 6; }
        else {
            if (Lab.auto) st.yaw += dt * 0.05;
            yaw = st.yaw + st.yawOff; dist = 56; ele = 0.22 + st.pitchOff; ty = 8;
        }
        if (!st.down) { st.yawOff *= Math.max(0, 1 - dt * 0.4); st.pitchOff *= Math.max(0, 1 - dt * 0.4); }
        const ce = Math.cos(ele), want = [tgtP[0], ty, 0];
        const E = [Math.sin(yaw) * ce * dist, ty + Math.sin(ele) * dist, Math.cos(yaw) * ce * dist];
        if (!st.eye) { st.eye = E.slice(); }
        const kk = 1 - Math.exp(-5 * dt);
        for (let i = 0; i < 3; i++) st.eye[i] += (E[i] - st.eye[i]) * kk;
        tgtP = [0, ty, 0]; eye = st.eye;
        fov = 0.8;
        const asp = w / h;
        viewProj = mul(perspective(fov, asp, 0.5, 700), lookAt(eye, tgtP, [0, 1, 0]));
        const L = norm([0.45, 0.8, 0.4]);
        const lightVP = mul(ortho(-34, 34, -34, 34, 10, 260), lookAt([L[0] * 100, 8 + L[1] * 100, L[2] * 100], [0, 8, 0], [0, 1, 0]));
        const drawSlots = (shadow) => {
            for (let i = 0; i < SLOTS.length; i++) {
                if (!counts[i]) continue;
                if (shadow) gl.uniform1f(shadowProg.u.u_cap, i == 4 ? 1 : 0);
                else { gl.uniform1f(prog.u.u_cap, i == 4 ? 1 : 0); gl.uniform1f(prog.u.u_mode, [0, 0, 2, 3, 3, 5][i]); }
                gl.bindVertexArray(vaos[i].vao); gl.drawElementsInstanced(gl.TRIANGLES, vaos[i].n, gl.UNSIGNED_SHORT, 0, counts[i]);
            }
        };
        // 1. The shadow map
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, SMAP, SMAP);
        gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
        gl.colorMask(false, false, false, false);
        gl.useProgram(shadowProg.p);
        gl.uniformMatrix4fv(shadowProg.u.u_lvp, false, lightVP);
        drawSlots(true);
        gl.colorMask(true, true, true, true);
        gl.disable(gl.CULL_FACE);
        // 2. The scene, multisampled
        const pp = st.pp && target && target.w == st.pw && target.h == st.ph;
        gl.bindFramebuffer(gl.FRAMEBUFFER, pp ? target.msaa : null);
        gl.viewport(0, 0, st.pw, st.ph);
        gl.clearColor(0.1, 0.08, 0.16, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(skyProg.p);
        const f = norm([tgtP[0] - eye[0], tgtP[1] - eye[1], tgtP[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f), th = Math.tan(fov / 2);
        gl.uniform3f(skyProg.u.u_fwd, f[0], f[1], f[2]); gl.uniform3f(skyProg.u.u_right, rt[0], rt[1], rt[2]); gl.uniform3f(skyProg.u.u_up, up[0], up[1], up[2]); gl.uniform2f(skyProg.u.u_scale, th * asp, th);
        gl.bindVertexArray(skyVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.enable(gl.DEPTH_TEST);
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u.u_vp, false, viewProj);
        gl.uniformMatrix4fv(prog.u.u_lvp, false, lightVP);
        gl.uniform3f(prog.u.u_eye, eye[0], eye[1], eye[2]);
        gl.uniform3f(prog.u.u_light, L[0], L[1], L[2]);
        gl.uniform1f(prog.u.u_texel, 1 / SMAP);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.uniform1i(prog.u.u_shadow, 0);
        gl.uniform1f(prog.u.u_cap, 0); gl.uniform1f(prog.u.u_mode, 1);
        gl.bindVertexArray(groundVAO.vao); gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, 1);
        drawSlots(false);
        // The dust and the fire: points that read their birth, depth tested, not written
        gl.useProgram(dustProg.p);
        gl.uniformMatrix4fv(dustProg.u.u_vp, false, viewProj);
        gl.uniform1f(dustProg.u.u_time, rp ? (rp.clock || 0) : st.t);
        gl.uniform1f(dustProg.u.u_scale, h / (2 * th)); gl.uniform1f(dustProg.u.u_ratio, st.ratio);
        gl.uniformMatrix4fv(dustProg.u.u_lvp, false, lightVP);
        gl.uniform3f(dustProg.u.u_ldir, L[0] * rt[0] + L[1] * rt[1] + L[2] * rt[2], L[0] * up[0] + L[1] * up[1] + L[2] * up[2], -(L[0] * f[0] + L[1] * f[1] + L[2] * f[2]));
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.uniform1i(dustProg.u.u_shadow, 0);
        gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(dustBuf.vao); gl.drawArrays(gl.POINTS, 0, Math.min(NP, dust.total));
        gl.disable(gl.BLEND); gl.depthMask(true);
        gl.bindVertexArray(null);
        // 3. Resolve, then the last pass
        if (pp) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.msaa); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.res);
            gl.blitFramebuffer(0, 0, st.pw, st.ph, 0, 0, st.pw, st.ph, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, st.pw, st.ph);
            gl.disable(gl.DEPTH_TEST);
            gl.useProgram(postProg.p);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, target.tex); gl.uniform1i(postProg.u.u_tex, 0);
            gl.uniform1f(postProg.u.u_flash, st.flash || 0);
            gl.uniform1f(postProg.u.u_replay, rp ? 1 : 0);
            gl.uniform1f(postProg.u.u_time, st.t % 10); gl.uniform1f(postProg.u.u_ratio, st.ratio);
            gl.bindVertexArray(skyVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
            gl.enable(gl.DEPTH_TEST);
        }
        st.flash = Math.max(0, (st.flash || 0) - dt * 4);
        if (timing) { gl.endQuery(st.timer.TIME_ELAPSED_EXT); queries.push(timing); }
    }

    /* ----------------------------------------------------------------------- the simulation and the demo */
    function stepWorld() {
        world.begin(DT); while (!world.advance(1500));
    }
    function afterStep() {
        st.t += DT; st.steps++;
        recFrame();
        if ((st.steps & 1) == 0) checkPanes();
        // Charges that go off
        for (const c of charges) if (!c.done && c.fire >= 0 && st.t >= c.fire) { c.done = true; blast(c.x, c.y, c.z, 1.7, 15); }
        // The collapse: the roof has dropped
        const B = world.B;
        if (!st.collapsed && B[roof.i * ST + Y] < roofY0 - 1.2) {
            st.collapsed = true; st.collapseT = st.t;
            Lab.emit("collapse", { x: st.w / 2, y: st.h * 0.4, phase: "start", mass: totalMass, floors: FLOORS });
        }
        if (st.collapsed) {
            st.still = world.awake < 40 ? st.still + DT : 0;
            if (!st.finished && st.still > 1.5) { st.finished = true; Lab.emit("collapse", { x: st.w / 2, y: st.h * 0.6, phase: "done", mass: totalMass, floors: FLOORS }); }
        }
    }
    function director() {
        // The auto demo: even cycles charges, odd ones the ball; then the replay and the next building
        const t = st.t;
        if (st.cycle % 2 == 0) {
            if (st.phase == 0 && t > 1.5) st.phase = 1;
            if (st.phase == 1) {
                const i = charges.length;
                if (i < 10 && t > 1.5 + i * 0.22) {
                    const c = cols.filter((q) => q.f == 0)[(i * 5) % 12];
                    placeCharge(sx(c.ci) + (i % 2 ? 0.5 : -0.5), 1.0, sz(c.ck));
                } else if (i >= 10 && t > 5.0) { detonate(0); st.phase = 2; }
            }
        } else if (st.phase == 0 && t > 2.5) { releaseBall(); st.phase = 2; }
        if (st.phase == 2 && st.finished === undefined) st.finished = false;
        // The replay, once the building is down and the dust is settling
        if (st.collapsed && st.phase == 2 && !st.replayDone && st.t - st.collapseT > 2.2 && !st.replay) { st.phase = 3; startReplay(0.3); }
        if (st.replayDone && !st.replay && st.t - st.replayDone > 0 && st.phase == 3) { st.phase = 4; st.endT = st.t; }
        if (st.phase == 4 && st.replayWait === undefined) st.replayWait = 0;
        if (st.phase == 4) { st.replayWait += DT; if (st.replayWait > 1.5) { st.cycle++; build(); st.replayWait = undefined; st.replayDone = 0; st.finished = undefined; st.released = false; } }
        else if (st.phase == 2 && st.t > 40) { st.cycle++; build(); st.replayDone = 0; st.finished = undefined; st.released = false; }
    }
    // Test options: --demo-cycle=1 starts with the ball, --demo-click=x,y,t clicks the view (what a pointer up does) at t seconds
    const CLICK = (process.argv.find((a) => a.startsWith("--demo-click=")) || "").slice(13).split(",").map(Number);
    const CYCLE0 = +((process.argv.find((a) => a.startsWith("--demo-cycle=")) || "=0").split("=")[1]);
    function step(dt) {
        if (!st.ready) return;
        if (st.tick == 0 && st.cycle == 0 && CYCLE0) st.cycle = CYCLE0;
        if (CLICK.length == 3 && !st.clicked && st.t > CLICK[2]) { st.clicked = true; st.down = { x: CLICK[0], y: CLICK[1] }; st.moved = 0; scene.up(); }
        st.tick++; st.evFrame = 0; st.glassEv = 0; st.dustBudget = 140;
        if (st.replay) return;
        owed = Math.min(owed + dt, 0.1);
        const t0 = performance.now();
        do {
            if (!pending) {
                if (owed < DT) break;
                owed -= DT;
                if (Lab.auto) director();
                if (st.replay) return;
                world.begin(DT); pending = true;
            }
            if (world.advance(1500)) { pending = false; afterStep(); }
        } while (performance.now() - t0 < BUDGET);
        if (STAT) {
            const el = performance.now() - t0;
            if (st.worst == null || el > st.worst) st.worst = el;
        }
    }

    const scene = {
        id: "demolition", name: "Demolition",
        enter, leave, init, step, render,
        state: st,
        test: { build, blast, step: () => { stepWorld(); afterStep(); }, world: () => world, slabs: () => slabs, cols: () => cols, placeCharge, detonate, startReplay, releaseBall, charges: () => charges, chain: () => ({ links, ball }), rec: () => rec, st },
        audio() {
            const live = world ? world.awake : 0;
            return { motion: Math.min(1, live / 500), awake: live, dust: Math.min(1, (dust.total - 0) / 4000), collapse: st.collapsed ? 1 : 0, replay: !!st.replay, charges: charges.filter((c) => !c.done).length };
        },
        count: () => world ? world.n - 1 : 0,
        info: () => {
            const now = Date.now();
            if (STAT && (!st.sT || now - st.sT > 1000)) {
                if (st.sT) console.log("[demolition] t " + st.t.toFixed(1) + " fps " + Math.round(Lab.stat.fps) + " awake " + world.awake + " contacts " + world.nc + " joints " + world.nj + " charges " + charges.length + " dust " + Math.min(NP, dust.total) + " phase " + st.phase + " cycle " + st.cycle + (st.replay ? " replay " + st.replay.f.toFixed(0) : "") + " worstStep " + (st.worst || 0).toFixed(1) + " gpu " + gpuMs.toFixed(2));
                st.sT = now; st.worst = 0;
            }
            return (world ? world.awake : 0) + " awake, " + (world ? world.nj : 0) + " welds, " + (st.replay ? "replay" : "gpu " + gpuMs.toFixed(2));
        },
        down(x, y) { st.down = { x, y }; st.moved = 0; },
        move(x, y) {
            if (!st.down) return;
            st.moved += Math.abs(x - st.down.x) + Math.abs(y - st.down.y);
            st.yawOff -= (x - st.down.x) * 0.006; st.pitchOff = Math.max(-0.2, Math.min(0.9, st.pitchOff + (y - st.down.y) * 0.004));
            st.down = { x, y };
        },
        up() {
            if (st.down && st.moved < 6 && !st.replay) { const p = pick(st.down.x, st.down.y); if (p) placeCharge(p[0], Math.max(0.3, p[1]), p[2]); }
            st.down = null;
        },
        controls(add) {
            const mk = (label, fn) => { const b = UI.create("button", { variant: "secondary", size: "sm" }, label); b.on("press", fn); add(b); };
            mk("Detonate", () => detonate(0));
            mk("Wrecking ball", () => releaseBall());
            mk("Replay", () => startReplay(0.25));
            mk("Reset", () => { st.cycle = 0; build(); st.replayDone = 0; st.finished = undefined; st.released = false; });
        }
    };
    Lab.register(scene);
})();
