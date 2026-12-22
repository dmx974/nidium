/* Noise reduction: a bilateral filter in the encoded space, flat areas smoothed and edges kept. */
import { COMMON, VERTEX } from "./common.ts";

export const DENOISE: string = VERTEX + COMMON + `
struct U { step: vec2f, sigma: f32, amount: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var src: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(src));
    let p = vec2i(v.pos.xy);
    let c = textureLoad(src, p, 0).rgb;
    let ce = toSrgb(c);
    var sum = vec3f(0.0);
    var w = 0.0;
    let r = i32(u.step.x);
    for (var y = -2; y <= 2; y++) {
        for (var x = -2; x <= 2; x++) {
            let q = clamp(p + vec2i(x, y) * r, vec2i(0), size - 1);
            let s = textureLoad(src, q, 0).rgb;
            let d = toSrgb(s) - ce;
            let k = exp(-f32(x * x + y * y) / 5.0 - dot(d, d) / (u.sigma * u.sigma));
            sum += s * k;
            w += k;
        }
    }
    return vec4f(mix(c, sum / w, u.amount), 1.0);
}
`;
