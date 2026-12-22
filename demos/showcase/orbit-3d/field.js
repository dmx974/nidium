/*
 * Kessler Watch: what is drawn in 3D.
 *   - The objects: one point each, placed by the vertex shader from its orbital elements and the time (Kepler's
 *     equation by Newton, then the rotation of the orbit plane): the CPU sends nothing per frame, only the
 *     elements that changed (a breakup). 65 536 points at most.
 *   - The Earth as a hologram: dots where the land is (the map of Helios Command), the lights of the cities on
 *     the night side, a graticule and a rim of atmosphere. It turns under the orbits, which don't.
 *   - The guides: the geostationary ring, the limits of the low orbits, the orbit of what is selected, the
 *     shock of a breakup.
 */
"use strict";

const OBJECT_VS = `
// a, e, i, n / node, its rate, perigee, its rate / mean anomaly at the epoch, kind, when it appeared, a random number
attribute vec4 a_orbit, a_drift, a_more;
uniform mat4 u_viewProj;
uniform vec3 u_eye;
uniform vec4 u_show;
uniform float u_t, u_now, u_km, u_height, u_gain, u_low, u_size, u_ratio;
varying vec4 v_col;
varying float v_core;
void main() {
    float a = a_orbit.x, e = a_orbit.y, kind = a_more.y;
    float M = a_more.x + a_orbit.w * u_t, node = a_drift.x + a_drift.y * u_t, w = a_drift.z + a_drift.w * u_t;
    float E = M + e * sin(M);
    for (int it = 0; it < 6; it++) E -= (E - e * sin(E) - M) / (1.0 - e * cos(E));
    vec2 q = a * vec2(cos(E) - e, sqrt(1.0 - e * e) * sin(E));
    float cn = cos(node), sn = sin(node), cw = cos(w), sw = sin(w), ci = cos(a_orbit.z), si = sin(a_orbit.z);
    vec3 P = vec3(cn * cw - sn * sw * ci, sn * cw + cn * sw * ci, sw * si);
    vec3 Q = vec3(-cn * sw - sn * cw * ci, -sn * sw + cn * cw * ci, cw * si);
    vec3 r = q.x * P + q.y * Q;
    // Inertial (x, y, z) is (x, z, -y) in the scene: its y is the axis of the Earth
    vec3 pos = vec3(r.x, r.z, -r.y) * u_km;
    float show = kind < 0.5 ? u_show.x : kind < 1.5 ? u_show.y : kind < 2.5 ? u_show.z : u_show.w;
    gl_Position = a > 0.0 && show > 0.0 ? u_viewProj * vec4(pos, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    float d = distance(pos, u_eye);
    // A fragment is born white hot and cools down in half a minute
    float age = u_now - a_more.z, hot = kind > 2.5 ? exp(-max(age, 0.0) * 0.09) : 0.0;
    vec3 col = kind < 0.5 ? vec3(0.25, 0.85, 1.0) : kind < 1.5 ? vec3(1.0, 0.72, 0.25) : kind < 2.5 ? vec3(0.95, 0.30, 0.34) : vec3(1.0, 0.42, 0.12);
    col = mix(col, vec3(1.0, 0.9, 0.7), hot);
    float base = kind < 0.5 ? 1.0 : kind < 1.5 ? 1.25 : 0.72;
    // Points have a size on the screen, which grows slowly when they come near (a crowd of discs otherwise); far away
    // they would cover each other, so they fade instead of shrinking under 1.6
    float size = base * u_size * pow(u_height / d, 0.6) * (1.0 + hot * 1.5);
    gl_PointSize = clamp(size, 1.6, 22.0) * u_ratio;
    float twinkle = 0.8 + 0.2 * sin(u_now * (1.0 + a_more.w * 3.0) + a_more.w * 40.0);
    float faint = min(1.0, size / 1.6);
    // From far away the low orbits are thousands of points on a few pixels: u_low dims them, not the high ones
    float gain = u_gain * mix(1.0, u_low, 1.0 - smoothstep(9000.0, 16000.0, a));
    v_col = vec4(col * gain * show * twinkle * faint * faint * (kind < 1.5 ? 1.0 : 0.75) * (1.0 + hot * 5.0), 1.0);
    v_core = clamp(size / 5.0, 0.0, 1.0);
}
`;

const OBJECT_FS = `
precision highp float;
varying vec4 v_col;
varying float v_core;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    // Small points are plain discs, big ones get a core and a halo
    float k = mix(1.0 - smoothstep(0.5, 1.0, r2), exp(-r2 * 7.0) * 1.6 + exp(-r2 * 1.6) * 0.25, v_core);
    gl_FragColor = vec4(v_col.rgb * k, 1.0);
}
`;

const GLOBE_VS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
uniform float u_radius;
varying vec3 v_n;
void main() {
    v_n = a_pos;
    gl_Position = u_viewProj * vec4(a_pos * u_radius, 1.0);
}
`;

const GLOBE_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform sampler2D u_map;
uniform vec3 u_eye, u_sun;
uniform float u_turn, u_halo, u_time, u_radius, u_ratio;
varying vec3 v_n;
void main() {
    vec3 n = normalize(v_n), v = normalize(u_eye - n * u_radius);
    float rim = 1.0 - abs(dot(n, v));
    if (u_halo > 0.5) {
        // The shell of air: its far side, seen around the Earth. Bright against the ground, nothing at its own edge
        float day = smoothstep(-0.3, 0.5, dot(n, u_sun));
        gl_FragColor = vec4(mix(vec3(0.02, 0.10, 0.22), vec3(0.10, 0.45, 0.85), day) * pow(clamp((1.0 - rim) / 0.29, 0.0, 1.0), 2.6) * 0.6, 1.0);
        return;
    }
    // The point of the Earth under this pixel: the Earth has turned by u_turn around its axis
    float c = cos(u_turn), s = sin(u_turn);
    vec3 g = vec3(n.x * c - n.z * s, n.y, n.z * c + n.x * s);
    float lon = atan(-g.z, g.x), lat = asin(clamp(g.y, -1.0, 1.0));
    // The longitude jumps on the date line, where the derivatives would pick the smallest mipmap: a second
    // coordinate jumps on the opposite meridian, and the one that is continuous here is used
    float ua = lon / 6.2831853 + 0.5, ub = fract(ua + 0.5) - 0.5;
    vec2 uv = vec2(fwidth(ua) <= fwidth(ub) ? ua : ub, 0.5 - lat / 3.1415927);
    vec4 m = texture2D(u_map, uv);
    float land = smoothstep(0.42, 0.58, m.r), day = smoothstep(-0.12, 0.22, dot(n, u_sun));
    // Dots on a grid of 0.75 degree, bigger on the land; they fade where the grid gets finer than the points of the screen
    vec2 cell = vec2(lon, lat) * 76.4;
    vec2 f = fract(cell) - 0.5;
    float fine = max(fwidth(cell.x), fwidth(cell.y)) * u_ratio;
    float dots = (1.0 - smoothstep(0.16, 0.34, length(f) + (1.0 - land) * 0.5)) * (1.0 - smoothstep(0.35, 0.9, fine));
    float coast = (1.0 - smoothstep(0.0, 0.16, abs(m.r - 0.5))) * 0.8;
    float lines = max(1.0 - smoothstep(0.0, 1.5, abs(fract(lat * 1.9099 + 0.5) - 0.5) / (max(fwidth(lat * 1.9099), 1e-5) * u_ratio)),
        (1.0 - smoothstep(0.0, 1.5, abs(fract(lon * 1.9099 + 0.5) - 0.5) / (max(fwidth(lon * 1.9099), 1e-5) * u_ratio))) * step(fwidth(lon), 0.5));
    vec3 col = vec3(0.004, 0.012, 0.026) + vec3(0.0, 0.02, 0.045) * m.b;
    col += mix(vec3(0.015, 0.07, 0.11), vec3(0.06, 0.34, 0.42), day) * (dots * 0.9 + land * 0.10 + coast * 0.45 * land);
    col += vec3(0.05, 0.30, 0.45) * coast * (1.0 - land) * (0.25 + 0.75 * day);
    col += vec3(0.03, 0.13, 0.22) * lines * 0.55;
    // The night: the cities
    col += vec3(1.0, 0.62, 0.22) * m.g * m.g * (1.0 - day) * 1.6;
    // The edge: air lit by the sun
    col += mix(vec3(0.02, 0.08, 0.2), vec3(0.12, 0.5, 0.9), day) * pow(rim, 4.0) * 0.7;
    gl_FragColor = vec4(col, 1.0);
}
`;

// A ring of light that grows where something broke up: a quad that faces the eye
const SHOCK_VS = `
attribute vec2 a_pos;
uniform mat4 u_viewProj;
uniform vec3 u_center, u_right, u_up;
uniform float u_size;
varying vec2 v_p;
void main() {
    v_p = a_pos;
    gl_Position = u_viewProj * vec4(u_center + (u_right * a_pos.x + u_up * a_pos.y) * u_size, 1.0);
}
`;
const SHOCK_FS = `
precision highp float;
uniform float u_age;
varying vec2 v_p;
void main() {
    float r = length(v_p), front = clamp(u_age * 0.9, 0.0, 1.0);
    float ring = exp(-pow((r - front) * 14.0, 2.0)) * (1.0 - front);
    float core = exp(-r * r * 60.0) * exp(-u_age * 5.0) * 30.0 + exp(-r * r * 9.0) * exp(-u_age * 2.5) * 1.5;
    gl_FragColor = vec4(vec3(1.0, 0.62, 0.3) * ring * 2.2 + vec3(1.0, 0.9, 0.75) * core, 1.0);
}
`;

class Field {
    constructor(gl, catalog) {
        this.gl = gl;
        this.catalog = catalog;
        this.objects = GX.program(gl, OBJECT_VS, OBJECT_FS, "objects");
        this.globe = GX.program(gl, GLOBE_VS, GLOBE_FS, "globe");
        this.shock = GX.program(gl, SHOCK_VS, SHOCK_FS, "shock");
        this.buf = GX.buffer(gl, catalog.gpu, true);
        catalog.dirty = [CAP, 0];
        this.show = [1, 1, 1, 1];
        this.shown = [1, 1, 1, 1];
        this.radius = RE * KM;
        this.turn = 0;
        this.shocks = [];
        // The map: the one of Helios Command, smaller (a hologram doesn't need its detail). With mipmaps, or the coasts
        // flicker from the far stations; anisotropic, or the meridians that gather at the poles blur what is around
        const MW = 1024, MH = 512;
        this.map = GX.texture(gl, MW, MH, GEO.rasterize(MW, MH), { wrapS: gl.REPEAT, mips: true });
        const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        // A sphere
        const s = [], N = 96, M = 48;
        const at = (i, j) => { const a = i / N * Math.PI * 2, b = (j / M - 0.5) * Math.PI; return [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)]; };
        for (let j = 0; j < M; j++) {
            for (let i = 0; i < N; i++) for (const q of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) s.push(...at(i + q[0], j + q[1]));
        }
        this.sphereCount = s.length / 3;
        this.sphere = GX.buffer(gl, new Float32Array(s));
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        // What never moves: the belt, the top of the low orbits, the half way shell of the navigation satellites,
        // the axis of the Earth, ticks every 15 degrees around the belt
        const b = this.guides = new LineBatch(gl), geo = GEO_A * KM, cy = [0.1, 0.6, 0.9];
        b.circle([0, 0, 0], [geo, 0, 0], [0, 0, geo], [...cy, 0.16], 360);
        b.circle([0, 0, 0], [geo * 1.012, 0, 0], [0, 0, geo * 1.012], [1.0, 0.62, 0.15, -0.3], 360, 180);
        b.circle([0, 0, 0], [(RE + 2000) * KM, 0, 0], [0, 0, (RE + 2000) * KM], [...cy, 0.14], 180);
        b.circle([0, 0, 0], [(RE + 20200) * KM, 0, 0], [0, 0, (RE + 20200) * KM], [...cy, 0.05], 240);
        for (let i = 0; i < 24; i++) {
            const a = i / 24 * Math.PI * 2, r0 = geo * 1.012, r1 = geo * (i % 6 ? 1.03 : 1.06);
            b.add([[Math.cos(a) * r0, 0, Math.sin(a) * r0], [Math.cos(a) * r1, 0, Math.sin(a) * r1]], [...cy, 0.4]);
        }
        b.add([[0, -15, 0], [0, -10.2, 0]], [...cy, 0.25]);
        b.add([[0, 10.2, 0], [0, 15, 0]], [...cy, 0.25]);
        b.build();
        this.paths = new LineBatch(gl);
        this.marks = new LineBatch(gl);
    }

    // The orbits to draw: [[index, [r, g, b, a]], ...]. Built again when asked (they precess)
    trace(list) {
        const P = this.paths;
        for (const [i, col] of list) if (this.catalog.alive(i)) P.add(this.catalog.path(i, 720), col, 0, 40);
        P.build();
    }
    burst(pos) { this.shocks.push({ pos, born: -1 }); }

    update(t, dt) {
        const gl = this.gl, C = this.catalog, d = C.dirty;
        this.turn = C.time * EARTH_RATE;
        // The elements that changed since the last frame
        if (d[1] > d[0]) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
            gl.bufferSubData(gl.ARRAY_BUFFER, d[0] * STRIDE * 4, C.gpu.subarray(d[0] * STRIDE, d[1] * STRIDE));
            C.dirty = [CAP, 0];
        }
        for (let k = 0; k < 4; k++) this.shown[k] += (this.show[k] - this.shown[k]) * (1 - Math.exp(-dt * 8));
        for (const s of this.shocks) if (s.born < 0) s.born = t;
        this.shocks = this.shocks.filter((s) => t - s.born < 2.5);
    }

    drawOpaque(f) {
        const gl = this.gl, p = this.globe;
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CW);
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_eye: f.cam.eye, u_sun: SUN_DIR, u_turn: this.turn, u_halo: 0, u_time: f.time, u_radius: this.radius });
        GX.tex(gl, p, "u_map", 0, this.map);
        GX.draw(gl, p, this.sphere, [["a_pos", 3]], gl.TRIANGLES, this.sphereCount);
        gl.frontFace(gl.CCW);
        gl.disable(gl.CULL_FACE);
    }
    // Added over the Earth. gain, size, low: how the points are drawn (the far stations see all the low orbits at once)
    drawGlow(f, gain, size, low) {
        const gl = this.gl, C = this.catalog;
        let p = this.globe;
        // The air: the inside of a bigger sphere, behind the Earth
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.FRONT);
        gl.frontFace(gl.CW);
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_eye: f.cam.eye, u_sun: SUN_DIR, u_halo: 1, u_radius: this.radius * 1.045 });
        GX.draw(gl, p, this.sphere, [["a_pos", 3]], gl.TRIANGLES, this.sphereCount);
        gl.frontFace(gl.CCW);
        gl.disable(gl.CULL_FACE);

        this.guides.draw(f, 2, 1);
        this.paths.draw(f, 2.2, 1.2);
        this.marks.draw(f, 2, 1.4);

        p = this.objects;
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_eye: f.cam.eye, u_show: this.shown, u_t: C.time - C.epoch, u_now: C.clock, u_km: KM,
            u_height: f.res[1], u_gain: gain, u_low: low, u_size: size });
        GX.draw(gl, p, this.buf, [["a_orbit", 4], ["a_drift", 4], ["a_more", 4]], gl.POINTS, C.count);

        p = this.shock;
        gl.useProgram(p.p);
        const fwd = V3.norm(V3.sub(f.cam.target, f.cam.eye)), right = V3.norm(V3.cross(fwd, [0, 1, 0])), up = V3.cross(right, fwd);
        for (const s of this.shocks) {
            GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: s.pos, u_right: right, u_up: up, u_size: 2.2 + V3.dist(s.pos, f.cam.eye) * 0.06, u_age: f.time - s.born });
            GX.draw(gl, p, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        }
    }
}
