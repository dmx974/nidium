/*
 * V. Sky and VI. Name. The walker points at a star and the camera goes there: 110 000 points in WebGL,
 * whose places are computed by the vertex shader from the time alone (nothing is simulated, so the
 * timeline can be scrubbed): a flight through a field of stars, which gathers into a galaxy, which comes
 * apart and writes "nidium". The line then draws itself through the points, and the red point comes home.
 */
"use strict";

(() => {
    const { seg, sat, smooth, key, E, rgba, caption, mark, lerp, hash, hash2, win, type, bounce } = Reel.fn;
    const N = 110000;

    const VS = `
attribute vec4 a_seed;
attribute vec3 a_target;
uniform float u_t, u_travel, u_gal, u_word, u_spin, u_tilt, u_zoom, u_fade, u_px, u_rest;
uniform vec2 u_scale;
varying vec3 v_col;
void main(void) {
    // A field of stars the camera flies through: the depth of each one wraps around
    float z = fract(a_seed.z + u_travel);
    float d = 30.0 + (1.0 - z) * 2600.0;
    vec2 pf = (a_seed.xy - 0.5) * vec2(5200.0, 3200.0) * (520.0 / d);
    float sf = (0.5 + a_seed.w * 1.6) * (760.0 / d);
    float af = smoothstep(0.0, 0.15, z) * (1.0 - smoothstep(0.94, 1.0, z));

    // A galaxy: three arms and a bulge, turning faster near the middle
    float core = step(0.8, a_seed.y);
    float r = mix(pow(a_seed.x, 0.7) * 560.0, a_seed.x * a_seed.x * 170.0, core);
    float arm = floor(a_seed.w * 3.0) * 2.0944;
    float spread = (fract(a_seed.z * 7.13) + fract(a_seed.z * 31.7) + fract(a_seed.y * 23.3) - 1.5) * mix(1.25, 4.2, core) * (1.0 - r / 1000.0);
    float th = arm + r * 0.0105 + spread + u_spin * (0.6 + 25.0 / (r + 60.0));
    vec3 g = vec3(cos(th) * r, (fract(a_seed.z * 3.7) - 0.5) * 70.0 * exp(-r / 240.0), sin(th) * r);
    float ct = cos(u_tilt), st = sin(u_tilt);
    vec3 gv = vec3(g.x, g.y * ct - g.z * st, g.y * st + g.z * ct);
    float gd = 1500.0 + gv.z;
    vec2 pg = gv.xy * (1500.0 / gd) * u_zoom + vec2(0.0, -10.0);
    float sg = (0.6 + a_seed.w * 1.3) * (1500.0 / gd) * mix(1.0, 1.25, core);

    float k1 = clamp(u_gal * 1.6 - a_seed.w * 0.6, 0.0, 1.0);
    k1 = k1 * k1 * (3.0 - 2.0 * k1);
    vec2 p = mix(pf, pg, k1);
    float s = mix(sf, sg, k1);
    float a = mix(af, 0.8, k1);

    // The name: each point leaves for its place when its turn comes, on a curved way
    float k2 = clamp(u_word * 1.7 - fract(a_seed.z * 5.3) * 0.7, 0.0, 1.0);
    k2 = k2 * k2 * k2 * (k2 * (k2 * 6.0 - 15.0) + 10.0);
    vec2 way = a_target.xy - p;
    p = mix(p, a_target.xy, k2) + vec2(-way.y, way.x) * sin(3.14159 * k2) * (a_seed.x - 0.5) * 0.8;
    p += vec2(sin(u_t * 1.3 + a_seed.x * 40.0), cos(u_t * 1.1 + a_seed.y * 40.0)) * 1.6 * k2;
    s = mix(s, 1.0 + a_seed.w * 0.9, k2);
    // Once the line is drawn the points of the name go out; the others stay as its sky
    a *= mix(1.0, mix(0.55, 1.0 - u_rest, a_target.z), k2) * u_fade;
    a *= 0.75 + 0.25 * sin(u_t * (1.0 + a_seed.w * 3.0) + a_seed.x * 90.0);

    vec3 col = mix(vec3(0.95, 0.92, 0.85), vec3(0.21, 0.79, 0.72), step(0.82, fract(a_seed.z * 11.0)));
    col = mix(col, vec3(1.0, 0.79, 0.36), core * k1 * (1.0 - k2));
    gl_Position = vec4(p * u_scale, 0.0, 1.0);
    float size = s * u_px;
    gl_PointSize = max(size, 1.0);
    // A point smaller than a pixel is a pixel, dimmer
    v_col = col * a * min(1.0, size * size) * 0.62;
}`;
    const FS = `
precision mediump float;
varying vec3 v_col;
void main(void) {
    float m = smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5));
    gl_FragColor = vec4(v_col * m, 1.0);
}`;

    const U = {};
    Reel.sky = {
        init(canvas) {
            this.canvas = canvas;
            const gl = this.gl = canvas.getContext("webgl");
            if (!gl) { Reel.log("no WebGL"); return; }
            const p = this.program = gl.createProgram();
            for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
                const s = gl.createShader(type);
                gl.shaderSource(s, src); gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) Reel.log("shader: " + gl.getShaderInfoLog(s));
                gl.attachShader(p, s);
            }
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) Reel.log("link: " + gl.getProgramInfoLog(p));
            for (const n of ["u_t", "u_travel", "u_gal", "u_word", "u_spin", "u_tilt", "u_zoom", "u_fade", "u_px", "u_rest", "u_scale"]) U[n] = gl.getUniformLocation(p, n);

            // Seeds, and for each point its place in the name (z = 1) or in the sky around it (z = 0)
            const data = new Float32Array(N * 7), W = Reel.word;
            for (let i = 0; i < N; i++) {
                const o = i * 7;
                data[o] = hash(i * 1.31 + 0.7); data[o + 1] = hash(i * 2.17 + 5.1); data[o + 2] = hash(i * 0.73 + 9.4); data[o + 3] = hash(i * 3.91 + 2.2);
                if (i % 2 == 0) {
                    const q = W.sample(hash(i * 0.37 + 3.3), hash(i * 4.7 + 1.9));
                    const a = hash(i * 5.3) * 6.2832, r = Math.sqrt(hash(i * 6.1)) * (W.width / 2 - 1);
                    data[o + 4] = q[0] - 800 + Math.cos(a) * r; data[o + 5] = q[1] - 450 + Math.sin(a) * r; data[o + 6] = 1;
                } else {
                    data[o + 4] = (hash(i * 7.7) - 0.5) * 2100; data[o + 5] = (hash(i * 8.3) - 0.5) * 1200; data[o + 6] = 0;
                }
            }
            this.buffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            this.aSeed = gl.getAttribLocation(p, "a_seed");
            this.aTarget = gl.getAttribLocation(p, "a_target");
            this.shown = true;
            this.resize(canvas.width, canvas.height);
        },
        resize(w, h) {
            if (!this.gl) return;
            if (this.canvas.width != w || this.canvas.height != h) { this.canvas.width = w; this.canvas.height = h; }
            this.gl.viewport(0, 0, w, h);
            this.w = w; this.h = h;
        },
        /* The whole sky at a time of the piece: u is the time since the start of chapter V */
        frame(t, visible) {
            const gl = this.gl;
            if (!gl) return;
            if (!visible) { if (this.shown) { this.canvas.hide(); this.shown = false; } return; }
            if (!this.shown) { this.canvas.show(); this.shown = true; }
            if (this.start === undefined) this.start = Reel.scenes.find((s) => s.name == "SKY").start;
            const u = t - this.start;
            gl.clearColor(11 / 255, 13 / 255, 20 / 255, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.useProgram(this.program);
            gl.disable(gl.DEPTH_TEST);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
            gl.enableVertexAttribArray(this.aSeed);
            gl.vertexAttribPointer(this.aSeed, 4, gl.FLOAT, false, 28, 0);
            gl.enableVertexAttribArray(this.aTarget);
            gl.vertexAttribPointer(this.aTarget, 3, gl.FLOAT, false, 28, 16);
            gl.uniform1f(U.u_t, u);
            const travel = (u) => key(u, [0, 0], [1.6, 0.012, E.linear], [6.8, 1.75, E.inOutCubic], [30, 1.9, E.linear]);
            gl.uniform1f(U.u_travel, travel(u));
            gl.uniform1f(U.u_gal, seg(u, 5.4, 8.8));
            gl.uniform1f(U.u_spin, u * 0.16 + 2.0 * E.outCubic(seg(u, 5.4, 9.5)));
            gl.uniform1f(U.u_tilt, key(u, [5.4, 0.25], [9.5, 0.75, E.outCubic], [14.4, 1.12, E.inOutCubic]));
            gl.uniform1f(U.u_zoom, key(u, [5.4, 0.5], [9.5, 0.95, E.outCubic], [14.4, 1.02, E.linear]));
            gl.uniform1f(U.u_word, seg(u, 14.2, 17.8));
            gl.uniform1f(U.u_rest, smooth(u, 18.6, 20.2));
            const fade = smooth(u, 0.9, 2.8) * (1 - smooth(u, 26.6, 27.8));
            gl.uniform1f(U.u_fade, fade);
            gl.uniform1f(U.u_px, Reel.k);
            gl.uniform2f(U.u_scale, 2 * Reel.k / this.w, -2 * Reel.k / this.h);
            gl.drawArrays(gl.POINTS, 0, N);
            // The flight leaves trails: the same field drawn where it was a moment ago, dimmer each time
            const speed = (travel(u) - travel(u - 0.02)) / 0.02, gal = seg(u, 5.4, 8.8);
            if (speed > 0.06 && gal < 1) {
                for (let i = 1; i <= 9; i++) {
                    gl.uniform1f(U.u_travel, travel(u) - i * speed * 0.0026);
                    gl.uniform1f(U.u_fade, fade * 0.5 * (1 - i / 10) * Math.min(1, (speed - 0.06) * 6) * (1 - gal));
                    gl.drawArrays(gl.POINTS, 0, N);
                }
            }
        }
    };
    Reel.onresize = (w, h) => Reel.sky.resize(w, h);

    /* The star the walker points at: the camera goes to it */
    const FOCUS = [846, 372];

    Reel.scene({
        num: "V", name: "SKY", dur: 14, gl: true,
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
            return { glow: lerp(0.62, 0.9, smooth(t, 1, 4)) };
        }
    });

    Reel.scene({
        num: "VI", name: "NAME", dur: 14, gl: true,
        draw(c, t, gt) {
            const W = Reel.word;
            const out = 1 - smooth(t, 12.4, 13.6);
            // The line goes through the points that wait for it
            const drawn = seg(t, 3.3, 6.0);
            if (drawn > 0) W.draw(c, drawn, Reel.paper, out);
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
            return { glow: lerp(0.9, 0.5, smooth(t, 3.3, 6)) };
        }
    });
})();
