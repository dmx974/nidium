/*
 * Spectral: the first half of the analysis of a sound (SpectralAnalysis.stft()) on the GPU, to see what it's worth.
 *
 * The sound is a texture. A first pass writes every frame of it at once, windowed and in bit-reversed order (a
 * row per frame, 2048 samples wide), 11 passes of butterflies turn each row into its spectrum, and a last pass
 * gives the level, the phase and the frequency of each bin (the frequency reads the row of the frame before).
 * Then everything is read back. Nothing is approximated: the same radix-2 transform as the JS one, in 32 bit
 * floats, with the twiddles of a table.
 *
 * What it's worth, measured by the selftest on an RTX 4090 (see the README): the 836 transforms of 4.5 s take
 * 74 ms in JS and 11 ms here, of which 5 are spent waiting for the pixels and 4 splitting them; the 5618 of 30 s,
 * 487 ms and 112 ms. The first call also compiles three shaders (52 ms). The other half of the analysis (peaks,
 * envelope, logarithms: 37 ms for 4.5 s) stays in JS, so a sound is ready about twice sooner, not seven times.
 */
"use strict";

const SpectralGPU = {
    ms: null,
    // The same arrays as SpectralAnalysis.stft(), or null when the GPU can't (no float render targets)
    stft(gl, pcm, rate, N, hop) {
        if (!gl.getExtension("EXT_color_buffer_float")) return null;
        const t0 = performance.now(), K = N / 2, bits = Math.round(Math.log2(N)), frames = Math.max(2, Math.floor((pcm.length - N) / hop) + 1);
        const S = this.setup(gl), PW = 4096, PH = Math.ceil(((frames - 1) * hop + N) / PW);
        // The arrays are numbers, not a picture: uploaded as they are, whatever the context was left with. WebGL
        // flips and multiplies by its alpha an array too (the table has its twiddles in its alpha): with
        // UNPACK_PREMULTIPLY_ALPHA_WEBGL left on, the transform was wrong where the binding does as WebGL says.
        const unpack = [gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL].map((name) => [name, gl.getParameter(name)]);
        for (const [name] of unpack) gl.pixelStorei(name, false);
        const tex = (internal, w, h, format, data) => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.FLOAT, data);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            return t;
        };
        // The sound, 4096 samples per row
        const padded = new Float32Array(PW * PH);
        padded.set(pcm.length > padded.length ? pcm.subarray(0, padded.length) : pcm);
        const sound = tex(gl.R32F, PW, PH, gl.RED, padded);
        // For each place of a frame: the sample that goes there (bit reversal), its window, and a twiddle
        const table = new Float32Array(N * 4);
        for (let i = 0; i < N; i++) {
            let r = 0;
            for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
            table[i * 4] = r; table[i * 4 + 1] = 0.5 - 0.5 * Math.cos(2 * Math.PI * r / N);
            table[i * 4 + 2] = Math.cos(2 * Math.PI * i / N); table[i * 4 + 3] = -Math.sin(2 * Math.PI * i / N);
        }
        const tab = tex(gl.RGBA32F, N, 1, gl.RGBA, table);
        // As many frames at a time as a texture has rows (each batch starts with the last frame of the one before)
        const rowsMax = Math.min(frames, 4096), a = tex(gl.RG32F, N, rowsMax, gl.RG, null), b = tex(gl.RG32F, N, rowsMax, gl.RG, null), out = tex(gl.RGBA32F, K, rowsMax, gl.RGBA, null);
        const fbo = [a, b, out].map((t) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; });
        const amp = new Float32Array(frames * K), ph = new Float32Array(frames * K), fq = new Float32Array(frames * K), buf = new Float32Array(K * rowsMax * 4);
        const t1 = performance.now();
        let tRead = 0, tSplit = 0;
        gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
        gl.bindVertexArray(S.vao);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tab);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, sound);
        gl.activeTexture(gl.TEXTURE0);
        for (let first = 0; first < frames; ) {
            const from = first ? first - 1 : 0, rows = Math.min(rowsMax, frames - from);
            gl.viewport(0, 0, N, rows);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[0]);
            gl.useProgram(S.load.p);
            gl.uniform1i(S.load.u.u_first, from); gl.uniform1i(S.load.u.u_hop, hop);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.useProgram(S.fly.p);
            gl.uniform1i(S.fly.u.u_n, N);
            for (let s = 1; s <= bits; s++) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[s & 1]);
                gl.bindTexture(gl.TEXTURE_2D, s & 1 ? a : b);
                gl.uniform1i(S.fly.u.u_m, 1 << s);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
            gl.viewport(0, 0, K, rows);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[2]);
            gl.bindTexture(gl.TEXTURE_2D, bits & 1 ? b : a);
            gl.useProgram(S.last.p);
            gl.uniform1f(S.last.u.u_n, N); gl.uniform1f(S.last.u.u_turn, hop / N); gl.uniform1f(S.last.u.u_bin, rate / N);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            const r0 = performance.now();
            gl.readPixels(0, 0, K, rows, gl.RGBA, gl.FLOAT, buf);
            const r1 = performance.now();
            for (let r = first ? 1 : 0; r < rows; r++) {
                const o = (from + r) * K, q = r * K * 4;
                for (let k = 0; k < K; k++) { amp[o + k] = buf[q + k * 4]; ph[o + k] = buf[q + k * 4 + 1]; fq[o + k] = buf[q + k * 4 + 2]; }
            }
            tRead += r1 - r0; tSplit += performance.now() - r1;
            first = from + rows;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindVertexArray(null);
        gl.depthMask(true);
        for (const [name, value] of unpack) gl.pixelStorei(name, value);
        for (const t of [sound, tab, a, b, out]) gl.deleteTexture(t);
        for (const f of fbo) gl.deleteFramebuffer(f);
        const t2 = performance.now();
        // setup: the textures made and the sound uploaded; passes: the 13 passes and the wait for the pixels; split: to three arrays
        this.ms = { setup: t1 - t0, compile: S.compiled, passes: t2 - t1 - tSplit, read: tRead, split: tSplit, total: t2 - t0 };
        S.compiled = 0;
        return { frames, bins: K, amp, ph, fq };
    },

    setup(gl) {
        if (this.programs && this.programs.gl === gl) return this.programs;
        const t0 = performance.now(), head = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n";
        const vs = head + "void main() { gl_Position = vec4(float((gl_VertexID << 1) & 2) * 2.0 - 1.0, float(gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0); }";
        const program = (fs, name) => {
            const p = gl.createProgram();
            for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, head + fs]]) {
                const s = gl.createShader(type);
                gl.shaderSource(s, src); gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[spectral] shader " + name + ": " + gl.getShaderInfoLog(s));
                gl.attachShader(p, s);
            }
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[spectral] link " + name + ": " + gl.getProgramInfoLog(p));
            const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
            for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
            gl.useProgram(p);
            for (const [name, unit] of [["u_src", 0], ["u_sound", 1], ["u_table", 2]]) if (u[name]) gl.uniform1i(u[name], unit);
            return { p, u };
        };
        const S = this.programs = { gl, vao: gl.createVertexArray() };
        // A sample of a frame, windowed, where the butterflies want it
        S.load = program(`
            uniform sampler2D u_sound, u_table;
            uniform int u_first, u_hop;
            out vec4 o;
            void main() {
                ivec2 p = ivec2(gl_FragCoord.xy);
                vec4 t = texelFetch(u_table, ivec2(p.x, 0), 0);
                int i = (u_first + p.y) * u_hop + int(t.x);
                o = vec4(texelFetch(u_sound, ivec2(i & 4095, i >> 12), 0).r * t.y, 0.0, 0.0, 0.0);
            }`, "load");
        // One pass of the transform: the pairs that are m / 2 apart
        S.fly = program(`
            uniform sampler2D u_src, u_table;
            uniform int u_m, u_n;
            out vec4 o;
            void main() {
                ivec2 p = ivec2(gl_FragCoord.xy);
                int h = u_m >> 1, j = p.x & (u_m - 1), top = j < h ? 1 : 0, ia = top == 1 ? p.x : p.x - h, k = top == 1 ? j : j - h;
                vec2 a = texelFetch(u_src, ivec2(ia, p.y), 0).rg, b = texelFetch(u_src, ivec2(ia + h, p.y), 0).rg, w = texelFetch(u_table, ivec2(k * (u_n / u_m), 0), 0).ba;
                vec2 t = vec2(b.x * w.x - b.y * w.y, b.x * w.y + b.y * w.x);
                o = vec4(top == 1 ? a + t : a - t, 0.0, 0.0);
            }`, "butterflies");
        // Level, phase in the middle of the frame (turns), frequency (Hz)
        S.last = program(`
            uniform sampler2D u_src;
            uniform float u_n, u_turn, u_bin;
            out vec4 o;
            float phase(vec2 x, float sign) { return dot(x, x) > 0.0 ? atan(x.y * sign, x.x * sign) / 6.283185307179586 : 0.0; }
            void main() {
                ivec2 p = ivec2(gl_FragCoord.xy);
                float k = float(p.x), sign = (p.x & 1) == 1 ? -1.0 : 1.0;
                vec2 x = texelFetch(u_src, p, 0).rg;
                float ph = phase(x, sign), f = k;
                if (p.y > 0) {
                    float d = ph - phase(texelFetch(u_src, ivec2(p.x, p.y - 1), 0).rg, sign) - k * u_turn;
                    d -= floor(d + 0.5);
                    f = clamp(k + d / u_turn, k - 1.0, k + 1.0);
                }
                o = vec4(2.0 * length(x) / u_n, ph - floor(ph), f * u_bin, 0.0);
            }`, "levels");
        gl.finish();
        S.compiled = performance.now() - t0;
        return S;
    }
};
