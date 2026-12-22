/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The base of the 3D components of the kit (<ui-chart3d>, <ui-globe>): a WebGL 2 canvas (4x MSAA), an orbit camera
    (drag, inertia, wheel), picking by ray, a 2D overlay for the labels and the tooltip, and a render loop that only
    runs while something moves.

    A component extends UI.Surface3D and implements:
        glReady(gl)                      once, when the context exists (create the textures and programs of its own)
        step(dt)                         advances its animations by |dt| seconds, true while it is still moving
        draw(gl, w, h, cam)              draws the scene (cam: { vp, eye, target, w, h }), fills this.overlay.labels
        pick(ray)                        what is under the mouse ({ o: [x, y, z], d: [x, y, z] }): a hit object or null
        cameraTarget() / cameraDistance() the point looked at and the distance for zoom 1
    and calls this.schedule() when it needs a frame. Hits have an `index`, which tells when the hover changes.

    Props: canvasHeight (the height of the component), autoRotate, yaw, pitch, zoom (the camera, read and write),
    wheelZoom (the wheel zooms; off by default, so the wheel still scrolls the page the chart is in).
    Events: hover { index, ... } (index -1 on leave), select { ... } (click without a drag).
    Everything is drawn with the colors of the theme, and nothing runs once the scene is at rest.

    UI.GL3D has the helpers: matrices, rays, UI.GL3D.Batch (vertices), UI.GL3D.rgb(color).
*/
(function() {
    const { ElementStyle } = require("ElementsStyles");

    const G = UI.GL3D = {};

    /* [r, g, b, a] (0..1) of any color of the theme */
    G.rgb = function(color) {
        const c = UI.parseColor(color);
        return [c[0] / 255, c[1] / 255, c[2] / 255, c[3]];
    };
    G.mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

    /* {{{ Matrices (column major, like WebGL) */

    G.mul = function(a, b) {
        const o = new Float32Array(16);
        for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 4; r++) {
                let s = 0;
                for (let k = 0; k < 4; k++) {
                    s += a[k * 4 + r] * b[c * 4 + k];
                }
                o[c * 4 + r] = s;
            }
        }
        return o;
    };

    G.perspective = function(fov, aspect, near, far) {
        const f = 1 / Math.tan(fov / 2), o = new Float32Array(16);
        o[0] = f / aspect;
        o[5] = f;
        o[10] = (far + near) / (near - far);
        o[11] = -1;
        o[14] = 2 * far * near / (near - far);
        return o;
    };

    G.lookAt = function(e, c, up = [0, 1, 0]) {
        let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
        let l = Math.hypot(zx, zy, zz) || 1;
        zx /= l; zy /= l; zz /= l;
        let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
        l = Math.hypot(xx, xy, xz) || 1;
        xx /= l; xy /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
        const o = new Float32Array(16);
        o[0] = xx; o[1] = yx; o[2] = zx;
        o[4] = xy; o[5] = yy; o[6] = zy;
        o[8] = xz; o[9] = yz; o[10] = zz;
        o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
        o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
        o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
        o[15] = 1;
        return o;
    };

    G.invert = function(m) {
        const inv = new Float64Array(16);
        inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
        inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
        inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
        inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
        inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
        inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
        inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
        inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
        inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
        inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
        inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
        inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
        inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
        inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
        inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
        inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
        const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
        const k = det ? 1 / det : 0;
        for (let i = 0; i < 16; i++) {
            inv[i] *= k;
        }
        return inv;
    };

    /* The point of the window (x, y in pixels) projected: [x, y, depth] in pixels, null behind the camera */
    G.project = function(vp, p, w, h) {
        const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
        const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
        const cw = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
        if (cw <= 0) {
            return null;
        }
        return [(x / cw * 0.5 + 0.5) * w, (1 - (y / cw * 0.5 + 0.5)) * h, cw];
    };

    /* The ray of a pixel : { o, d } (d normalized) */
    G.ray = function(inv, x, y, w, h) {
        const nx = x / w * 2 - 1, ny = 1 - y / h * 2;
        const un = (z) => {
            const v = [0, 0, 0, 0];
            for (let r = 0; r < 4; r++) {
                v[r] = inv[r] * nx + inv[4 + r] * ny + inv[8 + r] * z + inv[12 + r];
            }
            return [v[0] / v[3], v[1] / v[3], v[2] / v[3]];
        };
        const a = un(-1), b = un(1);
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(d[0], d[1], d[2]) || 1;
        return { o: a, d: [d[0] / l, d[1] / l, d[2] / l] };
    };

    /* The distance along the ray where it enters the box, Infinity if it doesn't */
    G.rayBox = function(ray, lo, hi) {
        let t0 = 0, t1 = Infinity;
        for (let i = 0; i < 3; i++) {
            const d = ray.d[i];
            if (Math.abs(d) < 1e-9) {
                if (ray.o[i] < lo[i] || ray.o[i] > hi[i]) {
                    return Infinity;
                }
                continue;
            }
            let a = (lo[i] - ray.o[i]) / d, b = (hi[i] - ray.o[i]) / d;
            if (a > b) {
                const s = a; a = b; b = s;
            }
            t0 = Math.max(t0, a);
            t1 = Math.min(t1, b);
            if (t0 > t1) {
                return Infinity;
            }
        }
        return t0;
    };

    /* The distance along the ray to the sphere (Infinity: a miss) */
    G.raySphere = function(ray, c, r) {
        const ox = ray.o[0] - c[0], oy = ray.o[1] - c[1], oz = ray.o[2] - c[2];
        const b = ox * ray.d[0] + oy * ray.d[1] + oz * ray.d[2];
        const q = ox * ox + oy * oy + oz * oz - r * r, disc = b * b - q;
        if (disc < 0) {
            return Infinity;
        }
        const t = -b - Math.sqrt(disc);
        return t >= 0 ? t : (-b + Math.sqrt(disc) >= 0 ? 0 : Infinity);
    };

    /* The distance along the ray to the triangle (Moller-Trumbore), Infinity if it misses */
    G.rayTriangle = function(ray, a, b, c) {
        const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
        const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
        const px = ray.d[1] * e2z - ray.d[2] * e2y, py = ray.d[2] * e2x - ray.d[0] * e2z, pz = ray.d[0] * e2y - ray.d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) {
            return Infinity;
        }
        const k = 1 / det, tx = ray.o[0] - a[0], ty = ray.o[1] - a[1], tz = ray.o[2] - a[2];
        const u = (tx * px + ty * py + tz * pz) * k;
        if (u < 0 || u > 1) {
            return Infinity;
        }
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (ray.d[0] * qx + ray.d[1] * qy + ray.d[2] * qz) * k;
        if (v < 0 || u + v > 1) {
            return Infinity;
        }
        const t = (e2x * qx + e2y * qy + e2z * qz) * k;
        return t >= 0 ? t : Infinity;
    };

    /* }}} */
    /* {{{ Vertices */

    /* Vertices of 10 floats: position, normal (a null normal is not lit, for the points x is the size), color */
    class Batch {
        constructor(capacity = 1 << 14) {
            this.a = new Float32Array(capacity);
            this.n = 0;
        }

        get count() {
            return this.n / 10;
        }

        clear() {
            this.n = 0;
        }

        v(x, y, z, nx, ny, nz, c, a = 1) {
            if (this.n + 10 > this.a.length) {
                const b = new Float32Array(this.a.length * 2);
                b.set(this.a);
                this.a = b;
            }
            const o = this.a, i = this.n;
            o[i] = x; o[i + 1] = y; o[i + 2] = z;
            o[i + 3] = nx; o[i + 4] = ny; o[i + 5] = nz;
            o[i + 6] = c[0]; o[i + 7] = c[1]; o[i + 8] = c[2]; o[i + 9] = a;
            this.n += 10;
        }

        /* A quad p q r s (counterclockwise seen from its normal) */
        quad(p, q, r, s, n, c, a = 1) {
            this.v(p[0], p[1], p[2], n[0], n[1], n[2], c, a);
            this.v(q[0], q[1], q[2], n[0], n[1], n[2], c, a);
            this.v(r[0], r[1], r[2], n[0], n[1], n[2], c, a);
            this.v(p[0], p[1], p[2], n[0], n[1], n[2], c, a);
            this.v(r[0], r[1], r[2], n[0], n[1], n[2], c, a);
            this.v(s[0], s[1], s[2], n[0], n[1], n[2], c, a);
        }

        line(p, q, c, a = 1) {
            this.v(p[0], p[1], p[2], 0, 0, 0, c, a);
            this.v(q[0], q[1], q[2], 0, 0, 0, c, a);
        }
    }
    G.Batch = Batch;

    /* }}} */
    /* {{{ Overlay : the labels and the tooltip, drawn in 2D over the canvas */

    class GL3DOverlay extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.position = "relative";
            this.style.left = 0;
            this.style.top = 0;
            this.pointerEvents = false;
            this.labels = [];
            this.tip = null;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 11 });
            for (const l of this.labels) {
                ctx.fillStyle = UI.alpha(l.color || t.mutedForeground, l.alpha === undefined ? 1 : l.alpha);
                const tw = l.align == "right" ? UI.measureText(l.text, { fontSize: 11 }) : l.align == "center" ? UI.measureText(l.text, { fontSize: 11 }) / 2 : 0;
                ctx.fillText(l.text, Math.round(l.x - tw), Math.round(l.y));
            }
            const tip = this.tip;
            if (tip) {
                const tw = Math.max(UI.measureText(tip.title, { fontSize: 13 }), UI.measureText(tip.sub || "", { fontSize: 11 })) + 24;
                const th = tip.sub ? 46 : 30;
                const x = Math.round(Math.max(6, Math.min(w - tw - 6, tip.x - tw / 2))), y = Math.round(Math.max(6, Math.min(h - th - 6, tip.y - th - 14)));
                ctx.fillStyle = UI.alpha(t.popover, 0.94);
                ctx.fillRect(x, y, tw, th, 10);
                ctx.strokeStyle = t.border;
                ctx.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1, 10);
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.foreground;
                ctx.fillText(tip.title, x + 12, y + (tip.sub ? 16 : th / 2));
                if (tip.sub) {
                    UI.setFont(ctx, { fontSize: 11 });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(tip.sub, x + 12, y + 33);
                }
            }
        }
    }
    UI.define("gl-overlay", GL3DOverlay);

    /* }}} */
    /* {{{ The surface */

    const LIT_VS = `#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec4 a_col;
uniform mat4 u_vp;
out vec3 v_pos;
out vec3 v_nrm;
out vec4 v_col;
void main() {
    v_pos = a_pos;
    v_nrm = a_nrm;
    v_col = a_col;
    gl_Position = u_vp * vec4(a_pos, 1.0);
}`;

    const LIT_FS = `#version 300 es
precision mediump float;
uniform vec3 u_eye;
uniform vec3 u_light;
in vec3 v_pos;
in vec3 v_nrm;
in vec4 v_col;
out vec4 o;
void main() {
    vec3 c = v_col.rgb;
    if (dot(v_nrm, v_nrm) > 0.0001) {
        vec3 n = normalize(v_nrm);
        vec3 v = normalize(u_eye - v_pos);
        if (dot(n, v) < 0.0) {
            n = -n;
        }
        float d = max(dot(n, normalize(u_light)), 0.0);
        float spec = pow(max(dot(reflect(-normalize(u_light), n), v), 0.0), 24.0) * 0.18;
        c = c * (0.34 + 0.8 * d) + vec3(spec);
    }
    o = vec4(c * v_col.a, v_col.a);
}`;

    const POINT_VS = `#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec4 a_col;
uniform mat4 u_vp;
uniform float u_scale;
out vec4 v_col;
void main() {
    v_col = a_col;
    gl_Position = u_vp * vec4(a_pos, 1.0);
    gl_PointSize = max(2.0, a_nrm.x * u_scale / gl_Position.w);
}`;

    const POINT_FS = `#version 300 es
precision mediump float;
in vec4 v_col;
out vec4 o;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) {
        discard;
    }
    float edge = 1.0 - smoothstep(0.86, 1.0, r);
    float z = sqrt(1.0 - r * r);
    float shade = 0.45 + 0.55 * z * (0.7 + 0.3 * (p.y * -0.6 + p.x * -0.3 + 0.5));
    vec3 c = v_col.rgb * shade + vec3(pow(z, 12.0) * 0.18);
    o = vec4(c * v_col.a * edge, v_col.a * edge);
}`;

    G.compile = function(gl, vs, fs) {
        const sh = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                console.error("ui-gl: shader: " + gl.getShaderInfoLog(s));
            }
            return s;
        };
        const p = gl.createProgram();
        gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            console.error("ui-gl: link: " + gl.getProgramInfoLog(p));
        }
        return p;
    };

    const DRAG = 4;

    class Surface3D extends UI.Component {
        static get props() {
            return {
                canvasHeight: { type: Number, default: 360, layout: true },
                autoRotate: { type: Boolean, default: false },
                wheelZoom: { type: Boolean, default: false },
                yaw: { type: Number, default: 0.6 },
                pitch: { type: Number, default: 0.5 },
                zoom: { type: Number, default: 1 }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._cam = { yaw: 0.6, pitch: 0.5, zoom: 1, tyaw: 0.6, tpitch: 0.5, tzoom: 1, vyaw: 0, vpitch: 0 };
            this._raf = false;
            this._last = 0;
            this._drag = null;
            this._hit = null;
            this._batch = new Batch();
            this._frames = 0;
            this._pitchMin = -0.1;
            this._pitchMax = 1.45;
        }

        measure() {
            this.style.height = this.canvasHeight;
        }

        /* Hooks for the components */
        glReady(gl) {}
        step(dt) { return false; }
        draw(gl, w, h, cam) {}
        pick(ray) { return null; }
        hoverChanged(hit) {}
        selected(hit) {}
        /* How fast a drag turns the camera (the globe slows down when it is zoomed in) */
        dragScale() { return 1; }
        clampPitch(p) { return Math.max(this._pitchMin, Math.min(this._pitchMax, p)); }
        cameraTarget() { return [0, 0, 0]; }
        cameraDistance() { return 14; }

        onload() {
            super.onload();
            const c = this._canvas = new Canvas(10, 10);
            c.position = "relative";
            c.left = 0;
            c.top = 0;
            this.add(c);

            /* The pixels of the display : everything below counts in pixels of the drawing buffer */
            const gl = this._gl = c.getContext("webgl2", { antialias: true, pixelRatio: window.devicePixelRatio || 1 });
            if (!gl) {
                console.error("ui-gl: WebGL 2 is not available");
                return;
            }
            this._lit = G.compile(gl, LIT_VS, LIT_FS);
            this._pts = G.compile(gl, POINT_VS, POINT_FS);
            this._loc = {
                vp: gl.getUniformLocation(this._lit, "u_vp"),
                eye: gl.getUniformLocation(this._lit, "u_eye"),
                light: gl.getUniformLocation(this._lit, "u_light"),
                pvp: gl.getUniformLocation(this._pts, "u_vp"),
                scale: gl.getUniformLocation(this._pts, "u_scale")
            };
            this._vbo = gl.createBuffer();
            this.glReady(gl);

            this.overlay = new GL3DOverlay({});
            this.add(this.overlay);

            c.on("mousemove", (e) => this.onMove(e));
            c.on("mouseleave", () => this.setHit(null, 0, 0));
            c.on("mousedown", (e) => this.onDown(e));
            c.on("mouseup", (e) => this.onUp(e));
            window.on("mouseup", () => {
                if (this._drag) {
                    this._drag = null;
                }
            });
            c.scrollableY = this.wheelZoom;
            c.touchAction = "none";
            c.on("scroll", (e) => {
                c.scrollTop = 0;
                const cam = this._cam;
                cam.tzoom = Math.max(0.4, Math.min(3, cam.tzoom * Math.exp(-(e.relY || 0) * 0.0015)));
                this.zoom = cam.tzoom;
                this.schedule();
            });
            window.on("resize", () => this.schedule());
            [0, 120, 500].forEach((ms) => setTimeout(() => this.schedule(), ms));
            this.syncCamera(true);
            this.schedule();
        }

        propChanged(name, value) {
            if (name == "yaw" || name == "pitch" || name == "zoom") {
                this.syncCamera(false);
            } else if (name == "autoRotate") {
                this.schedule();
            } else if (name == "wheelZoom" && this._canvas) {
                /* The wheel scrolls the page unless it is asked to zoom */
                this._canvas.scrollableY = value;
            }
        }

        /* The camera follows the props (this.yaw = ...) */
        syncCamera(now) {
            const c = this._cam;
            c.tyaw = this.yaw;
            c.tpitch = this.clampPitch(this.pitch);
            c.tzoom = this.zoom > 0 ? this.zoom : 1;
            if (now) {
                c.yaw = c.tyaw; c.pitch = c.tpitch; c.zoom = c.tzoom;
            }
            this.schedule();
        }

        resetView() {
            this._cam.vyaw = this._cam.vpitch = 0;
            this.yaw = 0.6;
            this.pitch = 0.5;
            this.zoom = 1;
        }

        /* {{{ Mouse */

        onDown(e) {
            this._drag = { x: e.layerX, y: e.layerY, yaw: this._cam.tyaw, pitch: this._cam.tpitch, moved: false, lx: e.layerX, ly: e.layerY, t: performance.now() };
            this._cam.vyaw = this._cam.vpitch = 0;
            this.setHit(null, 0, 0);
        }

        onUp(e) {
            const d = this._drag;
            this._drag = null;
            if (!d) {
                return;
            }
            if (!d.moved) {
                const hit = this.pick(this.rayAt(e.layerX, e.layerY));
                if (hit) {
                    this.emit("select", hit);
                    this.selected(hit);
                }
            } else {
                this.schedule();
            }
        }

        onMove(e) {
            const d = this._drag;
            if (d) {
                if (Math.hypot(e.layerX - d.x, e.layerY - d.y) > DRAG) {
                    d.moved = true;
                }
                if (d.moved) {
                    const c = this._cam, dx = e.layerX - d.lx, dy = e.layerY - d.ly;
                    d.lx = e.layerX; d.ly = e.layerY;
                    d.lastMove = performance.now();
                    const k = this.dragScale();
                    c.tyaw -= dx * 0.009 * k;
                    c.tpitch = this.clampPitch((c.tpitch + dy * 0.007));
                    c.vyaw = -dx * 0.009 * 60 * k;
                    c.vpitch = dy * 0.007 * 60 * k;
                    this.schedule();
                }
                return;
            }
            const hit = this.pick(this.rayAt(e.layerX, e.layerY));
            this.setHit(hit, e.layerX, e.layerY);
        }

        rayAt(x, y) {
            const cam = this._camState;
            return cam ? G.ray(cam.inv, x, y, cam.w, cam.h) : { o: [0, 0, 0], d: [0, 0, -1] };
        }

        setHit(hit, x, y) {
            const ov = this.overlay;
            const same = (hit ? hit.index : -1) === (this._hit ? this._hit.index : -1);
            this._hit = hit;
            if (!same) {
                this.hoverChanged(hit);
                this.emit("hover", hit || { index: -1 });
                this.schedule();
            }
            if (ov) {
                if (hit && hit.title) {
                    ov.tip = { title: hit.title, sub: hit.sub, x: hit.sx !== undefined ? hit.sx : x, y: hit.sy !== undefined ? hit.sy : y };
                    ov.requestPaint();
                } else if (ov.tip) {
                    ov.tip = null;
                    ov.requestPaint();
                }
            }
        }

        /* }}} */
        /* {{{ Loop : renders on demand */

        schedule() {
            if (this._raf || !this._gl) {
                return;
            }
            this._raf = true;
            requestAnimationFrame(() => this.tick());
        }

        tick() {
            this._raf = false;
            const c = this._canvas, d = this.getDimensions();
            if (d && d.width > 20 && d.height > 20 && (c.width !== Math.round(d.width) || c.height !== Math.round(d.height))) {
                c.width = Math.round(d.width);
                c.height = Math.round(d.height);
                const ov = this.overlay;
                ov.style.width = c.width;
                ov.style.height = c.height;
            }
            const t = performance.now();
            const dt = this._last && t - this._last < 100 ? (t - this._last) / 1000 : 1 / 60;
            this._last = t;

            let moving = this.step(dt);
            moving = this.stepCamera(dt) || moving;
            this.render();
            this._frames++;
            if (moving) {
                this.schedule();
            } else {
                this._last = 0;
                /* The props follow what the user did with the mouse */
                const c = this._cam;
                for (const key of ["yaw", "pitch", "zoom"]) {
                    if (this._uiValues[key].peek() !== c["t" + key]) {
                        this._uiValues[key].value = c["t" + key];
                    }
                }
            }
        }

        stepCamera(dt) {
            const c = this._cam;
            let moving = false;
            if (this.autoRotate && !this._drag) {
                c.tyaw += dt * 0.35;
                moving = true;
            }
            if (!this._drag && (Math.abs(c.vyaw) > 0.02 || Math.abs(c.vpitch) > 0.02)) {
                c.tyaw += c.vyaw * dt;
                c.tpitch = this.clampPitch((c.tpitch + c.vpitch * dt));
                const k = Math.exp(-dt * 3.2);
                c.vyaw *= k; c.vpitch *= k;
                moving = true;
            } else if (!this._drag) {
                c.vyaw = c.vpitch = 0;
            }
            const k = 1 - Math.exp(-dt * 14);
            for (const key of ["yaw", "pitch", "zoom"]) {
                const diff = c["t" + key] - c[key];
                if (Math.abs(diff) > (key == "zoom" ? 0.0005 : 0.0008)) {
                    c[key] += diff * k;
                    moving = true;
                } else {
                    c[key] = c["t" + key];
                }
            }
            return moving;
        }

        render() {
            const gl = this._gl, c = this._canvas, w = c.width, h = c.height;
            if (!gl || !(w > 20 && h > 20)) {
                return;
            }
            const cam = this._cam, target = this.cameraTarget(), dist = this.cameraDistance() / cam.zoom;
            const eye = [target[0] + Math.sin(cam.yaw) * Math.cos(cam.pitch) * dist,
                         target[1] + Math.sin(cam.pitch) * dist,
                         target[2] + Math.cos(cam.yaw) * Math.cos(cam.pitch) * dist];
            const vp = G.mul(G.perspective(0.62, w / h, Math.max(0.05, dist * 0.04), dist * 8), G.lookAt(eye, target));
            const state = this._camState = { vp, inv: G.invert(vp), eye, target, w, h, dist };

            gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            this.overlay.labels = [];
            this.draw(gl, w, h, state);
            this.overlay.requestPaint();
        }

        /* A batch sent to the card: lines, triangles or points (the size is the x of the normal) */
        flush(batch, mode, state) {
            const gl = this._gl;
            if (!batch.n) {
                return;
            }
            const points = mode === gl.POINTS;
            gl.useProgram(points ? this._pts : this._lit);
            if (points) {
                gl.uniformMatrix4fv(this._loc.pvp, false, state.vp);
                gl.uniform1f(this._loc.scale, gl.drawingBufferHeight * 0.5 / Math.tan(0.31));
            } else {
                gl.uniformMatrix4fv(this._loc.vp, false, state.vp);
                gl.uniform3f(this._loc.eye, state.eye[0], state.eye[1], state.eye[2]);
                gl.uniform3f(this._loc.light, 0.45, 0.85, 0.35);
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
            gl.bufferData(gl.ARRAY_BUFFER, batch.a.subarray(0, batch.n), gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
            gl.enableVertexAttribArray(2);
            gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
            gl.drawArrays(mode, 0, batch.count);
            batch.clear();
        }

        /* }}} */
    }
    ElementStyle.Inherit(Surface3D);
    UI.Surface3D = Surface3D;
})();
