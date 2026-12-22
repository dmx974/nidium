/*
 * V. Sky and VI. Name. The walker points at a star and the camera goes there: 300 000 points in WebGL,
 * whose places are computed by the vertex shader from the time alone (nothing is simulated, so the
 * timeline can be scrubbed): a flight through a field of stars and a nebula, which gathers into a galaxy,
 * which falls into its own core, bursts, and writes "nidium". The line then draws itself through the
 * points, and the red point comes home.
 */
"use strict";

(() => {
    const { seg, sat, smooth, key, E, rgba, caption, mark, lerp, hash, hash2, win, type, bounce, ring } = Reel.fn;
    const N = 300000, TRAIL = 120000;

    /* The points. Each one has four random numbers and a place: in the name (z = 1) or in the sky around it */
    const VS = `
attribute vec4 a_seed;
attribute vec3 a_target;
uniform float u_t, u_travel, u_gal, u_imp, u_burst, u_spin, u_tilt, u_zoom, u_fade, u_px, u_rest, u_shock;
uniform vec2 u_scale, u_shake, u_dot;
varying vec3 v_col;
void main(void) {
    // A field of stars the camera flies through: the depth of each one wraps around. Two points in five
    // are stars of the field; the others only appear when the galaxy calls them
    float z = fract(a_seed.z + u_travel);
    float d = 30.0 + (1.0 - z) * 2600.0;
    vec2 pf = (a_seed.xy - 0.5) * vec2(5200.0, 3200.0) * (520.0 / d);
    float sf = (0.5 + a_seed.w * 1.6) * (760.0 / d);
    float af = smoothstep(0.0, 0.15, z) * (1.0 - smoothstep(0.94, 1.0, z)) * step(fract(a_seed.x * 17.0), 0.4);

    // A galaxy: three arms and a bulge, turning faster near the middle. At the end it falls into its core
    float core = step(0.8, a_seed.y);
    float fall = clamp(u_imp * 1.3 - a_seed.w * 0.3, 0.0, 1.0);
    fall = fall * fall * fall;
    float r = mix(pow(a_seed.x, 0.7) * 560.0, a_seed.x * a_seed.x * 170.0, core);
    float arm = floor(a_seed.w * 3.0) * 2.0944;
    float spread = (fract(a_seed.z * 7.13) + fract(a_seed.z * 31.7) + fract(a_seed.y * 23.3) - 1.5) * mix(1.25, 4.2, core) * (1.0 - r / 1000.0);
    float th = arm + r * 0.0105 + spread + u_spin * (0.6 + 25.0 / (r + 60.0)) + u_imp * u_imp * 5.0 * (1.3 - r / 600.0);
    r *= 1.0 - 0.985 * fall;
    vec3 g = vec3(cos(th) * r, (fract(a_seed.z * 3.7) - 0.5) * 70.0 * exp(-r / 240.0) * (1.0 - fall), sin(th) * r);
    float ct = cos(u_tilt), st = sin(u_tilt);
    vec3 gv = vec3(g.x, g.y * ct - g.z * st, g.y * st + g.z * ct);
    float gd = 1500.0 + gv.z;
    vec2 pg = gv.xy * (1500.0 / gd) * u_zoom + vec2(0.0, -10.0);
    float sg = (0.55 + a_seed.w * 1.2) * (1500.0 / gd) * mix(1.0, 1.25, core);

    float k1 = clamp(u_gal * 1.6 - a_seed.w * 0.6, 0.0, 1.0);
    k1 = k1 * k1 * (3.0 - 2.0 * k1);
    vec2 p = mix(pf, pg, k1);
    float s = mix(sf, sg, k1);
    float a = mix(af, 0.5 * mix(1.0, 0.4, core) * (1.0 + 2.0 * fall), k1);

    // The burst: from the core each point is thrown to its place, a little too far, and comes back to it
    float k2 = clamp(u_burst * 1.45 - fract(a_seed.z * 5.3) * 0.45, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - k2, 4.0);
    e += sin(3.14159 * k2) * pow(1.0 - k2, 2.0) * 0.35;
    float moving = pow(1.0 - k2, 3.0);
    vec2 way = a_target.xy - p;
    p = p + way * e + vec2(-way.y, way.x) * sin(3.14159 * k2) * (1.0 - k2) * (a_seed.x - 0.5) * 0.7 * step(0.001, k2);
    p += vec2(sin(u_t * 1.3 + a_seed.x * 40.0), cos(u_t * 1.1 + a_seed.y * 40.0)) * 1.6 * k2;
    float lit = step(0.001, k2) * moving;
    s = mix(s, 1.0 + a_seed.w * 0.9, k2) * (1.0 + 1.3 * lit * fract(a_seed.y * 37.0));
    // In flight a point sparkles; once the line is drawn the points of the name go out, the others stay as its sky
    // (around the name: a dust of faint points and a few bright stars)
    float star = pow(fract(a_seed.y * 61.0), 9.0);
    a = mix(a, mix(0.035 + 1.2 * star, 0.62 * (1.0 - u_rest), a_target.z), k2);
    s *= 1.0 + 0.8 * star * k2 * (1.0 - a_target.z);
    a *= 1.0 + lit * (0.4 + 2.2 * (0.5 + 0.5 * sin(u_t * 38.0 * (0.5 + a_seed.w) + a_seed.x * 100.0)));
    a *= (0.75 + 0.25 * sin(u_t * (1.0 + a_seed.w * 3.0) + a_seed.x * 90.0)) * u_fade;

    // The landing of the red point sends a ring through the sky
    vec2 dv = p - u_dot;
    float dd = length(dv);
    float ring = exp(-pow((dd - u_shock * 950.0) / 80.0, 2.0)) * exp(-max(u_shock, 0.0) * 1.5) * step(0.0, u_shock);
    p += dv / max(dd, 1.0) * ring * 30.0;
    a *= 1.0 + 3.5 * ring;

    vec3 col = mix(vec3(0.95, 0.92, 0.85), vec3(0.21, 0.79, 0.72), step(0.82, fract(a_seed.z * 11.0)));
    col = mix(col, vec3(0.62, 0.45, 0.95), step(0.93, fract(a_seed.z * 23.0)));
    col = mix(col, vec3(1.0, 0.79, 0.36), core * k1 * (1.0 - k2));
    col = mix(col, vec3(1.0, 0.86, 0.6), max(lit * 0.8, fall * 0.7));
    // What shows nothing is thrown out of the view: nothing to fill
    gl_Position = a > 0.003 ? vec4(p * u_scale + u_shake, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    float size = s * u_px;
    gl_PointSize = max(size, 1.0);
    // A point smaller than a pixel is a pixel, dimmer
    v_col = col * a * min(1.0, size * size) * 0.5;
}`;
    const FS = `
precision mediump float;
varying vec3 v_col;
void main(void) {
    float m = smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5));
    gl_FragColor = vec4(v_col * m, 1.0);
}`;

    /* Behind the points: the night, a nebula the flight goes through (two layers of warped noise that grow
       towards the camera and take turns), the glow of the galaxy, the flash of the burst */
    const BG_VS = `
attribute vec2 a_pos;
void main(void) { gl_Position = vec4(a_pos, 0.0, 1.0); }`;
    const BG_FS = `
precision highp float;
uniform vec2 u_res, u_center;
uniform float u_t, u_travel, u_neb, u_core, u_squash, u_flash, u_gzoom;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return s;
}
vec3 nebula(vec2 p, float t) {
    vec2 q = vec2(fbm(p + vec2(0.0, t * 0.02)), fbm(p + vec2(5.2, 1.3) - t * 0.013));
    float f = fbm(p + 2.6 * q + vec2(1.7, 9.2) + t * 0.015);
    float dens = smoothstep(0.32, 0.82, f);
    vec3 c = mix(vec3(0.04, 0.13, 0.30), vec3(0.08, 0.50, 0.50), smoothstep(0.25, 0.75, q.x));
    c = mix(c, vec3(0.42, 0.14, 0.46), smoothstep(0.42, 0.78, q.y));
    c += vec3(1.0, 0.60, 0.24) * pow(f, 5.0) * 1.6;
    return c * dens;
}
void main(void) {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
    vec3 col = vec3(11.0, 13.0, 20.0) / 255.0;
    if (u_neb > 0.002) {
        vec3 n = vec3(0.0);
        for (int i = 0; i < 2; i++) {
            float ph = fract(u_travel * 0.5 + float(i) * 0.5);
            n += nebula(uv * mix(3.4, 0.5, ph) + float(i) * 7.3, u_t) * sin(3.14159 * ph);
        }
        col += n * u_neb * (0.3 + 0.9 * smoothstep(0.15, 0.95, length(uv)));
    }
    vec2 c = (gl_FragCoord.xy - u_center) / u_res.y;
    float r0 = length(c);
    c.y /= max(0.18, u_squash);
    float r = length(c) / u_gzoom;
    col += vec3(1.0, 0.78, 0.45) * (exp(-r * 13.0) * 0.26 + exp(-r * 3.4) * 0.05) * u_core;
    col += vec3(0.22, 0.45, 0.8) * exp(-r * 1.4) * 0.04 * u_core;
    col += vec3(1.0, 0.93, 0.8) * u_flash * exp(-r0 * (6.0 - 4.6 * min(u_flash, 1.0)));
    gl_FragColor = vec4(col, 1.0);
}`;

    const U = {}, B = {};
    const build = (gl, vs, fs, name) => {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) Reel.log(name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) Reel.log(name + " link: " + gl.getProgramInfoLog(p));
        return p;
    };
    /* The times of the last two chapters, in seconds since the start of chapter V */
    const IMPLODE = 13.75, BURST = 15.15;
    const travel = (u) => key(u, [0, 0], [1.6, 0.012, E.linear], [6.8, 1.75, E.inOutCubic], [30, 1.9, E.linear]);

    Reel.sky = {
        init(canvas) {
            this.canvas = canvas;
            const gl = this.gl = canvas.getContext("webgl", { pixelRatio: window.devicePixelRatio || 1 });
            if (!gl) { Reel.log("no WebGL"); return; }
            const p = this.program = build(gl, VS, FS, "points");
            for (const n of ["u_t", "u_travel", "u_gal", "u_imp", "u_burst", "u_spin", "u_tilt", "u_zoom", "u_fade", "u_px", "u_rest", "u_shock", "u_scale", "u_shake", "u_dot"]) U[n] = gl.getUniformLocation(p, n);
            const bg = this.bg = build(gl, BG_VS, BG_FS, "nebula");
            for (const n of ["u_res", "u_center", "u_t", "u_travel", "u_neb", "u_core", "u_squash", "u_flash", "u_gzoom"]) B[n] = gl.getUniformLocation(bg, n);
            this.quad = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            this.aPos = gl.getAttribLocation(bg, "a_pos");

            // Seeds, and for each point its place in the name (z = 1, one in three) or in the sky around it (z = 0)
            const data = new Float32Array(N * 7), W = Reel.word;
            for (let i = 0; i < N; i++) {
                const o = i * 7;
                data[o] = hash(i * 1.31 + 0.7); data[o + 1] = hash(i * 2.17 + 5.1); data[o + 2] = hash(i * 0.73 + 9.4); data[o + 3] = hash(i * 3.91 + 2.2);
                if (i % 3 == 0) {
                    const q = W.sample(hash(i * 0.37 + 3.3), hash(i * 4.7 + 1.9));
                    const a = hash(i * 5.3) * 6.2832, r = Math.sqrt(hash(i * 6.1)) * (W.width / 2 - 1);
                    data[o + 4] = q[0] - 800 + Math.cos(a) * r; data[o + 5] = q[1] - 450 + Math.sin(a) * r; data[o + 6] = 1;
                } else {
                    // More of them near the name, as if it held them
                    const a = hash(i * 7.7) * 6.2832, r = Math.pow(hash(i * 8.3), 0.75);
                    data[o + 4] = Math.cos(a) * r * 1250; data[o + 5] = 20 + Math.sin(a) * r * 700; data[o + 6] = 0;
                }
            }
            this.buffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            this.aSeed = gl.getAttribLocation(p, "a_seed");
            this.aTarget = gl.getAttribLocation(p, "a_target");
            this.shown = true;
            // When the red point lands on its i: 5.2 s into chapter VI it starts to fall
            this.landing = 14 + 5.2 + Math.sqrt(2 * (W.dots[0][1] + 60) / 2400);
            this.resize(canvas.width, canvas.height);
        },
        resize(w, h) {
            if (!this.gl) return;
            if (this.canvas.width != w || this.canvas.height != h) { this.canvas.width = w; this.canvas.height = h; }
            // The pixels of the drawing buffer, and how many a point has
            this.w = this.gl.drawingBufferWidth; this.h = this.gl.drawingBufferHeight;
            this.ratio = this.w / w;
            this.gl.viewport(0, 0, this.w, this.h);
        },
        /* The whole sky at a time of the piece: u is the time since the start of chapter V */
        frame(t, visible, sh) {
            const gl = this.gl;
            if (!gl) return;
            if (!visible) { if (this.shown) { this.canvas.hide(); this.shown = false; } return; }
            if (!this.shown) { this.canvas.show(); this.shown = true; }
            if (this.start === undefined) this.start = Reel.scenes.find((s) => s.name == "SKY").start;
            const u = t - this.start, k = Reel.k * this.ratio, w = this.w, h = this.h;
            const fade = smooth(u, 0.9, 2.8) * (1 - smooth(u, 26.6, 27.8));
            const imp = seg(u, IMPLODE, BURST), burst = seg(u, BURST, BURST + 2.3);
            const tilt = key(u, [5.4, 0.25], [9.5, 0.75, E.outCubic], [14.4, 1.12, E.inOutCubic]);
            const zoom = key(u, [5.4, 0.5], [9.5, 0.95, E.outCubic], [14.4, 1.02, E.linear]);
            const flash = u < BURST ? 0.5 * Math.pow(imp, 4) : Math.exp(-(u - BURST) * 4.5) * 1.1;
            const shx = sh ? sh.x * k * 2 / w : 0, shy = sh ? -sh.y * k * 2 / h : 0;

            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);
            gl.useProgram(this.bg);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.enableVertexAttribArray(this.aPos);
            gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);
            gl.uniform2f(B.u_res, w, h);
            gl.uniform2f(B.u_center, w / 2 + (sh ? sh.x * k : 0), h / 2 + 10 * k - (sh ? sh.y * k : 0));
            gl.uniform1f(B.u_t, u);
            gl.uniform1f(B.u_travel, travel(u));
            // The nebula comes with the flight, stays behind the galaxy, and dims behind the name
            gl.uniform1f(B.u_neb, fade * key(u, [1.4, 0], [4.2, 0.7, E.inOutCubic], [8.8, 0.3, E.inOutCubic], [BURST, 0.3], [BURST + 2.5, 0.1, E.outCubic]));
            gl.uniform1f(B.u_core, fade * smooth(u, 6.4, 9.6) * (1 + 2.2 * imp * imp) * (1 - seg(u, BURST, BURST + 0.5)));
            gl.uniform1f(B.u_squash, Math.sin(tilt));
            gl.uniform1f(B.u_gzoom, zoom * (1 - 0.8 * imp * imp));
            gl.uniform1f(B.u_flash, flash * fade);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            gl.useProgram(this.program);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
            gl.enableVertexAttribArray(this.aSeed);
            gl.vertexAttribPointer(this.aSeed, 4, gl.FLOAT, false, 28, 0);
            gl.enableVertexAttribArray(this.aTarget);
            gl.vertexAttribPointer(this.aTarget, 3, gl.FLOAT, false, 28, 16);
            gl.uniform1f(U.u_t, u);
            gl.uniform1f(U.u_travel, travel(u));
            gl.uniform1f(U.u_gal, seg(u, 5.4, 8.8));
            gl.uniform1f(U.u_imp, imp);
            gl.uniform1f(U.u_burst, burst);
            gl.uniform1f(U.u_spin, u * 0.16 + 2.0 * E.outCubic(seg(u, 5.4, 9.5)));
            gl.uniform1f(U.u_tilt, tilt);
            gl.uniform1f(U.u_zoom, zoom);
            gl.uniform1f(U.u_rest, smooth(u, 18.6, 20.2));
            gl.uniform1f(U.u_fade, fade);
            gl.uniform1f(U.u_px, k);
            gl.uniform1f(U.u_shock, u - this.landing);
            gl.uniform2f(U.u_dot, Reel.word.dots[0][0] - 800, Reel.word.dots[0][1] - 450);
            gl.uniform2f(U.u_scale, 2 * k / w, -2 * k / h);
            gl.uniform2f(U.u_shake, shx, shy);
            gl.drawArrays(gl.POINTS, 0, N);
            // The flight leaves trails: the same field drawn where it was a moment ago, dimmer each time
            const speed = (travel(u) - travel(u - 0.02)) / 0.02, gal = seg(u, 5.4, 8.8);
            if (speed > 0.06 && gal < 1) {
                for (let i = 1; i <= 9; i++) {
                    gl.uniform1f(U.u_travel, travel(u) - i * speed * 0.0026);
                    gl.uniform1f(U.u_fade, fade * 0.5 * (1 - i / 10) * Math.min(1, (speed - 0.06) * 6) * (1 - gal));
                    gl.drawArrays(gl.POINTS, 0, TRAIL);
                }
            }
        }
    };
    Reel.onresize = (w, h) => Reel.sky.resize(w, h);

    /* The star the walker points at: the camera goes to it */
    const FOCUS = [846, 372];

    Reel.scene({
        num: "V", name: "SKY", dur: 14, gl: true,
        mood: "Awe. From the hush of the night into speed: the flight accelerates to 4.2 and slows down to 6.8, then vastness, a galaxy slowly turning. Deep, wide, slow harmony under the rush",
        cues: [
            [1.0, "launch", { dur: 2.4, intensity: 0.7, note: "the stars of the night fly apart from the one that was pointed at" }],
            [1.6, "warp", { dur: 5.2, intensity: 1, peak: 4.2, note: "flight through a field of stars and a colored nebula, with trails: speed eases in to its peak at 4.2 and out to 6.8" }],
            [2.6, "text", { dur: 1.0, intensity: 0.3, note: "Every light is a point" }],
            [5.4, "gather", { dur: 3.4, intensity: 0.9, note: "the stars gather into a spiral galaxy, seen almost edge on, turning fast then slower" }],
            [6.8, "text", { dur: 1.0, intensity: 0.3, note: "that someone gave time." }],
            [8.8, "bed", { dur: 5.4, intensity: 0.6, note: "the galaxy turns and tilts towards us, a warm core: the widest, calmest moment of the piece" }],
            [13.75, "implode", { dur: 1.4, intensity: 0.9, note: "the galaxy falls into its own core, turning faster, white hot; it bursts 1.15 s into the next chapter" }]
        ],
        draw(c, t, gt) {
            // The stars of the night, flown apart from the one that was pointed at
            const zoom = Math.exp(1.5 * Math.max(0, t - 1.0) * Math.max(0, t - 1.0)), a = 1 - smooth(t, 1.6, 3.4);
            if (a > 0) {
                for (const [x, y, r, p] of Reel.stars) {
                    const tw = 0.6 + 0.4 * Math.sin((gt) * (1.2 + r) + p);
                    const px = FOCUS[0] + (x - FOCUS[0]) * zoom, py = FOCUS[1] + (y - FOCUS[1]) * zoom;
                    if (px < -20 || px > 1620 || py < -20 || py > 920) continue;
                    c.fillStyle = rgba(Reel.paper, a * tw * (0.45 + r * 0.25));
                    c.beginPath(); c.arc(px, py, r * Math.min(3, Math.sqrt(zoom)), 0, Math.PI * 2); c.fill();
                }
            }
            mark(c, "V", "SKY", t, 14);
            caption(c, "Every light is a point", t, 2.6, 6.2);
            caption(c, "that someone gave time.", t, 6.8, 10.6);
            return { glow: lerp(0.62, 0.7, smooth(t, 1, 4)), streak: lerp(0.4, 0.9, smooth(t, 6, 9)) };
        }
    });

    const CUES6 = [
        [1.15, "burst", { dur: 0.4, intensity: 1, note: "the core bursts: a flash that fills the stage, the camera shakes" }],
        [1.15, "swarm", { dur: 2.1, intensity: 0.9, note: "every point is thrown from the core to its place, sparkling: the word nidium comes out of the explosion (readable from 2.2, settled by 3.2)" }],
        [3.3, "write", { dur: 2.7, intensity: 0.8, note: "the line draws itself through the points, letter after letter, left to right" }],
        [4.6, "fade", { dur: 1.6, intensity: 0.3, note: "the points of the name go out under the line; the others stay as its sky" }],
        [5.2, "fall", { dur: 0.53, intensity: 0.7, x: 0.34, note: "the red point falls from the top of the stage" }],
        [5.6, "pop", { dur: 0.4, intensity: 0.4, x: 0.52, note: "the dot of the second i" }],
        [7.0, "text", { dur: 1.0, intensity: 0.5, note: "a line, given time" }],
        [8.0, "text", { dur: 1.2, intensity: 0.3, note: "DRAWN LIVE, FRAME BY FRAME / JAVASCRIPT ON THE GPU / NO BROWSER" }],
        [9.0, "text", { dur: 1.0, intensity: 0.4, note: "ANIMATED BY FABLE 5.2" }],
        [12.4, "fade", { dur: 1.4, intensity: 0.6, note: "everything fades but the red point" }],
        [12.9, "blink", { intensity: 0.3, x: 0.34, note: "the point blinks, as it did at the beginning" }],
        [13.9, "end", { intensity: 0, note: "the piece stops here (it starts again with --loop)" }]
    ];
    {
        // The letters, and the landings of the point, from the functions that draw them
        "nidium".split("").forEach((ch, i) => CUES6.push([+(3.3 + 2.7 * i * 0.116).toFixed(2), "letter", { dur: 1.13, intensity: 0.5, x: +(0.25 + i * 0.1).toFixed(2), note: ch }]));
        const W = Reel.word, h = W.dots[0][1] + 60;
        let last = -9;
        for (let t = 0; t < 2; t += 0.002) {
            const b = bounce(t, h, 2400, 0.45);
            if (b.hit > last + 0.01 && b.power > 0.08) { CUES6.push([+(5.2 + b.hit).toFixed(3), "impact", { intensity: +b.power.toFixed(2), x: 0.34, note: last < 0 ? "THE landing: the red point becomes the dot of the i. The climax of the piece" : "it bounces" }]); last = b.hit; }
        }
    }

    /* When the red point lands, and where the line was being drawn at an earlier time (the sparks are born there) */
    const LAND = 5.2 + Math.sqrt(2 * (Reel.word.dots[0][1] + 60) / 2400);
    const NOWHERE = { stroke() {} }, headCache = new Map();
    const headsAt = (tb) => {
        const k = Math.round(tb * 1000);
        let h = headCache.get(k);
        if (!h) { h = []; Reel.word.draw(NOWHERE, seg(tb, 3.3, 6.0), Reel.paper, 1, h); headCache.set(k, h); }
        return h;
    };

    Reel.scene({
        num: "VI", name: "NAME", dur: 14, gl: true,
        mood: "Arrival. A burst (1.15) that resolves into a word, the line signs it, the point comes home: the climax is the landing at 5.73, then warmth, resolution, and a last blink",
        cues: CUES6,
        kicks: [[1.15, 1], [5.2 + Math.sqrt(2 * (Reel.word.dots[0][1] + 60) / 2400), 0.75]],
        draw(c, t, gt) {
            const W = Reel.word;
            const out = 1 - smooth(t, 12.4, 13.6);
            // The line goes through the points that wait for it; the landing of the point makes it ring
            const drawn = seg(t, 3.3, 6.0), heads = [];
            const since = t - LAND;
            c.save();
            if (since > 0) c.translate(0, 7 * ring(since, 5.5, 5));
            if (drawn > 0) W.draw(c, drawn, Reel.paper, out, heads);
            // A light passes over the name
            const sweep = seg(t, 9.7, 11.1);
            if (sweep > 0 && sweep < 1) {
                const x0 = lerp(W.left - 320, W.right + 60, E.inOutCubic(sweep));
                const g = c.createLinearGradient(x0, W.top + 45, x0 + 180, W.top);
                g.addColorStop(0, rgba(Reel.gold, 0)); g.addColorStop(0.3, rgba(Reel.gold, 0.55 * out)); g.addColorStop(0.5, rgba("#ffffff", out)); g.addColorStop(0.7, rgba(Reel.teal, 0.55 * out)); g.addColorStop(1, rgba(Reel.teal, 0));
                W.draw(c, 1, g, 1);
            }
            c.restore();
            // Where the line is being drawn it burns, and throws sparks that fall
            if (drawn > 0 && drawn < 1) {
                const R = 60, LIFE = 0.55, now = Math.floor(t * R);
                for (let j = 0; j < R * LIFE; j++) {
                    const tb = (now - j) / R, age = t - tb;
                    if (tb < 3.3) break;
                    for (const [hx, hy, li] of headsAt(tb)) {
                        const sd = hash2(now - j, li), ang = hash2(li, now - j) * 6.2832, sp = 30 + sd * 150;
                        const x = hx + Math.cos(ang) * sp * age, y = hy + Math.sin(ang) * sp * age - 40 * age + 520 * age * age;
                        const a = Math.pow(1 - age / LIFE, 1.5);
                        c.fillStyle = sd > 0.5 ? rgba(Reel.gold, a) : rgba("#ffffff", a);
                        c.beginPath(); c.arc(x, y, 1.2 + sd * 2.2, 0, Math.PI * 2); c.fill();
                    }
                }
                for (const [hx, hy] of heads) {
                    c.fillStyle = rgba(Reel.gold, 0.22); c.beginPath(); c.arc(hx, hy, 23, 0, Math.PI * 2); c.fill();
                    c.fillStyle = "#ffffff"; c.beginPath(); c.arc(hx, hy, 15, 0, Math.PI * 2); c.fill();
                }
            }
            // The ring of the landing
            if (since > 0 && since < 1.2) {
                const e = E.outCubic(since / 1.2);
                c.strokeStyle = rgba(Reel.red, (1 - since / 1.2) * 0.9); c.lineWidth = 5 * (1 - e) + 1;
                c.beginPath(); c.arc(W.dots[0][0], W.dots[0][1], 17 + e * 420, 0, Math.PI * 2); c.stroke();
                c.strokeStyle = rgba(Reel.paper, (1 - since / 1.2) * 0.5); c.lineWidth = 1.5;
                c.beginPath(); c.arc(W.dots[0][0], W.dots[0][1], 17 + e * 250, 0, Math.PI * 2); c.stroke();
            }
            // The second i gets its dot; the first one is for the point, which falls from the top of the stage
            const d2 = E.outBack(seg(t, 5.6, 6.0));
            if (d2 > 0) { c.fillStyle = rgba(Reel.paper, out); c.beginPath(); c.arc(W.dots[1][0], W.dots[1][1], 17 * d2, 0, Math.PI * 2); c.fill(); }
            if (t > 5.2) {
                const b = bounce(t - 5.2, W.dots[0][1] + 60, 2400, 0.45);
                const hit = Math.exp(-Math.pow((t - 5.2 - b.hit) / 0.05, 2)) * b.power;
                const blink = Math.exp(-Math.pow((t - 12.9) / 0.07, 2));
                c.save();
                c.translate(W.dots[0][0], W.dots[0][1] - b.y);
                c.scale(1 + 0.3 * hit, (1 - 0.3 * hit) * (1 - 0.9 * blink));
                c.fillStyle = Reel.red;
                c.beginPath(); c.arc(0, 0, 17, 0, Math.PI * 2); c.fill();
                c.restore();
            }
            // What it was all made with
            const l1 = win(t, 7.0, 12.6, 0.1, 0.8);
            if (l1 > 0) {
                type(c, "a line, given time", 800, W.bottom + 96, {
                    font: Reel.font.serif, size: 40, alpha: l1, tracking: 0.6,
                    fx: (i) => { const u = E.outCubic(seg(t, 7.0 + i * 0.03, 7.5 + i * 0.03)); return { a: u, dy: (1 - u) * 16 }; }
                });
                type(c, "DRAWN LIVE, FRAME BY FRAME      JAVASCRIPT ON THE GPU      NO BROWSER", 800, W.bottom + 152, {
                    font: Reel.font.sans, size: 15, alpha: l1 * 0.8, tracking: 5,
                    fx: (i) => ({ a: seg(t, 8.0 + i * 0.012, 8.4 + i * 0.012) })
                });
                type(c, "ANIMATED BY FABLE 5.2", 800, W.bottom + 190, {
                    font: Reel.font.sans, size: 15, alpha: l1, tracking: 5, color: Reel.red,
                    fx: (i) => ({ a: seg(t, 9.0 + i * 0.03, 9.4 + i * 0.03) })
                });
            }
            mark(c, "VI", "NAME", t, 14);
            return { glow: lerp(0.7, 0.5, smooth(t, 1.2, 3)), streak: lerp(0.9, 0.12, smooth(t, 1.4, 3.2)) };
        }
    });
})();
