/*
 * Neon Bay: physically based shading. LIGHT_GLSL is shared by every lit surface: the sun, the image based
 * light (ENV_GLSL), the street lamps (a lattice, computed without a list), the local lights (a list: headlights,
 * neon, traffic lights) with the light they scatter in the fog (an analytic integral along the view ray), and
 * the tone map. The output keeps what is over 1 in the alpha channel, for the bloom.
 */
"use strict";

const MAX_LIGHTS = 24;

const LIGHT_GLSL = ENV_GLSL + `
uniform vec3 u_sunDir;
uniform vec3 u_sunCol;
uniform vec3 u_eye;
uniform float u_time;
uniform float u_night;
uniform float u_rain;
uniform float u_exposure;
uniform float u_fogDensity;
uniform vec3 u_fogColor;
uniform vec4 u_city;               // pitch, half road, sidewalk, cols * pitch
uniform float u_rows;
uniform vec4 u_lightPos[${MAX_LIGHTS}];    // xyz, range
uniform vec4 u_lightCol[${MAX_LIGHTS}];    // rgb intensity, cos of the spot cone (-2: point light)
uniform vec4 u_lightDir[${MAX_LIGHTS}];    // spot direction, fog scattering factor
uniform float u_lightCount;
uniform float u_scatter;            // 1: the analytic in-scattering; 0: the volume pass of WebGL 2 does it
uniform sampler2D u_shadow;         // depth of the sun's view, packed in RGBA
uniform mat4 u_shadowMat;
uniform float u_shadowOn;

float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
// The drops of rain that hit the ground: one per cycle in each cell of a third of a meter (layer k: 0 or 1, a grid
// shifted by 17.3 cells), somewhere new at each cycle. The ground draws its ripple, the rain its splash: both
// call this. Returns the phase of the cycle (0: the impact), center: where it fell (x, z)
float rippleDrop(vec2 cell, float k, out vec2 center) {
    float t = u_time * 1.6 + hash2(cell + 3.3 + k * 5.1);
    float n = floor(t);
    vec2 off = vec2(hash2(cell + n * 0.731), hash2(cell + 7.7 + n * 0.519)) - 0.5;
    center = (cell + 0.5 + off * 0.5 - k * 17.3) / 3.0;
    return t - n;
}

float D_GGX(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-7); }
float V_Smith(float nv, float nl, float a) {
    float k = a * 0.5;
    return 0.25 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k) + 1e-5);
}
vec3 F_Schlick(vec3 f0, float vh) { return f0 + (1.0 - f0) * pow(1.0 - vh, 5.0); }
// The split sum without a table (Karis, mobile)
vec3 envBRDF(vec3 f0, float rough, float nv) {
    vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022), c1 = vec4(1.0, 0.0425, 1.04, -0.04);
    vec4 r = rough * c0 + c1;
    float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
    vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
    return f0 * ab.x + ab.y;
}

struct Surface { vec3 p; vec3 n; vec3 v; vec3 albedo; float metal; float rough; vec3 f0; float ao; };

vec3 directLight(Surface s, vec3 l, vec3 col) {
    float nl = max(dot(s.n, l), 0.0);
    if (nl <= 0.0) return vec3(0.0);
    vec3 h = normalize(l + s.v);
    float nh = max(dot(s.n, h), 0.0), nv = max(dot(s.n, s.v), 1e-4), vh = max(dot(s.v, h), 0.0);
    float a = max(s.rough * s.rough, 0.002);
    vec3 F = F_Schlick(s.f0, vh);
    vec3 spec = D_GGX(nh, a) * V_Smith(nv, nl, a) * F;
    vec3 diff = (1.0 - F) * (1.0 - s.metal) * s.albedo / PI;
    return (diff + spec) * col * nl;
}

float unpackDepth(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
float sunShadow(vec3 p, vec3 n) {
    if (u_shadowOn < 0.5) return 1.0;
    vec4 q = u_shadowMat * vec4(p + n * 0.15, 1.0);
    vec3 c = q.xyz / q.w * 0.5 + 0.5;
    if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
    // 4 taps, compared then blended (soft edges)
    vec2 texel = vec2(1.0 / 4096.0);
    vec2 f = fract(c.xy / texel - 0.5), b = (floor(c.xy / texel - 0.5) + 0.5) * texel;
    float bias = 0.0006;
    float s00 = step(c.z - bias, unpackDepth(texture2D(u_shadow, b)));
    float s10 = step(c.z - bias, unpackDepth(texture2D(u_shadow, b + vec2(texel.x, 0.0))));
    float s01 = step(c.z - bias, unpackDepth(texture2D(u_shadow, b + vec2(0.0, texel.y))));
    float s11 = step(c.z - bias, unpackDepth(texture2D(u_shadow, b + texel)));
    return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
}

// The street lamps: every 30 m on both sides of each road, 6 m high, 1.6 m over the road
vec3 lampAt(vec3 p, vec3 lamp, Surface s) {
    vec3 d = lamp - p;
    float dist2 = dot(d, d);
    vec3 l = d * inversesqrt(dist2);
    // A lamp looks down: its light falls off toward the horizon
    float cone = smoothstep(0.0, 0.5, l.y);
    float att = 1.0 / (dist2 + 1.0) * cone * smoothstep(900.0, 300.0, dist2);
    return directLight(s, l, vec3(1.0, 0.62, 0.32) * 70.0 * att);
}
vec3 streetLights(Surface s) {
    if (u_night < 0.02) return vec3(0.0);
    float P = u_city.x, R = u_city.y, S = u_city.z, X = u_city.w;
    vec3 c = vec3(0.0);
    vec3 p = s.p;
    // Lamps along the north-south roads: nearest road, both sides, 3 lamps along
    float ix = floor(p.x / P + 0.5) * P;
    float jz = floor(p.z / 30.0 + 0.5) * 30.0;
    if (abs(ix) <= X && p.z < R + S && p.z > -u_rows - R - S) {
        for (int k = -1; k <= 1; k++) {
            float z = jz + float(k) * 30.0;
            if (abs(z - floor(z / P + 0.5) * P) < R + S + 1.0 || z > -1.0 || z < -u_rows) continue;
            c += lampAt(p, vec3(ix - (R - 0.6), 6.0, z), s) + lampAt(p, vec3(ix + (R - 0.6), 6.0, z), s);
        }
    }
    // And along the east-west roads
    float jzr = floor(p.z / P + 0.5) * P;
    float ixl = floor(p.x / 30.0 + 0.5) * 30.0;
    if (jzr <= 0.5 && jzr >= -u_rows - 0.5 && abs(p.x) < X + R + S) {
        for (int k = -1; k <= 1; k++) {
            float x = ixl + float(k) * 30.0;
            if (abs(x - floor(x / P + 0.5) * P) < R + S + 1.0 || abs(x) > X) continue;
            c += lampAt(p, vec3(x, 6.0, jzr - (R - 0.6)), s) + lampAt(p, vec3(x, 6.0, jzr + (R - 0.6)), s);
        }
    }
    return c * u_night;
}
vec3 localLights(Surface s) {
    vec3 c = vec3(0.0);
    for (int i = 0; i < ${MAX_LIGHTS}; i++) {
        if (float(i) >= u_lightCount) break;
        vec3 d = u_lightPos[i].xyz - s.p;
        float dist2 = dot(d, d), range = u_lightPos[i].w;
        if (dist2 > range * range) continue;
        vec3 l = d * inversesqrt(dist2);
        float att = 1.0 / (dist2 + 0.25);
        att *= 1.0 - smoothstep(range * range * 0.5, range * range, dist2);
        if (u_lightCol[i].w > -1.5) att *= smoothstep(u_lightCol[i].w, u_lightCol[i].w + 0.08, dot(-l, u_lightDir[i].xyz));
        c += directLight(s, l, u_lightCol[i].rgb * att);
    }
    return c;
}
// Light scattered toward the eye by the fog between the eye and p, from the local lights
vec3 inScatter(vec3 p) {
    vec3 rd = p - u_eye;
    float T = length(rd);
    rd /= T;
    vec3 c = vec3(0.0);
    for (int i = 0; i < ${MAX_LIGHTS}; i++) {
        if (float(i) >= u_lightCount) break;
        float k = u_lightDir[i].w;
        if (k <= 0.0) continue;
        vec3 q = u_lightPos[i].xyz - u_eye;
        float t0 = dot(q, rd);
        float h2 = max(dot(q, q) - t0 * t0, 0.02);
        float h = sqrt(h2);
        float integral = (atan((T - t0) / h) - atan(-t0 / h)) / h;
        float spot = 1.0;
        if (u_lightCol[i].w > -1.5) {
            // A beam: only the part of the ray inside the cone (approximated at the closest point)
            vec3 m = u_eye + rd * clamp(t0, 0.0, T) - u_lightPos[i].xyz;
            spot = smoothstep(u_lightCol[i].w, u_lightCol[i].w + 0.1, dot(normalize(m), u_lightDir[i].xyz));
        }
        c += u_lightCol[i].rgb * integral * k * spot;
    }
    return c * u_fogDensity * 0.03 * u_scatter;
}
vec3 fogged(vec3 c, vec3 p) {
    float dist = length(p - u_eye);
    float f = 1.0 - exp(-dist * u_fogDensity);
    f *= 1.0 - 0.6 * smoothstep(0.0, 300.0, p.y);
    vec3 rd = (p - u_eye) / dist;
    vec3 fogCol = u_fogColor + u_sunCol * 0.03 * pow(max(dot(rd, u_sunDir), 0.0), 8.0);
    return mix(c, fogCol, f) + inScatter(p);
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
#ifdef HDR
// Exposed linear light, tone mapped by the composite (a half float stops at 65504)
vec4 finish(vec3 c) { return vec4(clamp(c * u_exposure, 0.0, 30000.0), 0.0); }
#else
// Tone mapped color, and in alpha how far over white it goes (the bloom reads it)
vec4 finish(vec3 c) {
    c *= u_exposure;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return vec4(pow(aces(c), vec3(1.0 / 2.2)), clamp((l - 0.9) / 12.0, 0.0, 1.0));
}
#endif
vec3 shade(Surface s, float shadow) {
    vec3 c = directLight(s, u_sunDir, u_sunCol) * shadow;
    float nv = max(dot(s.n, s.v), 1e-4);
    vec3 r = reflect(-s.v, s.n);
    vec3 spec = envSample(r, s.rough) * envBRDF(s.f0, s.rough, nv);
    vec3 diff = envDiffuse(s.n) * s.albedo * (1.0 - s.metal);
    c += (diff + spec) * s.ao;
    c += streetLights(s) + localLights(s);
    return c;
}
`;

/* -------------------------------------------------------------------------------- glTF models (the cars) */
const PBR_VS = `
attribute vec3 a_pos;
attribute vec3 a_normal;
attribute vec4 a_tangent;
attribute vec2 a_uv0;
attribute vec2 a_uv1;
uniform mat4 u_viewProj;
uniform mat4 u_model;
varying vec3 v_world;
varying vec3 v_normal;
varying vec4 v_tangent;
varying vec4 v_uv;
void main() {
    vec4 w = u_model * vec4(a_pos, 1.0);
    v_world = w.xyz;
    v_normal = mat3(u_model) * a_normal;
    v_tangent = vec4(mat3(u_model) * a_tangent.xyz, a_tangent.w);
    v_uv = vec4(a_uv0, a_uv1);
    gl_Position = u_viewProj * w;
}`;
const PBR_FS = `
precision highp float;
` + LIGHT_GLSL + `
varying vec3 v_world;
varying vec3 v_normal;
varying vec4 v_tangent;
varying vec4 v_uv;
uniform vec4 u_baseColor;
uniform vec3 u_mr;                  // metallic, roughness, normal scale
uniform vec3 u_emissive;
uniform vec3 u_coat;                // clearcoat, its roughness, transmission
uniform vec4 u_has;                 // base color, metal-rough, normal, occlusion textures
uniform float u_hasEmissive;
uniform float u_hasTangent;
uniform sampler2D u_texBase;
uniform sampler2D u_texMR;
uniform sampler2D u_texNormal;
uniform sampler2D u_texAO;
uniform sampler2D u_texEmissive;
uniform mat3 u_trBase;
uniform mat3 u_trMR;
uniform mat3 u_trNormal;
uniform mat3 u_trAO;
uniform mat3 u_trEmissive;
uniform vec4 u_uvSet;               // texture coordinate set of base, mr, normal, ao (emissive: 0)
uniform float u_aoStrength;
uniform float u_lightsOn;           // the lights of the car (emissive parts)
uniform float u_mirror;             // drawing the reflection: flips the normal test
vec2 uvOf(float set, mat3 tr) { return (tr * vec3(set > 0.5 ? v_uv.zw : v_uv.xy, 1.0)).xy; }
void main() {
    vec4 base = u_baseColor;
    if (u_has.x > 0.5) { vec4 t = texture2D(u_texBase, uvOf(u_uvSet.x, u_trBase)); base *= vec4(pow(t.rgb, vec3(2.2)), t.a); }
    float metal = u_mr.x, rough = u_mr.y;
    if (u_has.y > 0.5) { vec4 t = texture2D(u_texMR, uvOf(u_uvSet.y, u_trMR)); rough *= t.g; metal *= t.b; }
    vec3 n = normalize(v_normal);
    vec3 v = normalize(u_eye - v_world);
    if (dot(n, v) < 0.0) n = -n;           // double sided
    vec3 ng = n;
    if (u_has.z > 0.5 && u_hasTangent > 0.5) {
        vec3 t = normalize(v_tangent.xyz - n * dot(n, v_tangent.xyz));
        vec3 b = cross(n, t) * v_tangent.w;
        vec3 tn = texture2D(u_texNormal, uvOf(u_uvSet.z, u_trNormal)).xyz * 2.0 - 1.0;
        tn.xy *= u_mr.z;
        n = normalize(t * tn.x + b * tn.y + n * tn.z);
    }
    float ao = 1.0;
    if (u_has.w > 0.5) ao = mix(1.0, texture2D(u_texAO, uvOf(u_uvSet.w, u_trAO)).r, u_aoStrength);
    Surface s;
    s.p = v_world; s.n = n; s.v = v; s.albedo = base.rgb; s.metal = metal; s.rough = clamp(rough, 0.03, 1.0);
    s.f0 = mix(vec3(0.04), base.rgb, metal); s.ao = ao;
    float shadow = sunShadow(v_world, ng);
    vec3 c = shade(s, shadow);
    // Clear coat: a second, smooth layer on the geometric normal (flakes stay under it)
    if (u_coat.x > 0.0) {
        float nv = max(dot(ng, v), 1e-4);
        float fc = (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * u_coat.x;
        Surface k = s; k.n = ng; k.rough = max(u_coat.y, 0.03); k.f0 = vec3(0.04); k.albedo = vec3(0.0); k.metal = 0.0;
        vec3 coat = envSample(reflect(-v, ng), k.rough) * fc + directLight(k, u_sunDir, u_sunCol) * shadow * u_coat.x
            + (streetLights(k) + localLights(k)) * u_coat.x;
        c = c * (1.0 - fc) + coat;
    }
    vec3 e = u_emissive;
    if (u_hasEmissive > 0.5) e *= pow(texture2D(u_texEmissive, v_uv.xy).rgb, vec3(2.2));
    c += e * u_lightsOn;
    float alpha = 1.0;
    if (u_coat.z > 0.0) {
        // Glass: what is behind shows through, the reflection on top
        float nv = max(dot(ng, v), 0.0);
        float f = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
        c = envSample(reflect(-v, ng), 0.02) * f + directLight(s, u_sunDir, u_sunCol) * shadow + localLights(s) * 0.5;
        alpha = mix(0.35, 1.0, f);
    }
    vec4 o = finish(fogged(c, v_world));
    gl_FragColor = vec4(o.rgb, u_coat.z > 0.0 ? alpha : o.a);
}`;

/* The car model: a glTF scene on a Vehicle. Finds its wheels (nodes named Wheel*) and fits the physics to them */
class CarModel {
    // A glTF file, or { model } (a model already loaded, or merged)
    constructor(gl, dir, file, variant) {
        this.gl = gl;
        if (dir && dir.model) this.model = dir.model;
        else try {
            this.model = GLTF.load(gl, dir, file, { variant, keep: true });
        } catch (e) {
            console.log("[city] " + dir + file + " missing (node tools/fetch-assets.js city): a plain car instead");
            const [json, buffers] = CarModel.plainCar();
            this.model = GLTF.parse(gl, json, buffers, "", "plain car", { keep: true });
        }
        const m = this.model;
        // Wheels: their center in the space of the car (after the root, which is Z up)
        const root = m.nodes[m.roots[0]];
        this.wheels = m.nodes.filter((n) => /^Wheel(Front|Rear)(L|R)$/.test(n.name)).map((n) => {
            const b = m.bounds(n), c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
            const world = M4.transform(M4.multiply(root.local, n.local), c);
            return { node: n, center: c, parentCenter: M4.transform(n.local, c), pos: world, radius: (b.max[1] - b.min[1]) / 2,
                front: /Front/.test(n.name), left: /L$/.test(n.name), slot: ["WheelFrontL", "WheelFrontR", "WheelRearL", "WheelRearR"].indexOf(n.name) };
        });
        const bottom = Math.min(...this.wheels.map((w) => w.pos[1] - w.radius));
        this.lift = -bottom;
        console.log("[city] car: " + this.wheels.length + " wheels, radius " + (this.wheels[0] || {}).radius + ", " +
            this.wheels.map((w) => w.node.name + " " + w.pos.map((v) => v.toFixed(2)).join(",")).join("  "));
    }
    // A car of boxes, as a glTF (same layout as the CarConcept: Z up, the front toward -y, nodes WheelFrontL...),
    // for when the assets aren't downloaded
    static plainCar() {
        const views = [], accessors = [], chunks = [];
        let offset = 0;
        const view = (arr, target) => {
            views.push({ buffer: 0, byteOffset: offset, byteLength: arr.byteLength, target });
            chunks.push([offset, arr]);
            offset += Math.ceil(arr.byteLength / 4) * 4;
            return views.length - 1;
        };
        const primitive = (g, material) => {
            const pos = new Float32Array(g.pos), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < pos.length; i++) { mn[i % 3] = Math.min(mn[i % 3], pos[i]); mx[i % 3] = Math.max(mx[i % 3], pos[i]); }
            accessors.push({ bufferView: view(pos, 34962), componentType: 5126, count: pos.length / 3, type: "VEC3", min: mn, max: mx });
            accessors.push({ bufferView: view(new Float32Array(g.nor), 34962), componentType: 5126, count: pos.length / 3, type: "VEC3" });
            accessors.push({ bufferView: view(new Uint16Array(g.idx), 34963), componentType: 5123, count: g.idx.length, type: "SCALAR" });
            const a = accessors.length;
            return { attributes: { POSITION: a - 3, NORMAL: a - 2 }, indices: a - 1, material };
        };
        const geo = () => ({ pos: [], nor: [], idx: [] });
        const quad = (g, a, b, c, d, n) => {
            const k = g.pos.length / 3;
            for (const v of [a, b, c, d]) { g.pos.push(...v); g.nor.push(...n); }
            g.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
        };
        const box = (g, x0, y0, z0, x1, y1, z1, top) => {
            const t = top || 0;     // the top face narrower by t on x and y (a slanted cabin)
            const P = (x, y, z) => [x == x0 ? x0 + (z == z1 ? t : 0) : x1 - (z == z1 ? t : 0), y == y0 ? y0 + (z == z1 ? t : 0) : y1 - (z == z1 ? t : 0), z];
            const n = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
                const r = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...r); return r.map((x) => x / l); };
            const F = (a, b, c, d) => quad(g, a, b, c, d, n(a, b, c));
            const c = [P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0), P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)];
            F(c[0], c[3], c[2], c[1]); F(c[4], c[5], c[6], c[7]); F(c[0], c[1], c[5], c[4]);
            F(c[2], c[3], c[7], c[6]); F(c[1], c[2], c[6], c[5]); F(c[3], c[0], c[4], c[7]);
        };
        const wheel = (g, r, w, n) => {
            for (let i = 0; i < n; i++) {
                const a = i / n * 2 * Math.PI, b = (i + 1) / n * 2 * Math.PI, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
                quad(g, [-w, r * ca, r * sa], [-w, r * cb, r * sb], [w, r * cb, r * sb], [w, r * ca, r * sa], [0, Math.cos((a + b) / 2), Math.sin((a + b) / 2)]);
                for (const x of [-w, w]) {
                    const k = g.pos.length / 3;
                    g.pos.push(x, 0, 0, x, r * ca, r * sa, x, r * cb, r * sb); g.nor.push(Math.sign(x), 0, 0, Math.sign(x), 0, 0, Math.sign(x), 0, 0);
                    g.idx.push(...(x > 0 ? [k, k + 1, k + 2] : [k, k + 2, k + 1]));
                }
            }
        };
        const body = geo(), glass = geo(), tail = geo(), head = geo(), tyre = geo(), rim = geo();
        box(body, -0.86, -2.25, 0.28, 0.86, 2.2, 0.78);
        box(body, -0.84, -2.15, 0.78, 0.84, 2.1, 0.95, 0.06);
        box(glass, -0.76, -0.75, 0.95, 0.76, 1.15, 1.32, 0.22);
        box(tail, -0.8, 2.2, 0.66, -0.35, 2.23, 0.76); box(tail, 0.35, 2.2, 0.66, 0.8, 2.23, 0.76);
        box(head, -0.8, -2.28, 0.62, -0.45, -2.25, 0.7); box(head, 0.45, -2.28, 0.62, 0.8, -2.25, 0.7);
        wheel(tyre, 0.36, 0.12, 24); wheel(rim, 0.24, 0.125, 12);
        const materials = [
            { name: "paint", pbrMetallicRoughness: { baseColorFactor: [0.45, 0.015, 0.02, 1], metallicFactor: 0.2, roughnessFactor: 0.4 },
              extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.03 } } },
            { name: "glass", pbrMetallicRoughness: { baseColorFactor: [0.02, 0.022, 0.025, 1], metallicFactor: 0, roughnessFactor: 0.05 } },
            { name: "tail", pbrMetallicRoughness: { baseColorFactor: [0.2, 0, 0, 1], metallicFactor: 0, roughnessFactor: 0.3 }, emissiveFactor: [2, 0.05, 0.02] },
            { name: "head", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.2 }, emissiveFactor: [1.5, 1.5, 1.3] },
            { name: "tyre", pbrMetallicRoughness: { baseColorFactor: [0.02, 0.02, 0.02, 1], metallicFactor: 0, roughnessFactor: 0.9 } },
            { name: "rim", pbrMetallicRoughness: { baseColorFactor: [0.35, 0.35, 0.37, 1], metallicFactor: 1, roughnessFactor: 0.45 } }
        ];
        const meshes = [
            { primitives: [primitive(body, 0), primitive(glass, 1), primitive(tail, 2), primitive(head, 3)] },
            { primitives: [primitive(tyre, 4), primitive(rim, 5)] }
        ];
        const W = [["WheelFrontL", 0.9, -1.45], ["WheelFrontR", -0.9, -1.45], ["WheelRearL", 0.9, 1.35], ["WheelRearR", -0.9, 1.35]];
        const nodes = [{ name: "Body", mesh: 0, matrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1], children: [1, 2, 3, 4] }]
            .concat(W.map(([name, x, y]) => ({ name, mesh: 1, translation: [x, y, 0.36] })));
        const buffer = new Uint8Array(offset);
        for (const [o, arr] of chunks) buffer.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), o);
        const json = { scenes: [{ nodes: [0] }], scene: 0, nodes, meshes, materials, accessors, bufferViews: views, buffers: [{ byteLength: offset }] };
        return [json, [buffer.buffer]];
    }
    // The physics uses the wheels of the model
    fit(V) {
        if (this.wheels.length != 4) return;
        const order = ["WheelFrontL", "WheelFrontR", "WheelRearL", "WheelRearR"];
        V.wheels = order.map((name) => { const w = this.wheels.find((x) => x.node.name == name); return [w.pos[0], w.pos[2], w.front]; });
        V.radius = this.wheels[0].radius;
    }
    // Sets the wheel matrices (spin, steering, suspension) and returns the world matrix of the root
    // car: { matrix(), steer (positive right), spin[4], hang[4] (optional) }. Returns { world, overrides }: the matrix
    // of the model and the matrices of its wheel nodes, for this car only (the model can be drawn for several cars),
    // kept on the car and updated in place
    pose(car) {
        let P = car.poseCache;
        if (!P || P.model !== this) P = car.poseCache = { model: this, world: new Float32Array(16), overrides: {} };
        const S1 = CarModel.S1, S2 = CarModel.S2;
        for (let k = 0; k < this.wheels.length; k++) {
            const w = this.wheels[k], i = w.slot;
            // In the space of the parent (Z up, the front toward -y, the left toward +x): the axle is x, the
            // steering axis z. The wheel node has its own rotation, so the turns are made around its center there
            const c = w.parentCenter, drop = (car.hang ? car.hang[i] - VEHICLE.radius : 0);
            const m = M4.translation(c[0], c[1], c[2] + drop, S1);
            if (w.front) M4.multiply(m, M4.rotationZ(-car.steer, S2), m);
            M4.multiply(m, M4.rotationX(car.spin[i], S2), m);
            M4.multiply(m, M4.translation(-c[0], -c[1], -c[2], S2), m);
            M4.multiply(m, w.node.local, P.overrides[w.node.index] || (P.overrides[w.node.index] = new Float32Array(16)));
        }
        M4.multiply(car.matrix(), M4.translation(0, this.lift, 0, S2), P.world);
        return P;
    }
}
CarModel.S1 = new Float32Array(16);
CarModel.S2 = new Float32Array(16);
