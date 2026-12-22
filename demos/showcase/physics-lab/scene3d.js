/*
 * 3D: a stepped pyramid of 1785 crates (plus 160 loose ones) knocked down by heavy balls, in WebGL 2.
 * The physics is physics3d.js (boxes and spheres, sequential impulses). All the crates are drawn with one instanced draw
 * call (position, rotation, size and color per instance, a cube mesh shared), the shadow map is a real depth texture
 * compared by the hardware (sampler2DShadow), and EXT_disjoint_timer_query_webgl2 gives the GPU time.
 * Drag to orbit, click to throw a ball where you click.
 */
"use strict";

(() => {
    const LAYERS = 17, SMAP = 4096, MAXB = 2600, BUDGET = 5, DT = 1 / 45;
    const st = { w: 0, h: 0, canvas: null, gl: null, ready: false, yaw: 0.6, pitch: 0.32, dist: 44, orbit: true, t: 0, shots: 0, did: {}, down: null, moved: 0, tick: 0, balls: 0 };
    let world = null, prog = null, shadowProg = null, skyProg = null, fbo = null, shadowTex = null;
    let eye = [0, 0, 0], viewProj = null, lightVP = null, crates = [], balls = [];

    /* ----------------------------------------------------------------------- matrices (column major) */
    const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
    const perspective = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; };
    const ortho = (l, r, b, t, n, f) => { const o = new Float32Array(16); o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n); o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1; return o; };
    const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const lookAt = (e, c, up) => {
        const f = norm([c[0] - e[0], c[1] - e[1], c[2] - e[2]]), s = norm(cross(f, up)), u = cross(s, f), o = new Float32Array(16);
        o[0] = s[0]; o[4] = s[1]; o[8] = s[2]; o[1] = u[0]; o[5] = u[1]; o[9] = u[2]; o[2] = -f[0]; o[6] = -f[1]; o[10] = -f[2];
        o[12] = -(s[0] * e[0] + s[1] * e[1] + s[2] * e[2]); o[13] = -(u[0] * e[0] + u[1] * e[1] + u[2] * e[2]); o[14] = f[0] * e[0] + f[1] * e[1] + f[2] * e[2]; o[15] = 1;
        return o;
    };

    /* ----------------------------------------------------------------------- shaders (GLSL ES 3.00) */
    const VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec3 a_nrm; layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 i_pos; layout(location = 4) in vec4 i_rot; layout(location = 5) in vec3 i_half; layout(location = 6) in vec3 i_col;
uniform mat4 u_vp; uniform mat4 u_lvp;
out vec3 v_nrm; out vec2 v_uv; out vec3 v_col; out vec4 v_ls; out vec3 v_pos;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
    vec3 p = i_pos + rot(i_rot, a_pos * i_half);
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
    float bias = 0.0012 + 0.0016 * (1.0 - max(dot(n, u_light), 0.0));
    float s = 0.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
        s += texture(u_shadow, vec3(p.xy + vec2(float(i), float(j)) * u_texel * 0.8, p.z - bias));
    }
    return s / 9.0;
}
void main() {
    vec3 n = normalize(v_nrm);
    vec3 col = v_col;
    float spec = 0.0;
    if (u_mode < 0.5) {
        vec2 uv = v_uv;
        float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        float frame = 1.0 - smoothstep(0.09, 0.11, e);
        float plank = smoothstep(0.0, 0.02, abs(fract(uv.y * 4.0) - 0.5) - 0.42);
        float brace = 1.0 - smoothstep(0.045, 0.06, abs(uv.x - uv.y) * 0.7071);
        float grain = 0.5 + 0.5 * sin(uv.x * 70.0 + sin(uv.y * 9.0) * 3.0);
        col *= 0.82 + 0.1 * grain;
        col = mix(col, col * 0.62, plank * (1.0 - frame) * 0.7);
        col = mix(col, col * 1.18, max(frame, brace * 0.8));
        col = mix(col, col * 0.5, (1.0 - smoothstep(0.0, 0.03, e)) * 0.7);
        spec = 0.06;
    } else if (u_mode < 1.5) {
        vec2 g = abs(fract(v_pos.xz / 2.0 - 0.5) - 0.5) * 2.0;
        float line = 1.0 - smoothstep(0.0, 0.03 + length(u_eye - v_pos) * 0.0006, min(g.x, g.y));
        float r = length(v_pos.xz);
        col = mix(vec3(0.13, 0.12, 0.17), vec3(0.2, 0.19, 0.27), line * 0.7);
        col = mix(col, vec3(0.05, 0.05, 0.08), smoothstep(40.0, 110.0, r));
    } else {
        spec = 1.0;
    }
    float sh = shadowAt(n);
    float diff = max(dot(n, u_light), 0.0);
    vec3 hemi = mix(vec3(0.16, 0.14, 0.2), vec3(0.34, 0.38, 0.55), n.y * 0.5 + 0.5);
    vec3 view = normalize(u_eye - v_pos);
    vec3 hv = normalize(u_light + view);
    float sp = pow(max(dot(n, hv), 0.0), u_mode > 1.5 ? 80.0 : 24.0) * spec;
    vec3 lit = col * (hemi + vec3(1.0, 0.9, 0.75) * diff * sh * 1.05) + vec3(1.0, 0.95, 0.85) * sp * sh;
    if (u_mode > 1.5) lit += vec3(0.25, 0.35, 0.6) * pow(1.0 - max(dot(n, view), 0.0), 3.0) * 0.6;
    float d = length(u_eye - v_pos);
    lit = mix(lit, vec3(0.16, 0.12, 0.24), smoothstep(50.0, 140.0, d));
    o_col = vec4(pow(lit, vec3(0.9)), 1.0);
}`;
    const SVS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 3) in vec3 i_pos; layout(location = 4) in vec4 i_rot; layout(location = 5) in vec3 i_half;
uniform mat4 u_lvp;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() { gl_Position = u_lvp * vec4(i_pos + rot(i_rot, a_pos * i_half), 1.0); }`;
    const SFS = `#version 300 es
precision highp float; out vec4 o; void main() { o = vec4(1.0); }`;
    const SKY_VS = `#version 300 es
layout(location = 0) in vec2 a_pos; out vec2 v_p; void main() { v_p = a_pos; gl_Position = vec4(a_pos, 0.9999, 1.0); }`;
    const SKY_FS = `#version 300 es
precision highp float; in vec2 v_p; uniform vec3 u_fwd; uniform vec3 u_right; uniform vec3 u_up; uniform vec2 u_scale; out vec4 o;
void main() {
    vec3 d = normalize(u_fwd + u_right * v_p.x * u_scale.x + u_up * v_p.y * u_scale.y);
    float y = d.y;
    vec3 col = mix(vec3(0.42, 0.2, 0.36), vec3(0.06, 0.06, 0.2), smoothstep(-0.05, 0.6, y));
    col = mix(vec3(0.95, 0.45, 0.3), col, smoothstep(-0.02, 0.25, y));
    vec3 sun = normalize(vec3(0.5, 0.35, 0.35));
    float s = max(dot(d, sun), 0.0);
    col += vec3(1.0, 0.6, 0.35) * pow(s, 24.0) * 0.55 + vec3(1.0, 0.9, 0.7) * smoothstep(0.9985, 0.9995, s);
    col = mix(col, vec3(0.16, 0.12, 0.24), smoothstep(0.0, -0.25, y));
    o = vec4(col, 1.0);
}`;

    function program(gl, vs, fs, uniforms, name) {
        const p = gl.createProgram();
        for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[3d] " + name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[3d] " + name + " link: " + gl.getProgramInfoLog(p));
        const u = {};
        for (const n of uniforms) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
    }

    /* ----------------------------------------------------------------------- the geometry */
    const FACES = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    function cubeMesh() {
        const v = [], idx = [];
        for (const n of FACES) {
            const a = Math.abs(n[0]) > 0 ? [0, 1, 0] : Math.abs(n[1]) > 0 ? [0, 0, 1] : [1, 0, 0], b = cross(n, a), base = v.length / 8;
            for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) v.push(n[0] + a[0] * u + b[0] * w, n[1] + a[1] * u + b[1] * w, n[2] + a[2] * u + b[2] * w, n[0], n[1], n[2], (u + 1) / 2, (w + 1) / 2);
            idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
        return { v: new Float32Array(v), idx: new Uint16Array(idx) };
    }
    function sphereMesh(seg) {
        const v = [], idx = [];
        for (let i = 0; i <= seg; i++) for (let j = 0; j <= seg * 2; j++) {
            const th = i / seg * Math.PI, ph = j / (seg * 2) * Math.PI * 2, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
            v.push(x, y, z, x, y, z, 0, 0);
        }
        for (let i = 0; i < seg; i++) for (let j = 0; j < seg * 2; j++) { const a = i * (seg * 2 + 1) + j, b = a + seg * 2 + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
        return { v: new Float32Array(v), idx: new Uint16Array(idx) };
    }

    /* ----------------------------------------------------------------------- the world */
    function hsl(h, s, l) {
        const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
        return [f(0), f(8), f(4)];
    }
    function build() {
        world = new World3();
        world.onImpact = onImpact;
        crates = []; balls = []; st.did = {}; st.t = 0; st.shots = 0; pending = false; toRemove = [];
        // A stepped pyramid: each layer is a square one crate smaller, centered on the one under it
        const hh = 0.49, step = 0.98 + 0.04;
        for (let l = 0; l < LAYERS; l++) {
            const n = LAYERS - l;
            for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
                const b = world.addBox(0.5, hh, 0.5, 700);
                b.x = (i - (n - 1) / 2) * 1.04; b.z = (k - (n - 1) / 2) * 1.04; b.y = hh + l * 2 * hh + 0.002; b.updateR();
                b.color = hsl(0.07 + 0.05 * ((i * 7 + k * 3 + l) % 5) / 5, 0.55, 0.5 + 0.1 * ((i + k + l) % 3) / 3);
                b.asleep = true; b.sleepT = 1;
                crates.push(b);
            }
        }
        // Loose crates around, as scenery
        for (let i = 0; i < 160; i++) {
            const a = i * 2.4, r = 13 + (i % 11) * 1.5 + i * 0.03;
            const b = world.addBox(0.5, 0.5, 0.5, 700);
            b.x = Math.cos(a) * r; b.z = Math.sin(a) * r; b.y = 0.5; b.setAngle(0, 1, 0, a * 3.1);
            b.color = hsl(0.09 + 0.04 * (i % 3) / 3, 0.5, 0.5);
            b.asleep = true; b.sleepT = 1;
            crates.push(b);
        }
    }
    function shoot(from, dir, speed, r) {
        const b = world.addSphere(r || 1.0, 6000);
        b.x = from[0]; b.y = from[1]; b.z = from[2];
        b.vx = dir[0] * speed; b.vy = dir[1] * speed; b.vz = dir[2] * speed;
        b.friction = 0.4; b.restitution = 0.15; b.isBall = true;
        b.color = [0.78, 0.82, 0.92];
        balls.push(b);
        if (balls.length > 6) toRemove.push(balls.shift());
        st.shots++;
        Lab.emit("spawn", { x: st.w * 0.5, y: st.h * 0.5, kind: "ball" });
        return b;
    }
    function onImpact(a, b, px, py, pz, speed) {
        if (a.cool > 0 || b.cool > 0 || speed < 2) return;
        a.cool = b.cool = 0.12;
        const sp = project(px, py, pz);
        const kind = a.isBall || b.isBall ? "ball" : a.isGround ? "ground" : "crate";
        Lab.emit("impact", { x: sp[0], y: sp[1], speed: speed * 60, kind, material: kind == "ball" ? "metal" : kind == "ground" ? "stone" : "wood" });
    }
    function project(x, y, z) {
        if (!viewProj) return [st.w / 2, st.h / 2];
        const m = viewProj, cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (cw <= 0.01) return [st.w / 2, st.h / 2];
        return [(cx / cw * 0.5 + 0.5) * st.w, (1 - (cy / cw * 0.5 + 0.5)) * st.h];
    }

    /* ----------------------------------------------------------------------- GL */
    // A vertex array for |mesh| plus the per-instance buffer |inst| (pos 3, rot 4, half 3, color 3 = 13 floats)
    function makeVAO(gl, mesh, inst, withAll) {
        const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
        const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, mesh.v, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
        const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, inst);
        const S = 52;
        gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, S, 0); gl.vertexAttribDivisor(3, 1);
        gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, S, 12); gl.vertexAttribDivisor(4, 1);
        gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 3, gl.FLOAT, false, S, 28); gl.vertexAttribDivisor(5, 1);
        gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 3, gl.FLOAT, false, S, 40); gl.vertexAttribDivisor(6, 1);
        gl.bindVertexArray(null);
        return { vao, n: mesh.idx.length };
    }
    let ground = null, cubeVAO = null, ballVAO = null, skyVAO = null, boxInst = null, ballInst = null, boxData = null, ballData = new Float32Array(13 * 16), queries = [], gpuMs = 0;
    function enter(view) {
        if (!st.canvas) {
            const c = new Canvas(800, 600);
            c.position = "relative"; c.left = 0; c.top = 0;
            st.canvas = c;
            const gl = st.gl = c.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });
            prog = program(gl, VS, FS, ["u_vp", "u_lvp", "u_shadow", "u_eye", "u_light", "u_mode", "u_texel"], "main");
            shadowProg = program(gl, SVS, SFS, ["u_lvp"], "shadow");
            skyProg = program(gl, SKY_VS, SKY_FS, ["u_fwd", "u_right", "u_up", "u_scale"], "sky");
            boxInst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, boxInst);
            boxData = new Float32Array(13 * MAXB);
            gl.bufferData(gl.ARRAY_BUFFER, boxData.byteLength, gl.DYNAMIC_DRAW);
            ballInst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ballInst);
            gl.bufferData(gl.ARRAY_BUFFER, ballData.byteLength, gl.DYNAMIC_DRAW);
            cubeVAO = makeVAO(gl, cubeMesh(), boxInst);
            ballVAO = makeVAO(gl, sphereMesh(24), ballInst);
            // The ground: a big quad as one instance of a flat box
            const gq = { v: new Float32Array([-1, 0, -1, 0, 1, 0, 0, 0, 1, 0, -1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, -1, 0, 1, 0, 1, 0, 0, 1]), idx: new Uint16Array([0, 2, 1, 0, 3, 2]) };
            const gi = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, gi);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, 0, 0, 1, 400, 1, 400, 1, 1, 1]), gl.STATIC_DRAW);
            ground = makeVAO(gl, gq, gi);
            // Instance attributes with a divisor: every vertex of the quad reads the same one
            const q = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            skyVAO = gl.createVertexArray(); gl.bindVertexArray(skyVAO);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(null);
            // The shadow map: a real depth texture, compared by the hardware
            shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SMAP, SMAP, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
            gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
            const fs = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (fs != gl.FRAMEBUFFER_COMPLETE) console.log("[3d] shadow framebuffer status " + fs);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            st.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
            console.log("[3d] webgl2, depth shadow map " + SMAP + ", gpu timer " + (st.timer ? "yes" : "no"));
        }
        view.add(st.canvas);
    }
    function leave() { if (st.canvas && st.canvas.getParent()) st.canvas.getParent().remove(st.canvas); }
    function init(w, h) {
        st.w = w; st.h = h;
        st.canvas.width = w; st.canvas.height = h;
        build();
        st.ready = true;
    }

    function writeInst(arr, o, b, hx, hy, hz) {
        arr[o] = b.x; arr[o + 1] = b.y; arr[o + 2] = b.z;
        arr[o + 3] = b.qx; arr[o + 4] = b.qy; arr[o + 5] = b.qz; arr[o + 6] = b.qw;
        arr[o + 7] = hx; arr[o + 8] = hy; arr[o + 9] = hz;
        arr[o + 10] = b.color[0]; arr[o + 11] = b.color[1]; arr[o + 12] = b.color[2];
    }

    function render(dt) {
        if (!st.ready) return;
        const gl = st.gl, w = st.w, h = st.h;
        // GPU time of the previous frame (EXT_disjoint_timer_query_webgl2), read when it is available
        if (st.timer) {
            const q = queries[0];
            if (q && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
                if (!gl.getParameter(st.timer.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gpuMs = gpuMs ? gpuMs * 0.95 + ms * 0.05 : ms; }
                gl.deleteQuery(q); queries.shift();
            }
        }
        let timing = null;
        if (st.timer && queries.length == 0) { timing = gl.createQuery(); gl.beginQuery(st.timer.TIME_ELAPSED_EXT, timing); }
        // Instances of this frame
        world.fillInstances(boxData, ballData);
        const nBox = world.nBox, nBall = world.nBall;
        gl.bindBuffer(gl.ARRAY_BUFFER, boxInst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, boxData.subarray(0, 13 * nBox));
        gl.bindBuffer(gl.ARRAY_BUFFER, ballInst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ballData.subarray(0, 13 * nBall));
        st.drawn = nBox + nBall;
        // Camera
        const cy = Math.cos(st.pitch), target = [0, 7, 0];
        eye = [target[0] + Math.sin(st.yaw) * cy * st.dist, target[1] + Math.sin(st.pitch) * st.dist, target[2] + Math.cos(st.yaw) * cy * st.dist];
        const asp = w / h, fov = 0.9;
        viewProj = mul(perspective(fov, asp, 0.5, 500), lookAt(eye, target, [0, 1, 0]));
        const L = norm([0.5, 0.78, 0.38]);
        lightVP = mul(ortho(-30, 30, -30, 30, 10, 150), lookAt([target[0] + L[0] * 70, target[1] + L[1] * 70, target[2] + L[2] * 70], target, [0, 1, 0]));
        // 1. The shadow pass: one instanced draw for the crates, one for the balls
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, SMAP, SMAP);
        gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
        gl.colorMask(false, false, false, false);
        gl.useProgram(shadowProg.p);
        gl.uniformMatrix4fv(shadowProg.u.u_lvp, false, lightVP);
        gl.bindVertexArray(cubeVAO.vao); gl.drawElementsInstanced(gl.TRIANGLES, cubeVAO.n, gl.UNSIGNED_SHORT, 0, nBox);
        if (nBall) { gl.bindVertexArray(ballVAO.vao); gl.drawElementsInstanced(gl.TRIANGLES, ballVAO.n, gl.UNSIGNED_SHORT, 0, nBall); }
        gl.colorMask(true, true, true, true);
        gl.disable(gl.CULL_FACE);
        // 2. The scene
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clearColor(0.1, 0.08, 0.16, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(skyProg.p);
        const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f), th = Math.tan(fov / 2);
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
        gl.uniform1f(prog.u.u_mode, 1);
        gl.bindVertexArray(ground.vao); gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, 1);
        gl.uniform1f(prog.u.u_mode, 0);
        gl.bindVertexArray(cubeVAO.vao); gl.drawElementsInstanced(gl.TRIANGLES, cubeVAO.n, gl.UNSIGNED_SHORT, 0, nBox);
        if (nBall) { gl.uniform1f(prog.u.u_mode, 2); gl.bindVertexArray(ballVAO.vao); gl.drawElementsInstanced(gl.TRIANGLES, ballVAO.n, gl.UNSIGNED_SHORT, 0, nBall); }
        gl.bindVertexArray(null);
        if (timing) { gl.endQuery(st.timer.TIME_ELAPSED_EXT); queries.push(timing); }
    }

    // The physics runs at 60 Hz in slices with a time budget per call (see World3.stepGen): when the pile is heavy a step
    // takes several frames and the simulation slows down instead of the frame rate
    const DBG = process.argv.indexOf("--dbg3d") != -1, STAT = process.argv.indexOf("--stat3d") != -1;
    let pending = false, owed = 0, toRemove = [];
    function step(dt) {
        if (!st.ready) return;
        st.tick++;
        if (st.orbit && !st.down) st.yaw += 0.21 * dt;
        owed = Math.min(owed + dt, 0.1);
        if (DBG && owed >= DT) {
            // Whole steps, timed by phase
            owed -= DT; world.begin(DT);
            const P = st.prof || (st.prof = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
            let done = false;
            while (!done) { const ph = world.P.phase, a = performance.now(); done = world.advance(1e9); P[ph] += performance.now() - a; }
            P[8]++; P[9] += world.nc;
            st.steps = (st.steps || 0) + 1;
            if (P[8] >= 20) { console.log("[3d] ms/step broad " + (P[0] / P[8]).toFixed(2) + " bigs " + (P[1] / P[8]).toFixed(2) + " ground " + (P[2] / P[8]).toFixed(2) + " wake " + (P[3] / P[8]).toFixed(2) + " setup " + (P[4] / P[8]).toFixed(2) + " solve " + (P[5] / P[8]).toFixed(2) + " integ " + (P[6] / P[8]).toFixed(2) + " total " + ((P[0] + P[1] + P[2] + P[3] + P[4] + P[5] + P[6]) / P[8]).toFixed(2) + " contacts " + (P[9] / P[8]).toFixed(0) + " awake " + world.awake); st.prof = null; }
            return;
        }
        const t0 = performance.now();
        do {
            if (!pending) {
                for (const b of toRemove) world.remove(b);
                toRemove.length = 0;
                for (const b of balls.slice()) if (b.y < -20 || Math.abs(b.x) > 150 || Math.abs(b.z) > 150) { world.remove(b); balls.splice(balls.indexOf(b), 1); }
                if (owed < DT) break;
                owed -= DT; st.t += DT;
                world.begin(DT); pending = true;
            }
            if (world.advance(1500)) { pending = false; st.steps = (st.steps || 0) + 1; }
        } while (performance.now() - t0 < BUDGET);
    }

    // The scene throws a ball at the tower now and then, from where the camera is
    function auto(t) {
        if (!st.ready) return;
        const T = t % 44;
        if (T < 0.02 && st.did.cycle) { build(); }
        if (T > 1) st.did.cycle = true;
        const once = (k, when, fn) => { if (T >= when && !st.did[k]) { st.did[k] = true; fn(); } };
        const aim = (spread, speed, r, hgt) => {
            const from = [eye[0] * 0.8, hgt, eye[2] * 0.8];
            const dist = Math.hypot(from[0], from[2]), tt = dist / speed, drop = 0.5 * world.gravity * tt * tt;
            const d = norm([-from[0] + spread, 3.5 + drop - from[1], -from[2]]);
            shoot(from, d, speed, r);
        };
        once("a", 3.5, () => aim(0, 34, 2.0, 4));
        once("b", 16, () => aim(1.5, 38, 2.3, 6));
        once("c", 27, () => { aim(-1.5, 36, 2.1, 3); });
        once("d", 28.2, () => { aim(0.8, 40, 2.6, 8); });
    }

    function clickRay(x, y) {
        const th = Math.tan(0.9 / 2), asp = st.w / st.h, target = [0, 7, 0];
        const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f);
        const nx = x / st.w * 2 - 1, ny = 1 - y / st.h * 2;
        return norm([f[0] + rt[0] * nx * th * asp + up[0] * ny * th, f[1] + rt[1] * nx * th * asp + up[1] * ny * th, f[2] + rt[2] * nx * th * asp + up[2] * ny * th]);
    }

    globalThis.Lab3D = { mul, perspective, ortho, norm, cross, lookAt, program, makeVAO, cubeMesh, sphereMesh, hsl, SKY_VS, SKY_FS };

    Lab.register({
        id: "tower", name: "3D tower",
        enter, leave, init, step, render, auto,
        state: st,
        audio() { let m = 0; for (const b of balls) m = Math.max(m, Math.hypot(b.vx, b.vy, b.vz) / 30); return { motion: Math.min(1, m), awake: world ? world.awake : 0 }; },
        count: () => world ? world.n - 1 : 0,
        info: () => {
            const now = Date.now();
            if (!st.sT || now - st.sT > 1000) { if (st.sT) { st.rate = ((st.steps || 0) - st.s0) / ((now - st.sT) / 1000) * DT; if (STAT) console.log("[3d] t " + st.t.toFixed(1) + " fps " + Math.round(Lab.stat.fps) + " sim " + Math.round(st.rate * 100) + "% awake " + world.awake + " contacts " + world.nc); } st.sT = now; st.s0 = st.steps || 0; }
            return (world ? world.awake : 0) + " awake, sim " + Math.round((st.rate == null ? 1 : st.rate) * 100) + "%, gpu " + gpuMs.toFixed(2);
        },
        down(x, y) { st.down = { x, y }; st.moved = 0; },
        move(x, y) {
            if (!st.down) return;
            const dx = x - st.down.x, dy = y - st.down.y;
            st.moved += Math.abs(dx) + Math.abs(dy);
            st.yaw -= dx * 0.008; st.pitch = Math.max(0.05, Math.min(1.3, st.pitch + dy * 0.006));
            st.down = { x, y };
        },
        up() {
            if (st.down && st.moved < 6) shoot(eye.slice(), clickRay(st.down.x, st.down.y), 32, 1.1);
            st.down = null;
        },
        controls(add) {
            const o = UI.create("switch", { checked: st.orbit }, "Orbit");
            o.on("input", (e) => { st.orbit = e.checked; });
            const s = UI.create("button", { variant: "secondary", size: "sm" }, "Throw");
            s.on("press", () => { const d = norm([-eye[0], 7 - eye[1], -eye[2]]); shoot(eye.slice(), d, 32, 1.1); });
            const r = UI.create("button", { variant: "secondary", size: "sm" }, "Reset");
            r.on("press", () => build());
            [o, s, r].forEach(add);
        }
    });
})();
