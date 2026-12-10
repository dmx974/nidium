/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-globe points='[{"lat": 48.85, "lon": 2.35, "label": "Paris"}]' arcs='[{"from": {"lat": 48.85, "lon": 2.35}, "to": {"lat": 40.7, "lon": -74}}]'>

    The Earth on a WebGL 2 canvas (4x MSAA): the land comes from a signed distance texture (Natural Earth, see
    resources/earth-land.png), so its coasts stay sharp at any zoom, with a thin coastline, a glow over the sea, a
    graticule, the atmosphere and the sun (the night side follows the time of the day), in the colors of the theme.

    points      : [{ lat, lon, value?, color?, label? }] markers (the size follows `value`)
    arcs        : [{ from: { lat, lon }, to: { lat, lon }, color? }] great circles, lifted above the surface
    rotation    : { lat, lon } the point of the Earth facing the camera (default { lat: 20, lon: 10 })
    lit         : the day and the night (default true), flat when false
    pulse       : a spark runs along each arc (default false: it renders all the time)
    markerSize  : a factor for the markers (default 1)
    autoRotate, zoom, canvasHeight : see UI.Surface3D

    Drag to turn it (with inertia), the wheel zooms (wheelZoom), hovering a marker lifts it and shows its label, a click on
    the Earth gives where it is (select). Nothing renders once it stopped (unless pulse or autoRotate).

    Events : hover { index, point } (index -1 when the mouse leaves a marker),
             select { lat, lon, index, point } on a click (index: the marker under the mouse, or -1; the plain
             click event of the canvas is still there, without the position on the Earth)
    Methods : flyTo(lat, lon, ms), highlight(index) (lifts a marker), getView() -> { lat, lon, zoom }, resetView()
*/
(function() {
    const G = UI.GL3D;
    const RAD = Math.PI / 180;
    const LAND_URL = "embed://resources/earth-land.png";

    const VS = `#version 300 es
layout(location = 0) in vec3 a_pos;
uniform mat4 u_vp;
uniform float u_r;
out vec3 v_n;
void main() {
    v_n = a_pos;
    gl_Position = u_vp * vec4(a_pos * u_r, 1.0);
}`;

    const FS = `#version 300 es
precision highp float;
uniform sampler2D u_land;
uniform vec3 u_eye;
uniform vec3 u_sun;
uniform vec3 u_ocean;
uniform vec3 u_ground;
uniform vec3 u_accent;
uniform float u_lit;
in vec3 v_n;
out vec4 o;
const float PI = 3.14159265;
void main() {
    vec3 n = normalize(v_n);
    vec3 v = normalize(u_eye - n);
    float lon = atan(n.x, n.z);
    float lat = asin(clamp(n.y, -1.0, 1.0));
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    dx.x -= floor(dx.x + 0.5);
    dy.x -= floor(dy.x + 0.5);

    /* The signed distance to the coast: 0.5 on it, more on the land */
    float sd = textureGrad(u_land, uv, dx, dy).r;
    float aa = max(length(vec2(dFdx(sd), dFdy(sd))), 1e-5);
    float dpx = (sd - 0.5) / aa;
    float land = smoothstep(-0.8, 0.8, dpx);
    float coast = 1.0 - smoothstep(0.35, 1.5, abs(dpx));
    float glow = (1.0 - land) * exp(-max(0.5 - sd, 0.0) * 26.0);

    /* The graticule, every 30 degrees */
    float lonDeg = lon * 57.29578, latDeg = lat * 57.29578;
    float dl = abs(fract(lonDeg / 30.0 + 0.5) - 0.5) * 30.0;
    float dt = abs(fract(latDeg / 30.0 + 0.5) - 0.5) * 30.0;
    float fl = (abs(dx.x) + abs(dy.x)) * 360.0 + 1e-4, ft = (abs(dx.y) + abs(dy.y)) * 180.0 + 1e-4;
    float grid = max((1.0 - smoothstep(0.0, fl, dl)) * (1.0 - smoothstep(1.2, 1.5, abs(lat))),
                     1.0 - smoothstep(0.0, ft, dt));

    float ndl = dot(n, normalize(u_sun));
    float day = mix(1.0, smoothstep(-0.18, 0.3, ndl), u_lit);
    float shade = mix(0.3, 1.0, day);
    vec3 base = mix(u_ocean, u_ground, land);
    vec3 col = base * shade;
    col += u_accent * (glow * 0.55 + coast * 0.85 + grid * 0.07) * mix(0.6, 1.0, day);

    float ndv = max(dot(n, v), 0.0);
    vec3 h = normalize(normalize(u_sun) + v);
    col += vec3(pow(max(dot(n, h), 0.0), 90.0) * 0.14) * (1.0 - land) * day * u_lit;
    col += u_accent * pow(1.0 - ndv, 3.0) * mix(0.35, 0.9, day) * 0.7;
    o = vec4(col, 1.0);
}`;

    const HALO_FS = `#version 300 es
precision highp float;
uniform vec3 u_eye;
uniform vec3 u_sun;
uniform vec3 u_accent;
uniform float u_lit;
uniform float u_r;
in vec3 v_n;
out vec4 o;
void main() {
    vec3 p = normalize(v_n) * u_r;
    vec3 d = normalize(p - u_eye);
    /* The distance from the center of the Earth to this ray: only outside of the Earth is there a halo */
    float dist = length(cross(d, -u_eye));
    if (dist < 1.0) {
        discard;
    }
    vec3 closest = u_eye + d * dot(-u_eye, d);
    float day = mix(1.0, smoothstep(-0.5, 0.4, dot(normalize(closest), normalize(u_sun))), u_lit);
    float a = exp(-(dist - 1.0) * 24.0) * mix(0.12, 0.5, day);
    o = vec4(u_accent * a, a);
}`;

    /* The land texture is decoded once and uploaded in the context of each globe */
    let s_Image = null;
    const s_Waiting = [];
    function withLand(callback) {
        if (s_Image && s_Image.complete !== false && s_Image.loaded) {
            callback(s_Image);
            return;
        }
        s_Waiting.push(callback);
        if (!s_Image) {
            s_Image = new Image();
            s_Image.onload = () => {
                s_Image.loaded = true;
                for (const cb of s_Waiting.splice(0)) {
                    cb(s_Image);
                }
            };
            s_Image.onerror = (e) => console.error("ui-globe: " + LAND_URL + " : " + e);
            s_Image.src = LAND_URL;
        }
    }

    function sphereMesh(gl) {
        const LON = 96, LAT = 64, pos = new Float32Array((LON + 1) * (LAT + 1) * 3), idx = new Uint16Array(LON * LAT * 6);
        let n = 0;
        for (let j = 0; j <= LAT; j++) {
            const lat = (0.5 - j / LAT) * Math.PI;
            for (let i = 0; i <= LON; i++) {
                const lon = (i / LON - 0.5) * 2 * Math.PI;
                pos[n++] = Math.cos(lat) * Math.sin(lon);
                pos[n++] = Math.sin(lat);
                pos[n++] = Math.cos(lat) * Math.cos(lon);
            }
        }
        n = 0;
        for (let j = 0; j < LAT; j++) {
            for (let i = 0; i < LON; i++) {
                const a = j * (LON + 1) + i, b = a + LON + 1;
                idx[n++] = a; idx[n++] = a + 1; idx[n++] = b;
                idx[n++] = a + 1; idx[n++] = b + 1; idx[n++] = b;
            }
        }
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
        const ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        return { vao, count: idx.length };
    }

    const unit = (lat, lon) => [Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

    /* The direction of the sun: above the point of the Earth where it is noon now (UTC) */
    function sunDirection() {
        const d = new Date();
        const hours = d.getUTCHours() + d.getUTCMinutes() / 60;
        const day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
        const decl = 23.44 * Math.sin(2 * Math.PI * (day - 80) / 365);
        return unit(decl, -(hours - 12) * 15);
    }

    class Globe extends UI.Surface3D {
        static get props() {
            return {
                points: { type: Array, default: [] },
                arcs: { type: Array, default: [] },
                rotation: { type: Object, default: { lat: 20, lon: 10 } },
                lit: { type: Boolean, default: true },
                pulse: { type: Boolean, default: false },
                markerSize: { type: Number, default: 1 }
            };
        }

        constructor(attributes) {
            super(attributes);
            this._pitchMin = -1.5;
            this._pitchMax = 1.5;
            this._hl = [];
            this._fly = null;
            this._markers = [];
            this._time = 0;
            this._ext = -1;
            this.yaw = 10 * RAD;
            this.pitch = 20 * RAD;
        }

        propChanged(name, value, old, initial) {
            super.propChanged(name, value, old, initial);
            if (name == "rotation" && value) {
                this.yaw = (+value.lon || 0) * RAD;
                this.pitch = (+value.lat || 0) * RAD;
            } else if (name == "points") {
                this._hl = value.map(() => 0);
            }
            if (name != "yaw" && name != "pitch" && name != "zoom") {
                this.schedule();
            }
        }

        cameraDistance() { return 3.95; }
        dragScale() { return 1 / Math.max(1, this._cam.zoom * 0.9); }

        glReady(gl) {
            this._globe = G.compile(gl, VS, FS);
            this._halo = G.compile(gl, VS, HALO_FS);
            this._mesh = sphereMesh(gl);
            const names = ["u_vp", "u_r", "u_eye", "u_sun", "u_ocean", "u_ground", "u_accent", "u_lit", "u_land"];
            this._gu = {};
            this._hu = {};
            for (const n of names) {
                this._gu[n] = gl.getUniformLocation(this._globe, n);
                this._hu[n] = gl.getUniformLocation(this._halo, n);
            }
            const tex = this._land = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            withLand((img) => {
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                gl.generateMipmap(gl.TEXTURE_2D);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                this._landLoaded = true;
                this.schedule();
            });
        }

        /* Turns the Earth to (lat, lon) in |ms| */
        flyTo(lat, lon, ms = 900) {
            const c = this._cam;
            let dy = lon * RAD - c.yaw;
            dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
            this._fly = { t0: null, ms, yaw0: c.yaw, dyaw: dy, pitch0: c.pitch, pitch1: this.clampPitch(lat * RAD) };
            c.vyaw = c.vpitch = 0;
            this.schedule();
        }

        /* Lifts a marker from outside (the row of a table under the mouse) : -1 for none */
        highlight(index) {
            this._ext = index;
            this.schedule();
        }

        getView() {
            const c = this._cam;
            let lon = c.tyaw / RAD;
            lon = ((lon + 180) % 360 + 360) % 360 - 180;
            return { lat: c.tpitch / RAD, lon, zoom: c.tzoom };
        }

        step(dt) {
            let moving = false;
            const f = this._fly, c = this._cam;
            if (f) {
                const t = performance.now();
                if (f.t0 === null) {
                    f.t0 = t;
                }
                const p = Math.min(1, (t - f.t0) / f.ms), e = UI.ease.inOut(p);
                c.tyaw = c.yaw = f.yaw0 + f.dyaw * e;
                c.tpitch = c.pitch = f.pitch0 + (f.pitch1 - f.pitch0) * e;
                if (p >= 1) {
                    this._fly = null;
                } else {
                    moving = true;
                }
            }
            const hl = this._hl, want = this._hit && this._hit.index >= 0 ? this._hit.index : this._ext, k = 1 - Math.exp(-dt * 16);
            for (let i = 0; i < hl.length; i++) {
                const d = (i === want ? 1 : 0) - hl[i];
                if (Math.abs(d) > 0.01) {
                    hl[i] += d * k;
                    moving = true;
                } else {
                    hl[i] = i === want ? 1 : 0;
                }
            }
            if (this.pulse && this.arcs.length) {
                this._time += dt;
                moving = true;
            }
            return moving;
        }

        /* {{{ Drawing */

        draw(gl, w, h, cam) {
            const t = UI.theme;
            const bg = G.rgb(t.background), card = G.rgb(t.card), fg = G.rgb(t.foreground), prim = G.rgb(t.primary);
            const ocean = G.mixRgb(card, prim, 0.2).map((v) => v * 0.55);
            const ground = G.mixRgb(bg, fg, 0.2);
            const accent = G.mixRgb(prim, [1, 1, 1], 0.25);
            const sun = sunDirection();

            /* The halo of the atmosphere, then the Earth */
            gl.depthMask(false);
            gl.useProgram(this._halo);
            gl.bindVertexArray(this._mesh.vao);
            const hu = this._hu;
            gl.uniformMatrix4fv(hu.u_vp, false, cam.vp);
            gl.uniform1f(hu.u_r, 1.35);
            gl.uniform3f(hu.u_eye, cam.eye[0], cam.eye[1], cam.eye[2]);
            gl.uniform3f(hu.u_sun, sun[0], sun[1], sun[2]);
            gl.uniform3f(hu.u_accent, accent[0], accent[1], accent[2]);
            gl.uniform1f(hu.u_lit, this.lit ? 1 : 0);
            gl.drawElements(gl.TRIANGLES, this._mesh.count, gl.UNSIGNED_SHORT, 0);
            gl.depthMask(true);

            gl.useProgram(this._globe);
            const gu = this._gu;
            gl.uniformMatrix4fv(gu.u_vp, false, cam.vp);
            gl.uniform1f(gu.u_r, 1);
            gl.uniform3f(gu.u_eye, cam.eye[0], cam.eye[1], cam.eye[2]);
            gl.uniform3f(gu.u_sun, sun[0], sun[1], sun[2]);
            gl.uniform3f(gu.u_ocean, ocean[0], ocean[1], ocean[2]);
            gl.uniform3f(gu.u_ground, ground[0], ground[1], ground[2]);
            gl.uniform3f(gu.u_accent, accent[0], accent[1], accent[2]);
            gl.uniform1f(gu.u_lit, this.lit ? 1 : 0);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, this._land);
            gl.uniform1i(gu.u_land, 0);
            gl.drawElements(gl.TRIANGLES, this._mesh.count, gl.UNSIGNED_SHORT, 0);
            gl.bindVertexArray(null);

            this.drawArcs(gl, cam, accent);
            this.drawMarkers(gl, cam, accent);
        }

        drawArcs(gl, cam, accent) {
            const arcs = this.arcs || [], b = this._batch;
            if (!arcs.length) {
                return;
            }
            const eye = cam.eye, width = 0.0036 * Math.max(0.15, cam.dist / 3.95);
            const N = 56;
            arcs.forEach((arc, ai) => {
                if (!arc || !arc.from || !arc.to) {
                    return;
                }
                const a = unit(arc.from.lat, arc.from.lon), c = unit(arc.to.lat, arc.to.lon);
                const ang = Math.acos(Math.max(-1, Math.min(1, dot(a, c))));
                if (ang < 1e-3) {
                    return;
                }
                const col = arc.color ? G.rgb(arc.color) : accent, lift = 0.05 + ang * 0.2;
                const sinA = Math.sin(ang);
                const pts = [];
                for (let i = 0; i <= N; i++) {
                    const u = i / N, k0 = Math.sin((1 - u) * ang) / sinA, k1 = Math.sin(u * ang) / sinA;
                    const p = [a[0] * k0 + c[0] * k1, a[1] * k0 + c[1] * k1, a[2] * k0 + c[2] * k1];
                    const r = 1.004 + lift * Math.sin(u * Math.PI);
                    pts.push([p[0] * r, p[1] * r, p[2] * r]);
                }
                const side = (i) => {
                    const p = pts[i], q = pts[Math.min(N, i + 1)], o = pts[Math.max(0, i - 1)];
                    const tg = norm([q[0] - o[0], q[1] - o[1], q[2] - o[2]]), v = norm([eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]);
                    const s = norm([tg[1] * v[2] - tg[2] * v[1], tg[2] * v[0] - tg[0] * v[2], tg[0] * v[1] - tg[1] * v[0]]);
                    return [s[0] * width, s[1] * width, s[2] * width];
                };
                const alpha = (i) => 0.1 + 0.85 * (i / N);
                for (let i = 0; i < N; i++) {
                    const s0 = side(i), s1 = side(i + 1), p = pts[i], q = pts[i + 1];
                    const a0 = alpha(i), a1 = alpha(i + 1);
                    const P0 = [p[0] - s0[0], p[1] - s0[1], p[2] - s0[2]], P1 = [p[0] + s0[0], p[1] + s0[1], p[2] + s0[2]];
                    const Q0 = [q[0] - s1[0], q[1] - s1[1], q[2] - s1[2]], Q1 = [q[0] + s1[0], q[1] + s1[1], q[2] + s1[2]];
                    b.v(P0[0], P0[1], P0[2], 0, 0, 0, col, a0); b.v(P1[0], P1[1], P1[2], 0, 0, 0, col, a0); b.v(Q0[0], Q0[1], Q0[2], 0, 0, 0, col, a1);
                    b.v(P1[0], P1[1], P1[2], 0, 0, 0, col, a0); b.v(Q1[0], Q1[1], Q1[2], 0, 0, 0, col, a1); b.v(Q0[0], Q0[1], Q0[2], 0, 0, 0, col, a1);
                }
                if (this.pulse) {
                    const u = ((this._time * 0.35 + ai * 0.17) % 1), i = Math.min(N, Math.round(u * N));
                    this._spark = this._spark || [];
                    this._spark.push({ p: pts[i], col });
                }
            });
            this.flush(b, gl.TRIANGLES, cam);
            if (this._spark && this._spark.length) {
                for (const s of this._spark) {
                    b.v(s.p[0], s.p[1], s.p[2], 0.05, 0, 0, G.mixRgb(s.col, [1, 1, 1], 0.5), 1);
                }
                this._spark = [];
                this.flush(b, gl.POINTS, cam);
            }
        }

        markerSizeOf(p, max) {
            const v = p.value > 0 && max > 0 ? Math.sqrt(p.value / max) : 0.5;
            return (0.04 + 0.04 * v) * (this.markerSize || 1) * Math.min(1, 1.5 / this._cam.zoom);
        }

        drawMarkers(gl, cam, accent) {
            const pts = this.points || [], b = this._batch, hl = this._hl;
            if (!pts.length) {
                this._markers = [];
                return;
            }
            const max = pts.reduce((m, p) => Math.max(m, +p.value || 0), 0);
            this._markers = pts.map((p, i) => {
                const u = unit(+p.lat || 0, +p.lon || 0), size = this.markerSizeOf(p, max);
                return { u, size };
            });
            const white = [1, 1, 1];
            pts.forEach((p, i) => {
                const m = this._markers[i], col = p.color ? G.rgb(p.color) : accent, lift = hl[i] || 0;
                const r = 1.006 + lift * 0.01;
                /* A soft ring under it, then the marker */
                b.v(m.u[0] * r, m.u[1] * r, m.u[2] * r, m.size * 2.3 * (1 + lift * 0.4), 0, 0, col, 0.22 + lift * 0.2);
                b.v(m.u[0] * (r + 0.001), m.u[1] * (r + 0.001), m.u[2] * (r + 0.001), m.size * (1 + lift * 0.5), 0, 0, G.mixRgb(col, white, 0.35 + lift * 0.4), 1);
            });
            gl.depthMask(false);
            this.flush(b, gl.POINTS, cam);
            gl.depthMask(true);
        }

        /* }}} */
        /* {{{ Picking */

        pick(ray) {
            const cam = this._camState;
            if (!cam) {
                return null;
            }
            const ts = G.raySphere(ray, [0, 0, 0], 1);
            let best = Infinity, hit = null;
            this._markers.forEach((m, i) => {
                const t = G.raySphere(ray, [m.u[0] * 1.006, m.u[1] * 1.006, m.u[2] * 1.006], m.size * 1.6);
                if (t < best && t <= ts + 0.05) {
                    best = t;
                    hit = { index: i };
                }
            });
            if (hit) {
                const p = this.points[hit.index], m = this._markers[hit.index];
                hit.point = p;
                hit.lat = +p.lat || 0;
                hit.lon = +p.lon || 0;
                hit.title = p.label !== undefined ? String(p.label) : hit.lat.toFixed(1) + ", " + hit.lon.toFixed(1);
                hit.sub = p.value !== undefined ? String(p.value) : (p.label !== undefined ? hit.lat.toFixed(2) + ", " + hit.lon.toFixed(2) : undefined);
                const s = G.project(cam.vp, [m.u[0], m.u[1], m.u[2]], cam.w, cam.h);
                if (s) { hit.sx = s[0]; hit.sy = s[1]; }
                return hit;
            }
            if (ts < Infinity) {
                const x = ray.o[0] + ray.d[0] * ts, y = ray.o[1] + ray.d[1] * ts, z = ray.o[2] + ray.d[2] * ts;
                return { index: -1, lat: Math.asin(Math.max(-1, Math.min(1, y))) / RAD, lon: Math.atan2(x, z) / RAD };
            }
            return null;
        }

        /* }}} */
    }
    UI.define("globe", Globe);
})();
