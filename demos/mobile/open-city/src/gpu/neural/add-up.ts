/*
 * The picture, from what the network tells: the last function of tools/neural/network.py. Each pixel adds up the samples
 * around it with the shape it was given, keeps what it was told to of the picture before, and takes a part of the new one.
 */
import { WGSL_FRAME } from "../shaders/frame.ts";
import { WGSL_QUAD } from "../shaders/screen.ts";
import { TELLS_VECTORS } from "./layers.ts";

export function wgslAddUp(half: boolean): string {
    return `${half ? "enable f16;\nalias F = f16; alias V2 = vec2<f16>; alias V3 = vec3<f16>; alias V = vec4<f16>;" : "alias F = f32; alias V2 = vec2f; alias V3 = vec3f; alias V = vec4f;"}
${WGSL_FRAME}${WGSL_QUAD}
@group(1) @binding(0) var<storage, read> told: array<V>;
@group(1) @binding(1) var<storage, read> moves: array<vec2f>;
@group(1) @binding(2) var<storage, read> expo: vec4f;
@group(1) @binding(3) var toned: texture_2d<f32>;                // the frame, in luminance and colors, with its depth
@group(1) @binding(4) var histTex: texture_2d<f32>;
@group(1) @binding(5) var smp: sampler;
fn ycc(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), (c.x - c.z) * 0.5, c.y * 0.5 - (c.x + c.z) * 0.25); }
fn rgb(c: vec3f) -> vec3f { let t = c.x - c.z; return vec3f(t + c.y, c.x + c.z, t - c.y); }
fn tone(cIn: vec3f) -> vec3f { let c = cIn * expo.x; return c / (1.0 + lum(c)); }
fn untone(c: vec3f) -> vec3f { return c / max(1.0 - lum(c), 0.004) / expo.x; }
fn sigmoid(x: f32) -> f32 { return 1.0 / (1.0 + exp(-x)); }
fn softplus(x: f32) -> f32 { return log(1.0 + exp(min(x, 30.0))); }
fn history(uv: vec2f) -> vec3f {                      // Catmull-Rom in 5 reads
    let s = vec2f(textureDimensions(histTex)); let p = uv * s; let c = floor(p - 0.5) + 0.5; let f = p - c;
    let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f); let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
    let w12 = w1 + w2; let t0 = (c - 1.0) / s; let t3 = (c + 2.0) / s; let t12 = (c + w2 / w12) / s;
    let r = textureSampleLevel(histTex, smp, vec2f(t12.x, t0.y), 0.0).rgb * w12.x * w0.y + textureSampleLevel(histTex, smp, vec2f(t0.x, t12.y), 0.0).rgb * w0.x * w12.y
        + textureSampleLevel(histTex, smp, t12, 0.0).rgb * w12.x * w12.y + textureSampleLevel(histTex, smp, vec2f(t3.x, t12.y), 0.0).rgb * w3.x * w12.y
        + textureSampleLevel(histTex, smp, vec2f(t12.x, t3.y), 0.0).rgb * w12.x * w3.y;
    return max(r / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y), vec3f(0.0));
}
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let s = vec2i(fr.size.xy); let me = vec2i(i.pos.xy); let small = me / 2; let block = small / 2;
    let at = u32(block.y * (s.x / 2) + block.x) * ${TELLS_VECTORS}u + u32((small.y & 1) * 2 + (small.x & 1)) * 2u;
    let a = vec4f(told[at]); let b = vec4f(told[at + 1u]); let shift = moves[small.y * s.x + small.x];
    let p = (vec2f(me) + 0.5) * 0.5 + fr.jitter.xy * fr.size.xy; let c = vec2i(floor(p)); let shape = vec3f(softplus(a.x + 1.2), softplus(a.y + 1.2), a.z);
    // What differs from the middle one: small numbers, that 16 bits are enough for
    let middle = textureLoad(toned, clamp(c, vec2i(0), s - 1), 0).xyz; let base = V3(middle); let off0 = V2(vec2f(c) + 0.5 - p); let k3 = V3(shape);
    var sum = V3(0.0); var weight = F(0.0); var m1 = V3(0.0); var m2 = V3(0.0);
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
        let n = V3(textureLoad(toned, clamp(c + vec2i(x, y), vec2i(0), s - 1), 0).xyz) - base; let d = off0 + V2(vec2i(x, y));
        let e = V2(k3.x * d.x + k3.z * d.y, k3.y * d.y); let w = exp(-min(dot(e, e), F(20.0))) + F(1e-4); sum += n * w; weight += w; m1 += n; m2 += n * n * F(16.0);
    } }
    let now = middle + vec3f(sum / weight); var o = now;
    if (shift.x < 8.0) {
        let apart = vec3f(m1) / 9.0; let mean = middle + apart; let room = sqrt(max(vec3f(m2) / 144.0 - apart * apart, vec3f(1e-8))) * 1.25 + 0.002;
        var was = ycc(tone(history((vec2f(me) + 0.5) * fr.size.zw * 0.5 - shift))); let off = was - mean; let k = abs(off / room); let over = max(max(k.x, max(k.y, k.z)), 1.0);
        was = mix(was, mean + off / over, sigmoid(a.w)); let n = (me.y & 1) * 2 + (me.x & 1);
        o = mix(was, now, sigmoid(b[n] - 2.0));
    }
    return vec4f(untone(clamp(rgb(o), vec3f(0.0), vec3f(0.996))), textureLoad(toned, small, 0).w);
}`;
}
