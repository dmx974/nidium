/*
 * The light of the scene: the sky as it is read from its tables, what the walls and the ground send back, the shadows,
 * the haze, and what a shader of the scene writes. What a surface does with it is in material.ts. The shadow passes
 * don't have it.
 */
import { WGSL_LAMP_GRID } from "../../world/lamps.ts";
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_MATERIAL } from "./material.ts";
import { WGSL_PROBE_SPACE } from "./probe-space.ts";
import { WGSL_SKYMAP } from "./sky-map.ts";


export const WGSL_LIGHT = WGSL_FRAME + WGSL_SKYMAP + WGSL_PROBE_SPACE + `
${WGSL_LAMP_GRID}
struct Light { sh: array<vec4f, 9>, key: vec4f, sun: vec4f, zenith: vec4f, horizon: vec4f };
struct Spot { pos: vec4f, dir: vec4f, col: vec4f };          // w: range, cosine of the cone (-1: a point), unused
struct Spots { count: vec4f, list: array<Spot, 12> };
@group(0) @binding(1) var<storage, read> light: Light;
@group(0) @binding(2) var skyTex: texture_2d<f32>;
@group(0) @binding(3) var cloudTex: texture_2d_array<f32>;
@group(0) @binding(4) var envTex: texture_cube<f32>;
@group(0) @binding(5) var shadowTex: texture_depth_2d_array;
@group(0) @binding(6) var smpC: sampler;                    // linear, clamped
@group(0) @binding(7) var smpR: sampler;                    // linear, repeated, anisotropic
@group(0) @binding(8) var smpS: sampler_comparison;
@group(0) @binding(9) var noiseTex: texture_2d<f32>;        // tiles: value noise, ridges, cells, white
@group(0) @binding(10) var signTex: texture_2d<f32>;
@group(0) @binding(11) var<storage, read> lamps: array<vec4f>;      // position + reach, color + kind
@group(0) @binding(12) var<storage, read> lampGrid: array<u32>;     // the lamps of each cell of the ground
@group(0) @binding(13) var<uniform> spots: Spots;
@group(0) @binding(14) var probeR: texture_3d<f32>;         // the light around each place of the city: mean, then direction
@group(0) @binding(15) var probeG: texture_3d<f32>;
@group(0) @binding(16) var probeB: texture_3d<f32>;

fn skyClear(d: vec3f) -> vec3f { return textureSampleLevel(skyTex, smpC, skyUV(d, fr.sun.xyz), 0.0).rgb + fr.env.x * nightGlow(d); }
fn cloudAt(d: vec3f) -> vec4f {
    let uv = domeUV(d);
    let a = textureSampleLevel(cloudTex, smpC, uv, i32(fr.wind.w) % 3, 0.0);
    let b = textureSampleLevel(cloudTex, smpC, uv, (i32(fr.wind.w) + 1) % 3, 0.0);
    return mix(a, b, fract(fr.wind.w));
}
// The sky without the disk of the sun
fn sky(d: vec3f) -> vec3f {
    let c = skyClear(d);
    if (d.y < -0.01) { return c; }
    let k = cloudAt(d);
    return c * k.a + k.rgb;
}
fn irradiance(n: vec3f) -> vec3f {          // over PI: times an albedo it's the light that leaves
    let s = light.sh[0].rgb + light.sh[1].rgb * n.y + light.sh[2].rgb * n.z + light.sh[3].rgb * n.x
        + light.sh[4].rgb * n.x * n.y + light.sh[5].rgb * n.y * n.z + light.sh[6].rgb * (3.0 * n.z * n.z - 1.0)
        + light.sh[7].rgb * n.x * n.z + light.sh[8].rgb * (n.x * n.x - n.y * n.y);
    return max(s, vec3f(0.0));
}

// The same with what is around a place: the sky it sees, and the sun on the walls and the ground next to it
// How much of something a pixel covers: use it in place of fwidth(), the picture that is made of the frames has more pixels
fn footprint(x: f32) -> f32 { return fwidth(x) * fr.detail.w; }
fn around(c: vec4f, n: vec3f) -> f32 {              // from two bands to the light a surface gets, never under 0 (Geomerics)
    let m = max(length(c.xyz), 1e-6); let r = min(m / max(c.w, 1e-6), 0.98); let q = 0.5 + 0.5 * dot(c.xyz / m, n);
    let p = 1.0 + 2.0 * r; let a = (1.0 - r) / (1.0 + r); return c.w * (a + (1.0 - a) * (p + 1.0) * pow(q, p));
}
fn ambient(p: vec3f, n: vec3f) -> vec3f {
    let q = probeUV(p + n * vec3f(3.0, 1.0, 3.0)); let e = min(min(q.x, 1.0 - q.x), min(q.z, 1.0 - q.z)); let k = smoothstep(0.0, 0.03, e) * smoothstep(1.0, 0.9, q.y);
    if (k <= 0.0) { return irradiance(n); }
    let c = vec3f(around(textureSampleLevel(probeR, smpC, q.xzy, 0.0), n), around(textureSampleLevel(probeG, smpC, q.xzy, 0.0), n), around(textureSampleLevel(probeB, smpC, q.xzy, 0.0), n));
    return mix(irradiance(n), c, k);
}

const SHADOW_DEPTH = 640.0;                         // meters a cascade is deep (REACH in views.ts)
fn cascadeSoft(p: vec3f, n: vec3f, i: i32, rnd: f32, count: i32) -> f32 {
    let unit = fr.detail.y; let texel = fr.split[i] * 2.0 * unit; let slope = 1.0 - max(dot(n, fr.key.xyz), 0.0);
    let q = fr.shadow[i] * vec4f(p + n * texel * (0.6 + 1.2 * slope), 1.0); let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
    let least = select(1.2, 1.6, i == 0 || i == 3); var r = least;
    if (i == 0 || (i != 2 && count > 5)) {
        // How far what hides the sun is: the edge of its shadow widens with it, the sun is half a degree wide
        // (a frond ten meters up: 9 cm). A phone looks at two places, near enough for a palm
        let reads = select(5, 2, count == 5); let reach = min(select(0.35, 0.15, count == 5) / texel, 22.0); let size = vec2f(textureDimensions(shadowTex)); var sum = 0.0; var found = 0.0;
        for (var k = 0; k < reads; k++) {
            let a = (f32(k) + rnd) * 2.399963; let d = sqrt((f32(k) + rnd / 6.2831853) / f32(reads)) * reach * unit;
            let z = textureLoad(shadowTex, vec2i(clamp(uv + vec2f(cos(a), sin(a)) * d, vec2f(0.0), vec2f(0.9999)) * size), i, 0);
            if (z < q.z - (0.02 + texel) / SHADOW_DEPTH) { sum += z; found += 1.0; }
        }
        if (found > 0.0) { r = clamp((q.z - sum / found) * SHADOW_DEPTH * 0.0075 * (1.0 + 2.0 * fr.env.w) / texel, least, reach); }
    }
    let bias = (0.004 + texel * (0.4 + 0.35 * r * slope)) / SHADOW_DEPTH; var s = 0.0;
    for (var k = 0; k < count; k++) {
        let a = (f32(k) + rnd) * 2.399963; let d = sqrt((f32(k) + 0.5) / f32(count)) * r * unit;
        s += textureSampleCompareLevel(shadowTex, smpS, uv + vec2f(cos(a), sin(a)) * d, i, q.z - bias);
    }
    return s / f32(count);
}
fn cascade(p: vec3f, n: vec3f, i: i32, rnd: f32) -> f32 { return cascadeSoft(p, n, i, rnd, 5); }
fn sunShadow(p: vec3f, n: vec3f, px: vec2f) -> f32 {
    let d = distance(p, fr.player.xyz); let rnd = ign(px); let e = 0.9 - rnd * 0.12;                // the cascades meet in a dither
    let count = select(select(12, 8, fr.detail.x < 1.5), 5, fr.detail.x < 0.5);
    if (d < fr.split.x * e) {
        var s = cascadeSoft(p, n, 0, rnd * 6.2831853, count);
        if (s > 0.0 && fr.detail.z > 0.5) {             // the one around who is looked at, for what is small
            let q = fr.shadow[3] * vec4f(p, 1.0);
            if (max(abs(q.x), abs(q.y)) < 0.96) { s = min(s, cascadeSoft(p, n, 3, rnd * 6.2831853, count)); }
        }
        return s;
    }
    if (d < fr.split.y * e) { return cascadeSoft(p, n, 1, rnd * 6.2831853, count); }
    if (d < fr.split.z * 0.95) { return mix(cascadeSoft(p, n, 2, rnd * 6.2831853, 5), 1.0, smoothstep(0.8, 0.95, d / fr.split.z)); }
    return 1.0;
}

// What a surface mirrors: the environment around the player, or the sky alone for what is far (s.sky)
fn mirrored(r: vec3f, rough: f32, far: f32) -> vec3f {
    let e = textureSampleLevel(envTex, smpC, r, rough * 5.0).rgb;
    if (far <= 0.0) { return e; }
    let up = normalize(vec3f(r.x, abs(r.y) + 0.02 + rough * 0.3, r.z));
    return mix(e, mix(sky(up), light.horizon.rgb, rough), far);
}
// The haze between the eye and a point: what it hides and what it adds, brighter toward the sun. It leaves the street clear
// and closes behind it (the square of the distance): a third of a kilometer away half of the contrast is gone, and what
// is far takes the color of the sky over it
const HAZE = 0.0028; const HAZE_TOP = 75.0;
fn veil(dist: f32, up: f32) -> f32 {
    let a = max(fr.cam.y, 0.0) / HAZE_TOP; let k = up / HAZE_TOP;
    let path = exp(-a) * select((1.0 - exp(-dist * k)) / k, dist, abs(k) < 1e-5); let thick = path * (HAZE + max(fr.more.w - 0.00022, 0.0) * 2.6);
    // On a clear day the other shore is still a shape
    return min(1.0 - exp(-thick * thick - path * fr.more.w), 0.92 + 0.08 * fr.env.w);
}
fn hazeColor(dir: vec3f) -> vec3f {
    let up = normalize(vec3f(dir.x, max(dir.y, 0.0) + 0.035, dir.z)); let toKey = max(dot(dir, fr.key.xyz), 0.0);
    return skyClear(up) * mix(1.0, 0.75, fr.env.w) + light.horizon.rgb * 0.12 + light.key.rgb * (0.03 * (1.0 - fr.env.w) * toKey * toKey * toKey * toKey);
}
fn haze(c: vec3f, p: vec3f) -> vec3f {
    let d = p - fr.cam.xyz; let dist = length(d); let dir = d / max(dist, 1e-3); let t = veil(dist, dir.y);
    return select(mix(c, hazeColor(dir), t), c, t < 0.002);
}
// color + what the occlusion takes away of it; normal, roughness, ssr; movement; albedo + what the sun gives of the color
struct GOut { @location(0) color: vec4f, @location(1) normal: vec4f, @location(2) vel: vec2f, @location(3) base: vec4f };
fn octEncode(n: vec3f) -> vec2f {
    let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
    return select((1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)), p, n.z >= 0.0) * 0.5 + 0.5;
}
fn goutLit(c: Lit, albedo: vec3f, n: vec3f, rough: f32, ssr: f32, p: vec3f, cur: vec4f, prev: vec4f) -> GOut {
    return GOut(vec4f(min(haze(c.c, p), vec3f(600.0)), c.amb), vec4f(octEncode(n), rough, ssr), velocity(cur, prev), vec4f(sqrt(clamp(albedo, vec3f(0.0), vec3f(1.0))), c.key));
}
fn gout(s: Surf, p: vec3f, px: vec2f, cur: vec4f, prev: vec4f) -> GOut {
    return goutLit(shade(s, p, normalize(fr.cam.xyz - p), px), s.albedo * (1.0 - s.metal), s.n, s.rough, s.ssr, p, cur, prev);
}
// The same for a face of what is mirrored: only what shows in a reflection
fn envOut(s: Surf, p: vec3f) -> vec4f {
    let v = normalize(fr.cam.xyz - p); let diff = s.albedo * (1.0 - s.metal * 0.6);
    let c = diff * (light.key.rgb * max(dot(s.n, fr.key.xyz), 0.0) * cascade(p, s.n, 2, 0.5) * s.lit * 0.3183 + ambient(p, s.n) * s.ao) + s.emit
        + lampLight(p, s.n, v, s, diff, vec3f(s.f0)) + light.horizon.rgb * (s.coat + 0.3 * s.ssr) * 0.08;
    return vec4f(min(haze(c, p), vec3f(60.0)), 1.0);
}
fn tnoise(p: vec2f) -> vec4f { return textureSample(noiseTex, smpR, p); }
// The same without what makes a tile seen when it repeats: only its fine grain, around 0
fn grain(p: vec2f) -> f32 {
    let q = vec2f(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y); let r = vec2f(0.28 * p.x + 0.96 * p.y, -0.96 * p.x + 0.28 * p.y) * 0.713;
    return textureSample(noiseTex, smpR, q).r - textureSampleLevel(noiseTex, smpR, q, 6.0).r + textureSample(noiseTex, smpR, r).r - textureSampleLevel(noiseTex, smpR, r, 6.0).r;
}
` + WGSL_MATERIAL;
