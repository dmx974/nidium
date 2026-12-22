/*
 * The temporal antialiasing, which also makes the picture bigger than what was drawn.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_QUAD } from "./screen.ts";

export const WGSL_TAA = WGSL_FRAME + WGSL_QUAD + `
@group(1) @binding(0) var colTex: texture_2d<f32>;
@group(1) @binding(1) var velTex: texture_2d<f32>;
@group(1) @binding(2) var depthTex: texture_depth_2d;
@group(1) @binding(3) var histTex: texture_2d<f32>;
@group(1) @binding(4) var smp: sampler;
@group(1) @binding(5) var<storage, read> expo: vec4f;       // the exposure: what is bright counts as it will show
fn ycc(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25))); }
fn rgb(c: vec3f) -> vec3f { let t = c.x - c.z; return vec3f(t + c.y, c.x + c.z, t - c.y); }
fn tone(cIn: vec3f) -> vec3f { let c = cIn * expo.x; return c / (1.0 + lum(c)); }
fn untone(c: vec3f) -> vec3f { return c / max(1.0 - lum(c), 0.004) / expo.x; }
fn history(uv: vec2f) -> vec3f {                      // Catmull-Rom in 5 reads: a bilinear one would blur at each frame
    let s = vec2f(textureDimensions(histTex)); let p = uv * s; let c = floor(p - 0.5) + 0.5; let f = p - c;
    let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f); let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
    let w12 = w1 + w2; let t0 = (c - 1.0) / s; let t3 = (c + 2.0) / s; let t12 = (c + w2 / w12) / s;
    var r = textureSampleLevel(histTex, smp, vec2f(t12.x, t0.y), 0.0).rgb * w12.x * w0.y + textureSampleLevel(histTex, smp, vec2f(t0.x, t12.y), 0.0).rgb * w0.x * w12.y
        + textureSampleLevel(histTex, smp, t12, 0.0).rgb * w12.x * w12.y + textureSampleLevel(histTex, smp, vec2f(t3.x, t12.y), 0.0).rgb * w3.x * w12.y
        + textureSampleLevel(histTex, smp, vec2f(t12.x, t3.y), 0.0).rgb * w12.x * w3.y;
    let w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y; return max(r / w, vec3f(0.0));
}
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let rs = fr.size.xy; let p = (i.uv + fr.jitter.xy) * rs; let c = vec2i(floor(p)); let mx = vec2i(rs) - 1;
    var sum = vec3f(0.0); var ws = 0.0; var m1 = vec3f(0.0); var m2 = vec3f(0.0); var best = 0.0; var bd = -1.0; var bp = c;
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
        let q = clamp(c + vec2i(x, y), vec2i(0), mx); let s = ycc(tone(textureLoad(colTex, q, 0).rgb)); let d = vec2f(q) + 0.5 - p; let w = exp(-2.4 * dot(d, d));
        sum += s * w; ws += w; m1 += s; m2 += s * s; best = max(best, w); let z = textureLoad(depthTex, q, 0); if (z > bd) { bd = z; bp = q; }
    } }
    let cur = sum / ws; m1 /= 9.0; let sd = sqrt(max(m2 / 9.0 - m1 * m1, vec3f(0.0))); let vel = textureLoad(velTex, bp, 0).xy; let uv = i.uv - vel;
    if (fr.jitter.w < 0.5 || fr.jitter.z > 0.5 || any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(untone(rgb(cur)), 1.0); }
    var h = ycc(tone(history(uv))); let e = sd * 1.30 + 0.002; let o = h - m1; let k = abs(o / e); let mk = max(k.x, max(k.y, k.z)); if (mk > 1.0) { h = m1 + o / mk; }
    let sp = length(vel * rs); let a = clamp(mix(0.045, 0.16, clamp(sp * 0.04, 0.0, 1.0)) * (0.35 + best), 0.02, 0.5);
    return vec4f(untone(rgb(mix(h, cur, a))), 1.0);
}`;
