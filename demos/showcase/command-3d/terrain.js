/*
 * Helios Command, station 2: the tactical table. A region as a model floating in space:
 *   - the relief: a height field (generated at startup, kept in a float texture) displaced in the vertex shader,
 *     shaded with contour lines and a grid, cut by a skirt on its four sides
 *   - line of sight and fog of war on the GPU: a pass marches from each unit to each texel of the fog texture over
 *     the height field (R: what is seen now, G: what was seen, fading slowly). The relief casts real shadows
 *     in what a unit sees, and the terrain is drawn from that texture: seen, remembered or unknown
 *   - units that move (rovers with a cone, drones that see all around, a radar that turns), their cones as
 *     volumes of light, their trails, and hostile contacts that only show while a unit sees them
 *   - data columns: hexagonal prisms of glass whose height is a live value
 */
"use strict";

const TERRAIN_GLSL = `
uniform sampler2D u_height;
uniform vec3 u_center;
uniform float u_size, u_hscale, u_water;
float ground(vec2 uv) { return max(texture2D(u_height, uv).r, u_water); }
vec3 place(vec2 uv, float h) { return u_center + vec3((uv.x - 0.5) * u_size, h * u_hscale, (uv.y - 0.5) * u_size); }
`;

const TERRAIN_VS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
varying vec2 v_uv;
varying vec3 v_world;
varying float v_skirt;
` + TERRAIN_GLSL + `
void main() {
    v_uv = a_pos.xy;
    v_skirt = a_pos.z;
    v_world = place(a_pos.xy, mix(ground(a_pos.xy), -0.26, a_pos.z));
    gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

const TERRAIN_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform sampler2D u_fog;
uniform float u_time, u_ratio;
uniform vec3 u_eye;
varying vec2 v_uv;
varying vec3 v_world;
varying float v_skirt;
` + TERRAIN_GLSL + NOISE_GLSL + `
float lineOf(float c, float w) { return 1.0 - smoothstep(0.0, w, abs(fract(c - 0.5) - 0.5) / (fwidth(c) * u_ratio)); }
void main() {
    vec3 cyan = vec3(0.10, 0.78, 1.0);
    if (v_skirt > 0.002) {
        // The cut of the model: strata, and a bright edge where the ground starts
        float y = (v_world.y - u_center.y) / u_hscale;
        float strata = lineOf(y * 14.0, 1.2);
        float top = exp(-v_skirt * 60.0);
        vec3 col = vec3(0.004, 0.014, 0.02) + cyan * (strata * 0.035 + top * 0.9) * (0.4 + 0.6 * smoothstep(-0.26, 0.3, y));
        gl_FragColor = vec4(col, 1.0);
        return;
    }
    float e = 1.0 / 256.0;
    float h = texture2D(u_height, v_uv).r;
    float hx = texture2D(u_height, v_uv + vec2(e, 0.0)).r - texture2D(u_height, v_uv - vec2(e, 0.0)).r;
    float hz = texture2D(u_height, v_uv + vec2(0.0, e)).r - texture2D(u_height, v_uv - vec2(0.0, e)).r;
    float slope = u_hscale / (2.0 * e * u_size);
    vec3 n = normalize(vec3(-hx * slope, 1.0, -hz * slope));
    float wet = 1.0 - smoothstep(-0.004, 0.004, h - u_water);
    vec3 v = normalize(u_eye - v_world);

    // Low ground is teal, the heights are rock, then the bare ridges
    vec3 base = mix(vec3(0.008, 0.055, 0.06), vec3(0.03, 0.14, 0.12), smoothstep(u_water, 0.5, h));
    base = mix(base, vec3(0.20, 0.15, 0.08), smoothstep(0.5, 0.78, h));
    base = mix(base, vec3(0.5, 0.46, 0.4), smoothstep(0.8, 0.98, h));
    // A low sun: what is behind a ridge is in its shadow. The ray to the sun is followed over the height field,
    // and the shadow is softer the further its ridge is
    vec3 sun = normalize(vec3(0.74, 0.34, 0.40));
    vec2 along = normalize(sun.xz) * (1.7 * e);
    float rise = sun.y / length(sun.xz) * 1.7 * e * u_size / u_hscale, hg = max(h, u_water), shadow = 1.0;
    for (int i = 1; i <= 16; i++) {
        float fi = float(i);
        shadow = min(shadow, clamp((hg + rise * fi + 0.003 - ground(v_uv + along * fi)) / (rise * fi) * 2.5, 0.0, 1.0));
    }
    float diff = max(dot(n, sun), 0.0) * shadow;
    // The ridges: higher than what is around them. They catch the light, also where nothing is known
    float around = (ground(v_uv + vec2(3.0 * e, 0.0)) + ground(v_uv - vec2(3.0 * e, 0.0)) + ground(v_uv + vec2(0.0, 3.0 * e)) + ground(v_uv - vec2(0.0, 3.0 * e))) * 0.25;
    float ridge = smoothstep(0.003, 0.018, hg - around) * (1.0 - wet);
    vec3 rim = vec3(0.30, 0.78, 1.0) * ridge * (0.10 + 0.35 * pow(1.0 - max(dot(n, v), 0.0), 2.0));
    base *= 0.13 + diff * 1.25;
    base += vec3(0.30, 0.22, 0.10) * ridge * diff * 0.35;
    // The water: flat, with the light of the sky on it and a line along the shore
    float shore = (1.0 - smoothstep(0.0, 0.02, u_water - h)) * wet;
    float ripple = noise2(v_uv * 90.0 + vec2(u_time * 0.3, u_time * 0.17));
    vec3 water = vec3(0.004, 0.03, 0.07) + vec3(0.03, 0.16, 0.24) * pow(1.0 - max(v.y, 0.0), 3.0) + cyan * shore * (0.25 + 0.3 * ripple);
    base = mix(base, water, wet);

    float c = h * 26.0;
    float contour = lineOf(c, 1.1) * (1.0 - wet);
    float major = lineOf(c / 4.0, 1.1) * (1.0 - wet);
    vec2 g = v_uv * 20.0;
    float grid = max(lineOf(g.x, 1.0), lineOf(g.y, 1.0));
    float grid5 = max(lineOf(g.x / 5.0, 1.2), lineOf(g.y / 5.0, 1.2));

    vec4 fog = texture2D(u_fog, v_uv);
    float vis = fog.r, seen = fog.g;
    vec3 now = base + rim + cyan * (contour * 0.22 + major * 0.5 + grid * 0.05 + grid5 * 0.16);
    float lum = dot(base, vec3(0.3, 0.5, 0.2));
    vec3 memory = vec3(0.35, 0.6, 0.75) * lum * 0.5 + rim * 0.7 + cyan * (contour * 0.05 + major * 0.12 + grid5 * 0.06);
    // What nobody saw: the relief of the model itself, lit by the same sun, without its colors
    vec3 unknown = vec3(0.0, 0.006, 0.011) + vec3(0.02, 0.07, 0.10) * (0.06 + diff * 0.55) * (1.0 - wet) + rim * 0.55
        + cyan * (major * 0.035 + grid * 0.012 + grid5 * 0.03);
    vec3 col = mix(unknown, memory, seen);
    col = mix(col, now, vis);
    // The edge of what is seen
    col += cyan * (1.0 - smoothstep(0.0, 0.3, abs(vis - 0.45))) * 0.35 * step(0.02, vis);
    gl_FragColor = vec4(col, 1.0);
}
`;

const FOG_VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

// u_units: (u, v, height of the eye, range), u_head: (direction x, direction z, cosine of the half angle, active)
const FOG_FS = `
precision highp float;
uniform sampler2D u_height, u_prev;
uniform vec4 u_units[8];
uniform vec4 u_head[8];
uniform float u_water, u_decay;
varying vec2 v_uv;
float ground(vec2 p) { return max(texture2D(u_height, p).r, u_water); }
void main() {
    float hp = ground(v_uv) + 0.012;
    float vis = 0.0;
    for (int i = 0; i < 8; i++) {
        vec4 u = u_units[i], hd = u_head[i];
        if (hd.w < 0.5) continue;
        vec2 d = v_uv - u.xy;
        float dist = length(d);
        if (dist > u.w) continue;
        float cone = dist < 0.02 ? 1.0 : smoothstep(hd.z - 0.05, hd.z + 0.02, dot(d / dist, hd.xy));
        if (cone <= 0.0) continue;
        // Walk from the eye of the unit to the point: the ground must stay under the ray
        float open = 1.0;
        for (int k = 1; k < 28; k++) {
            float t = float(k) / 28.0;
            open = min(open, smoothstep(-0.014, 0.004, mix(u.z, hp, t) - ground(u.xy + d * t)));
        }
        vis = max(vis, open * cone * smoothstep(u.w, u.w * 0.9, dist));
    }
    vec4 prev = texture2D(u_prev, v_uv);
    float r = mix(prev.r, vis, 0.25);
    gl_FragColor = vec4(r, max(prev.g - u_decay, r), 0.0, 1.0);
}
`;

// The clouds of the fog of war, two sheets above the relief, where nothing was seen
const MIST_VS = `
attribute vec2 a_pos;
uniform mat4 u_viewProj;
uniform float u_lift;
varying vec2 v_uv;
` + TERRAIN_GLSL + `
void main() {
    v_uv = a_pos;
    gl_Position = u_viewProj * vec4(place(a_pos, u_lift), 1.0);
}
`;

const MIST_FS = `
precision highp float;
uniform sampler2D u_fog;
uniform float u_time, u_lift;
varying vec2 v_uv;
` + NOISE_GLSL + `
void main() {
    vec4 fog = texture2D(u_fog, v_uv);
    float n = fbm2(v_uv * 7.0 + vec2(u_time * 0.02, -u_time * 0.013) + u_lift * 9.0);
    float a = smoothstep(0.38, 0.75, n) * (1.0 - max(fog.r, fog.g * 0.85));
    vec2 e = min(v_uv, 1.0 - v_uv);
    a *= smoothstep(0.0, 0.06, min(e.x, e.y));
    gl_FragColor = vec4(vec3(0.03, 0.10, 0.14) * (0.5 + n), a * 0.55);
}
`;

// Columns: a_base is the foot (world), a_off the corner (x, 0 or 1 up, z), a_data (value, phase, speed, kind),
// a_face (across the face 0..1, 1 on the cap, shade)
const COLUMN_VS = `
attribute vec3 a_base, a_off, a_face;
attribute vec4 a_data;
uniform mat4 u_viewProj;
uniform sampler2D u_fog;
uniform vec3 u_center;
uniform float u_time, u_size;
varying vec3 v_face;
varying float v_y, v_value, v_kind, v_fog, v_h;
void main() {
    float value = a_data.x * (0.62 + 0.38 * sin(u_time * a_data.z + a_data.y)) ;
    value *= 0.75 + 0.25 * sin(u_time * 0.31 + a_base.x * 0.4 + a_base.z * 0.27);
    float h = 0.25 + value * 5.2;
    v_h = h;
    v_y = a_off.y;
    v_face = a_face;
    v_value = value;
    v_kind = a_data.w;
    vec2 uv = (a_base.xz - u_center.xz) / u_size + 0.5;
    vec4 fog = texture2D(u_fog, uv);
    v_fog = 0.16 + 0.84 * max(fog.r, fog.g * 0.5);
    gl_Position = u_viewProj * vec4(a_base + vec3(a_off.x, a_off.y * h, a_off.z), 1.0);
}
`;

const COLUMN_FS = `
precision highp float;
varying vec3 v_face;
varying float v_y, v_value, v_kind, v_fog, v_h;
void main() {
    vec3 cool = vec3(0.08, 0.7, 1.0), hot = vec3(1.0, 0.5, 0.1), alarm = vec3(1.0, 0.13, 0.1);
    vec3 col = v_kind > 1.5 ? alarm : mix(cool, hot, smoothstep(0.45, 0.8, v_value));
    float a;
    if (v_face.y > 0.5) {
        // The cap: brighter, with its outline
        a = 0.55 + 0.9 * smoothstep(0.78, 0.98, v_face.x);
    } else {
        float edge = smoothstep(0.86, 1.0, abs(v_face.x * 2.0 - 1.0));
        float rise = pow(v_y, 2.5);
        float bands = step(0.82, fract(v_y * v_h * 2.2));
        a = 0.05 + rise * 0.3 + edge * (0.2 + rise * 0.6) + bands * 0.07;
        a *= v_face.z;
    }
    gl_FragColor = vec4(col * a * v_fog, 1.0);
}
`;

// Markers of the units: a_pos (world), a_unit (kind: 0 rover, 1 drone, 2 radar, 3 hostile; alpha; id)
const UNIT_VS = `
attribute vec3 a_pos, a_unit;
uniform mat4 u_viewProj;
uniform float u_scale, u_sel, u_ratio;
varying vec3 v_unit;
varying float v_sel;
void main() {
    v_unit = a_unit;
    v_sel = abs(a_unit.z - u_sel) < 0.5 ? 1.0 : 0.0;
    gl_Position = u_viewProj * vec4(a_pos, 1.0);
    gl_PointSize = clamp(u_scale * (1.0 + v_sel * 0.3) / gl_Position.w, 10.0, 96.0) * u_ratio;
}
`;

const UNIT_FS = `
precision highp float;
uniform float u_time;
varying vec3 v_unit;
varying float v_sel;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    bool hostile = v_unit.x > 2.5;
    // Friends are diamonds, drones rings, hostiles triangles
    float d = v_unit.x < 0.5 ? abs(p.x) + abs(p.y) - 0.42 : v_unit.x < 1.5 ? abs(r - 0.36) - 0.07
        : v_unit.x < 2.5 ? max(abs(p.x), abs(p.y)) - 0.34 : max(abs(p.x) * 0.9 + p.y * 0.5, -p.y) - 0.3;
    float shape = 1.0 - smoothstep(0.0, 0.07, d);
    float line = 1.0 - smoothstep(0.0, 0.06, abs(d));
    float halo = exp(-r * r * 5.0) * 0.5;
    float ping = (1.0 - smoothstep(0.0, 0.06, abs(r - fract(u_time * (hostile ? 1.4 : 0.6) + v_unit.z * 0.21) * 0.95))) * 0.7;
    float sel = (1.0 - smoothstep(0.0, 0.05, abs(r - 0.88))) * v_sel;
    vec3 col = hostile ? vec3(1.0, 0.14, 0.1) : vec3(0.3, 0.92, 1.0);
    col = mix(col, vec3(1.0, 0.72, 0.25), v_sel * 0.7);
    gl_FragColor = vec4(col * (shape * 0.5 + line * 1.6 + halo + ping * (1.0 - r) + sel * 2.0) * v_unit.y, 1.0);
}
`;

// Triangles with a color per vertex (the volumes of the cones)
const FAN_VS = `
attribute vec3 a_pos;
attribute vec4 a_col;
uniform mat4 u_viewProj;
varying vec4 v_col;
void main() { v_col = a_col; gl_Position = u_viewProj * vec4(a_pos, 1.0); }
`;
const FAN_FS = `
precision highp float;
varying vec4 v_col;
void main() { gl_FragColor = vec4(v_col.rgb * v_col.a, 1.0); }
`;

/* A value noise for the generation of the relief */
function makeNoise2(seed) {
    const rnd = rng(seed), P = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) P[i] = rnd();
    const at = (x, y) => P[((x & 63) + (y & 63) * 64)];
    return (x, y) => {
        const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
        return mix(mix(at(xi, yi), at(xi + 1, yi), u), mix(at(xi, yi + 1), at(xi + 1, yi + 1), u), v);
    };
}

class Terrain {
    constructor(gl, center) {
        this.gl = gl;
        this.center = center;
        this.size = 40;
        this.hscale = 8.5;
        this.water = 0.17;
        this.sel = -1;
        this.N = 256;

        this.progs = {
            terrain: GX.program(gl, TERRAIN_VS, TERRAIN_FS, "terrain"),
            fog: GX.program(gl, FOG_VS, FOG_FS, "fog"),
            mist: GX.program(gl, MIST_VS, MIST_FS, "mist"),
            column: GX.program(gl, COLUMN_VS, COLUMN_FS, "column"),
            unit: GX.program(gl, UNIT_VS, UNIT_FS, "unit"),
            fan: GX.program(gl, FAN_VS, FAN_FS, "fan")
        };
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        this.buildRelief();
        this.buildMesh();
        this.buildColumns();
        this.buildFrame();
        this.buildUnits();
        this.fogA = GX.target(gl, 256, 256, { float: true });
        this.fogB = GX.target(gl, 256, 256, { float: true });
        for (const t of [this.fogA, this.fogB]) {
            GX.bind(gl, t);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.dyn = new LineBatch(gl);
        this.fanBuf = gl.createBuffer();
        this.unitBuf = gl.createBuffer();
        this.fanCount = 0;
    }

    buildRelief() {
        const gl = this.gl, N = this.N, n1 = makeNoise2(3), n2 = makeNoise2(9);
        const fbm = (f, x, y, oct) => { let s = 0, a = 0.5; for (let i = 0; i < oct; i++) { s += a * f(x, y); x = x * 2.03 + 1.7; y = y * 2.03 + 9.2; a *= 0.5; } return s; };
        const H = this.heights = new Float32Array(N * N);
        let lo = 1e9, hi = -1e9;
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const u = i / (N - 1), v = j / (N - 1);
            const n = fbm(n1, u * 3.4, v * 3.4, 6);
            const r = 1 - Math.abs(2 * fbm(n2, u * 2.3 + 7, v * 2.3 + 3, 5) - 1);
            let h = 0.5 * n + 0.5 * r * r;
            // A massif in the north east, and a river that crosses the table
            h += 0.3 * Math.exp(-((u - 0.72) * (u - 0.72) + (v - 0.27) * (v - 0.27)) * 14);
            const d = v - (0.56 + 0.16 * Math.sin(u * 5.2 + 0.6) + 0.05 * Math.sin(u * 13));
            h -= 0.36 * Math.exp(-d * d * 120);
            h -= 0.22 * Math.exp(-((u - 0.2) * (u - 0.2) + (v - 0.78) * (v - 0.78)) * 30);
            H[j * N + i] = h;
            lo = Math.min(lo, h);
            hi = Math.max(hi, h);
        }
        const px = new Float32Array(N * N * 4);
        for (let i = 0; i < N * N; i++) {
            H[i] = Math.pow((H[i] - lo) / (hi - lo), 1.25);
            px[i * 4] = H[i];
        }
        this.heightTex = GX.texture(gl, N, N, px, { internal: GLX.RGBA32F, type: gl.FLOAT });
    }

    // The height of the ground at (u, v), 0 to 1 (the water is a floor)
    height(u, v) {
        const N = this.N, x = clamp(u, 0, 1) * (N - 1), y = clamp(v, 0, 1) * (N - 1);
        const xi = Math.min(N - 2, Math.floor(x)), yi = Math.min(N - 2, Math.floor(y)), fx = x - xi, fy = y - yi, H = this.heights;
        const h = mix(mix(H[yi * N + xi], H[yi * N + xi + 1], fx), mix(H[(yi + 1) * N + xi], H[(yi + 1) * N + xi + 1], fx), fy);
        return Math.max(h, this.water);
    }
    world(u, v, h) {
        return [this.center[0] + (u - 0.5) * this.size, this.center[1] + h * this.hscale, this.center[2] + (v - 0.5) * this.size];
    }
    // On the ground (the table ends at its edges)
    onGround(u, v, lift) { u = clamp(u, 0, 1); v = clamp(v, 0, 1); return this.world(u, v, this.height(u, v) + (lift || 0)); }

    buildMesh() {
        const gl = this.gl, M = 230, d = [];
        for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
            const u0 = i / M, u1 = (i + 1) / M, v0 = j / M, v1 = (j + 1) / M;
            d.push(u0, v0, 0, u0, v1, 0, u1, v1, 0, u0, v0, 0, u1, v1, 0, u1, v0, 0);
        }
        // The skirt: the four sides, from the ground down to the base
        const side = (f) => {
            for (let i = 0; i < M; i++) {
                const a = f(i / M), b = f((i + 1) / M);
                d.push(a[0], a[1], 0, a[0], a[1], 1, b[0], b[1], 1, a[0], a[1], 0, b[0], b[1], 1, b[0], b[1], 0);
            }
        };
        side((t) => [t, 0]); side((t) => [t, 1]); side((t) => [0, t]); side((t) => [1, t]);
        this.mesh = { buf: GX.buffer(gl, new Float32Array(d)), count: d.length / 3 };
        const m = [], K = 24;
        for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) {
            const u0 = i / K, u1 = (i + 1) / K, v0 = j / K, v1 = (j + 1) / K;
            m.push(u0, v0, u0, v1, u1, v1, u0, v0, u1, v1, u1, v0);
        }
        this.mistMesh = { buf: GX.buffer(gl, new Float32Array(m)), count: m.length / 2 };
    }

    buildColumns() {
        const gl = this.gl, rnd = rng(21), n = makeNoise2(31), d = [];
        this.columns = [];
        const step = 0.042, rad = 0.62;
        let row = 0;
        for (let v = 0.06; v < 0.95; v += step * 0.866, row++) {
            for (let u = 0.06 + (row & 1) * step * 0.5; u < 0.95; u += step) {
                // The field the columns show: two blobs of activity
                const f = n(u * 5 + 3, v * 5 + 8) * 0.6 + 0.9 * Math.exp(-((u - 0.33) * (u - 0.33) + (v - 0.3) * (v - 0.3)) * 26) +
                    0.8 * Math.exp(-((u - 0.74) * (u - 0.74) + (v - 0.7) * (v - 0.7)) * 34);
                if (f < 0.62 || this.height(u, v) <= this.water + 0.005) continue;
                const value = clamp((f - 0.55) * 1.3, 0.08, 1);
                const base = this.onGround(u, v, 0.004);
                const col = { u, v, base, value, phase: rnd() * 6.28, speed: 0.5 + rnd() * 1.4, kind: value > 0.86 && rnd() < 0.5 ? 2 : 0 };
                this.columns.push(col);
                const data = [value, col.phase, col.speed, col.kind];
                for (let k = 0; k < 6; k++) {
                    const a0 = k * Math.PI / 3, a1 = (k + 1) * Math.PI / 3;
                    const x0 = Math.cos(a0) * rad, z0 = Math.sin(a0) * rad, x1 = Math.cos(a1) * rad, z1 = Math.sin(a1) * rad;
                    const shade = 0.55 + 0.45 * Math.abs(Math.cos(a0 + Math.PI / 6 + 0.6));
                    const vtx = (x, y, z, fu, cap) => d.push(base[0], base[1], base[2], x, y, z, fu, cap, shade, ...data);
                    vtx(x0, 0, z0, 0, 0); vtx(x1, 0, z1, 1, 0); vtx(x1, 1, z1, 1, 0);
                    vtx(x0, 0, z0, 0, 0); vtx(x1, 1, z1, 1, 0); vtx(x0, 1, z0, 0, 0);
                    vtx(0, 1, 0, 0, 1); vtx(x0, 1, z0, 1, 1); vtx(x1, 1, z1, 1, 1);
                }
            }
        }
        this.columnBuf = GX.buffer(gl, new Float32Array(d));
        this.columnCount = d.length / 13;
    }

    // The frame of the table: its edge, brackets at the corners, ticks, and the rings of the projector under it
    buildFrame() {
        const b = this.frame = new LineBatch(this.gl), c = this.center, s = this.size / 2, y = c[1] - 0.26 * this.hscale;
        const cy = [0.12, 0.75, 1.0], P = (x, z, dy) => [c[0] + x, y + (dy || 0), c[2] + z];
        b.add([P(-s, -s), P(s, -s), P(s, s), P(-s, s), P(-s, -s)], [...cy, 0.5]);
        const o = s + 1.6, k = 5;
        for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            b.add([P(sx * (o - k), sz * o), P(sx * o, sz * o), P(sx * o, sz * (o - k))], [0.7, 0.95, 1.0, 1.0]);
            b.add([P(sx * s, sz * s), P(sx * s, sz * s, this.hscale * 1.75)], [...cy, 0.16]);
        }
        for (let i = -10; i <= 10; i++) {
            const x = i * 2, l = i % 5 == 0 ? 1.1 : 0.5;
            b.add([P(x, -s), P(x, -s - l)], [...cy, 0.5]);
            b.add([P(x, s), P(x, s + l)], [...cy, 0.5]);
            b.add([P(-s, x), P(-s - l, x)], [...cy, 0.5]);
            b.add([P(s, x), P(s + l, x)], [...cy, 0.5]);
        }
        const low = [c[0], y - 2.2, c[2]];
        b.circle(low, [s * 1.1, 0, 0], [0, 0, s * 1.1], [...cy, 0.22], 128);
        b.circle(low, [s * 0.8, 0, 0], [0, 0, s * 0.8], [...cy, -0.3], 128, 48);
        b.circle([c[0], y - 4, c[2]], [s * 0.45, 0, 0], [0, 0, s * 0.45], [1.0, 0.62, 0.15, -0.35], 96, 24);
        b.build();
    }

    buildUnits() {
        const path = (pts) => pts;
        // kind 0: rover (a cone ahead), 1: drone (all around, from above), 2: radar (a beam that turns)
        this.units = [
            { name: "ROVER-1", kind: 0, path: path([[0.12, 0.30], [0.30, 0.22], [0.46, 0.34], [0.36, 0.44], [0.18, 0.42]]), speed: 0.022, range: 0.26, half: 0.62, eye: 0.03 },
            { name: "ROVER-2", kind: 0, path: path([[0.58, 0.84], [0.80, 0.80], [0.88, 0.62], [0.70, 0.66], [0.52, 0.74]]), speed: 0.02, range: 0.26, half: 0.62, eye: 0.03 },
            { name: "ROVER-3", kind: 0, path: path([[0.30, 0.86], [0.42, 0.72], [0.30, 0.66], [0.14, 0.70], [0.12, 0.88]]), speed: 0.018, range: 0.24, half: 0.62, eye: 0.03 },
            { name: "KITE-1", kind: 1, path: path([[0.2, 0.15], [0.5, 0.1], [0.85, 0.45], [0.6, 0.55], [0.4, 0.3]]), speed: 0.045, range: 0.17, half: 3.2, eye: 0.34 },
            { name: "KITE-2", kind: 1, path: path([[0.85, 0.9], [0.5, 0.92], [0.15, 0.55], [0.45, 0.5], [0.7, 0.75]]), speed: 0.04, range: 0.17, half: 3.2, eye: 0.34 },
            { name: "WATCHTOWER", kind: 2, path: [[0.72, 0.27]], speed: 0, range: 0.5, half: 0.2, eye: 0.06 }
        ];
        this.units.forEach((u, i) => {
            u.id = i;
            u.s = (i * 0.37) % 1 * u.path.length;
            u.uv = u.path[0].slice();
            u.dir = [1, 0];
            u.trail = [];
            u.seen = 0;
        });
        this.hostiles = [
            { name: "BANDIT-A", path: [[0.60, 0.20], [0.86, 0.12], [0.90, 0.40], [0.64, 0.42]], speed: 0.012 },
            { name: "BANDIT-B", path: [[0.40, 0.60], [0.56, 0.48], [0.50, 0.30], [0.30, 0.52]], speed: 0.014 },
            { name: "BANDIT-C", path: [[0.90, 0.92], [0.94, 0.70], [0.76, 0.90]], speed: 0.01 },
            { name: "BANDIT-D", path: [[0.08, 0.10], [0.24, 0.08], [0.10, 0.22]], speed: 0.011 },
            { name: "BANDIT-E", path: [[0.10, 0.56], [0.26, 0.58], [0.22, 0.50]], speed: 0.009 }
        ];
        this.hostiles.forEach((h, i) => { h.id = 100 + i; h.s = i * 0.7; h.uv = h.path[0].slice(); h.vis = 0; h.known = null; h.trail = []; });
    }

    // A closed Catmull-Rom spline through the points of a path
    static along(path, s) {
        const n = path.length;
        if (n == 1) return path[0];
        const i = Math.floor(s) % n, t = s - Math.floor(s);
        const p0 = path[(i + n - 1) % n], p1 = path[i], p2 = path[(i + 1) % n], p3 = path[(i + 2) % n];
        const f = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
    }

    // Does a unit see the point (u, v): the same walk as the fog shader
    sees(unit, u, v) {
        const dx = u - unit.uv[0], dz = v - unit.uv[1], dist = Math.hypot(dx, dz);
        if (dist > unit.range * 0.95) return false;
        if (dist > 0.02 && (dx * unit.dir[0] + dz * unit.dir[1]) / dist < Math.cos(unit.half)) return false;
        const hp = this.height(u, v) + 0.012;
        for (let k = 1; k < 28; k++) {
            const t = k / 28;
            if (mix(unit.eyeH, hp, t) - this.height(unit.uv[0] + dx * t, unit.uv[1] + dz * t) < -0.006) return false;
        }
        return true;
    }

    update(t, dt) {
        this.time = t;
        const U = this.uUnits || (this.uUnits = new Float32Array(32)), Hd = this.uHead || (this.uHead = new Float32Array(32));
        for (const u of this.units) {
            if (u.path.length > 1) {
                // The speed is in table units per second: a step of the parameter is scaled by the length of the piece
                const a = Terrain.along(u.path, u.s), b = Terrain.along(u.path, u.s + 0.01);
                const l = Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.01;
                u.s += dt * u.speed / Math.max(l, 0.01);
                const p = Terrain.along(u.path, u.s);
                const dx = p[0] - u.uv[0], dz = p[1] - u.uv[1], dl = Math.hypot(dx, dz);
                if (dl > 1e-6) {
                    const k = 1 - Math.exp(-dt * 4);
                    u.dir = [mix(u.dir[0], dx / dl, k), mix(u.dir[1], dz / dl, k)];
                    const n = Math.hypot(u.dir[0], u.dir[1]) || 1;
                    u.dir = [u.dir[0] / n, u.dir[1] / n];
                }
                u.uv = p;
            } else {
                const a = t * 0.45;
                u.dir = [Math.cos(a), Math.sin(a)];
            }
            if (u.kind == 0) {
                // Rovers look around while they drive
                const a = Math.sin(t * 0.7 + u.id * 2.1) * 0.5, c = Math.cos(a), s = Math.sin(a);
                u.look = [u.dir[0] * c - u.dir[1] * s, u.dir[0] * s + u.dir[1] * c];
            } else {
                u.look = u.dir;
            }
            u.eyeH = this.height(u.uv[0], u.uv[1]) + u.eye;
            u.pos = this.world(u.uv[0], u.uv[1], u.eyeH + (u.kind == 1 ? 0 : 0.02));
            u.trail.push(u.pos);
            if (u.trail.length > (u.kind == 1 ? 90 : 60)) u.trail.shift();
            const i = u.id * 4;
            U[i] = u.uv[0]; U[i + 1] = u.uv[1]; U[i + 2] = u.eyeH; U[i + 3] = u.range;
            Hd[i] = u.look[0]; Hd[i + 1] = u.look[1]; Hd[i + 2] = Math.cos(u.half); Hd[i + 3] = 1;
        }
        const seer = { uv: null, range: 0, half: 0, dir: null, eyeH: 0 };
        for (const h of this.hostiles) {
            h.s += dt * h.speed / 0.25;
            h.uv = Terrain.along(h.path, h.s);
            h.pos = this.onGround(h.uv[0], h.uv[1], 0.035);
            let by = null;
            for (const u of this.units) {
                seer.uv = u.uv; seer.range = u.range; seer.half = u.half; seer.dir = u.look; seer.eyeH = u.eyeH;
                if (this.sees(seer, h.uv[0], h.uv[1])) { by = u; break; }
            }
            // A contact is announced when a unit finds it, not each time it goes behind a ridge for a second
            if (by && !h.tracked) {
                h.tracked = true;
                if (t > (h.quiet || 0)) {
                    Helios.emit("contact", { name: h.name, hostile: true, by: by.name });
                    Helios.emit("alert", { level: "warn", station: "terrain", text: by.name + " HAS EYES ON " + h.name });
                }
                h.quiet = t + 30;
            }
            if (!by && h.vis <= 0 && h.tracked) {
                h.tracked = false;
                if (t > (h.lostQuiet || 0)) Helios.emit("alert", { level: "info", station: "terrain", text: "CONTACT LOST  " + h.name });
                h.lostQuiet = t + 45;
            }
            h.by = by;
            h.vis = clamp(h.vis + (by ? dt * 3 : -dt * 0.35), 0, 1);
            if (by) {
                h.trail.push(h.pos);
                if (h.trail.length > 50) h.trail.shift();
            }
        }
        this.buildDynamic(t);
    }

    // What moves: trails, stems, the outline and the volume of the cones, the markers
    buildDynamic(t) {
        const gl = this.gl, L = this.dyn, fan = [], pts = [];
        L.data = [];
        const cy = [0.12, 0.8, 1.0], red = [1.0, 0.16, 0.1];
        for (const u of this.units) {
            const foot = this.onGround(u.uv[0], u.uv[1], 0.002);
            if (u.trail.length > 1) L.add(u.trail, [...cy, 0.35], 0, 1);
            L.add([foot, u.pos], [...cy, 0.5]);
            pts.push(u.pos[0], u.pos[1], u.pos[2], u.kind, 1, u.id);
            // The cone: its outline lies on the ground, its volume goes from the eye to the outline
            const full = u.half > 3, a0 = Math.atan2(u.look[1], u.look[0]), n = full ? 48 : 20, rim = [];
            for (let i = 0; i <= n; i++) {
                const a = a0 + (i / n * 2 - 1) * (full ? Math.PI : u.half);
                rim.push(this.onGround(u.uv[0] + Math.cos(a) * u.range, u.uv[1] + Math.sin(a) * u.range, 0.006));
            }
            const eye = u.pos;
            let outline = rim;
            if (!full) {
                // The two sides of the cone follow the ground too
                const edge = (a, back) => {
                    const e = [];
                    for (let i = 1; i < 12; i++) {
                        const r = u.range * (back ? 12 - i : i) / 12;
                        e.push(this.onGround(u.uv[0] + Math.cos(a) * r, u.uv[1] + Math.sin(a) * r, 0.006));
                    }
                    return e;
                };
                outline = edge(a0 - u.half, false).concat(rim, edge(a0 + u.half, true));
            }
            L.add(outline, [...cy, u.kind == 2 ? 0.5 : 0.28]);
            const k = u.kind == 2 ? 0.2 : u.kind == 1 ? 0.035 : 0.075;
            for (let i = 0; i < n; i++) {
                fan.push(eye[0], eye[1], eye[2], cy[0], cy[1], cy[2], k, rim[i][0], rim[i][1], rim[i][2], cy[0], cy[1], cy[2], 0.0,
                    rim[i + 1][0], rim[i + 1][1], rim[i + 1][2], cy[0], cy[1], cy[2], 0.0);
            }
        }
        for (const h of this.hostiles) {
            if (h.vis <= 0.01) continue;
            const foot = this.onGround(h.uv[0], h.uv[1], 0.002);
            pts.push(h.pos[0], h.pos[1], h.pos[2], 3, h.vis, h.id);
            if (h.trail.length > 1) L.add(h.trail, [...red, 0.5 * h.vis], 0, 1);
            L.add([foot, h.pos], [...red, 0.6 * h.vis]);
            // The line from the unit that tracks it
            if (h.by) L.add([h.by.pos, h.pos], [...red, -0.55], 0, 10);
        }
        this.dynCount = L.data.length / 12;
        gl.bindBuffer(gl.ARRAY_BUFFER, L.buf || (L.buf = gl.createBuffer()));
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L.data), gl.DYNAMIC_DRAW);
        L.count = this.dynCount;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.fanBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(fan), gl.DYNAMIC_DRAW);
        this.fanCount = fan.length / 7;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.unitBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
        this.unitCount = pts.length / 6;
    }

    common() { return { u_center: this.center, u_size: this.size, u_hscale: this.hscale, u_water: this.water }; }

    // The fog of war: one step, from the last texture to the other one. Called before the scene is drawn
    prepare(f) {
        const gl = this.gl, p = this.progs.fog;
        const src = this.fogA, dst = this.fogB;
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        GX.bind(gl, dst);
        gl.useProgram(p.p);
        GX.set(gl, p, { "u_units:4": this.uUnits, "u_head:4": this.uHead, u_water: this.water, u_decay: f.dt * 0.012 });
        GX.tex(gl, p, "u_height", 0, this.heightTex);
        GX.tex(gl, p, "u_prev", 1, src.tex);
        GX.draw(gl, p, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        this.fogA = dst;
        this.fogB = src;
    }

    drawOpaque(f) {
        const gl = this.gl, p = this.progs.terrain;
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.useProgram(p.p);
        GX.set(gl, p, this.common());
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_eye: f.cam.eye, u_time: f.time });
        GX.tex(gl, p, "u_height", 0, this.heightTex);
        GX.tex(gl, p, "u_fog", 1, this.fogA.tex);
        GX.draw(gl, p, this.mesh.buf, [["a_pos", 3]], gl.TRIANGLES, this.mesh.count);

        // The mist is blended over the relief (it hides it), and doesn't write its depth
        const m = this.progs.mist;
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.useProgram(m.p);
        GX.set(gl, m, this.common());
        GX.tex(gl, m, "u_height", 0, this.heightTex);
        GX.tex(gl, m, "u_fog", 1, this.fogA.tex);
        for (const lift of [0.62, 0.8]) {
            GX.set(gl, m, { u_viewProj: f.cam.viewProj, u_time: f.time, u_lift: lift });
            GX.draw(gl, m, this.mistMesh.buf, [["a_pos", 2]], gl.TRIANGLES, this.mistMesh.count);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
    }

    drawGlow(f) {
        const gl = this.gl, P = this.progs, cam = f.cam;
        this.frame.draw(f, 2.4, 1);

        gl.useProgram(P.column.p);
        GX.set(gl, P.column, { u_viewProj: cam.viewProj, u_center: this.center, u_size: this.size, u_time: f.time });
        GX.tex(gl, P.column, "u_fog", 0, this.fogA.tex);
        GX.draw(gl, P.column, this.columnBuf, [["a_base", 3], ["a_off", 3], ["a_face", 3], ["a_data", 4]], gl.TRIANGLES, this.columnCount);

        gl.useProgram(P.fan.p);
        GX.set(gl, P.fan, { u_viewProj: cam.viewProj });
        GX.draw(gl, P.fan, this.fanBuf, [["a_pos", 3], ["a_col", 4]], gl.TRIANGLES, this.fanCount);

        this.dyn.draw(f, 2.4, 1.2);

        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(P.unit.p);
        GX.set(gl, P.unit, { u_viewProj: cam.viewProj, u_time: f.time, u_scale: f.res[1] * 1.5, u_sel: this.sel });
        GX.draw(gl, P.unit, this.unitBuf, [["a_pos", 3], ["a_unit", 3]], gl.POINTS, this.unitCount);
        gl.enable(gl.DEPTH_TEST);
    }

    targets() {
        const out = [];
        for (const u of this.units) out.push({ kind: "unit", name: u.name, pos: u.pos, ref: u, radius: 18 });
        for (const h of this.hostiles) if (h.vis > 0.5) out.push({ kind: "hostile", name: h.name, pos: h.pos, ref: h, radius: 18 });
        return out;
    }
}
