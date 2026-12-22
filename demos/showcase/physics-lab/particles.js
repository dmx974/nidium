/*
 * Particles: 1 048 576 particles simulated and drawn on the GPU (WebGL 2). The state (position, velocity) is a 1024x1024
 * RGBA32F texture updated by a fragment shader pass (ping-pong), moved by a curl noise flow field and by the attractors
 * (the mouse, and a few that move by themselves in the auto demo). They are drawn as 1M additive points, the vertex shader
 * reads its state with texelFetch(gl_VertexID), into a half float feedback buffer that is faded each frame (the
 * motion blur), then a last pass adds a bloom and tone maps. The GPU time of the whole frame is read with
 * EXT_disjoint_timer_query_webgl2. Drag to attract, with "Repel" to push; the auto demo moves three attractors and
 * flips one of them now and then.
 */
"use strict";

(() => {
    const TEX = 1024, N = TEX * TEX;
    const st = { w: 0, h: 0, canvas: null, gl: null, ready: false, time: 0, att: [], ptr: null, repel: false, flow: 0.22, trail: 0.92, size: 2.0, gpu: 0, bursts: 0, lastBurst: -9, motion: 0, mx: 0, my: 0 };
    let progUpdate, progInit, progDraw, progFade, progOut, quadVAO, emptyVAO, stateA, stateB, fbA, fbB, fbN = [], fbTex = [], cur = 0, queries = [];

    const FULL_VS = `#version 300 es
layout(location = 0) in vec2 a_pos; out vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;

    const HASH = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float psi(vec2 p, float t) {
    return vnoise(p + vec2(t, -t * 0.7)) + 0.5 * vnoise(p * 2.1 + vec2(-t * 1.3, 5.2 + t)) + 0.25 * vnoise(p * 4.3 + vec2(3.1, t * 2.0));
}
vec2 curl(vec2 p, float t) {
    const float e = 0.02;
    float dx = psi(p + vec2(e, 0.0), t) - psi(p - vec2(e, 0.0), t);
    float dy = psi(p + vec2(0.0, e), t) - psi(p - vec2(0.0, e), t);
    return vec2(dy, -dx) / (2.0 * e);
}`;

    const INIT_FS = `#version 300 es
precision highp float; out vec4 o; uniform float u_aspect;` + HASH + `
void main() {
    vec2 c = gl_FragCoord.xy;
    vec2 p = vec2(hash(c + 0.17), hash(c * 1.31 + 7.7)) * vec2(u_aspect, 1.0);
    o = vec4(p, 0.0, 0.0);
}`;

    const UPDATE_FS = `#version 300 es
precision highp float; out vec4 o;
uniform sampler2D u_state; uniform float u_dt, u_time, u_aspect, u_flow; uniform vec4 u_att[8]; uniform int u_n;` + HASH + `
void main() {
    ivec2 ij = ivec2(gl_FragCoord.xy);
    vec4 s = texelFetch(u_state, ij, 0);
    vec2 p = s.xy, v = s.zw;
    vec2 target = curl(p * 1.6, u_time * 0.12) * u_flow;
    vec2 acc = (target - v) * 1.1;
    for (int i = 0; i < 8; i++) {
        if (i >= u_n) break;
        vec2 d = u_att[i].xy - p;
        float r2 = dot(d, d) + 0.0006;
        acc += d * (u_att[i].z * 0.012 / (r2 * sqrt(r2)));
    }
    v += acc * u_dt;
    float sp = length(v);
    if (sp > 1.6) v *= 1.6 / sp;
    p += v * u_dt;
    p.x = mod(p.x, u_aspect); p.y = mod(p.y, 1.0);
    o = vec4(p, v);
}`;

    const DRAW_VS = `#version 300 es
precision highp float;
uniform sampler2D u_state; uniform float u_aspect, u_size, u_gain;
out vec3 v_col;
vec3 pal(float t) { return 0.55 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67))); }
void main() {
    int id = gl_VertexID;
    vec4 s = texelFetch(u_state, ivec2(id & ${TEX - 1}, id >> 10), 0);
    float sp = length(s.zw);
    gl_Position = vec4(s.x / u_aspect * 2.0 - 1.0, s.y * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = u_size;
    float ang = atan(s.w, s.z) / 6.28318;
    float t = 0.6 + sp * 0.4 + ang * 0.45;
    v_col = pal(t) * (0.3 + sp * 1.1) * u_gain;
}`;
    const DRAW_FS = `#version 300 es
precision highp float; in vec3 v_col; out vec4 o;
void main() {
    vec2 d = gl_PointCoord - 0.5;
    float a = max(0.0, 1.0 - dot(d, d) * 4.0);
    o = vec4(v_col * a, 1.0);
}`;
    const FADE_FS = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 o; uniform sampler2D u_prev; uniform vec2 u_texel; uniform float u_decay;
void main() {
    // The previous frame, a little blurred (the smear is what makes the trails soft) and faded
    vec3 c = texture(u_prev, v_uv).rgb * 0.5;
    c += texture(u_prev, v_uv + u_texel * vec2(1.0, 0.5)).rgb * 0.125 + texture(u_prev, v_uv - u_texel * vec2(1.0, 0.5)).rgb * 0.125;
    c += texture(u_prev, v_uv + u_texel * vec2(-0.5, 1.0)).rgb * 0.125 + texture(u_prev, v_uv - u_texel * vec2(-0.5, 1.0)).rgb * 0.125;
    o = vec4(c * u_decay, 1.0);
}`;
    const OUT_FS = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 o; uniform sampler2D u_tex; uniform vec2 u_texel;
void main() {
    vec3 c = texture(u_tex, v_uv).rgb;
    vec3 bloom = vec3(0.0);
    for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
        vec2 o1 = vec2(float(i), float(j));
        bloom += texture(u_tex, v_uv + o1 * u_texel * 3.0).rgb * 0.5 + texture(u_tex, v_uv + o1 * u_texel * 9.0).rgb * 0.5;
    }
    bloom /= 25.0;
    vec3 hdr = c + bloom * 1.2;
    vec3 m = 1.0 - exp(-hdr * 1.25);
    float vig = 1.0 - 0.35 * dot(v_uv - 0.5, v_uv - 0.5) * 2.0;
    o = vec4(pow(m, vec3(0.92)) * vig, 1.0);
}`;

    function program(gl, vs, fs, name, uniforms) {
        const p = gl.createProgram();
        for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[particles] " + name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[particles] " + name + " link: " + gl.getProgramInfoLog(p));
        const u = {};
        for (const n of uniforms) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
    }
    function target(gl, w, h, internal, type, filter) {
        const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        const s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (s != gl.FRAMEBUFFER_COMPLETE) console.log("[particles] framebuffer " + w + "x" + h + " incomplete: " + s);
        return { tex, fb, w, h };
    }

    function setup() {
        const gl = st.gl;
        st.floatExt = gl.getExtension("EXT_color_buffer_float");
        st.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
        console.log("[particles] webgl2, EXT_color_buffer_float " + (st.floatExt ? "yes" : "NO") + ", gpu timer " + (st.timer ? "yes" : "no"));
        progInit = program(gl, FULL_VS, INIT_FS, "init", ["u_aspect"]);
        progUpdate = program(gl, FULL_VS, UPDATE_FS, "update", ["u_state", "u_dt", "u_time", "u_aspect", "u_flow", "u_att", "u_n"]);
        progDraw = program(gl, DRAW_VS, DRAW_FS, "draw", ["u_state", "u_aspect", "u_size", "u_gain"]);
        progFade = program(gl, FULL_VS, FADE_FS, "fade", ["u_prev", "u_texel", "u_decay"]);
        progOut = program(gl, FULL_VS, OUT_FS, "out", ["u_tex", "u_texel"]);
        const q = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        quadVAO = gl.createVertexArray(); gl.bindVertexArray(quadVAO); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        emptyVAO = gl.createVertexArray();
        gl.bindVertexArray(null);
        stateA = target(gl, TEX, TEX, gl.RGBA32F, gl.FLOAT, gl.NEAREST);
        stateB = target(gl, TEX, TEX, gl.RGBA32F, gl.FLOAT, gl.NEAREST);
    }
    function allocFeedback(w, h) {
        const gl = st.gl;
        fbN = [target(gl, w, h, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR), target(gl, w, h, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR)];
        for (const f of fbN) { gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
        cur = 0;
    }
    function reseed() {
        const gl = st.gl, A = st.w / st.h;
        gl.bindVertexArray(quadVAO);
        gl.bindFramebuffer(gl.FRAMEBUFFER, stateA.fb); gl.viewport(0, 0, TEX, TEX);
        gl.useProgram(progInit.p); gl.uniform1f(progInit.u.u_aspect, A);
        gl.disable(gl.BLEND);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function enter(view) {
        if (!st.canvas) {
            const c = new Canvas(800, 600);
            c.position = "relative"; c.left = 0; c.top = 0;
            st.canvas = c;
            st.gl = c.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });
            setup();
        }
        view.add(st.canvas);
    }
    function leave() { if (st.canvas && st.canvas.getParent()) st.canvas.getParent().remove(st.canvas); }
    function init(w, h) {
        st.w = w; st.h = h;
        st.canvas.width = w; st.canvas.height = h;
        // The pixels of the picture; the size of a particle, its trail and the glow are in points
        st.pw = st.gl.drawingBufferWidth; st.ph = st.gl.drawingBufferHeight; st.ratio = st.pw / w;
        allocFeedback(st.pw, st.ph);
        reseed();
        st.ready = true;
    }

    // The attractors in the world of the simulation: x in [0, aspect], y in [0, 1] (up)
    function attractors() {
        const A = st.w / st.h, out = [];
        if (Lab.auto) {
            const t = st.time;
            const flip = st.burstOn ? -1 : 1;
            out.push([A * (0.5 + 0.34 * Math.cos(t * 0.6)), 0.5 + 0.34 * Math.sin(t * 0.9), 1.0]);
            out.push([A * (0.5 + 0.38 * Math.cos(t * 0.45 + 2.1)), 0.5 + 0.3 * Math.sin(t * 0.7 + 1.3), 1.4 * flip]);
            out.push([A * (0.5 + 0.2 * Math.sin(t * 1.1 + 4.0)), 0.5 + 0.4 * Math.cos(t * 0.5 + 0.5), 0.8]);
        }
        if (st.ptr) out.push([st.ptr.x / st.w * A, 1 - st.ptr.y / st.h, st.repel ? -2.2 : 2.2]);
        return out;
    }

    function render(dt) {
        if (!st.ready) return;
        const gl = st.gl, w = st.w, h = st.h, A = w / h;
        dt = Math.min(Math.max(dt, 1 / 240), 1 / 30);
        // GPU time of an earlier frame
        if (st.timer && queries.length) {
            const q = queries[0];
            if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
                if (!gl.getParameter(st.timer.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; st.gpu = st.gpu ? st.gpu * 0.9 + ms * 0.1 : ms; }
                gl.deleteQuery(q); queries.shift();
            }
        }
        let timing = null;
        if (st.timer && queries.length == 0) { timing = gl.createQuery(); gl.beginQuery(st.timer.TIME_ELAPSED_EXT, timing); }
        const att = attractors();
        st.att = att;
        // 1. The state
        gl.disable(gl.BLEND);
        gl.bindVertexArray(quadVAO);
        gl.bindFramebuffer(gl.FRAMEBUFFER, stateB.fb); gl.viewport(0, 0, TEX, TEX);
        gl.useProgram(progUpdate.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, stateA.tex); gl.uniform1i(progUpdate.u.u_state, 0);
        gl.uniform1f(progUpdate.u.u_dt, dt); gl.uniform1f(progUpdate.u.u_time, st.time); gl.uniform1f(progUpdate.u.u_aspect, A); gl.uniform1f(progUpdate.u.u_flow, st.flow);
        const arr = new Float32Array(32);
        att.slice(0, 8).forEach((a, i) => { arr[i * 4] = a[0]; arr[i * 4 + 1] = a[1]; arr[i * 4 + 2] = a[2]; });
        gl.uniform4fv(progUpdate.u.u_att, arr); gl.uniform1i(progUpdate.u.u_n, Math.min(att.length, 8));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        const t = stateA; stateA = stateB; stateB = t;
        // 2. The feedback buffer: the previous frame faded, then the particles added
        const src = fbN[cur], dst = fbN[1 - cur];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, st.pw, st.ph);
        gl.useProgram(progFade.p);
        gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(progFade.u.u_prev, 0);
        gl.uniform2f(progFade.u.u_texel, 1 / w, 1 / h); gl.uniform1f(progFade.u.u_decay, st.trail);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(emptyVAO);
        gl.useProgram(progDraw.p);
        gl.bindTexture(gl.TEXTURE_2D, stateA.tex); gl.uniform1i(progDraw.u.u_state, 0);
        gl.uniform1f(progDraw.u.u_aspect, A); gl.uniform1f(progDraw.u.u_size, st.size * st.ratio); gl.uniform1f(progDraw.u.u_gain, 0.05);
        gl.drawArrays(gl.POINTS, 0, N);
        gl.disable(gl.BLEND);
        cur = 1 - cur;
        // 3. To the screen: bloom and tone mapping
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, st.pw, st.ph);
        gl.bindVertexArray(quadVAO);
        gl.useProgram(progOut.p);
        gl.bindTexture(gl.TEXTURE_2D, dst.tex); gl.uniform1i(progOut.u.u_tex, 0); gl.uniform2f(progOut.u.u_texel, 1 / w, 1 / h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        if (timing) { gl.endQuery(st.timer.TIME_ELAPSED_EXT); queries.push(timing); }
    }

    function step(dt) {
        st.time += dt;
        // Bursts of the auto demo: one attractor turns into a repeller for 1.2 s every 11 s
        if (Lab.auto) {
            const T = st.time % 11, on = T > 8.5 && T < 9.7;
            if (on && !st.burstOn) { st.bursts++; st.lastBurst = st.time; const a = attractors()[1]; const A = st.w / st.h; Lab.emit("splash", { x: a[0] / A * st.w, y: (1 - a[1]) * st.h, speed: 1500, kind: "burst" }); }
            st.burstOn = on;
        }
        // The motion for the sound: how fast the attractors move
        const a = st.att, p = a && a.length ? a[0] : null;
        if (p) { const d = Math.hypot(p[0] - st.mx, p[1] - st.my); st.motion = st.motion * 0.9 + Math.min(1, d * 20) * 0.1; st.mx = p[0]; st.my = p[1]; }
    }

    Lab.register({
        id: "particles", name: "Particles",
        enter, leave, init, step, render,
        state: st,
        auto(t) {},
        audio() { return { motion: st.motion, burst: st.burstOn ? 1 : 0 }; },
        count: () => N,
        info: () => "gpu " + st.gpu.toFixed(2) + " ms, " + st.att.length + " attractors",
        down(x, y) { st.ptr = { x, y }; },
        move(x, y) { if (st.ptr) st.ptr = { x, y }; },
        up() { st.ptr = null; },
        controls(add) {
            const r = UI.create("switch", { checked: st.repel }, "Repel");
            r.on("input", (e) => { st.repel = e.checked; });
            const f = UI.create("slider", { value: st.flow / 0.6, trackWidth: 110 });
            f.on("input", (e) => { st.flow = e.value * 0.6; });
            const k = UI.create("button", { variant: "secondary", size: "sm" }, "Reseed");
            k.on("press", () => reseed());
            [r, f, k].forEach(add);
        }
    });
})();
