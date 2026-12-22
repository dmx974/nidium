/*
 * The temporal antialiasing, which also makes the picture bigger than what was drawn.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_QUAD } from "./screen.ts";

/*
 * A leaf thinner than a pixel is seen by one frame out of a few: the others would clip what is kept to the sky behind it. So
 * the box remembers how wide it was, in the alpha of what is kept, with how fast what was there moved: when what is there now
 * goes at another speed, something went away, and its color would stay as a trail. The memory also fades with the speed,
 * where nobody sees a leaf flicker, and faster with nothing but sky around: the glow of a lamp passes there without a speed.
 * The speed (pixels a frame) is the whole part, 3 steps for each doubling, the width is the rest
 */
const WGSL_MEMORY = `
fn remember(wide: f32, speed: f32) -> f32 { return clamp(round(log2(1.0 + 4.0 * speed) * 3.0), 0.0, 31.0) + min(wide, 0.5) * 1.9; }
fn remembered(uv: vec2f, speed: f32, sky: bool) -> f32 {
    let s = vec2f(textureDimensions(histTex)); let was = textureLoad(histTex, clamp(vec2i(uv * s), vec2i(0), vec2i(s) - 1), 0).a;
    let went = (exp2(floor(was) / 3.0) - 1.0) / 4.0; let other = abs(went - speed) - 0.35 * min(went, speed);
    return fract(was) / 1.9 * select(mix(0.96, 0.80, min(speed / 0.6, 1.0)), 0.76, sky) * (1.0 - smoothstep(0.25, 0.75, other)) * (1.0 - smoothstep(4.0, 8.0, speed));
}`;

export const WGSL_TAA = WGSL_FRAME + WGSL_QUAD + WGSL_MEMORY + `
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
    let cur = sum / ws; m1 /= 9.0; let sd = sqrt(max(m2 / 9.0 - m1 * m1, vec3f(0.0))); let vel = textureLoad(velTex, bp, 0).xy; let uv = i.uv - vel; let sp = length(vel * rs);
    if (fr.jitter.w < 0.5 || fr.jitter.z > 0.5 || any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(untone(rgb(cur)), remember(sd.x, sp)); }
    let wide = max(sd.x, remembered(uv, sp, bd <= 0.0)); var h = ycc(tone(history(uv)));
    let e = max(sd * 1.30 + 0.002, vec3f(1.0, 0.5, 0.5) * (wide * mix(1.6, 0.8, min(sp / 0.6, 1.0))));
    let o = h - m1; let k = abs(o / e); let mk = max(k.x, max(k.y, k.z)); if (mk > 1.0) { h = m1 + o / mk; }
    let a = clamp(mix(0.045, 0.16, clamp(sp * 0.04, 0.0, 1.0)) * (0.35 + best), 0.02, 0.5);
    return vec4f(untone(rgb(mix(h, cur, a))), remember(wide, sp));
}`;
