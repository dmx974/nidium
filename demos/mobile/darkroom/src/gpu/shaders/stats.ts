/* Local statistics at a small fixed size, so preview and export agree: a guided filter of the luminance and a wide blur. */
import { COMMON, VERTEX } from "./common.ts";

export const STATS: string = VERTEX + COMMON + `
struct U { step: vec2f, mode: f32, pad: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f {
    let mode = i32(u.mode);
    if (mode <= 1) {
        var moments = vec2f(0.0);
        var color = vec3f(0.0);
        for (var y = 0; y < 4; y++) {
            for (var x = 0; x < 4; x++) {
                let off = (vec2f(f32(x), f32(y)) - 1.5) * u.step;
                let c = textureSampleLevel(src, smp, v.uv + off, 0.0).rgb;
                let l = log2(dot(c, LUMA) + 0.004);
                moments += vec2f(l, l * l);
                color += c;
            }
        }
        if (mode == 0) { return vec4f(moments / 16.0, 0.0, 1.0); }
        return vec4f(color / 16.0, 1.0);
    }
    if (mode == 2) {
        var sum = vec4f(0.0);
        var w = 0.0;
        for (var i = -8; i <= 8; i++) {
            let k = exp(-f32(i * i) / 28.0);
            sum += textureSampleLevel(src, smp, v.uv + u.step * f32(i), 0.0) * k;
            w += k;
        }
        return sum / w;
    }
    let s = textureSampleLevel(src, smp, v.uv, 0.0);
    let variance = max(s.y - s.x * s.x, 0.0);
    let a = variance / (variance + 0.35);
    return vec4f(a, s.x * (1.0 - a), 0.0, 1.0);
}
`;
