/*
 * The clouds, ray marched in a map of the dome of the sky, a slice of it at each frame.
 */
import { WGSL_SKYMAP } from "./sky-map.ts";
import { WGSL_ATM } from "./atmosphere.ts";

export const WGSL_CLOUDS = WGSL_ATM + WGSL_SKYMAP + `
struct In { sun: vec4f, key: vec4f, wind: vec4f, part: vec4f };     // key.w: 1 the sun; wind: offset, cover, storm; part: y0, layer, night
struct Light { sh: array<vec4f, 9>, key: vec4f, sun: vec4f, zenith: vec4f, horizon: vec4f };
@group(0) @binding(0) var dst: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(1) var<uniform> u: In;
@group(0) @binding(2) var noise: texture_3d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var<storage, read> light: Light;
@group(0) @binding(5) var skyTex: texture_2d<f32>;
@group(0) @binding(6) var smpC: sampler;
const BASE = 1.1; const TOP = 3.3;
fn density(p: vec3f, fine: bool) -> f32 {
    let h = (length(p) - RG - BASE) / (TOP - BASE);
    if (h < 0.0 || h > 1.0) { return 0.0; }
    let q = p.xz + u.wind.xy + vec2f(h * 0.4, 0.0);
    let n = textureSampleLevel(noise, smp, vec3f(q.x, h * 2.2, q.y) * vec3f(0.135, 0.42, 0.135), 0.0);
    let big = textureSampleLevel(noise, smp, vec3f(q.x * 0.021, 0.37, q.y * 0.021), 0.0).a;
    let cover = clamp(u.wind.z * 1.25 + (big - 0.5) * 1.6 * (1.0 - u.wind.z * 0.8), 0.0, 1.0);
    let shape = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.25 + big * 0.4 + u.wind.w * 0.3, 1.0, h));
    var d = clamp(n.r * shape - (1.0 - cover) * 0.92 + 0.04, 0.0, 1.0);
    if (fine && d > 0.0) {
        let f = textureSampleLevel(noise, smp, vec3f(q.x, h * 2.0, q.y) * vec3f(0.62, 0.8, 0.62), 0.0);
        d = max(d - (1.0 - f.b) * 0.42 * (1.0 - d) - (1.0 - f.g) * 0.10, 0.0);
    }
    return d * (5.0 + u.wind.w * 6.0);
}
fn hg(c: f32, g: f32) -> f32 { return 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let size = vec2f(textureDimensions(dst));
    let px = vec2f(f32(id.x), f32(id.y) + u.part.x);
    let uv = (px + 0.5) / size;
    var d = domeDir(uv);
    d.y = max(d.y, 0.012); d = normalize(d);
    let ro = vec3f(0.0, RG + 0.02, 0.0);
    let t0 = hit(ro, d, RG + BASE); let t1 = min(hit(ro, d, RG + TOP), t0 + 14.0);
    let steps = 72; let e = (t1 - t0) / f32(steps);
    // Hardly any noise: the map lasts for seconds, and the noise would be seen as strokes
    let jit = 0.4 + 0.2 * fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));
    let c = dot(d, u.key.xyz);
    let ph = mix(hg(c, 0.72), hg(c, -0.18), 0.35) + 0.55 * hg(c, 0.94) ;
    // The sun up there: most of the haze that reddens it is under the clouds
    let high = select(light.key.rgb, SUN_E * pow(max(light.key.rgb / SUN_E, vec3f(1e-5)), vec3f(0.62)), u.key.w > 0.5) * mix(1.0, 0.35, u.part.z);
    let amb = light.zenith.rgb * 0.62 + light.horizon.rgb * 0.3;
    var tr = 1.0; var col = vec3f(0.0); var dist = 0.0; var ws = 0.0;
    for (var i = 0; i < steps; i++) {
        let t = t0 + (f32(i) + jit) * e; let p = ro + d * t;
        let s = density(p, true);
        if (s > 0.01) {
            var o = 0.0; var st = 0.07; var q = p;
            for (var k = 0; k < 5; k++) { q += u.key.xyz * st; o += density(q, k < 2) * st; st *= 1.75; }
            let h = clamp((length(p) - RG - BASE) / (TOP - BASE), 0.0, 1.0);
            // Beer's law, with the light that is scattered several times (wider and weaker at each octave)
            let b = exp(-o * 2.2) * ph + exp(-o * 0.55) * 0.055 + exp(-o * 0.16) * 0.016;
            let powder = 1.0 - exp(-s * 1.6) * 0.65;
            let lit = high * b * powder * 2.4 + amb * (0.35 + 0.65 * h) * 0.55;
            let a = exp(-s * e * 2.4);
            col += tr * (1.0 - a) * lit; ws += tr * (1.0 - a); dist += tr * (1.0 - a) * t; tr *= a;
            if (tr < 0.02) { break; }
        }
    }
    // High and thin: a veil of ice
    let hi = hit(ro, d, RG + 8.0); let hp = (ro + d * hi).xz * 0.022 + u.wind.xy * 0.03;
    let ci = textureSampleLevel(noise, smp, vec3f(hp.x * 1.0, 0.7, hp.y * 2.6), 0.0).a * textureSampleLevel(noise, smp, vec3f(hp * 0.35, 0.2).xzy, 0.0).a;
    let veil = smoothstep(0.24, 0.55, ci) * 0.42 * (1.0 - u.wind.w);
    col += tr * veil * (high * (hg(c, 0.6) * 0.8 + 0.05) + amb * 0.3); tr *= 1.0 - veil;
    // Far clouds go into the haze of the horizon
    let far = select(0.0, dist / max(ws, 1e-4), ws > 0.0);
    let fade = 1.0 - exp(-pow(far / 26.0, 1.3)); let low = smoothstep(0.012, 0.05, d.y);
    let air = textureSampleLevel(skyTex, smpC, skyUV(d, u.sun.xyz), 0.0).rgb;
    col = mix(col, air * (1.0 - tr), fade); 
    col *= low; tr = mix(1.0, tr, low);
    textureStore(dst, vec2u(px), i32(u.part.y), vec4f(col, tr));
}`;
