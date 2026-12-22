/*
 * Imprint, chapter IV: the depth, and chapter V: the imprint.
 *
 * The word of the page is a Path2D (TextLayout.outline()). The Extrude module turns it into a mesh: faces,
 * sides and a round bevel. It is drawn by WebGL 2 on a canvas under the stage, in a target with 8 samples
 * per pixel that is resolved before it is shown. The chapter starts on the flat word of the page, seen without perspective and without light: the same picture. Then the
 * perspective and the light come, the word turns once in polished steel on a dark mirror, and goes back to
 * what it was. The last chapter prints it.
 */
"use strict";

(() => {
    const S = Imprint, { seg, sat, lerp, E, key, rgba, rgb, type } = S.fn;
    const DUR = 8, DEPTH = 70, BEVEL = 5, FOV = 26 * Math.PI / 180, GL_END = 7.15;
    const G = { READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, RGBA8: 0x8058, DEPTH_COMPONENT24: 0x81a6, MAX_SAMPLES: 0x8d57 };

    const VS = `#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nor;
uniform mat4 u_vp, u_model;
uniform float u_floor, u_mirror;
out vec3 v_pos, v_nor;
out float v_h;
void main() {
    vec4 p = u_model * vec4(a_pos, 1.0);
    vec3 n = mat3(u_model) * a_nor;
    v_h = p.y - u_floor;
    // The picture in the floor: the same word, under it
    if (u_mirror > 0.5) { p.y = 2.0 * u_floor - p.y; n.y = -n.y; }
    v_pos = p.xyz; v_nor = n;
    gl_Position = u_vp * p;
}`;
    const FS = `#version 300 es
precision highp float;
in vec3 v_pos, v_nor;
in float v_h;
uniform vec3 u_eye, u_view, u_flat, u_f0, u_albedo;
uniform float u_lit, u_mirror, u_persp;
out vec4 o_col;
/* A lamp of the studio: a rectangle of the sky around a direction (azimuth 0 is behind the camera), with soft edges */
float card(vec3 r, float az0, float el0, float wa, float we, float s) {
    float az = atan(r.x, r.z), el = asin(clamp(r.y, -1.0, 1.0));
    float da = abs(mod(az - az0 + 3.14159265, 6.2831853) - 3.14159265), de = abs(el - el0);
    return (1.0 - smoothstep(wa - s, wa + s, da)) * (1.0 - smoothstep(we - s, we + s, de));
}
vec3 studio(vec3 r, float s) {
    vec3 c = mix(vec3(0.008, 0.008, 0.010), vec3(0.055, 0.055, 0.06), smoothstep(-0.3, 1.0, r.y));
    // The wall behind the camera, brighter toward the top, and two bars of light on it: what the faces of
    // the word show when it looks at us
    c += vec3(1.0, 0.95, 0.86) * card(r, 0.0, 0.0, 0.62, 0.46, 0.26) * (0.30 + 0.95 * smoothstep(-0.50, 0.30, r.y));
    c += vec3(1.0, 0.97, 0.90) * 2.0 * card(r, -0.21, 0.0, 0.030, 0.60, max(s, 0.035));
    c += vec3(1.0, 0.97, 0.90) * 1.3 * card(r, 0.30, 0.0, 0.014, 0.60, max(s, 0.03));
    c += vec3(1.0, 0.96, 0.88) * 5.5 * card(r, -0.80, 0.42, 0.34, 0.22, s);          // the key
    c += vec3(0.86, 0.92, 1.0) * 2.6 * card(r, 1.05, 0.20, 0.18, 0.50, s);           // a cold strip
    c += vec3(0.77, 0.06, 0.02) * 8.0 * card(r, 2.30, 0.05, 0.075, 0.80, s);         // a red one
    c += vec3(1.0) * 3.2 * card(r, 3.14159265, 0.5, 1.1, 0.10, s);                   // a rim behind
    c += vec3(1.0, 0.97, 0.92) * 1.7 * smoothstep(0.80 - s, 0.93 + s, r.y);          // the ceiling
    return c;
}
void main() {
    vec3 n = normalize(v_nor);
    vec3 v = normalize(mix(u_view, normalize(u_eye - v_pos), u_persp));
    vec3 r = reflect(-v, n);
    // (where the surface bends within a pixel, the lamps are blurred instead of flickering)
    float s = 0.06 + length(fwidth(r)) * 1.6;
    float ndv = max(dot(n, v), 0.0);
    vec3 F = u_f0 + (1.0 - u_f0) * pow(1.0 - ndv, 5.0);
    vec3 keyDir = normalize(vec3(-0.55, 0.62, 0.56));
    vec3 col = F * studio(r, s) + u_albedo * (0.10 + 0.95 * max(dot(n, keyDir), 0.0));
    col = pow(1.0 - exp(-col * 1.15), vec3(1.0 / 2.2));
    col = mix(u_flat, col, u_lit);
    float a = 1.0;
    if (u_mirror > 0.5) a = 0.46 * exp(-max(v_h, 0.0) / 120.0) * u_lit;
    o_col = vec4(col * a, a);
}`;
    const SCREEN_VS = `#version 300 es
out vec2 v_uv;
void main() { v_uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(v_uv * 2.0 - 1.0, 0.0, 1.0); }`;
    /* The ground: the ink of the page, and under the word a pool of light on the floor */
    const BACK_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec3 u_ink;
uniform vec4 u_pool;      // where the word stands (uv), half sizes
uniform float u_lit;
out vec4 o_col;
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
    vec2 d = (v_uv - u_pool.xy) / u_pool.zw;
    float g = exp(-dot(d, d)) * step(v_uv.y, u_pool.y + 0.004) + exp(-dot(d, d) * 3.0) * 0.35;
    vec3 col = u_ink + vec3(0.070, 0.066, 0.060) * g * u_lit;
    // (a grain of half a level: no bands in the gradient)
    col += (rnd(gl_FragCoord.xy) - 0.5) / 255.0 * u_lit;
    o_col = vec4(col, 1.0);
}`;
    const COPY_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
out vec4 o_col;
void main() { o_col = vec4(texture(u_tex, v_uv).rgb, 1.0); }`;

    /* 4x4 matrices, in columns */
    const mul = (a, b) => {
        const o = new Float32Array(16);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        return o;
    };
    const translate = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
    const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
    const lookAt = (e, t) => {
        let fx = t[0] - e[0], fy = t[1] - e[1], fz = t[2] - e[2];
        const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
        let sx = -fz, sz = fx; const sl = Math.hypot(sx, sz); sx /= sl; sz /= sl;      // forward x up(0, 1, 0)
        const ux = -sz * fy, uy = sz * fx - sx * fz, uz = sx * fy;
        return new Float32Array([sx, ux, -fx, 0, 0, uy, -fy, 0, sz, uz, -fz, 0, -(sx * e[0] + sz * e[2]), -(ux * e[0] + uy * e[1] + uz * e[2]), fx * e[0] + fy * e[1] + fz * e[2], 1]);
    };

    /* The state of the chapter at a time: how much light and perspective, where the camera is, how far the
       word has turned */
    const state = (tl) => {
        const u = seg(tl, 0.9, 6.3);
        return {
            lit: key(tl, [0.25, 0], [1.3, 1], [6.25, 1], [7.1, 0]),
            persp: key(tl, [0.3, 0], [1.5, 1], [6.0, 1], [6.95, 0]),
            el: key(tl, [0.3, 0], [1.9, 0.17], [5.5, 0.17], [6.95, 0]),
            dist: key(tl, [0.3, 1], [2.1, 1.13], [5.3, 1.13], [6.95, 1]),
            yaw: Math.PI * 2 * (0.3 * u + 0.7 * E.inOutCubic(u))
        };
    };

    const R = S.depth = {
        init(canvas) {
            this.canvas = canvas;
            canvas.hide();
            const gl = this.gl = canvas.getContext("webgl2", { antialias: false, pixelRatio: window.devicePixelRatio || 1 });
            if (!gl) { S.log("no WebGL 2: the word stays flat"); return; }
            const compile = (vs, fs, name) => {
                const p = gl.createProgram();
                for (const [kind, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
                    const s = gl.createShader(kind);
                    gl.shaderSource(s, src); gl.compileShader(s);
                    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) S.log(name + " shader: " + gl.getShaderInfoLog(s));
                    gl.attachShader(p, s);
                }
                gl.linkProgram(p);
                if (!gl.getProgramParameter(p, gl.LINK_STATUS)) S.log(name + " link: " + gl.getProgramInfoLog(p));
                const locs = {};
                return { p, loc: (n) => n in locs ? locs[n] : (locs[n] = gl.getUniformLocation(p, n)) };
            };
            this.P = { solid: compile(VS, FS, "solid"), back: compile(SCREEN_VS, BACK_FS, "back"), copy: compile(SCREEN_VS, COPY_FS, "copy") };
            this.emptyVao = gl.createVertexArray();
            this.resize(window.innerWidth, window.innerHeight);
        },
        /* The meshes: the word and its full stop, from the outlines the page used */
        build() {
            const gl = this.gl, W = S.finalWord, Extrude = require("Extrude"), t0 = S.now();
            const upload = (path) => {
                const m = Extrude.mesh(path, { depth: DEPTH, bevel: BEVEL, bevelSegments: 5, tolerance: 0.08, crease: 35 });
                const vao = gl.createVertexArray();
                gl.bindVertexArray(vao);
                for (const [i, data] of [[0, m.positions], [1, m.normals]]) {
                    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
                    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
                    gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
                }
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
                gl.bindVertexArray(null);
                return { vao, count: m.indices.length, triangles: m.triangleCount, minY: m.bounds.min[1] };
            };
            const stop = new Path2D();
            stop.arc(W.stop.x, W.stop.y, W.stop.r, 0, Math.PI * 2);
            this.word = upload(W.path);
            this.stop = upload(stop);
            this.triangles = this.word.triangles + this.stop.triangles;
            S.log("depth: " + this.triangles + " triangles from the outlines, " + this.samples + " samples per pixel, built in " + (S.now() - t0).toFixed(1) + " ms");
        },
        resize(w, h) {
            const gl = this.gl;
            if (!gl || (this.w == w && this.h == h)) return;
            if (this.canvas.width != w || this.canvas.height != h) { this.canvas.width = w; this.canvas.height = h; }
            if (this.msaa) { gl.deleteFramebuffer(this.msaa.fbo); gl.deleteRenderbuffer(this.msaa.color); gl.deleteRenderbuffer(this.msaa.depth); gl.deleteFramebuffer(this.flat.fbo); gl.deleteTexture(this.flat.tex); }
            this.w = w; this.h = h;
            // The stage is measured in points, the picture has the pixels of the display (which needs fewer samples each)
            const pw = this.pw = gl.drawingBufferWidth, ph = this.ph = gl.drawingBufferHeight;
            this.samples = Math.min(pw > w ? 4 : 8, gl.getParameter(G.MAX_SAMPLES) || 4);
            const m = this.msaa = { fbo: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer() };
            gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
            gl.bindRenderbuffer(gl.RENDERBUFFER, m.color);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, G.RGBA8, pw, ph);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, m.color);
            gl.bindRenderbuffer(gl.RENDERBUFFER, m.depth);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, G.DEPTH_COMPONENT24, pw, ph);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, m.depth);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) S.log("depth: the multisampled target is incomplete");
            // What the samples are resolved in
            const f = this.flat = { fbo: gl.createFramebuffer(), tex: gl.createTexture() };
            gl.bindTexture(gl.TEXTURE_2D, f.tex);
            gl.texStorage2D(gl.TEXTURE_2D, 1, G.RGBA8, pw, ph);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, f.tex, 0);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        },
        frame(t, on, sh) {
            const gl = this.gl;
            if (!gl) return;
            if (!on) { if (this.shown) { this.canvas.hide(); this.shown = false; } return; }
            if (!this.shown) { this.canvas.show(); this.shown = true; }
            if (!this.word) { S.preparePage(S.ctx); this.build(); }
            const tl = t - S.depthStart, st = state(tl), W = S.finalWord, w = this.w, h = this.h, pw = this.pw, ph = this.ph, P = this.P;
            // The stage in the window: one unit of the stage is S.k points, its middle is the middle of the window
            const hw = w / S.k / 2, hh = h / S.k / 2, f = 1 / Math.tan(FOV / 2), D = hh * f, near = 300, far = 9000;
            const persp = [f * hh / hw, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
            const ortho = [1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1];
            /* Between the two, what is on the plane of the faces of the word stays where it is: the word takes
               its depth without moving */
            const proj = new Float32Array(16);
            for (let i = 0; i < 16; i++) proj[i] = lerp(ortho[i], persp[i], st.persp);
            const d = D * st.dist, eye = [sh.x * 0.6, d * Math.sin(st.el) - sh.y * 0.6, d * Math.cos(st.el)];
            const view = lookAt(eye, [0, 0, 0]), vp = mul(proj, view);
            // The word turns around the middle of the stage, half its depth behind its faces
            const model = mul(translate(0, 0, -DEPTH / 2), mul(rotY(st.yaw), translate(-S.W / 2, S.H / 2, 0)));
            const floor = S.H / 2 + this.word.minY;

            gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa.fbo);
            gl.viewport(0, 0, pw, ph);
            gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
            const ink = rgb(S.ink).map((v) => v / 255);
            // The ground, with the place the word stands on
            gl.useProgram(P.back.p);
            gl.bindVertexArray(this.emptyVao);
            const foot = [vp[4] * floor + vp[12], vp[5] * floor + vp[13], vp[7] * floor + vp[15]];
            gl.uniform3f(P.back.loc("u_ink"), ink[0], ink[1], ink[2]);
            gl.uniform4f(P.back.loc("u_pool"), 0.5 + 0.5 * foot[0] / foot[2], 0.5 + 0.5 * foot[1] / foot[2], 0.42, 0.20);
            gl.uniform1f(P.back.loc("u_lit"), st.lit);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            const p = P.solid;
            gl.useProgram(p.p);
            gl.uniformMatrix4fv(p.loc("u_vp"), false, vp);
            gl.uniformMatrix4fv(p.loc("u_model"), false, model);
            gl.uniform3f(p.loc("u_eye"), eye[0], eye[1], eye[2]);
            gl.uniform3f(p.loc("u_view"), 0, Math.sin(st.el), Math.cos(st.el));
            gl.uniform1f(p.loc("u_floor"), floor);
            gl.uniform1f(p.loc("u_lit"), st.lit); gl.uniform1f(p.loc("u_persp"), st.persp);
            gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.CULL_FACE);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            const paper = rgb(S.paper).map((v) => v / 255), red = rgb(S.red).map((v) => v / 255);
            const both = (mirror) => {
                gl.uniform1f(p.loc("u_mirror"), mirror);
                gl.frontFace(mirror ? gl.CW : gl.CCW);
                // Polished steel, then red lacquer
                gl.uniform3f(p.loc("u_flat"), paper[0], paper[1], paper[2]); gl.uniform3f(p.loc("u_f0"), 0.66, 0.65, 0.63); gl.uniform3f(p.loc("u_albedo"), 0, 0, 0);
                gl.bindVertexArray(this.word.vao); gl.drawElements(gl.TRIANGLES, this.word.count, gl.UNSIGNED_INT, 0);
                gl.uniform3f(p.loc("u_flat"), red[0], red[1], red[2]); gl.uniform3f(p.loc("u_f0"), 0.05, 0.05, 0.05); gl.uniform3f(p.loc("u_albedo"), 0.74, 0.055, 0.02);
                gl.bindVertexArray(this.stop.vao); gl.drawElements(gl.TRIANGLES, this.stop.count, gl.UNSIGNED_INT, 0);
            };
            if (st.lit > 0.002) {
                // What the floor shows of the word, then the word (the floor is only its picture)
                gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                both(1);
                gl.disable(gl.BLEND);
                gl.clear(gl.DEPTH_BUFFER_BIT);
            }
            both(0);
            gl.frontFace(gl.CCW);

            // The samples become pixels
            gl.bindFramebuffer(G.READ_FRAMEBUFFER, this.msaa.fbo);
            gl.bindFramebuffer(G.DRAW_FRAMEBUFFER, this.flat.fbo);
            gl.blitFramebuffer(0, 0, pw, ph, 0, 0, pw, ph, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, pw, ph);
            gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
            gl.useProgram(P.copy.p);
            gl.bindVertexArray(this.emptyVao);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.flat.tex); gl.uniform1i(P.copy.loc("u_tex"), 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.bindVertexArray(null);
        }
    };

    /* The flat word of the page and of the end: the outlines, and the mark as its full stop */
    const flatWord = (c, color, scale) => {
        const W = S.finalWord;
        c.save();
        c.translate(S.W / 2, S.H / 2); c.scale(scale, scale); c.translate(-S.W / 2, -S.H / 2);
        c.save(); c.translate(W.x, W.y); c.fillStyle = color; c.fill(W.wordPath); c.restore();
        c.fillStyle = S.red;
        c.beginPath(); c.arc(W.stop.x, W.stop.y, W.stop.r, 0, Math.PI * 2); c.fill();
        c.restore();
    };
    const RUSH = [DUR - 0.42, DUR];

    S.scene({
        num: "IV", name: "DEPTH", dur: DUR,
        bg: () => S.ink,
        gl: (tl) => !!R.gl && tl >= 0 && tl < GL_END,
        mood: "The word alone on the night ground. It swells out of the page into metal: a low drone opens, the room appears in its reflections. One slow turn, heavy and smooth, with a glint each time a lamp crosses a face (the red one at the half turn). It comes back to the front, flattens, holds its breath, and rushes at the viewer.",
        cues: [
            [0.3, "extrude", { dur: 1.2, note: "the flat word takes its depth and its metal", intensity: 0.7, x: 0.5 }],
            [0.9, "turn", { dur: 5.4, note: "the word turns once on a dark mirror", intensity: 0.6, x: 0.5 }],
            [3.6, "half", { note: "half the turn: the word seen from behind, the red lamp on its faces", intensity: 0.5, x: 0.5 }],
            [6.25, "flatten", { dur: 0.85, note: "back to the front: the light and the depth leave", intensity: 0.5, x: 0.5 }],
            [RUSH[0], "rush", { dur: RUSH[1] - RUSH[0], note: "the word rushes at the viewer", intensity: 0.9, x: 0.5 }]
        ],
        draw(c, tl) {
            S.preparePage(c);
            if (!(R.gl && tl < GL_END)) flatWord(c, S.paper, 1 + 0.07 * E.inCubic(seg(tl, RUSH[0], RUSH[1])));
            S.chrome(c, tl, DUR - 0.5, "IV", "DEPTH", "Extrude.mesh(text.outline(), { depth: " + DEPTH + ", bevel: " + BEVEL + " })", S.paper);
        }
    });
    S.depthStart = S.scenes[S.scenes.length - 1].start;

    const CREDITS = "SPIDERMONKEY 153      SKIA M159      YOGA 3      SDL 3      FFMPEG 9      ANGLE";
    S.scene({
        num: "V", name: "IMPRINT", dur: 5,
        mood: "The hit: one dry, deep stamp, and the paper. Then almost nothing: the room tone of the beginning, a last soft note when the line sets under the word. It ends as it started, so it can loop.",
        cues: [
            [0, "stamp", { note: "the word is printed: ink on paper, the mark red after it", intensity: 1, x: 0.5 }],
            [0.9, "line", { dur: 1.2, note: "a line of text sets under the word", intensity: 0.4, x: 0.5 }],
            [2.0, "credits", { dur: 0.8, note: "the cast, in small capitals", intensity: 0.3, x: 0.5 }],
            [4.3, "out", { dur: 0.7, note: "everything leaves but the paper", intensity: 0.3, x: 0.5 }]
        ],
        kicks: [[0, 1.0]],
        draw(c, tl) {
            S.preparePage(c);
            const W = S.finalWord, out = 1 - seg(tl, 4.3, 4.9);
            // The rules of the first chapter, back under the printed word
            c.fillStyle = rgba(S.ink, 0.16 * out);
            c.fillRect(80, Math.round(W.y) - 0.5, 1440 * E.outExpo(seg(tl, 0.35, 1.6)), 1);
            c.globalAlpha = out;
            flatWord(c, S.ink, 1 + 0.035 * (1 - E.outExpo(seg(tl, 0, 0.35))));
            c.globalAlpha = 1;
            type(c, "A runtime for applications written in JavaScript, without a browser.", S.W / 2, W.y + 92, { font: S.font.serif, size: 29, italic: true, color: S.ink, alpha: 0.92 * out,
                fx: (i) => { const u = E.outCubic(seg(tl, 0.9 + i * 0.012, 1.35 + i * 0.012)); return { a: u, dy: (1 - u) * 14 }; } });
            type(c, CREDITS, S.W / 2, W.y + 150, { font: S.font.sans, size: 12, weight: 600, color: S.ink, alpha: 0.6 * out, tracking: 3.5,
                fx: (i) => ({ a: seg(tl, 2.0 + i * 0.008, 2.3 + i * 0.008) }) });
            type(c, "DRAWN LIVE      NOTHING RENDERED IN ADVANCE", S.W / 2, 250, { font: S.font.sans, size: 12, weight: 600, color: S.red, alpha: out * seg(tl, 2.6, 3.0), tracking: 5 });
            S.chrome(c, tl, 4.6, "V", "IMPRINT", "", S.ink);
        }
    });
})();
