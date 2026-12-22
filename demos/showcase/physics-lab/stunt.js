/*
 * Stunt: a car with a raycast suspension on a course of ramps, walls of cardboard boxes and ragdolls, in WebGL 2.
 *   - the car is one box (physics3d.js) held up by four springs: each wheel casts a ray down the chassis (against the
 *     ground and the ramps) and pushes the chassis with a spring and a damper, then grips with a friction circle
 *     (side grip, engine, brakes) at the point of contact
 *   - a ragdoll is 11 bodies (boxes, capsules, a sphere) tied by 10 joints (ball joints, hinges at the elbows and knees)
 *   - the walls are boxes that sleep until something touches them
 *   - drawing: instanced (boxes, capsules, spheres, cylinders: one draw call each), depth texture shadow map that follows
 *     the car, 4x multisampled scene, and a post pass with the motion blur of the speed (a radial blur)
 * Keys: W A S D or the arrows, space brakes, R puts the car back on its wheels. Drag to look around.
 */
"use strict";

(() => {
    const { mul, perspective, ortho, norm, cross, lookAt, program, makeVAO, cubeMesh, sphereMesh, hsl, SKY_VS, SKY_FS } = Lab3D;
    const { ST, X, Y, Z, QX, QY, QZ, QW, VX, VY, VZ, WX, WY, WZ, R0, IM, ASL, applyImpulse, angEff } = PHYS3;
    const SMAP = 4096, BUDGET = 3, DT = 1 / 60;
    // The car
    const WR = 0.38, MAXLEN = 0.35, SPRING = 30000, DAMP = 4200, MU = 1.5, ENG = 9500, MAXS = 40;
    const SLOTS = [1500, 16, 16, 128, 400, 64, 8];
    const st = { w: 0, h: 0, canvas: null, gl: null, ready: false, t: 0, did: {}, tick: 0, down: null, moved: 0, yawOff: 0, camYaw: 0, keys: {}, steps: 0, pp: false, lastEv: -1 };
    let world = null, car = null, ramps = [], gid = 0, eye = [0, 5, -10], viewProj = null, fov = 0.9;
    let prog = null, shadowProg = null, skyProg = null, postProg = null, fbo = null, shadowTex = null, skyVAO = null, queries = [], gpuMs = 0;
    let vaos = [], insts = [], arrs = [], counts = new Int32Array(SLOTS.length), target = null;
    let pending = false, owed = 0;
    const STAT = process.argv.indexOf("--statstunt") != -1, SLOW = process.argv.indexOf("--slow") != -1 ? 0.25 : 1;

    /* ----------------------------------------------------------------------- shaders */
    const VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec3 a_nrm; layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 i_pos; layout(location = 4) in vec4 i_rot; layout(location = 5) in vec3 i_half; layout(location = 6) in vec3 i_col;
uniform mat4 u_vp; uniform mat4 u_lvp; uniform float u_cap;
out vec3 v_nrm; out vec2 v_uv; out vec3 v_col; out vec4 v_ls; out vec3 v_pos;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
    vec3 l = u_cap > 0.5 ? vec3(a_pos.x * i_half.x, a_pos.y * i_half.x + a_uv.x * i_half.y, a_pos.z * i_half.x) : a_pos * i_half;
    vec3 p = i_pos + rot(i_rot, l);
    v_nrm = rot(i_rot, a_nrm); v_uv = a_uv; v_col = i_col; v_pos = p;
    v_ls = u_lvp * vec4(p, 1.0);
    gl_Position = u_vp * vec4(p, 1.0);
}`;
    const FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 v_nrm; in vec2 v_uv; in vec3 v_col; in vec4 v_ls; in vec3 v_pos;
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
void main() {
    vec3 n = normalize(v_nrm);
    vec3 col = v_col;
    float spec = 0.0, rim = 0.0, shin = 24.0;
    if (u_mode < 0.5) {
        // cardboard box
        vec2 uv = v_uv;
        float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        float tape = 1.0 - smoothstep(0.05, 0.07, abs(uv.x - 0.5));
        float edge = 1.0 - smoothstep(0.0, 0.05, e);
        col *= 0.9 + 0.08 * sin(uv.y * 90.0);
        col = mix(col, vec3(0.78, 0.62, 0.38), tape * 0.8);
        col = mix(col, col * 0.55, edge * 0.7);
        spec = 0.03;
    } else if (u_mode < 1.5) {
        // asphalt and dirt
        float ax = abs(v_pos.x);
        float road = 1.0 - smoothstep(7.0, 7.3, ax);
        float n1 = fract(sin(dot(floor(v_pos.xz * 3.0), vec2(12.9, 78.2))) * 43758.5);
        vec3 asphalt = vec3(0.1, 0.1, 0.12) + 0.015 * n1;
        vec3 dirt = vec3(0.17, 0.12, 0.15) + 0.02 * n1;
        col = mix(dirt, asphalt, road);
        float edgeL = 1.0 - smoothstep(0.0, 0.12, abs(ax - 6.4));
        float dash = step(0.5, fract(v_pos.z / 8.0)) * (1.0 - smoothstep(0.08, 0.16, ax));
        col = mix(col, vec3(0.85), max(edgeL * road, dash * road) * 0.85);
        vec2 g = abs(fract(v_pos.xz / 4.0 - 0.5) - 0.5) * 2.0;
        float line = 1.0 - smoothstep(0.0, 0.03 + length(u_eye - v_pos) * 0.0004, min(g.x, g.y));
        col += vec3(0.05, 0.04, 0.09) * line * (1.0 - road);
        col = mix(col, vec3(0.05, 0.05, 0.08), smoothstep(90.0, 230.0, length(v_pos.xz - u_eye.xz)));
        spec = 0.04 * road;
    } else if (u_mode < 2.5) {
        spec = 1.0; rim = 0.6; shin = 70.0;          // paint
    } else if (u_mode < 3.5) {
        spec = 0.12; shin = 16.0;                    // matte
    } else if (u_mode < 4.5) {
        // hazard stripes of the ramps
        float s = step(0.5, fract((v_uv.x + v_uv.y) * 7.0));
        col = mix(vec3(0.95, 0.72, 0.08), vec3(0.07), s);
        spec = 0.1;
    } else {
        // a wheel: tire on the side, rim on the caps
        if (v_uv.x > 1.5) {
            vec2 p = v_uv - vec2(2.5, 0.5);
            float r = length(p) * 2.0, a = atan(p.y, p.x);
            float spokes = step(0.5, fract(a * 5.0 / 6.2832));
            vec3 rimc = mix(vec3(0.55, 0.57, 0.62), vec3(0.25, 0.26, 0.3), spokes * smoothstep(0.2, 0.3, r));
            col = r < 0.62 ? rimc : vec3(0.03);
            if (r < 0.14) col = vec3(0.7);
            spec = r < 0.62 ? 0.6 : 0.02;
        } else {
            col = vec3(0.03) + 0.015 * step(0.5, fract(v_uv.y * 24.0));
            spec = 0.02;
        }
    }
    float sh = shadowAt(n);
    float diff = max(dot(n, u_light), 0.0);
    vec3 hemi = mix(vec3(0.16, 0.14, 0.2), vec3(0.34, 0.38, 0.55), n.y * 0.5 + 0.5);
    vec3 view = normalize(u_eye - v_pos);
    vec3 hv = normalize(u_light + view);
    float sp = pow(max(dot(n, hv), 0.0), shin) * spec;
    vec3 lit = col * (hemi + vec3(1.0, 0.9, 0.75) * diff * sh * 1.05) + vec3(1.0, 0.95, 0.85) * sp * sh;
    lit += vec3(0.25, 0.35, 0.6) * pow(1.0 - max(dot(n, view), 0.0), 3.0) * rim;
    float d = length(u_eye - v_pos);
    lit = mix(lit, vec3(0.16, 0.12, 0.24), smoothstep(80.0, 240.0, d));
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
    const POST_FS = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex; uniform float u_blur; uniform float u_time; uniform float u_ratio; out vec4 o;
void main() {
    vec2 c = v_uv - vec2(0.5, 0.46);
    vec3 col = vec3(0.0);
    for (int i = 0; i < 12; i++) col += texture(u_tex, v_uv - c * u_blur * float(i) / 11.0).rgb;
    col /= 12.0;
    float v = 1.0 - 0.55 * dot(c, c) * (1.0 + u_blur * 8.0);
    col *= v;
    col = mix(col, col * vec3(1.06, 1.0, 0.94), 0.5);
    // (a grain is a point wide, whatever the pixels of the display)
    vec2 gp = u_ratio > 1.0 ? (floor(gl_FragCoord.xy / u_ratio) + 0.5) * u_ratio / vec2(textureSize(u_tex, 0)) : v_uv;
    float g = fract(sin(dot(gp * 900.0 + u_time, vec2(12.9, 78.2))) * 43758.5);
    col += (g - 0.5) * 0.02;
    o = vec4(col, 1.0);
}`;

    /* ----------------------------------------------------------------------- meshes */
    function cylinderMesh(seg) {
        const v = [], idx = [];
        for (let i = 0; i <= seg; i++) {
            const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
            v.push(-1, c, s, 0, c, s, 0, i / seg, 1, c, s, 0, c, s, 1, i / seg);
        }
        for (let i = 0; i < seg; i++) { const a = 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        for (const sx of [-1, 1]) {
            const base = v.length / 8;
            v.push(sx, 0, 0, sx, 0, 0, 2.5, 0.5);
            for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); v.push(sx, c, s, sx, 0, 0, 2.5 + 0.5 * c, 0.5 + 0.5 * s); }
            for (let i = 0; i < seg; i++) idx.push(base, base + 1 + i, base + 2 + i);
        }
        return { v: new Float32Array(v), idx: new Uint16Array(idx) };
    }
    // Unit sphere rings; a_uv.x is +1 on the upper half and -1 on the lower one: the shader moves each half along the segment
    function capsuleMesh(seg) {
        const v = [], idx = [], rings = [], H = seg / 2, around = 14;
        for (let i = 0; i <= H; i++) rings.push([i / seg * Math.PI, 1]);
        for (let i = H; i <= seg; i++) rings.push([i / seg * Math.PI, -1]);
        for (const [th, sg] of rings) for (let j = 0; j <= around; j++) {
            const ph = j / around * Math.PI * 2, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
            v.push(x, y, z, x, y, z, sg, 0);
        }
        for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < around; j++) { const a = i * (around + 1) + j, b = a + around + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
        return { v: new Float32Array(v), idx: new Uint16Array(idx) };
    }

    /* ----------------------------------------------------------------------- the world */
    function crateColor(i) { return hsl(0.08 + 0.03 * ((i * 7) % 5) / 5, 0.45, 0.5 + 0.08 * ((i * 3) % 4) / 4); }
    function ramp(x, z, len, width, angle, color) {
        const hl = len / 2, h = world.addStatic(width / 2, 0.2, hl);
        h.x = x; h.z = z; h.y = hl * Math.sin(angle) - 0.15;
        h.setAngle(1, 0, 0, -angle);
        h.kind = 1; h.color = color || [1, 1, 1]; h.friction = 0.8;
        ramps.push(h);
        return h;
    }
    function wall(cx, cz, cols, rows, depth, size, seed) {
        const s = size / 2;
        let n = 0;
        for (let r = 0; r < rows; r++) for (let d = 0; d < depth; d++) for (let c = 0; c < cols; c++) {
            const b = world.addBox(s, s, s, 110);
            b.x = cx + (c - (cols - 1) / 2 + (r % 2 ? 0.5 : 0)) * (size + 0.01); b.z = cz + (d - (depth - 1) / 2) * (size + 0.01); b.y = s + r * (size + 0.005) + 0.002;
            b.color = crateColor(n++ + seed); b.friction = 0.5; b.kind = 0; b.updateR();
            b.asleep = true;
        }
    }
    function pyramid(cx, cz, layers, size) {
        const s = size / 2;
        let n = 0;
        for (let l = 0; l < layers; l++) {
            const m = layers - l;
            for (let i = 0; i < m; i++) for (let k = 0; k < m; k++) {
                const b = world.addBox(s, s, s, 110);
                b.x = cx + (i - (m - 1) / 2) * (size + 0.01); b.z = cz + (k - (m - 1) / 2) * (size + 0.01); b.y = s + l * (size + 0.005) + 0.002;
                b.color = crateColor(n++); b.friction = 0.5; b.kind = 0; b.updateR(); b.asleep = true;
            }
        }
    }
    // A ragdoll standing at (x, z) turned by yaw, asleep until something touches it
    function ragdoll(x, z, yaw, suit, skin) {
        const g = ++gid, c = Math.cos(yaw), s = Math.sin(yaw);
        const pt = (ox, oy, oz) => [x + c * ox + s * oz, oy, z - s * ox + c * oz];
        const put = (h, ox, oy, oz, kind, col) => { const p = pt(ox, oy, oz); h.x = p[0]; h.y = p[1]; h.z = p[2]; h.setAngle(0, 1, 0, yaw); h.group = g; h.kind = kind; h.color = col; h.friction = 0.6; return h; };
        const parts = [];
        const pelvis = put(world.addBox(0.17, 0.1, 0.11, 500), 0, 1.05, 0, 3, suit);
        const chest = put(world.addBox(0.19, 0.22, 0.12, 450), 0, 1.37, 0, 3, suit);
        const head = put(world.addSphere(0.12, 600), 0, 1.74, 0, 5, skin);
        parts.push(pelvis, chest, head);
        const ball = (a, b, p) => { const q = pt(p[0], p[1], p[2]); world.addBall(a, b, q[0], q[1], q[2]); };
        const hinge = (a, b, p) => { const q = pt(p[0], p[1], p[2]); world.addHinge(a, b, q[0], q[1], q[2], c, 0, -s); };
        ball(chest, head, [0, 1.6, 0]); ball(chest, pelvis, [0, 1.15, 0]);
        for (const sx of [-1, 1]) {
            const ua = put(world.addCapsule(0.05, 0.13, 500), sx * 0.26, 1.37, 0, 4, suit);
            const fa = put(world.addCapsule(0.045, 0.13, 500), sx * 0.26, 1.015, 0, 4, skin);
            const th = put(world.addCapsule(0.08, 0.17, 500), sx * 0.09, 0.74, 0, 4, suit);
            const sh = put(world.addCapsule(0.065, 0.18, 500), sx * 0.09, 0.245, 0, 4, suit);
            parts.push(ua, fa, th, sh);
            ball(chest, ua, [sx * 0.26, 1.55, 0]); hinge(ua, fa, [sx * 0.26, 1.19, 0]);
            ball(pelvis, th, [sx * 0.09, 0.99, 0]); hinge(th, sh, [sx * 0.09, 0.49, 0]);
        }
        for (const p of parts) p.asleep = true;
    }
    function makeCar() {
        const body = world.addBox(0.9, 0.28, 2.0, 340);
        const sz = process.argv.find((a) => a.startsWith("--startz="));
        body.x = 0; body.y = 0.85; body.z = sz ? +sz.split("=")[1] : -140; if (sz) body.vz = 22; body.kind = 2; body.color = [0.86, 0.13, 0.1]; body.friction = 0.3; body.nosleep = 1; body.asleep = false;
        body.updateR();
        car = { body, steer: 0, speed: 0, rpm: 1000, gear: 1, thr: 0, brk: 0, skid: 0, grounded: 0, air: 0, flip: 0, wheels: [] };
        for (const [x, z] of [[-0.85, 1.35], [0.85, 1.35], [-0.85, -1.3], [0.85, -1.3]]) car.wheels.push({ x, y: -0.2, z, front: z > 0, s: 0.2, spin: 0, vspin: 0, on: false });
    }
    function build() {
        world = new World3();
        world.onImpact = onImpact; world.iterations = 10; world.cascade = true; world.sleepEps = 0.25;
        ramps = []; gid = 0; pending = false; owed = 0; st.did = {}; st.t = 0;
        // The course runs along +z
        ramp(0, -62, 12, 9, 0.28, [1, 1, 1]);
        wall(0, 22, 26, 9, 2, 0.6, 0);
        for (let i = 0; i < 7; i++) ragdoll(-3.6 + i * 1.2, 24.4 + (i % 2) * 0.9, 0.3 * ((i * 5) % 7) - 1, [0.95, 0.5 + 0.1 * (i % 3), 0.1], [0.9, 0.7, 0.55]);
        ramp(0, 62, 12, 9, 0.28, [1, 1, 1]);
        pyramid(0, 112, 5, 0.6);
        for (let i = 0; i < 5; i++) ragdoll(-5 + i * 2.5, 103 + (i % 2) * 1.5, 2.4 + i, [0.2, 0.6, 0.95], [0.85, 0.65, 0.5]);
        wall(0, 140, 22, 7, 2, 0.6, 3);
        for (let i = 0; i < 5; i++) ragdoll(-4 + i * 2, 144.6 + (i % 2) * 0.8, 0.2 * i, [0.5, 0.9, 0.3], [0.9, 0.72, 0.58]);
        // Boxes scattered along the road
        for (let i = 0; i < 50; i++) {
            const b = world.addBox(0.3, 0.3, 0.3, 110), z = -100 + i * 5.3, side = i % 2 ? 1 : -1;
            b.x = side * (9 + (i * 7) % 5); b.z = z; b.y = 0.3; b.kind = 0; b.color = crateColor(i); b.setAngle(0, 1, 0, i); b.asleep = true;
        }
        makeCar();
    }
    // The keyboard path: the window events and --drive-script both end here
    function keyInput(code, down) {
        if (!Lab.cur || Lab.cur.id != "stunt") return;
        st.keys[code] = down;
        if (!down) return;
        if ([65, 68, 83, 87, 37, 38, 39, 40, 32].indexOf(code) >= 0 && Lab.auto) { Lab.auto = false; if (Lab.autoSwitch) Lab.autoSwitch.checked = false; }
        if (code == 82 && car) rescue();
    }
    // --drive-script="0.5:W+,6:A+,6.4:A-,12:R": keys from a timeline (seconds of simulation), W A S D SPACE SHIFT R, + press, - release, none for a tap
    const KEYCODES = { W: 87, A: 65, S: 83, D: 68, SPACE: 32, SHIFT: 16, R: 82 };
    const DRIVE = (() => {
        const a = process.argv.find((x) => x.startsWith("--drive-script="));
        if (!a) return null;
        return a.slice(15).split(",").map((tok) => { const m = /^([\d.]+):([A-Z]+)([+-]?)$/.exec(tok.trim()); return m ? { t: +m[1], code: KEYCODES[m[2]], act: m[3] } : null; }).filter((x) => x && x.code).sort((p, q) => p.t - q.t);
    })();
    let driveI = 0;
    function driveScript() {
        while (DRIVE && driveI < DRIVE.length && DRIVE[driveI].t <= st.t) {
            const e = DRIVE[driveI++];
            if (e.act == "+") keyInput(e.code, true); else if (e.act == "-") keyInput(e.code, false); else { keyInput(e.code, true); keyInput(e.code, false); }
            if (STAT) console.log("[stunt] drive t " + st.t.toFixed(2) + " key " + e.code + " " + (e.act || "tap"));
        }
    }

    function rescue() {
        const B = world.B, o = car.body.i * ST, R = o + R0;
        const yaw = Math.atan2(B[R + 2], B[R + 8]);
        car.body.setAngle(0, 1, 0, yaw);
        B[o + Y] += 1.5; B[o + VX] *= 0.3; B[o + VY] = 0; B[o + VZ] *= 0.3; B[o + WX] = B[o + WY] = B[o + WZ] = 0;
    }

    /* ----------------------------------------------------------------------- rays and the car */
    const rayN = new Float64Array(3), LO = new Float64Array(3), LD = new Float64Array(3), LH = new Float64Array(3);
    // The distance along the ray to the ground or a ramp, or -1; the normal is in rayN
    function raycast(ox, oy, oz, dx, dy, dz, maxT) {
        let best = maxT, hit = false;
        if (dy < -1e-6) { const t = -oy / dy; if (t >= 0 && t < best) { best = t; rayN[0] = 0; rayN[1] = 1; rayN[2] = 0; hit = true; } }
        const B = world.B;
        for (let q = 0; q < ramps.length; q++) {
            const o = ramps[q].i * ST, R = o + R0, ex = ox - B[o], ey = oy - B[o + 1], ez = oz - B[o + 2];
            LO[0] = B[R] * ex + B[R + 3] * ey + B[R + 6] * ez; LO[1] = B[R + 1] * ex + B[R + 4] * ey + B[R + 7] * ez; LO[2] = B[R + 2] * ex + B[R + 5] * ey + B[R + 8] * ez;
            LD[0] = B[R] * dx + B[R + 3] * dy + B[R + 6] * dz; LD[1] = B[R + 1] * dx + B[R + 4] * dy + B[R + 7] * dz; LD[2] = B[R + 2] * dx + B[R + 5] * dy + B[R + 8] * dz;
            LH[0] = B[o + 32]; LH[1] = B[o + 33]; LH[2] = B[o + 34];
            let tmin = 0, tmax = best, ax = -1, sg = 0, miss = false;
            for (let a = 0; a < 3; a++) {
                const od = LO[a], d = LD[a], h = LH[a];
                if (Math.abs(d) < 1e-9) { if (Math.abs(od) > h) { miss = true; break; } continue; }
                const t1 = (-h - od) / d, t2 = (h - od) / d, tn = t1 < t2 ? t1 : t2, tf = t1 < t2 ? t2 : t1;
                if (tn > tmin) { tmin = tn; ax = a; sg = t1 < t2 ? -1 : 1; }
                if (tf < tmax) tmax = tf;
                if (tmin > tmax) { miss = true; break; }
            }
            if (miss || ax < 0 || tmin >= best) continue;
            best = tmin; hit = true;
            rayN[0] = B[R + ax] * sg; rayN[1] = B[R + 3 + ax] * sg; rayN[2] = B[R + 6 + ax] * sg;
        }
        return hit ? best : -1;
    }
    function driveCar(dt, thr, steerIn, brk) {
        const B = world.B, o = car.body.i * ST, R = o + R0, im = B[o + IM];
        const rx = B[R], ry = B[R + 3], rz = B[R + 6], ux = B[R + 1], uy = B[R + 4], uz = B[R + 7], fx = B[R + 2], fy = B[R + 5], fz = B[R + 8];
        const spd = B[o + VX] * fx + B[o + VY] * fy + B[o + VZ] * fz;
        car.speed = spd; car.thr = thr; car.brk = brk;
        // The lock shrinks with speed so that the side acceleration stays under ~8 m/s2 (a car that turns more rolls over)
        car.steer += (steerIn * Math.min(0.5, 8 * 2.65 / (spd * spd + 1)) - car.steer) * Math.min(1, dt * 8);
        const sa = Math.sin(car.steer), ca = Math.cos(car.steer);
        let grounded = 0, skid = 0;
        car.odd = !car.odd;      // the wheels are solved one after the other: alternate the order so that neither side is favoured
        for (let wi = 0; wi < 4; wi++) {
            const wh = car.wheels[car.odd ? 3 - wi : wi];
            const mx = B[o] + B[R] * wh.x + B[R + 1] * wh.y + B[R + 2] * wh.z, my = B[o + 1] + B[R + 3] * wh.x + B[R + 4] * wh.y + B[R + 5] * wh.z, mz = B[o + 2] + B[R + 6] * wh.x + B[R + 7] * wh.y + B[R + 8] * wh.z;
            const t = raycast(mx, my, mz, -ux, -uy, -uz, MAXLEN + WR);
            if (t < 0) { wh.s += (MAXLEN - wh.s) * Math.min(1, dt * 10); wh.on = false; wh.spin += wh.vspin * dt; continue; }
            wh.on = true; grounded++;
            const s = Math.max(0, t - WR), comp = MAXLEN - s;
            wh.s = s;
            const px = mx - ux * t - B[o], py = my - uy * t - B[o + 1], pz = mz - uz * t - B[o + 2];
            const nx = rayN[0], ny = rayN[1], nz = rayN[2];
            let vx = B[o + VX], vy = B[o + VY], vz = B[o + VZ], wx = B[o + WX], wy = B[o + WY], wz = B[o + WZ];
            let vpx = vx + wy * pz - wz * py, vpy = vy + wz * px - wx * pz, vpz = vz + wx * py - wy * px;
            const vn = vpx * nx + vpy * ny + vpz * nz;
            let F = SPRING * comp - DAMP * vn;
            if (comp > 0.3) F += SPRING * 3 * (comp - 0.3);
            F = Math.max(0, Math.min(70000, F));
            const J = F * dt;
            applyImpulse(B, 0, o, 0, im, 0, 0, 0, px, py, pz, nx * J, ny * J, nz * J);
            vx = B[o + VX]; vy = B[o + VY]; vz = B[o + VZ]; wx = B[o + WX]; wy = B[o + WY]; wz = B[o + WZ];
            vpx = vx + wy * pz - wz * py; vpy = vy + wz * px - wx * pz; vpz = vz + wx * py - wy * px;
            // Wheel directions on the ground: forward (turned by the steering on the front wheels) and sideways
            const k = wh.front ? 1 : 0, sk = wh.front ? sa : 0, ck = wh.front ? ca : 1;
            let dx = fx * ck + rx * sk, dy = fy * ck + ry * sk, dz = fz * ck + rz * sk;
            const dn = dx * nx + dy * ny + dz * nz; dx -= nx * dn; dy -= ny * dn; dz -= nz * dn;
            const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
            const lx = ny * dz - nz * dy, ly = nz * dx - nx * dz, lz = nx * dy - ny * dx;
            const vl = vpx * lx + vpy * ly + vpz * lz, vf = vpx * dx + vpy * dy + vpz * dz;
            const ml = 1 / (im + angEff(B, o, px, py, pz, lx, ly, lz)), mf = 1 / (im + angEff(B, o, px, py, pz, dx, dy, dz));
            let jl = -vl * ml * 0.3, jf = Math.max(-0.02 * J, Math.min(0.02 * J, -vf * mf));
            if (thr > 0) jf += thr * ENG * dt * 0.25 * Math.max(0, 1 - Math.max(0, spd) / MAXS);
            else if (thr < 0) jf += thr * ENG * dt * 0.25 * Math.max(0, 1 - Math.max(0, -spd) / (MAXS * 0.3));
            if (brk > 0) jf += -vf * mf * 0.3 * brk;
            const grip = MU * J, mag = Math.hypot(jl, jf);
            if (mag > grip && mag > 0) { const q = grip / mag; jl *= q; jf *= q; }
            skid = Math.max(skid, Math.abs(vl) * (mag > grip ? 1.4 : 0.6));
            applyImpulse(B, 0, o, 0, im, 0, 0, 0, px, py, pz, lx * jl + dx * jf, ly * jl + dy * jf, lz * jl + dz * jf);
            wh.vspin = vf / WR; wh.spin += wh.vspin * dt;
        }
        car.grounded = grounded;
        car.air = grounded ? 0 : car.air + dt;
        car.skid += (Math.min(1, skid / 6) - car.skid) * Math.min(1, dt * 6);
        // Engine: the gears of a small car, rpm between 1200 and 7000
        const sp = Math.abs(spd), lim = [0, 9, 17, 26, 36];
        let g = 1; while (g < 4 && sp > lim[g]) g++;
        if (g != car.gear) { Lab.emit("gear", { x: st.w / 2, y: st.h / 2, gear: g, rpm: car.rpm, up: g > car.gear }); car.gear = g; }
        const frac = Math.min(1, (sp - lim[g - 1]) / (lim[g] - lim[g - 1] || 1));
        const target = 1200 + 4800 * frac + 900 * Math.abs(thr) + (grounded ? 0 : 2500 * Math.abs(thr));
        car.rpm += (target - car.rpm) * Math.min(1, dt * 10);
        // On its roof for long: put it back
        if (uy < 0.2) car.flip += dt; else car.flip = 0;
        if (car.flip > 2.5) { rescue(); car.flip = 0; }
    }
    function control(dt) {
        const B = world.B, o = car.body.i * ST, R = o + R0, k = st.keys;
        let thr, steer, brk = 0;
        if (Lab.auto) {
            const x = B[o], z = B[o + 2], psi = Math.atan2(B[R + 2], B[R + 8]);
            let d = Math.atan2(0 - x, 14) - psi;
            while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
            steer = Math.max(-1, Math.min(1, d * 1.8));
            thr = car.speed > 34 ? 0.15 : 1;
            if (z > 175) { thr = 0; brk = 1; }
            if (car.air > 0.1) steer = 0;
        } else {
            thr = (k[87] || k[38] ? 1 : 0) - (k[83] || k[40] ? 1 : 0);
            steer = (k[65] || k[37] ? 1 : 0) - (k[68] || k[39] ? 1 : 0);
            brk = k[32] ? 1 : 0;
            if (k[16] && thr > 0) thr = 1.6;
        }
        driveCar(dt, thr, steer, brk);
    }

    function onImpact(a, b, px, py, pz, speed) {
        if (a.cool > 0 || b.cool > 0 || speed < 2.5) return;
        a.cool = b.cool = 0.1;
        // At most one weak impact per 40 ms of the simulation: a wall coming down makes hundreds
        if (speed < 8) { if (st.t - st.lastEv < 0.04) return; st.lastEv = st.t; }
        const sp = project(px, py, pz);
        const isCar = a.kind == 2 || b.kind == 2, isDoll = a.group > 0 || b.group > 0, isCrate = a.kind == 0 || b.kind == 0;
        const kind = isCar ? "car" : isDoll ? "ragdoll" : isCrate ? "crate" : a.isGround ? "ground" : "ramp";
        Lab.emit("impact", { x: sp[0], y: sp[1], speed: speed * 60, kind, material: isCar ? "metal" : isDoll ? "rubber" : isCrate ? "wood" : "stone", other: isDoll && isCar ? "ragdoll" : undefined });
    }
    function project(x, y, z) {
        if (!viewProj) return [st.w / 2, st.h / 2];
        const m = viewProj, cx = m[0] * x + m[4] * y + m[8] * z + m[12], cw = m[3] * x + m[7] * y + m[11] * z + m[15], cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        if (cw <= 0.01) return [st.w / 2, st.h / 2];
        return [(cx / cw * 0.5 + 0.5) * st.w, (1 - (cy / cw * 0.5 + 0.5)) * st.h];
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
            if (!st.pp) console.log("[stunt] post targets incomplete: " + s1 + " " + s2);
        } catch (e) { console.log("[stunt] post targets: " + e); }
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
            postProg = program(gl, POST_VS, POST_FS, ["u_tex", "u_blur", "u_time", "u_ratio"], "post");
            const meshes = [cubeMesh(), cubeMesh(), cubeMesh(), cubeMesh(), capsuleMesh(12), sphereMesh(20), cylinderMesh(24)];
            for (let i = 0; i < SLOTS.length; i++) {
                arrs[i] = new Float32Array(13 * SLOTS[i]);
                const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arrs[i].byteLength, gl.DYNAMIC_DRAW);
                insts[i] = b; vaos[i] = makeVAO(gl, meshes[i], b);
            }
            // The ground: a big quad (one instance of a flat box)
            const gq = { v: new Float32Array([-1, 0, -1, 0, 1, 0, 0, 0, 1, 0, -1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, -1, 0, 1, 0, 1, 0, 0, 1]), idx: new Uint16Array([0, 2, 1, 0, 3, 2]) };
            const gi = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, gi);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, 0, 0, 1, 600, 1, 600, 1, 1, 1]), gl.STATIC_DRAW);
            st.ground = makeVAO(gl, gq, gi);
            const q = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            skyVAO = gl.createVertexArray(); gl.bindVertexArray(skyVAO);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(null);
            shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SMAP, SMAP, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
            gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            st.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
            window.on("keydown", (e) => keyInput(e.keyCode, true));
            window.on("keyup", (e) => keyInput(e.keyCode, false));
            console.log("[stunt] webgl2, depth shadow map " + SMAP + ", gpu timer " + (st.timer ? "yes" : "no"));
        }
        view.add(st.canvas);
    }
    function leave() { if (st.canvas && st.canvas.getParent()) st.canvas.getParent().remove(st.canvas); st.keys = {}; }
    function init(w, h) {
        st.w = w; st.h = h;
        st.canvas.width = w; st.canvas.height = h;
        // The pixels of the picture (the layout, the mouse and project() are in points)
        st.pw = st.gl.drawingBufferWidth; st.ph = st.gl.drawingBufferHeight; st.ratio = st.pw / w;
        makeTargets(st.gl, st.pw, st.ph);
        if (!st.ready) build();      // a resize keeps the scene
        st.ready = true;
    }

    // Writes one instance after the ones of a slot
    function put(slot, x, y, z, qx, qy, qz, qw, hx, hy, hz, c) {
        const k = 13 * counts[slot], a = arrs[slot];
        if (k + 13 > a.length) return;
        a[k] = x; a[k + 1] = y; a[k + 2] = z; a[k + 3] = qx; a[k + 4] = qy; a[k + 5] = qz; a[k + 6] = qw; a[k + 7] = hx; a[k + 8] = hy; a[k + 9] = hz; a[k + 10] = c[0]; a[k + 11] = c[1]; a[k + 12] = c[2];
        counts[slot]++;
    }
    const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
    const DARK = [0.12, 0.14, 0.2], WHEEL = [1, 1, 1];
    function carParts() {
        const B = world.B, o = car.body.i * ST, R = o + R0;
        const qc = [B[o + QX], B[o + QY], B[o + QZ], B[o + QW]];
        // The cabin sits on the chassis
        const cx = B[o] + B[R + 1] * 0.5 - B[R + 2] * 0.2, cy = B[o + 1] + B[R + 4] * 0.5 - B[R + 5] * 0.2, cz = B[o + 2] + B[R + 7] * 0.5 - B[R + 8] * 0.2;
        put(2, cx, cy, cz, qc[0], qc[1], qc[2], qc[3], 0.78, 0.25, 1.0, DARK);
        car.odd = !car.odd;      // the wheels are solved one after the other: alternate the order so that neither side is favoured
        for (let wi = 0; wi < 4; wi++) {
            const wh = car.wheels[car.odd ? 3 - wi : wi];
            const mx = B[o] + B[R] * wh.x + B[R + 1] * wh.y + B[R + 2] * wh.z, my = B[o + 1] + B[R + 3] * wh.x + B[R + 4] * wh.y + B[R + 5] * wh.z, mz = B[o + 2] + B[R + 6] * wh.x + B[R + 7] * wh.y + B[R + 8] * wh.z;
            const x = mx - B[R + 1] * wh.s, y = my - B[R + 4] * wh.s, z = mz - B[R + 7] * wh.s;
            let q = qc;
            if (wh.front) q = qmul(q, [0, Math.sin(car.steer / 2), 0, Math.cos(car.steer / 2)]);
            q = qmul(q, [Math.sin(wh.spin / 2), 0, 0, Math.cos(wh.spin / 2)]);
            put(6, x, y, z, q[0], q[1], q[2], q[3], 0.17, WR, WR, WHEEL);
        }
    }

    function render(dt) {
        if (!st.ready) return;
        const gl = st.gl, w = st.w, h = st.h;
        if (st.timer) {
            const q = queries[0];
            if (q && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
                if (!gl.getParameter(st.timer.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gpuMs = gpuMs ? gpuMs * 0.95 + ms * 0.05 : ms; }
                gl.deleteQuery(q); queries.shift();
            }
        }
        let timing = null;
        if (st.timer && queries.length == 0) { timing = gl.createQuery(); gl.beginQuery(st.timer.TIME_ELAPSED_EXT, timing); }
        world.fillSlots(arrs, counts);
        carParts();
        for (let i = 0; i < SLOTS.length; i++) if (counts[i]) { gl.bindBuffer(gl.ARRAY_BUFFER, insts[i]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arrs[i].subarray(0, 13 * counts[i])); }
        // The chase camera: behind the heading of the car, which it follows slowly
        const B = world.B, o = car.body.i * ST, R = o + R0;
        const px = B[o], py = B[o + 1], pz = B[o + 2];
        const speed = Math.hypot(B[o + VX], B[o + VY], B[o + VZ]);
        let want = Math.atan2(B[R + 2], B[R + 8]);
        if (speed > 4 && car.grounded) want = Math.atan2(B[o + VX], B[o + VZ]);
        let dy = want - st.camYaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
        st.camYaw += dy * Math.min(1, dt * 3.5);
        if (!st.down) st.yawOff *= Math.max(0, 1 - dt * 1.5);
        const yaw = st.camYaw + st.yawOff, back = 9 + speed * 0.05, sy = Math.sin(yaw), cy = Math.cos(yaw);
        let dEye = [px - sy * back, Math.max(1.2, py + 5.2 - Math.min(1, speed / 40) * 0.6), pz - cy * back];
        let dTgt = [px + sy * 10, py + 0.2, pz + cy * 10], rate = 8;
        // The director (auto demo): a camera beside the road for the walls and the pyramid, as the car comes to them
        if (Lab.auto) for (const zc of [22, 112, 140]) if (pz > zc - 30 && pz < zc + 12) {
            dEye = [-13, 3.2, zc + 9]; dTgt = [0, 1.5, Math.max(zc - 8, Math.min(zc + 4, pz))]; rate = 4;
            break;
        }
        if (!st.eye || Math.hypot(st.eye[0] - dEye[0], st.eye[2] - dEye[2]) > 300) { st.eye = dEye.slice(); st.tgt = dTgt.slice(); }
        const k = 1 - Math.exp(-rate * dt);
        for (let i = 0; i < 3; i++) { st.eye[i] += (dEye[i] - st.eye[i]) * k; st.tgt[i] += (dTgt[i] - st.tgt[i]) * k; }
        eye = st.eye;
        const tgt = st.tgt;
        fov = 0.9 + Math.min(1, speed / 40) * 0.22;
        const asp = w / h;
        viewProj = mul(perspective(fov, asp, 0.3, 700), lookAt(eye, tgt, [0, 1, 0]));
        const L = norm([0.5, 0.78, 0.38]), lc = [px, 0, pz];
        const lightVP = mul(ortho(-42, 42, -42, 42, 10, 260), lookAt([lc[0] + L[0] * 100, lc[1] + L[1] * 100, lc[2] + L[2] * 100], lc, [0, 1, 0]));
        const drawSlots = (shadow) => {
            for (let i = 0; i < SLOTS.length; i++) {
                if (!counts[i]) continue;
                if (shadow) gl.uniform1f(shadowProg.u.u_cap, i == 4 ? 1 : 0);
                else { gl.uniform1f(prog.u.u_cap, i == 4 ? 1 : 0); gl.uniform1f(prog.u.u_mode, [0, 4, 2, 3, 3, 2, 5][i]); }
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
        // 2. The scene, multisampled when the post pass works
        const pp = st.pp && target && target.w == st.pw && target.h == st.ph;
        gl.bindFramebuffer(gl.FRAMEBUFFER, pp ? target.msaa : null);
        gl.viewport(0, 0, st.pw, st.ph);
        gl.clearColor(0.1, 0.08, 0.16, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(skyProg.p);
        const f = norm([tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f), th = Math.tan(fov / 2);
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
        gl.bindVertexArray(st.ground.vao); gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, 1);
        drawSlots(false);
        gl.bindVertexArray(null);
        // 3. Resolve and the motion blur of the speed
        if (pp) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.msaa); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.res);
            gl.blitFramebuffer(0, 0, st.pw, st.ph, 0, 0, st.pw, st.ph, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, st.pw, st.ph);
            gl.disable(gl.DEPTH_TEST);
            gl.useProgram(postProg.p);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, target.tex); gl.uniform1i(postProg.u.u_tex, 0);
            gl.uniform1f(postProg.u.u_blur, Math.max(0, Math.min(1, (speed - 10) / 30)) * 0.09);
            gl.uniform1f(postProg.u.u_time, st.t % 10); gl.uniform1f(postProg.u.u_ratio, st.ratio);
            gl.bindVertexArray(skyVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
            gl.enable(gl.DEPTH_TEST);
        }
        if (timing) { gl.endQuery(st.timer.TIME_ELAPSED_EXT); queries.push(timing); }
    }

    function step(dt) {
        if (!st.ready) return;
        st.tick++;
        owed = Math.min(owed + dt * SLOW, 0.1);
        const t0 = performance.now();
        do {
            if (!pending) {
                if (owed < DT) break;
                owed -= DT; st.t += DT; driveScript();
                world.begin(DT); control(DT); pending = true;
            }
            if (world.advance(1500)) { pending = false; st.steps++; }
        } while (performance.now() - t0 < BUDGET);
        if (STAT) {
            const now = performance.now(), el = now - t0, gap = st.lastStep ? now - st.lastStep : 0;
            st.lastStep = now;
            if (st.worst == null || el > st.worst) st.worst = el;
            if (gap > st.worstGap || st.worstGap == null) st.worstGap = gap;
            if (el > 6 || gap > 40) console.log("[stunt] spike t " + st.t.toFixed(2) + " step " + el.toFixed(1) + " ms, gap " + gap.toFixed(1) + " ms, awake " + world.awake + " nc " + world.nc + " phase " + world.P.phase + " owed " + owed.toFixed(3));
        }
    }
    // The scene starts again every 40 s
    function auto(t) {
        if (!st.ready) return;
        const T = st.t % 40;
        if (T < 0.02 && st.did.cycle) build();
        if (T > 1) st.did.cycle = true;
    }

    Lab.register({
        id: "stunt", name: "Stunt",
        enter, leave, init, step, render, auto,
        state: st,
        test: { build, control, world: () => world, car: () => car },
        audio() {
            if (!car) return { motion: 0 };
            return { motion: Math.min(1, Math.abs(car.speed) / 35), rpm: car.rpm, throttle: car.thr, speed: Math.abs(car.speed), airborne: car.air > 0.15, skid: car.skid, gear: car.gear, awake: world.awake };
        },
        count: () => world ? world.n - 1 : 0,
        info: () => {
            const now = Date.now();
            if (!st.sT || now - st.sT > 1000) {
                if (st.sT) {
                    st.rate = (st.steps - st.s0) / ((now - st.sT) / 1000) * DT;
                    if (STAT) console.log("[stunt] t " + st.t.toFixed(1) + " fps " + Math.round(Lab.stat.fps) + " sim " + Math.round(st.rate * 100) + "% speed " + (car ? Math.round(Math.abs(car.speed) * 3.6) : 0) + "km/h z " + (car ? world.B[car.body.i * ST + 2].toFixed(0) : 0) + " awake " + world.awake + " contacts " + world.nc + " grounded " + (car ? car.grounded : 0) + " up " + (car ? world.B[car.body.i * ST + R0 + 4].toFixed(2) : 0) + " worstStep " + (st.worst || 0).toFixed(1) + " worstGap " + (st.worstGap || 0).toFixed(0)); st.worst = 0; st.worstGap = 0;
                }
                st.sT = now; st.s0 = st.steps;
            }
            return Math.round(car ? Math.abs(car.speed) * 3.6 : 0) + " km/h, " + (world ? world.awake : 0) + " awake, sim " + Math.round((st.rate == null ? 1 : st.rate) * 100) + "%, gpu " + gpuMs.toFixed(2);
        },
        down(x, y) { st.down = { x, y }; st.moved = 0; },
        move(x, y) {
            if (!st.down) return;
            st.yawOff -= (x - st.down.x) * 0.008;
            st.down = { x, y };
        },
        up() { st.down = null; },
        controls(add) {
            const r = UI.create("button", { variant: "secondary", size: "sm" }, "Reset");
            r.on("press", () => build());
            const f = UI.create("button", { variant: "secondary", size: "sm" }, "Flip back");
            f.on("press", () => car && rescue());
            [f, r].forEach(add);
        }
    });
})();
