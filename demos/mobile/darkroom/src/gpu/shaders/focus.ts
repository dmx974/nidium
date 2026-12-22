/* Tilt shift and lens blur: a disc of taps at a smaller size, highlights weighted up, mixed by the circle of confusion. */
import { COMMON, VERTEX } from "./common.ts";

const COC = `
struct U { center: vec2f, angle: f32, size: f32, amount: f32, mode: f32, aspect: f32, pad: f32 };
@group(0) @binding(0) var<uniform> u: U;
fn coc(uv: vec2f) -> f32 {
    let q = (uv - u.center) * vec2f(u.aspect, 1.0);
    if (u.mode < 1.5) {
        let d = abs(dot(q, vec2f(-sin(u.angle), cos(u.angle))));
        return smoothstep(u.size * 0.5, u.size * 0.5 + 0.28, d);
    }
    return smoothstep(u.size * 0.65, u.size * 0.65 + 0.35, length(q));
}
`;

export const FOCUS_BLUR: string = VERTEX + COMMON + COC + `
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f {
    let here = coc(v.uv);
    let dims = vec2f(textureDimensions(src));
    let radius = here * u.amount * 0.028 * max(dims.x, dims.y);
    var sum = vec3f(0.0);
    var total = 0.0;
    let turn = hash(vec2u(v.pos.xy)) * 6.2831853;
    for (var i = 0; i < 64; i++) {
        let r = sqrt((f32(i) + 0.5) / 64.0);
        let a = f32(i) * 2.3999632 + turn * 0.12;
        let at = v.uv + vec2f(cos(a), sin(a)) * r * radius / dims;
        let c = toLinear(textureSampleLevel(src, smp, at, 0.0).rgb);
        /* What is in focus does not bleed into what is not */
        let w = (0.05 + min(1.0, coc(at) / max(here, 0.001))) * (1.0 + 3.0 * pow(dot(c, LUMA), 3.0));
        sum += c * w;
        total += w;
    }
    return vec4f(toSrgb(sum / total), 1.0);
}
`;

export const FOCUS_MIX: string = VERTEX + COC + `
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var sharp: texture_2d<f32>;
@group(0) @binding(3) var soft: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f {
    let c = textureLoad(sharp, vec2i(v.pos.xy), 0);
    let k = smoothstep(0.0, 0.22, coc(v.uv)) * step(0.001, u.amount);
    return vec4f(mix(c.rgb, textureSampleLevel(soft, smp, v.uv, 0.0).rgb, k), c.a);
}
`;
