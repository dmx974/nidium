/*
 * 3D: a round tower of crates knocked down by heavy balls, in WebGL with a shadow map and an orbiting camera.
 * The physics is physics3d.js (boxes and spheres, sequential impulses). All the crates are in one vertex buffer that the
 * CPU fills every frame (no instancing extension): the position, normal, uv and color of the 24 corners of each box.
 * The shadow map is a color texture (no depth textures in nidium's WebGL) that stores the depth packed in 4 bytes.
 * Drag to orbit, click to throw a ball where you click.
 */
"use strict";

(() => {
    const LAYERS = 17, PER = 14, SMAP = 2048, MAXV = 24 * 700;
    const st = { w: 0, h: 0, canvas: null, gl: null, ready: false, yaw: 0.6, pitch: 0.32, dist: 30, orbit: true, t: 0, shots: 0, did: {}, down: null, moved: 0, tick: 0, balls: 0 };
    let world = null, prog = null, shadowProg = null, skyProg = null, vbo = null, ibo = null, groundBuf = null, sphereBuf = null, fbo = null, shadowTex = null, quad = null;
    let verts = null, eye = [0, 0, 0], viewProj = null, lightVP = null, crates = [], balls = [], sphereMesh = null, nIdx = 0;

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

    /* ----------------------------------------------------------------------- shaders */
    const VS = `
attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec2 a_uv; attribute vec3 a_col;
uniform mat4 u_vp; uniform mat4 u_lvp;
varying vec3 v_nrm; varying vec2 v_uv; varying vec3 v_col; varying vec4 v_ls; varying vec3 v_pos;
void main() {
    v_nrm = a_nrm; v_uv = a_uv; v_col = a_col; v_pos = a_pos;
    v_ls = u_lvp * vec4(a_pos, 1.0);
    gl_Position = u_vp * vec4(a_pos, 1.0);
}`;
    const PACK = `
float unpackD(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
vec4 packD(float d) { vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0)); e -= e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0); return e; }
`;
    const FS = `
precision highp float;
varying vec3 v_nrm; varying vec2 v_uv; varying vec3 v_col; varying vec4 v_ls; varying vec3 v_pos;
uniform sampler2D u_shadow; uniform vec3 u_eye; uniform vec3 u_light; uniform float u_mode; uniform float u_texel;
` + PACK + `
float shadowAt(vec3 n) {
    vec3 p = v_ls.xyz * 0.5 + 0.5;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
    float bias = 0.0035 + 0.004 * (1.0 - max(dot(n, u_light), 0.0));
    float s = 0.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
        float d = unpackD(texture2D(u_shadow, p.xy + vec2(float(i), float(j)) * u_texel));
        s += (p.z - bias > d) ? 0.0 : 1.0;
    }
    return s / 9.0;
}
void main() {
    vec3 n = normalize(v_nrm);
    vec3 col = v_col;
    float spec = 0.0, rough = 0.0;
    if (u_mode < 0.5) {
        // A crate: a frame, planks and a cross brace, from the uv of the face
        vec2 uv = v_uv;
        float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        float frame = 1.0 - smoothstep(0.09, 0.11, e);
        float plank = smoothstep(0.0, 0.02, abs(fract(uv.y * 4.0) - 0.5) - 0.46 + 0.04);
        float brace = 1.0 - smoothstep(0.045, 0.06, abs(uv.x - uv.y) * 0.7071);
        float grain = 0.5 + 0.5 * sin(uv.x * 70.0 + sin(uv.y * 9.0) * 3.0);
        col *= 0.82 + 0.1 * grain;
        col = mix(col, col * 0.62, plank * (1.0 - frame) * 0.7);
        col = mix(col, col * 1.18, max(frame, brace * 0.8));
        col = mix(col, col * 0.5, (1.0 - smoothstep(0.0, 0.03, e)) * 0.7);
        spec = 0.06;
    } else if (u_mode < 1.5) {
        // The ground: a faint grid on a dark floor
        vec2 g = abs(fract(v_pos.xz / 2.0 - 0.5) - 0.5) * 2.0;
        float line = 1.0 - smoothstep(0.0, 0.03 + length(u_eye - v_pos) * 0.0006, min(g.x, g.y));
        float r = length(v_pos.xz);
        col = mix(vec3(0.13, 0.12, 0.17), vec3(0.2, 0.19, 0.27), line * 0.7);
        col = mix(col, vec3(0.05, 0.05, 0.08), smoothstep(30.0, 90.0, r));
        spec = 0.0;
    } else {
        // A steel ball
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
    // Fog toward the horizon color
    float d = length(u_eye - v_pos);
    lit = mix(lit, vec3(0.16, 0.12, 0.24), smoothstep(40.0, 120.0, d));
    gl_FragColor = vec4(pow(lit, vec3(0.9)), 1.0);
}`;
    const SVS = `
attribute vec3 a_pos; uniform mat4 u_lvp; varying float v_d;
void main() { vec4 p = u_lvp * vec4(a_pos, 1.0); v_d = p.z * 0.5 + 0.5; gl_Position = p; }`;
    const SFS = `
precision highp float; varying float v_d;
` + PACK + `
void main() { gl_FragColor = packD(clamp(v_d, 0.0, 0.99999)); }`;
    const SKY_VS = `attribute vec2 a_pos; varying vec2 v_p; void main() { v_p = a_pos; gl_Position = vec4(a_pos, 0.9999, 1.0); }`;
    const SKY_FS = `
precision highp float; varying vec2 v_p; uniform vec3 u_fwd; uniform vec3 u_right; uniform vec3 u_up; uniform vec2 u_scale;
void main() {
    vec3 d = normalize(u_fwd + u_right * v_p.x * u_scale.x + u_up * v_p.y * u_scale.y);
    float y = d.y;
    vec3 col = mix(vec3(0.42, 0.2, 0.36), vec3(0.06, 0.06, 0.2), smoothstep(-0.05, 0.6, y));
    col = mix(vec3(0.95, 0.45, 0.3), col, smoothstep(-0.02, 0.25, y));
    vec3 sun = normalize(vec3(0.5, 0.35, 0.35));
    float s = max(dot(d, sun), 0.0);
    col += vec3(1.0, 0.6, 0.35) * pow(s, 24.0) * 0.55 + vec3(1.0, 0.9, 0.7) * smoothstep(0.9985, 0.9995, s);
    col = mix(col, vec3(0.16, 0.12, 0.24), smoothstep(0.0, -0.25, y));
    gl_FragColor = vec4(col, 1.0);
}`;

    function program(gl, vs, fs, attrs, uniforms, name) {
        const p = gl.createProgram();
        for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[3d] " + name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[3d] " + name + " link: " + gl.getProgramInfoLog(p));
        const u = {};
        for (const n of uniforms) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
    }

    /* ----------------------------------------------------------------------- the geometry */
    // 24 corners of a unit box: position (-1 or 1), normal, uv
    const FACES = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    const CUBE = [];
    for (const n of FACES) {
        const a = Math.abs(n[0]) > 0 ? [0, 1, 0] : Math.abs(n[1]) > 0 ? [0, 0, 1] : [1, 0, 0], b = cross(n, a);
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) CUBE.push([n[0] + a[0] * u + b[0] * v, n[1] + a[1] * u + b[1] * v, n[2] + a[2] * u + b[2] * v, n[0], n[1], n[2], (u + 1) / 2, (v + 1) / 2]);
    }
    // The vertices of a body, written at |o| in |verts|: 11 floats each
    function writeBox(b, o) {
        const R = b.R, hx = b.hx, hy = b.hy, hz = b.hz, c = b.color;
        for (let i = 0; i < 24; i++) {
            const q = CUBE[i], sx = q[0] * hx, sy = q[1] * hy, sz = q[2] * hz;
            verts[o] = b.x + R[0] * sx + R[1] * sy + R[2] * sz; verts[o + 1] = b.y + R[3] * sx + R[4] * sy + R[5] * sz; verts[o + 2] = b.z + R[6] * sx + R[7] * sy + R[8] * sz;
            verts[o + 3] = R[0] * q[3] + R[1] * q[4] + R[2] * q[5]; verts[o + 4] = R[3] * q[3] + R[4] * q[4] + R[5] * q[5]; verts[o + 5] = R[6] * q[3] + R[7] * q[4] + R[8] * q[5];
            verts[o + 6] = q[6]; verts[o + 7] = q[7]; verts[o + 8] = c[0]; verts[o + 9] = c[1]; verts[o + 10] = c[2];
            o += 11;
        }
        return o;
    }
    function makeSphere(seg) {
        const v = [], idx = [];
        for (let i = 0; i <= seg; i++) for (let j = 0; j <= seg * 2; j++) {
            const th = i / seg * Math.PI, ph = j / (seg * 2) * Math.PI * 2, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
            v.push([x, y, z]);
        }
        for (let i = 0; i < seg; i++) for (let j = 0; j < seg * 2; j++) { const a = i * (seg * 2 + 1) + j, b = a + seg * 2 + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
        return { v, idx };
    }

    /* ----------------------------------------------------------------------- the world */
    function build() {
        world = new World3();
        world.onImpact = onImpact;
        crates = []; balls = []; st.did = {}; st.t = 0; st.shots = 0;
        const half = 0.5, chord = 1.04, R = chord / (2 * Math.sin(Math.PI / PER));
        for (let l = 0; l < LAYERS; l++) {
            const off = (l % 2) * Math.PI / PER;
            for (let i = 0; i < PER; i++) {
                const a = off + i / PER * Math.PI * 2;
                const b = world.addBox(half, half * 0.98, half * 0.98 * 1.0, 700);
                b.x = Math.cos(a) * R; b.z = Math.sin(a) * R; b.y = half * 0.98 + l * half * 1.96 + 0.002;
                b.setAngle(0, 1, 0, -a);
                const h = 0.07 + 0.05 * ((i * 7 + l * 3) % 5) / 5;
                b.color = hsl(h, 0.55, 0.52 + 0.1 * ((i + l) % 3) / 3);
                b.asleep = true; b.sleepT = 1;
                crates.push(b);
            }
        }
        // A few loose crates around, as scenery
        for (let i = 0; i < 18; i++) {
            const a = i * 2.4, r = 8 + (i % 5) * 1.6;
            const b = world.addBox(0.5, 0.5, 0.5, 700);
            b.x = Math.cos(a) * r; b.z = Math.sin(a) * r; b.y = 0.5; b.setAngle(0, 1, 0, a * 3.1);
            b.color = hsl(0.09 + 0.04 * (i % 3) / 3, 0.5, 0.5);
            b.asleep = true; b.sleepT = 1;
            crates.push(b);
        }
    }
    function hsl(h, s, l) {
        const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
        return [f(0), f(8), f(4)];
    }
    function shoot(from, dir, speed, r) {
        const b = world.addSphere(r || 1.0, 3500);
        b.x = from[0]; b.y = from[1]; b.z = from[2];
        b.vx = dir[0] * speed; b.vy = dir[1] * speed; b.vz = dir[2] * speed;
        b.friction = 0.4; b.restitution = 0.15; b.isBall = true;
        b.color = [0.78, 0.82, 0.92];
        balls.push(b);
        if (balls.length > 6) world.remove(balls.shift());
        st.shots++;
        Lab.emit("spawn", { x: st.w * 0.5, y: st.h * 0.5, kind: "ball" });
        return b;
    }
    function onImpact(a, b, c, speed) {
        if (a.cool > 0 || b.cool > 0 || speed < 2) return;
        a.cool = b.cool = 0.12;
        // Where it is on the screen, for the pan
        const sp = project(c.px, c.py, c.pz);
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
    function enter(view) {
        if (!st.canvas) {
            const c = new Canvas(800, 600);
            c.position = "relative"; c.left = 0; c.top = 0;
            st.canvas = c;
            const gl = st.gl = c.getContext("webgl");
            prog = program(gl, VS, FS, ["a_pos", "a_nrm", "a_uv", "a_col"], ["u_vp", "u_lvp", "u_shadow", "u_eye", "u_light", "u_mode", "u_texel"], "main");
            shadowProg = program(gl, SVS, SFS, ["a_pos"], ["u_lvp"], "shadow");
            skyProg = program(gl, SKY_VS, SKY_FS, ["a_pos"], ["u_fwd", "u_right", "u_up", "u_scale"], "sky");
            quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            vbo = gl.createBuffer();
            verts = new Float32Array(MAXV * 11);
            ibo = gl.createBuffer();
            const idx = new Uint16Array(MAXV / 4 * 6);
            for (let i = 0; i < MAXV / 4; i++) { const o = i * 6, v = i * 4; idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v; idx[o + 4] = v + 2; idx[o + 5] = v + 3; }
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
            // The ground: one big quad, the sphere: a mesh drawn by drawElements of its own
            groundBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, groundBuf);
            const G = 400, gv = [[-G, 0, -G], [G, 0, -G], [G, 0, G], [-G, 0, G]], gd = [];
            for (const p of gv) gd.push(p[0], p[1], p[2], 0, 1, 0, 0, 0, 1, 1, 1);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gd), gl.STATIC_DRAW);
            sphereMesh = makeSphere(20);
            sphereBuf = { vb: gl.createBuffer(), ib: gl.createBuffer(), data: new Float32Array(sphereMesh.v.length * 11) };
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphereBuf.ib);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(sphereMesh.idx), gl.STATIC_DRAW);
            // The shadow map: a color texture with a depth renderbuffer
            shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SMAP, SMAP, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
            const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SMAP, SMAP);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
            if (gl.checkFramebufferStatus) { const s = gl.checkFramebufferStatus(gl.FRAMEBUFFER); if (s != gl.FRAMEBUFFER_COMPLETE) console.log("[3d] shadow framebuffer status " + s); }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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

    function attribs(gl, withAll) {
        const S = 44;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
        if (withAll) {
            gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12);
            gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, S, 24);
            gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, S, 32);
        }
    }
    function setAttribs(gl, buf, withAll) {
        const S = 44;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
        if (withAll) {
            gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12);
            gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, S, 24);
            gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, S, 32);
        } else { gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.disableVertexAttribArray(3); }
    }

    function render(dt) {
        if (!st.ready) return;
        const gl = st.gl, w = st.w, h = st.h;
        // The geometry of this frame
        let o = 0, nBox = 0;
        for (const b of world.bodies) { if (b.type == 0) { if (nBox >= MAXV / 24) break; o = writeBox(b, o); nBox++; } }
        nIdx = nBox * 36;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, o), gl.DYNAMIC_DRAW);
        // The balls: the mesh of the sphere scaled and moved
        const sd = sphereBuf.data, sv = sphereMesh.v;
        const ballList = world.bodies.filter((b) => b.type == 1);
        // Camera
        const cy = Math.cos(st.pitch), target = [0, 6, 0];
        eye = [target[0] + Math.sin(st.yaw) * cy * st.dist, target[1] + Math.sin(st.pitch) * st.dist, target[2] + Math.cos(st.yaw) * cy * st.dist];
        const asp = w / h, fov = 0.9;
        const view = lookAt(eye, target, [0, 1, 0]);
        viewProj = mul(perspective(fov, asp, 0.5, 400), view);
        // The light and its map
        const L = norm([0.5, 0.78, 0.38]);
        const lview = lookAt([target[0] + L[0] * 60, target[1] + L[1] * 60, target[2] + L[2] * 60], target, [0, 1, 0]);
        lightVP = mul(ortho(-26, 26, -26, 26, 10, 130), lview);
        // 1. The shadow pass
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, SMAP, SMAP);
        gl.clearColor(1, 1, 1, 1); gl.clearDepth(1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(shadowProg.p);
        gl.uniformMatrix4fv(shadowProg.u.u_lvp, false, lightVP);
        setAttribs(gl, vbo, false);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.drawElements(gl.TRIANGLES, nIdx, gl.UNSIGNED_SHORT, 0);
        const drawBalls = (shadow, prg) => {
            for (const b of ballList) {
                for (let i = 0; i < sv.length; i++) { const k = i * 11; sd[k] = b.x + sv[i][0] * b.hx; sd[k + 1] = b.y + sv[i][1] * b.hx; sd[k + 2] = b.z + sv[i][2] * b.hx; sd[k + 3] = sv[i][0]; sd[k + 4] = sv[i][1]; sd[k + 5] = sv[i][2]; sd[k + 6] = 0; sd[k + 7] = 0; sd[k + 8] = b.color[0]; sd[k + 9] = b.color[1]; sd[k + 10] = b.color[2]; }
                gl.bindBuffer(gl.ARRAY_BUFFER, sphereBuf.vb);
                gl.bufferData(gl.ARRAY_BUFFER, sd, gl.DYNAMIC_DRAW);
                setAttribs(gl, sphereBuf.vb, !shadow);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphereBuf.ib);
                if (!shadow) gl.uniform1f(prg.u.u_mode, 2);
                gl.drawElements(gl.TRIANGLES, sphereMesh.idx.length, gl.UNSIGNED_SHORT, 0);
            }
        };
        drawBalls(true, shadowProg);
        // 2. The scene
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.1, 0.08, 0.16, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        // The sky
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(skyProg.p);
        const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f), th = Math.tan(fov / 2);
        gl.uniform3f(skyProg.u.u_fwd, f[0], f[1], f[2]); gl.uniform3f(skyProg.u.u_right, rt[0], rt[1], rt[2]); gl.uniform3f(skyProg.u.u_up, up[0], up[1], up[2]); gl.uniform2f(skyProg.u.u_scale, th * asp, th);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.disableVertexAttribArray(3);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.enable(gl.DEPTH_TEST);
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u.u_vp, false, viewProj);
        gl.uniformMatrix4fv(prog.u.u_lvp, false, lightVP);
        gl.uniform3f(prog.u.u_eye, eye[0], eye[1], eye[2]);
        gl.uniform3f(prog.u.u_light, L[0], L[1], L[2]);
        gl.uniform1f(prog.u.u_texel, 1 / SMAP);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.uniform1i(prog.u.u_shadow, 0);
        // The ground
        gl.uniform1f(prog.u.u_mode, 1);
        setAttribs(gl, groundBuf, true);
        gl.disable(gl.CULL_FACE);
        gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
        // The crates
        gl.uniform1f(prog.u.u_mode, 0);
        setAttribs(gl, vbo, true);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.drawElements(gl.TRIANGLES, nIdx, gl.UNSIGNED_SHORT, 0);
        drawBalls(false, prog);
    }

    function step(dt) {
        if (!st.ready) return;
        // The physics at 60 Hz, one call in two
        st.tick++;
        if (st.tick & 1) return;
        st.t += 1 / 60;
        if (st.orbit && !st.down) st.yaw += 0.0035;
        world.step(1 / 60);
        for (const b of balls.slice()) if (b.y < -20 || Math.abs(b.x) > 150 || Math.abs(b.z) > 150) { world.remove(b); balls.splice(balls.indexOf(b), 1); }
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
            const d = norm([-from[0] + spread, 6 + spread * 0.2 - from[1] + 1.5, -from[2]]);
            shoot(from, d, speed, r);
        };
        once("a", 3.5, () => aim(0, 30, 1.1, 3));
        once("b", 16, () => aim(0.8, 34, 1.3, 5));
        once("c", 27, () => { aim(-0.6, 32, 1.2, 2); });
        once("d", 28.2, () => { aim(0.4, 36, 1.5, 7); });
    }

    function clickRay(x, y) {
        const th = Math.tan(0.9 / 2), asp = st.w / st.h, target = [0, 6, 0];
        const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f);
        const nx = x / st.w * 2 - 1, ny = 1 - y / st.h * 2;
        return norm([f[0] + rt[0] * nx * th * asp + up[0] * ny * th, f[1] + rt[1] * nx * th * asp + up[1] * ny * th, f[2] + rt[2] * nx * th * asp + up[2] * ny * th]);
    }

    Lab.register({
        id: "tower", name: "3D tower",
        enter, leave, init, step, render, auto,
        state: st,
        audio() { let m = 0; for (const b of balls) m = Math.max(m, Math.hypot(b.vx, b.vy, b.vz) / 30); return { motion: Math.min(1, m), awake: world ? world.awake : 0 }; },
        count: () => world ? world.bodies.length : 0,
        info: () => (world ? world.awake : 0) + " awake, " + (world ? world.contacts.length : 0) + " contacts",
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
