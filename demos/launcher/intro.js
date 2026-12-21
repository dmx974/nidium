/*
 * The intro of the launcher: the nidium mark (resources/icons/nidium.svg) and the word "nidium" as extruded 3D
 * metal that assembles itself in 2 s, then fades out over the launcher.
 *
 * Each shape of the SVG (BezierPaths.fromSVG()) and each letter (TextLayout.outline()) is a mesh made by the
 * Extrude module (src/Embed/lib/Extrude.js), a layer above the one before. The metal reflects a studio made of
 * a few soft boxes computed in the shader (no image to load, so it starts at once), drawn with 4x MSAA.
 *
 * Skipped by a click or a key, by --no-intro (tools/windows/demos-smoke.ps1 gives it), and when
 * globalThis.LAUNCHER_DRY is set (tests).
 * window.LauncherIntro.play({svg, word}) returns a Promise, resolved once the overlay is gone.
 */

(function () {
    const MARK_SVG = "../resources/icons/nidium.svg";
    const ASSEMBLE = 2.0, HOLD = 0.3, FADE = 0.4;
    const log = (...a) => console.log("[intro] " + a.join(" "));

    // {{{ Math (column-major 4x4, as WebGL wants them)

    const m4 = {
        identity: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        mul(a, b) {
            const o = new Array(16);
            for (let c = 0; c < 4; c++) {
                for (let r = 0; r < 4; r++) {
                    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
                }
            }
            return o;
        },
        translate: (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
        scale: (s) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1],
        rotX: (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
        rotY: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
        rotZ: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
        perspective(fov, aspect, near, far) {
            const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
            return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
        },
    };
    const clamp01 = (x) => Math.max(0, Math.min(1, x));
    const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
    const easeOutBack = (x) => { x = clamp01(x); const c = 1.6; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
    const easeInOut = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };

    // }}}
    // {{{ Shapes

    /* The <style> classes of an SVG exported by Illustrator, as style attributes (fromSVG() reads those) */
    function inlineClasses(text) {
        const rules = {};
        const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(text);
        if (css) {
            const re = /\.([\w-]+)\s*\{([^}]*)\}/g;
            let m;
            while ((m = re.exec(css[1]))) rules[m[1]] = m[2].trim();
        }
        return text.replace(/<style[\s\S]*?<\/style>/, "")
            .replace(/class="([^"]+)"/g, (all, c) => 'style="' + c.split(/\s+/).map((k) => rules[k] || "").join(";") + '"');
    }

    function readText(path) {
        try {
            const f = new File(path, { encoding: "utf8" });
            f.openSync("r");
            const text = String(f.readSync());
            f.closeSync();
            return text;
        } catch (e) {
            return "";
        }
    }

    /*
        The finish of each color of the mark : the dark outline in gunmetal, the teals as anodized metal, the
        white in chrome, the black (pupil) in lacquer
    */
    function finishOf(color) {
        const c = (color || "#000").toLowerCase();
        if (c == "#185452") return { tint: [0.05, 0.16, 0.16], rough: 0.18, metal: 1, layer: 0 };
        if (c == "#2aa7a3") return { tint: [0.10, 0.52, 0.50], rough: 0.10, metal: 1, layer: 2 };
        if (c == "#ffffff" || c == "#fff") return { tint: [0.96, 0.97, 0.98], rough: 0.04, metal: 1, layer: 3 };
        if (c == "#000" || c == "#000000") return { tint: [0.01, 0.01, 0.012], rough: 0.05, metal: 0, layer: 4 };
        return { tint: [0.30, 0.80, 0.77], rough: 0.08, metal: 1, layer: 1 };   // the body (a radial gradient)
    }

    /* The layers of the mark, in units where it is 200 high, centered, y down (as the SVG) */
    function markLayers(svg) {
        const text = readText(svg);
        if (!text || !window.BezierPaths) return [];
        const doc = window.BezierPaths.fromSVG(inlineClasses(text));
        const k = 200 / (doc.height || 1024), cx = (doc.width || 1024) / 2, cy = (doc.height || 1024) / 2;
        return doc.shapes.filter((s) => s.fill && !s.fill.none).map((s) => ({
            path: s.path.transformed(k, 0, 0, k, -cx * k, -cy * k), finish: finishOf(s.fill.a),
        }));
    }

    /* The letters of the word, a path each, centered under the mark */
    function wordLayers(word) {
        const layout = new TextLayout({ font: "Segoe UI, Helvetica Neue, sans-serif", size: 64, weight: 600, width: 100000 });
        layout.setContent(word);
        const b = layout.outline().getBounds();
        if (!(b.width > 0)) return [];
        const cx = b.x + b.width / 2, top = b.y;
        const out = [];
        for (let i = 0; i < word.length; i++) {
            const p = layout.outline(i, i + 1);
            if (p.isEmpty()) continue;
            out.push({ path: p.transformed(1, 0, 0, 1, -cx, 130 - top), finish: { tint: [0.95, 0.96, 0.97], rough: 0.05, metal: 1, layer: 0 }, letter: out.length });
        }
        return out;
    }

    // }}}
    // {{{ GL

    const VS = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
uniform mat4 uModel;
uniform mat4 uViewProj;
out vec3 vNormal;
out vec3 vWorld;
void main() {
    vec4 w = uModel * vec4(aPos, 1.0);
    vWorld = w.xyz;
    vNormal = mat3(uModel) * aNormal;
    gl_Position = uViewProj * w;
}`;

    const FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorld;
uniform vec3 uCamera;
uniform vec3 uTint;
uniform float uRough;
uniform float uMetal;
uniform float uSweep;     // azimuth of the light that crosses the studio at the end
uniform float uGlow;      // how much the edges glow while the piece arrives
out vec4 outColor;

float band(float x, float lo, float hi, float s) { return smoothstep(lo - s, lo + s, x) * (1.0 - smoothstep(hi - s, hi + s, x)); }
float strip(float a, float c, float w, float s) { float d = abs(atan(sin(a - c), cos(a - c))); return 1.0 - smoothstep(w - s, w + s, d); }

/* A dark studio : a horizon, a soft box above, two tall strips, a teal bounce, and the sweep */
vec3 studio(vec3 d, float rough) {
    float s = 0.015 + rough * 0.6;
    float az = atan(d.x, d.z);     // 0 : towards the camera
    float y = d.y;
    vec3 c = mix(vec3(0.010, 0.012, 0.016), vec3(0.10, 0.12, 0.14), smoothstep(-0.05 - s, 0.05 + s, y));
    // Behind the camera, what the faces mirror : a bright sky over a dark ground, the horizon a sharp line
    float behind = exp(-az * az * 1.2);
    vec3 sky = mix(vec3(1.6, 1.7, 1.8), vec3(0.35, 0.45, 0.55), smoothstep(0.02, 0.5, y));
    vec3 ground = mix(vec3(0.02, 0.05, 0.06), vec3(0.10, 0.16, 0.17), smoothstep(-0.02, -0.4, y));
    c = mix(c, mix(ground, sky, smoothstep(-0.01 - s, 0.01 + s, y + 0.04)), behind);
    c += vec3(1.0, 0.98, 0.95) * 4.0 * smoothstep(0.55 - s, 0.62 + s, y);
    c += vec3(0.85, 0.92, 1.0) * 3.0 * strip(az, -0.95, 0.10, s) * band(y, -0.35, 0.75, s);
    c += vec3(0.45, 0.95, 0.92) * 2.2 * strip(az, 1.05, 0.07, s) * band(y, -0.25, 0.65, s);
    c += vec3(0.01, 0.06, 0.06) * smoothstep(0.0, -0.8, y);
    c += vec3(1.0) * 6.0 * strip(az, uSweep, 0.09, s) * band(y, -0.8, 0.9, s);
    return c;
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(uCamera - vWorld);
    if (!gl_FrontFacing) n = -n;
    float nv = clamp(dot(n, v), 0.0, 1.0);
    vec3 r = reflect(-v, n);
    vec3 f0 = mix(vec3(0.04), uTint, uMetal);
    vec3 F = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0) * (1.0 - uRough);
    vec3 color = studio(r, uRough) * F;
    // A dielectric has a diffuse part : the light around, blurred
    color += (1.0 - uMetal) * uTint * studio(n, 1.0) * (1.0 - F);
    color += vec3(0.3, 1.0, 0.95) * uGlow * pow(1.0 - nv, 2.0);
    outColor = vec4(pow(aces(color), vec3(1.0 / 2.2)), 1.0);
}`;

    /* The backdrop : the color of the launcher, a teal light behind the mark */
    const BG_VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;
    const BG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uAspect;
uniform float uLight;
out vec4 outColor;
void main() {
    vec2 p = (vUv - vec2(0.5, 0.56)) * uAspect;
    float g = exp(-dot(p, p) * 5.0) * uLight;
    vec3 base = vec3(0.035, 0.035, 0.043);   // #09090b
    outColor = vec4(base + vec3(0.02, 0.10, 0.10) * g, 1.0);
}`;

    function program(gl, vs, fs) {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.bindAttribLocation(p, 0, "aPos");
        gl.bindAttribLocation(p, 1, "aNormal");
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("program: " + gl.getProgramInfoLog(p));
        const u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
            const info = gl.getActiveUniform(p, i);
            u[info.name] = gl.getUniformLocation(p, info.name);
        }
        return { p, u };
    }

    function upload(gl, mesh) {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const buffers = [];
        for (const [loc, data] of [[0, mesh.positions], [1, mesh.normals]]) {
            const b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
            buffers.push(b);
        }
        const ib = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        buffers.push(ib);
        gl.bindVertexArray(null);
        return { vao, buffers, count: mesh.indices.length };
    }

    // }}}

    function skipped() {
        return !!globalThis.LAUNCHER_DRY || process.argv.indexOf("--no-intro") !== -1;
    }

    /* options : svg (the file of the mark, relative to the application), word */
    function play(options = {}) {
        if (skipped()) return Promise.resolve(false);
        try {
            return run(options);
        } catch (e) {
            log("failed :", e.message);
            return Promise.resolve(false);
        }
    }

    function run(options) {
        const t0 = performance.now();
        const Extrude = require("Extrude");

        // The pieces : the layers of the mark, then the letters
        const pieces = [];
        const DEPTH = 14, RELIEF = 5;
        const mark = markLayers(options.svg || MARK_SVG), word = wordLayers(options.word || "nidium");
        let vertices = 0;
        for (const l of mark.concat(word)) {
            const f = l.finish;
            const depth = DEPTH + f.layer * RELIEF;
            const m = Extrude.mesh(l.path, { depth, bevel: l.letter !== undefined ? 2.2 : 1.8, bevelSegments: 3, tolerance: 0.3 });
            if (!m.indices.length) continue;
            vertices += m.vertexCount;
            /* Its own center, so that it turns around itself while it flies in */
            const c = [(m.bounds.min[0] + m.bounds.max[0]) / 2, (m.bounds.min[1] + m.bounds.max[1]) / 2];
            pieces.push({ mesh: m, finish: f, letter: l.letter, center: c, z: (depth - DEPTH) / 2 + f.layer * 0.05 });
        }
        if (!pieces.length) return Promise.resolve(false);
        const buildMs = performance.now() - t0;

        const W = window.innerWidth, H = window.innerHeight;
        const canvas = new Canvas(W, H);
        canvas.position = "absolute";
        canvas.left = 0;
        canvas.top = 0;
        document.canvas.add(canvas);
        /* The pixels of the display : the sizes below are the ones of the drawing buffer */
        const gl = canvas.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });
        if (!gl || !gl.createVertexArray) {
            canvas.removeFromParent();
            return Promise.resolve(false);
        }

        const prog = program(gl, VS, FS), bg = program(gl, BG_VS, BG_FS);
        for (const p of pieces) p.gpu = upload(gl, p.mesh);
        const quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const quadVao = gl.createVertexArray();
        gl.bindVertexArray(quadVao);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);

        /* 4x MSAA, resolved in the canvas */
        let target = null;
        function makeTarget() {
            const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
            if (target && target.w == w && target.h == h) return target;
            if (target) {
                gl.deleteFramebuffer(target.fb);
                gl.deleteRenderbuffer(target.color);
                gl.deleteRenderbuffer(target.depth);
            }
            const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
            const fb = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
            const color = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, color);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
            const depth = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            return (target = { fb, color, depth, w, h });
        }

        /* Where each piece of the mark comes from : around it, behind, turned (golden angle, no randomness) */
        pieces.forEach((p, i) => {
            const a = i * 2.39996, r = 260 + (i * 37) % 140;
            p.from = { x: Math.cos(a) * r, y: Math.sin(a) * r, z: -520 - (i * 53) % 300, spin: (i % 2 ? 1 : -1) * (2.2 + (i % 3) * 0.6) };
            p.axis = i % 3;
            const order = p.letter !== undefined ? 0 : p.finish.layer;
            /* The outline first, the body, the shades, then the white and the eye pop, then the letters */
            p.start = p.letter !== undefined ? 0.75 + p.letter * 0.08 : [0, 0.12, 0.28, 0.55, 0.72][order] + (i % 7) * 0.025;
            p.duration = p.letter !== undefined ? 0.6 : order >= 3 ? 0.5 : 0.8;
        });

        let start = 0, skipAt = Infinity, done = false, frames = 0, last = 0, worst = 0;
        let resolveDone;
        const finished = new Promise((r) => (resolveDone = r));

        const skip = () => {
            const t = (performance.now() - start) / 1000;
            if (start && t < ASSEMBLE + HOLD) skipAt = t;
        };
        canvas.addEventListener("mousedown", skip);
        window.LauncherIntro.active = true;
        window.addEventListener("keydown", skip);

        function frame() {
            if (done) return;
            const now = performance.now();
            if (!start) start = now;
            if (last) worst = Math.max(worst, now - last);
            last = now;
            const t = (now - start) / 1000;
            /* A skip goes straight to the fade */
            const fadeStart = Math.min(ASSEMBLE + HOLD, skipAt);
            const fade = clamp01((t - fadeStart) / FADE);
            const k = Math.min(t, ASSEMBLE + HOLD);

            const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
            const tg = makeTarget();
            gl.bindFramebuffer(gl.FRAMEBUFFER, tg.fb);
            gl.viewport(0, 0, w, h);
            gl.disable(gl.DEPTH_TEST);
            gl.useProgram(bg.p);
            gl.uniform2f(bg.u.uAspect, w / h, 1);
            gl.uniform1f(bg.u.uLight, easeInOut(k / 1.2));
            gl.bindVertexArray(quadVao);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.clear(gl.DEPTH_BUFFER_BIT);

            /* The camera, and the whole turning to face it */
            const fit = Math.min(1, (w / h) / 1.1);
            const camZ = 720 / fit;
            const proj = m4.perspective(0.5, w / h, 10, 4000);
            const view = m4.translate(0, 0, -camZ);
            const viewProj = m4.mul(proj, view);
            const settle = easeOutCubic(k / ASSEMBLE);
            const idle = Math.max(0, t - ASSEMBLE);
            const whole = m4.mul(m4.translate(0, 18, 0), m4.mul(
                m4.rotY(0.85 * (1 - settle) + 0.06 * Math.sin(idle * 2.0)),
                m4.mul(m4.rotX(0.30 * (1 - settle) + 0.06), m4.scale(1))));

            gl.enable(gl.DEPTH_TEST);
            gl.enable(gl.CULL_FACE);
            gl.useProgram(prog.p);
            gl.uniformMatrix4fv(prog.u.uViewProj, false, new Float32Array(viewProj));
            gl.uniform3f(prog.u.uCamera, 0, 0, camZ);
            /* The light that crosses the metal once it is assembled */
            gl.uniform1f(prog.u.uSweep, -2.2 + 4.4 * easeInOut((t - 1.25) / 1.0));

            for (const p of pieces) {
                const e = clamp01((k - p.start) / p.duration);
                if (e <= 0) continue;
                const pos = easeOutCubic(e), sc = p.finish.layer >= 3 || p.letter !== undefined ? easeOutBack(e) : 0.4 + 0.6 * pos;
                const rest = 1 - pos;
                const [cx, cy] = p.center;
                let local;
                if (p.letter !== undefined) {
                    /* The letters rise and turn up from the floor */
                    local = m4.mul(m4.translate(cx, cy + 60 * rest, -40 * rest), m4.mul(m4.rotX(-1.4 * rest), m4.mul(m4.scale(Math.max(sc, 0.001)), m4.translate(-cx, -cy, 0))));
                } else {
                    const rot = p.axis == 0 ? m4.rotX : p.axis == 1 ? m4.rotY : m4.rotZ;
                    local = m4.mul(m4.translate(cx + p.from.x * rest, cy + p.from.y * rest, p.z + p.from.z * rest),
                        m4.mul(rot(p.from.spin * rest), m4.mul(m4.scale(Math.max(sc, 0.001)), m4.translate(-cx, -cy, 0))));
                }
                gl.uniformMatrix4fv(prog.u.uModel, false, new Float32Array(m4.mul(whole, local)));
                gl.uniform3fv(prog.u.uTint, p.finish.tint);
                gl.uniform1f(prog.u.uRough, p.finish.rough);
                gl.uniform1f(prog.u.uMetal, p.finish.metal);
                gl.uniform1f(prog.u.uGlow, 1.5 * (1 - e) * e * 4 * (p.letter !== undefined ? 0.5 : 1));
                gl.bindVertexArray(p.gpu.vao);
                gl.drawElements(gl.TRIANGLES, p.gpu.count, gl.UNSIGNED_INT, 0);
            }
            gl.bindVertexArray(null);
            gl.disable(gl.CULL_FACE);

            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, tg.fb);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
            gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);

            canvas.opacity = 1 - easeInOut(fade);
            frames++;
            if (fade >= 1) {
                finish(t);
                return;
            }
            requestAnimationFrame(frame);
        }

        function finish(t) {
            done = true;
            window.LauncherIntro.active = false;
            window.removeEventListener("keydown", skip);
            for (const p of pieces) {
                gl.deleteVertexArray(p.gpu.vao);
                for (const b of p.gpu.buffers) gl.deleteBuffer(b);
            }
            if (target) {
                gl.deleteFramebuffer(target.fb);
                gl.deleteRenderbuffer(target.color);
                gl.deleteRenderbuffer(target.depth);
            }
            canvas.removeFromParent();
            log(pieces.length, "pieces,", vertices, "vertices, built in", buildMs.toFixed(1), "ms,", frames, "frames in",
                t.toFixed(2), "s (" + (frames / t).toFixed(0) + " fps, worst " + worst.toFixed(1) + " ms)" + (skipAt < Infinity ? ", skipped" : ""));
            resolveDone(true);
        }

        window.addEventListener("resize", () => {
            if (done) return;
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        });

        requestAnimationFrame(frame);
        return finished;
    }

    /* active : the intro is on screen (the keys it gets skip it, nothing else should use them) */
    window.LauncherIntro = { play, active: false };
})();
