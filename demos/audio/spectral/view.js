/*
 * Spectral: the view. WebGL 2, everything on the GPU.
 *
 * The landscape is the spectrum the engine played over the last four seconds: a texture of 1024 levels (20 Hz
 * to 20 kHz, on a log scale) by 512 rows, used as a ring: each report of the audio thread writes one row, and
 * nothing else is ever uploaded. One strip of triangles (a vertex per level) is drawn once per row, instanced:
 * the vertex shader reads the height of each vertex and of its neighbours (the normal, and how much it is a
 * crest: a partial that lasts is a ridge along the time, which is lit from inside). The mesh slides by a part
 * of a row at each frame, so the history scrolls smoothly at any frame rate.
 *
 * In front of it, where the time is now, each partial of the last voice is a beam of light (one instanced quad
 * each, up to 2048): they are what the mouse picks and drags.
 */
"use strict";

class SpectralView {
    constructor(gl) {
        this.gl = gl;
        this.failed = false;
        const V = SpectralView;
        this.cam = { yaw: 0.30, pitch: 0.30, dist: 4.35, target: [0.18, 0.12, -0.8] };
        this.goal = { yaw: this.cam.yaw, pitch: this.cam.pitch, dist: this.cam.dist };
        this.w = 1; this.h = 1;
        this.vp = new Float32Array(16); this.inv = new Float32Array(16); this.eye = [0, 0, 0];
        // The rows: how many came, and the one shown in front (it follows the first at the pace of the reports)
        this.rows = 0; this.shown = 0; this.rowRate = 93.75; this.lastTime = 0;
        this.rowData = new Float32Array(V.COLS);
        // The partials of the last voice: frequency and level, and what the user did to each
        this.count = 0; this.parts = new Float32Array(4096); this.beams = new Float32Array(2048 * 4);
        this.hover = -1; this.grabbed = -1; this.edited = new Uint8Array(2048); this.group = 1;
        this.curve = null; this.curveData = new Float32Array(V.CURVE * 2 * 3);
        this.energy = 0;

        const head = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n" +
            "const float COLS = " + V.COLS + ".0, ROWS = " + V.ROWS + ".0, MESH = " + V.MESH + ".0, X0 = " + V.X0.toFixed(3) + ", XW = " + V.XW.toFixed(3) + ", HY = " + V.HY.toFixed(3) +
            ", DZ = " + V.DZ.toFixed(6) + ", ZB = " + V.ZB.toFixed(3) + ", ZP = " + V.ZP.toFixed(3) + ";\n";
        this.terrain = this.program(head + `
            layout(location = 0) in vec2 a_cr;
            uniform sampler2D u_hist;
            uniform mat4 u_vp;
            uniform float u_head, u_frac;
            out vec3 v_w; out vec3 v_n; out vec3 v_k;
            float height(float col, float row, float age) {
                float h = texelFetch(u_hist, ivec2(int(clamp(col, 0.0, COLS - 1.0)), int(mod(row, ROWS))), 0).r;
                // (the far end sinks instead of being cut)
                return h * (1.0 - smoothstep(MESH - 60.0, MESH - 2.0, age));
            }
            void main() {
                float j = float(gl_InstanceID) + a_cr.y, row = u_head - j, age = j + u_frac;
                float h = height(a_cr.x, row, age), hl = height(a_cr.x - 1.0, row, age), hr = height(a_cr.x + 1.0, row, age);
                float hn = height(a_cr.x, row + 1.0, age - 1.0), hf = height(a_cr.x, row - 1.0, age + 1.0);
                float dx = XW / (COLS - 1.0);
                v_w = vec3(X0 + a_cr.x * dx, h * HY, -age * DZ);
                v_n = normalize(vec3((hl - hr) * HY / (2.0 * dx), 1.0, (hf - hn) * HY / (2.0 * DZ)));
                // crest, height, row
                v_k = vec3(max(0.0, h - 0.5 * (hl + hr)), h, j);
                gl_Position = u_vp * vec4(v_w, 1.0);
            }`, head + `
            in vec3 v_w; in vec3 v_n; in vec3 v_k;
            uniform vec3 u_eye;
            uniform float u_phase, u_second, u_energy;
            uniform float u_ratio;      // pixels per point: the lines are as wide on every display
            out vec4 o;
            void main() {
                float h = v_k.y, age = -v_w.z / ZB;
                vec3 n = normalize(v_n), view = normalize(u_eye - v_w);
                // From the night of the floor to indigo, to the cyan of the panel, to white where it's loud
                vec3 c = mix(vec3(0.020, 0.030, 0.075), vec3(0.16, 0.12, 0.46), smoothstep(0.0, 0.35, h));
                c = mix(c, vec3(0.10, 0.48, 0.70), smoothstep(0.3, 0.72, h));
                c = mix(c, vec3(0.55, 0.95, 0.96), smoothstep(0.78, 1.0, h));
                float diffuse = 0.35 + 0.65 * max(0.0, dot(n, normalize(vec3(-0.35, 0.8, 0.5))));
                float rim = pow(1.0 - max(0.0, dot(n, view)), 3.0);
                vec3 col = c * diffuse + vec3(0.30, 0.45, 0.85) * rim * (0.08 + 0.5 * h);
                // A partial that lasts is a crest along the time: a line of light
                float crest = smoothstep(0.003, 0.03, v_k.x) * smoothstep(0.05, 0.3, h);
                col += mix(vec3(0.20, 0.85, 0.92), vec3(0.9, 1.0, 1.0), smoothstep(0.6, 1.0, h)) * crest * (0.35 + 0.8 * h);
                // The floor: a line per decade of frequency, and one per second, which go with the sound
                float t = log(20.0) / log(10.0) + 3.0 * (v_w.x - X0) / XW, d = abs(fract(t + 0.5) - 0.5) / max(1e-5, fwidth(t) * u_ratio);
                float dj = abs(mod(v_k.z - u_phase + 0.5 * u_second, u_second) - 0.5 * u_second) / max(1e-5, fwidth(v_k.z) * u_ratio);
                float grid = max(1.0 - smoothstep(0.0, 1.4, d), 0.6 * (1.0 - smoothstep(0.0, 1.2, dj)));
                col += vec3(0.20, 0.30, 0.52) * grid * (1.0 - smoothstep(0.0, 0.25, h)) * 0.55;
                // What is new glows, what is far goes into the dark
                col *= 1.0 + 0.6 * exp(-age * 9.0) * u_energy;
                float fog = smoothstep(0.55, 1.0, age);
                col = mix(col, vec3(0.035, 0.045, 0.085), fog);
                o = vec4(col, 1.0);
            }`, "terrain");
        this.beam = this.program(head + `
            layout(location = 0) in vec2 a_q;
            layout(location = 1) in vec4 a_i;
            uniform mat4 u_vp;
            uniform vec2 u_px;
            uniform float u_head;
            out vec2 v_q; out vec3 v_c; out float v_a;
            void main() {
                float kind = a_i.z, wide = kind > 1.5 ? 2.2 : 1.0;
                vec4 b = u_vp * vec4(a_i.x, 0.0, ZP, 1.0), t = u_vp * vec4(a_i.x, a_i.y * HY, ZP, 1.0), p;
                if (u_head > 0.5) {
                    // The head: a disc of 14 pixels at the top
                    p = t;
                    p.xy += (a_q * vec2(1.0, 2.0) - vec2(0.0, 1.0)) * 7.0 * wide * u_px * p.w;
                    v_q = a_q * vec2(1.0, 2.0) - vec2(0.0, 1.0);
                } else {
                    p = mix(b, t, a_q.y);
                    p.x += a_q.x * 2.5 * wide * u_px.x * p.w;
                    v_q = a_q;
                }
                v_c = kind > 1.5 ? vec3(1.0, 1.0, 1.0) : kind > 0.5 ? vec3(0.78, 0.52, 1.0) : vec3(0.32, 0.92, 0.90);
                v_a = a_i.w;
                gl_Position = p;
            }`, head + `
            in vec2 v_q; in vec3 v_c; in float v_a;
            uniform float u_head;
            out vec4 o;
            void main() {
                float g;
                if (u_head > 0.5) { float r = dot(v_q, v_q); g = exp(-r * 5.0) * 0.9 + (1.0 - smoothstep(0.02, 0.06, r)) * 0.9; }
                else g = exp(-v_q.x * v_q.x * 4.5) * (0.10 + 0.9 * v_q.y * v_q.y);
                o = vec4(v_c * g * v_a, 1.0);
            }`, "beam");
        this.flat = this.program(head + `
            layout(location = 0) in vec3 a_p;
            layout(location = 1) in vec4 a_c;
            uniform mat4 u_vp;
            out vec4 v_c;
            void main() { v_c = a_c; gl_Position = u_vp * vec4(a_p, 1.0); }`, head + `
            in vec4 v_c;
            out vec4 o;
            void main() { o = vec4(v_c.rgb * v_c.a, v_c.a); }`, "flat");
        this.sky = this.program(head + `
            layout(location = 0) in vec2 a_q;
            out vec2 v_q;
            void main() { v_q = a_q; gl_Position = vec4(a_q, 0.999, 1.0); }`, head + `
            in vec2 v_q;
            uniform float u_energy;
            out vec4 o;
            void main() {
                float y = v_q.y * 0.5 + 0.5, r = length(v_q * vec2(1.0, 1.4) - vec2(0.0, 0.25));
                vec3 c = mix(vec3(0.050, 0.060, 0.105), vec3(0.020, 0.026, 0.055), y);
                c += vec3(0.05, 0.09, 0.18) * exp(-r * r * 2.2) * (0.45 + 0.4 * u_energy);
                o = vec4(c, 1.0);
            }`, "sky");
        this.label = this.program(head + `
            layout(location = 0) in vec3 a_p;
            layout(location = 1) in vec2 a_uv;
            uniform mat4 u_vp;
            out vec2 v_uv;
            void main() { v_uv = a_uv; gl_Position = u_vp * vec4(a_p, 1.0); }`, head + `
            in vec2 v_uv;
            uniform sampler2D u_tex;
            out vec4 o;
            void main() { vec4 t = texture(u_tex, v_uv); o = vec4(t.rgb, t.a) * 0.85; }`, "label");
        if (this.failed) return;

        // The history
        this.hist = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.hist);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, V.COLS, V.ROWS, 0, gl.RED, gl.FLOAT, new Float32Array(V.COLS * V.ROWS));
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);

        // One strip: a vertex per level, on a row and on the next
        const strip = new Float32Array(V.COLS * 4);
        for (let i = 0; i < V.COLS; i++) { strip[i * 4] = i; strip[i * 4 + 1] = 1; strip[i * 4 + 2] = i; strip[i * 4 + 3] = 0; }
        this.stripVao = this.vao([{ data: strip, loc: 0, size: 2 }]);
        // A quad for the beams, and their buffer
        this.beamBuf = gl.createBuffer();
        this.beamVao = this.vao([{ data: new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), loc: 0, size: 2 }, { buffer: this.beamBuf, bytes: this.beams.byteLength, loc: 1, size: 4, divisor: 1 }]);
        this.skyVao = this.vao([{ data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), loc: 0, size: 2 }]);
        // The curve that was drawn: a strip from the floor to it (position 3, color 4)
        this.curveBuf = gl.createBuffer();
        this.curveVerts = new Float32Array(V.CURVE * 2 * 7);
        this.curveVao = this.vao([{ buffer: this.curveBuf, bytes: this.curveVerts.byteLength, loc: 0, size: 3, stride: 28, offset: 0 }, { buffer: this.curveBuf, loc: 1, size: 4, stride: 28, offset: 12 }]);
        // The frame of the plane where the time is now: its base line and a tick per decade
        const frame = [];
        const seg = (x0, y0, x1, y1, a) => {
            const t = 0.004;
            if (x0 == x1) frame.push(x0 - t, y0, V.ZP, a, x0 + t, y0, V.ZP, a, x0 - t, y1, V.ZP, a, x0 - t, y1, V.ZP, a, x0 + t, y0, V.ZP, a, x0 + t, y1, V.ZP, a);
            else frame.push(x0, y0 - t, V.ZP, a, x1, y0 - t, V.ZP, a, x0, y0 + t, V.ZP, a, x0, y0 + t, V.ZP, a, x1, y0 - t, V.ZP, a, x1, y0 + t, V.ZP, a);
        };
        seg(V.X0, 0, V.X0 + V.XW, 0, 0.55);
        for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) seg(V.xOf(f), -0.035, V.xOf(f), 0, 0.55);
        for (const db of [-60, -40, -20, 0]) seg(V.X0 - 0.05, V.yOfDb(db), V.X0, V.yOfDb(db), 0.55);
        const fv = new Float32Array(frame.length / 4 * 7);
        for (let i = 0; i < frame.length / 4; i++) fv.set([frame[i * 4], frame[i * 4 + 1], frame[i * 4 + 2], 0.45, 0.62, 0.95, frame[i * 4 + 3]], i * 7);
        this.frameCount = frame.length / 4;
        this.frameVao = this.vao([{ data: fv, loc: 0, size: 3, stride: 28, offset: 0 }, { loc: 1, size: 4, stride: 28, offset: 12 }]);
        this.labels();

        gl.useProgram(this.terrain.p); gl.uniform1i(this.terrain.u.u_hist, 0);
        gl.useProgram(this.label.p); gl.uniform1i(this.label.u.u_tex, 1);
    }

    program(vs, fs, name) {
        const gl = this.gl, p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.log("[spectral] shader " + name + ": " + gl.getShaderInfoLog(s)); this.failed = true; }
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.log("[spectral] link " + name + ": " + gl.getProgramInfoLog(p)); this.failed = true; }
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
        return { p, u };
    }
    // attributes: { data | buffer (+ bytes for a new one), loc, size, stride, offset, divisor }; one without data nor buffer uses the last buffer
    vao(attributes) {
        const gl = this.gl, vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        for (const a of attributes) {
            if (a.data) { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, a.data, gl.STATIC_DRAW); }
            else if (a.buffer) { gl.bindBuffer(gl.ARRAY_BUFFER, a.buffer); if (a.bytes) gl.bufferData(gl.ARRAY_BUFFER, a.bytes, gl.DYNAMIC_DRAW); }
            gl.enableVertexAttribArray(a.loc);
            gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, a.stride || 0, a.offset || 0);
            if (a.divisor) gl.vertexAttribDivisor(a.loc, a.divisor);
        }
        gl.bindVertexArray(null);
        return vao;
    }
    // The frequencies under the plane, and the levels beside it: drawn once with the 2D context, used as a texture
    labels() {
        const gl = this.gl, V = SpectralView, texts = ["20", "50", "100", "200", "500", "1k", "2k", "5k", "10k", "20k", "0 dB", "-20", "-40", "-60"], CW = 96, CH = 40;
        const canvas = new Canvas(CW * texts.length, CH), ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fontFamily = "Segoe UI"; ctx.fontSize = 26; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = "#b9c3dd";
        texts.forEach((t, i) => ctx.fillText(t, i * CW + CW / 2, CH / 2));
        this.labelTex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.labelTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        // Both back as they were: what is left set is applied to every array uploaded after (the tables of gpu.js)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.activeTexture(gl.TEXTURE0);
        const v = [], w = 0.3, h = w * CH / CW;
        const quad = (i, cx, cy) => {
            const u0 = i / texts.length, u1 = (i + 1) / texts.length, x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
            v.push(x0, y0, V.ZP, u0, 0, x1, y0, V.ZP, u1, 0, x0, y1, V.ZP, u0, 1, x0, y1, V.ZP, u0, 1, x1, y0, V.ZP, u1, 0, x1, y1, V.ZP, u1, 1);
        };
        [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].forEach((f, i) => quad(i, V.xOf(f), -0.105));
        [0, -20, -40, -60].forEach((db, i) => quad(10 + i, V.X0 - 0.2, V.yOfDb(db)));
        this.labelCount = v.length / 5;
        this.labelVao = this.vao([{ data: new Float32Array(v), loc: 0, size: 3, stride: 20, offset: 0 }, { loc: 1, size: 2, stride: 20, offset: 12 }]);
    }

    resize(w, h) { this.w = Math.max(1, w); this.h = Math.max(1, h); }

    /* ------------------------------------------------------------------------------------------- What is shown */
    // A report of the engine: the powers of its 1024 levels become heights, in the next row of the ring
    pushRow(row) {
        const gl = this.gl, V = SpectralView, out = this.rowData;
        let sum = 0;
        for (let i = 0; i < V.COLS; i++) {
            /*
             * A partial alone is one level wide, a wall. It gets the slopes an analyser would give it (-6, -18,
             * -36 and -60 dB at 1, 2, 3 and 4 levels from it), and is then a ridge
             */
            const a = row[i], n = V.COLS - 1;
            const p = a + 0.25 * (row[i > 0 ? i - 1 : 0] + row[i < n ? i + 1 : n]) + 0.016 * (row[i > 1 ? i - 2 : 0] + row[i < n - 1 ? i + 2 : n]) +
                2.5e-4 * (row[i > 2 ? i - 3 : 0] + row[i < n - 2 ? i + 3 : n]) + 1e-6 * (row[i > 3 ? i - 4 : 0] + row[i < n - 3 ? i + 4 : n]);
            out[i] = p > V.LOW ? Math.min(1, (4.342944819 * Math.log(p) + V.FLOOR) / V.FLOOR) : 0;
            sum += a;
        }
        gl.bindTexture(gl.TEXTURE_2D, this.hist);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.rows % V.ROWS, V.COLS, 1, gl.RED, gl.FLOAT, out);
        this.rows++;
        this.energy += (Math.min(1, Math.sqrt(sum) * 3) - this.energy) * 0.2;
    }
    // The partials of the last voice: [frequency, level] of each
    setParts(parts, count) {
        this.count = Math.min(2048, count);
        this.parts.set(parts.subarray(0, this.count * 2));
        this.partsDirty = true;
    }
    // The curve drawn by the user (256 levels, 0 to 1), or null
    setCurve(curve) {
        this.curve = curve;
        if (!curve) return;
        const V = SpectralView, v = this.curveVerts, gl = this.gl;
        for (let i = 0; i < V.CURVE; i++) {
            const x = V.X0 + V.XW * i / (V.CURVE - 1), y = V.yOfAmp(curve[i]);
            v.set([x, 0, V.ZP - 0.004, 0.76, 0.5, 1.0, 0.02, x, y, V.ZP - 0.004, 0.76, 0.5, 1.0, 0.30], i * 14);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.curveBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, v);
    }

    /* ------------------------------------------------------------------------------------------- The camera */
    update(now) {
        const c = this.cam, g = this.goal, dt = Math.min(0.05, this.lastTime ? (now - this.lastTime) / 1000 : 0.016), k = 1 - Math.exp(-dt * 12);
        this.lastTime = now;
        let moving = false;
        for (const n of ["yaw", "pitch", "dist"]) { const d = g[n] - c[n]; if (Math.abs(d) > 1e-4) { c[n] += d * k; moving = true; } else c[n] = g[n]; }
        const cp = Math.cos(c.pitch), eye = this.eye;
        eye[0] = c.target[0] + c.dist * cp * Math.sin(c.yaw); eye[1] = c.target[1] + c.dist * Math.sin(c.pitch); eye[2] = c.target[2] + c.dist * cp * Math.cos(c.yaw);
        const M = SpectralView.M, proj = M.perspective(0.62, this.w / this.h, 0.05, 40), view = M.lookAt(eye, c.target);
        M.mul(proj, view, this.vp);
        M.invert(this.vp, this.inv);
        // The row in front: it goes on at the pace of the reports, and never past the last one
        const last = this.rows - 1;
        this.shown += dt * this.rowRate;
        this.shown += (last - 1 - this.shown) * Math.min(1, dt * 4);
        if (this.shown > last) this.shown = last;
        if (this.shown < last - 12) this.shown = last - 12;
        if (this.shown < 0) this.shown = 0;
        return moving;
    }
    orbit(dx, dy) {
        this.goal.yaw = Math.max(-1.35, Math.min(1.35, this.goal.yaw - dx * 0.006));
        this.goal.pitch = Math.max(0.06, Math.min(1.35, this.goal.pitch + dy * 0.005));
    }
    // (64 for a notch of the wheel: 15 % closer or further)
    zoom(delta) { this.goal.dist = Math.max(2.4, Math.min(9, this.goal.dist * Math.exp(delta * 0.0025))); }
    // A point of the scene on the canvas: [x, y] in pixels, or null behind the camera
    project(x, y, z) {
        const m = this.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w <= 1e-6) return null;
        return [(0.5 + 0.5 * (m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * this.w, (0.5 - 0.5 * (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * this.h];
    }
    // Where the ray of a pixel crosses the plane of the present (z = 0): [x, y] in the scene, or null
    onPlane(px, py) {
        const m = this.inv, nx = px / this.w * 2 - 1, ny = 1 - py / this.h * 2;
        const at = (z) => { const w = m[3] * nx + m[7] * ny + m[11] * z + m[15]; return [(m[0] * nx + m[4] * ny + m[8] * z + m[12]) / w, (m[1] * nx + m[5] * ny + m[9] * z + m[13]) / w, (m[2] * nx + m[6] * ny + m[10] * z + m[14]) / w]; };
        const a = at(-1), b = at(1), dz = b[2] - a[2];
        if (Math.abs(dz) < 1e-9) return null;
        const t = (SpectralView.ZP - a[2]) / dz;
        if (t < 0) return null;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    // The partial whose head is the nearest of a pixel, at 14 pixels at most: its index, or -1
    pick(px, py) {
        const V = SpectralView, P = this.parts;
        let best = -1, bd = 14 * 14;
        for (let k = 0; k < this.count; k++) {
            const f = P[k * 2], a = P[k * 2 + 1];
            if (f < 20 || f > 20000 || a < 1e-5) continue;
            const s = this.project(V.xOf(f), V.yOfAmp(a), V.ZP);
            if (!s) continue;
            const d = (s[0] - px) * (s[0] - px) + (s[1] - py) * (s[1] - py);
            if (d < bd) { bd = d; best = k; }
        }
        return best;
    }

    /* ------------------------------------------------------------------------------------------- A frame */
    render() {
        const gl = this.gl, V = SpectralView;
        // (this.w and this.h are points, the drawing buffer has the pixels of the display)
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.useProgram(this.sky.p);
        gl.uniform1f(this.sky.u.u_energy, this.energy);
        gl.bindVertexArray(this.skyVao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        const head = Math.floor(this.shown), frac = this.shown - head;
        gl.useProgram(this.terrain.p);
        gl.uniformMatrix4fv(this.terrain.u.u_vp, false, this.vp);
        gl.uniform3f(this.terrain.u.u_eye, this.eye[0], this.eye[1], this.eye[2]);
        gl.uniform1f(this.terrain.u.u_head, head % V.ROWS + V.ROWS);
        gl.uniform1f(this.terrain.u.u_frac, frac);
        // (a line each second: the rows that are multiples of the rate)
        gl.uniform1f(this.terrain.u.u_second, this.rowRate);
        gl.uniform1f(this.terrain.u.u_phase, head % this.rowRate);
        gl.uniform1f(this.terrain.u.u_energy, this.energy);
        gl.uniform1f(this.terrain.u.u_ratio, gl.drawingBufferWidth / this.w);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.hist);
        gl.bindVertexArray(this.stripVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, V.COLS * 2, V.MESH - 1);

        // What is on the plane of the present: over the landscape, without hiding each other
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.flat.p);
        gl.uniformMatrix4fv(this.flat.u.u_vp, false, this.vp);
        gl.bindVertexArray(this.frameVao);
        gl.drawArrays(gl.TRIANGLES, 0, this.frameCount);
        if (this.curve) { gl.bindVertexArray(this.curveVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, V.CURVE * 2); }
        gl.useProgram(this.label.p);
        gl.uniformMatrix4fv(this.label.u.u_vp, false, this.vp);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.labelTex);
        gl.bindVertexArray(this.labelVao);
        gl.drawArrays(gl.TRIANGLES, 0, this.labelCount);
        gl.activeTexture(gl.TEXTURE0);

        if (this.count) {
            if (this.partsDirty || this.beamsDirty) this.fillBeams();
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.useProgram(this.beam.p);
            gl.uniformMatrix4fv(this.beam.u.u_vp, false, this.vp);
            gl.uniform2f(this.beam.u.u_px, 2 / this.w, 2 / this.h);
            gl.bindVertexArray(this.beamVao);
            gl.uniform1f(this.beam.u.u_head, 0);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.beamCount);
            gl.uniform1f(this.beam.u.u_head, 1);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.beamCount);
        }
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
    }
    fillBeams() {
        const V = SpectralView, P = this.parts, B = this.beams, gl = this.gl, U = Math.max(1, this.group);
        // Many partials side by side add up: each one is dimmer
        const dim = Math.max(0.3, Math.min(1, Math.sqrt(260 / Math.max(1, this.count))));
        let n = 0;
        for (let k = 0; k < this.count; k++) {
            const f = P[k * 2], a = P[k * 2 + 1];
            if (f < 20 || f > 20000 || a < 2e-5) continue;
            const h = V.yOfAmp(a) / V.HY, g = (k / U) | 0, lit = this.grabbed >= 0 ? g == ((this.grabbed / U) | 0) : this.hover >= 0 && g == ((this.hover / U) | 0);
            B[n * 4] = V.xOf(f); B[n * 4 + 1] = h; B[n * 4 + 2] = lit ? 2 : this.edited[k] ? 1 : 0; B[n * 4 + 3] = lit ? 1 : (0.35 + 0.65 * h) * dim;
            n++;
        }
        this.beamCount = n;
        this.partsDirty = this.beamsDirty = false;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.beamBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, B.subarray(0, Math.max(4, n * 4)));
    }
}
// The landscape: 1024 levels across, 512 rows kept, 384 shown
Object.assign(SpectralView, {
    COLS: 1024, ROWS: 512, MESH: 384, CURVE: 256, X0: -2.2, XW: 4.4, HY: 0.72, ZB: 3.0, DZ: 3.0 / 384, FLOOR: 84, LOW: Math.pow(10, -8.4),
    // The plane of the present, where the partials stand: a little in front of the landscape
    ZP: 0.2,
    xOf: (f) => SpectralView.X0 + SpectralView.XW * Math.log(f / 20) / Math.log(1000),
    freqOf: (x) => 20 * Math.pow(1000, (x - SpectralView.X0) / SpectralView.XW),
    // A level (1 is the full scale) and its height: 84 dB from the floor to the top
    yOfDb: (db) => Math.max(0, Math.min(1, (db + SpectralView.FLOOR) / SpectralView.FLOOR)) * SpectralView.HY,
    yOfAmp: (a) => SpectralView.yOfDb(a > 1e-9 ? 8.685889638 * Math.log(a) : -200),
    dbOfY: (y) => y / SpectralView.HY * SpectralView.FLOOR - SpectralView.FLOOR,
    // Matrices, column major
    M: {
        perspective(fov, aspect, near, far) {
            const f = 1 / Math.tan(fov / 2), o = new Float32Array(16);
            o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = 2 * far * near / (near - far);
            return o;
        },
        lookAt(e, c) {
            let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz) || 1;
            zx /= l; zy /= l; zz /= l;
            let xx = zz, xz = -zx;
            l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;
            const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx, o = new Float32Array(16);
            o[0] = xx; o[1] = yx; o[2] = zx; o[4] = 0; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
            o[12] = -(xx * e[0] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]); o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1;
            return o;
        },
        mul(a, b, o) {
            for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
            return o;
        },
        invert(m, o) {
            const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7], a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
            const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
            const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
            const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
            o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det; o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
            o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det; o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
            o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det; o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
            o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det; o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
            return o;
        }
    }
});
