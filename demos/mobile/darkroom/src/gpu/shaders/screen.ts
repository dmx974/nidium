/* The picture on the screen: zoom and pan, before and after, clipping warnings and the mask tint. */
import { VERTEX } from "./common.ts";

export const SCREEN: string = VERTEX + `
struct U { rect: vec4f, area: vec4f, canvas: vec2f, split: f32, mode: f32, clipping: f32, tint: f32, fade: f32, pad: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var after: texture_2d<f32>;
@group(0) @binding(3) var before: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f {
    let px = v.uv * u.canvas;
    let uv = (px - u.rect.xy) / u.rect.zw;
    let ddx = vec2f(1.0 / u.rect.z, 0.0);
    let ddy = vec2f(0.0, 1.0 / u.rect.w);
    var a = textureSampleGrad(after, smp, uv, ddx, ddy);
    let b = textureSampleGrad(before, smp, uv, ddx, ddy);
    let background = vec3f(0.043, 0.043, 0.047);
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))
        || px.x < u.area.x || px.y < u.area.y || px.x > u.area.x + u.area.z || px.y > u.area.y + u.area.w) {
        return vec4f(background, 1.0);
    }
    var c = a.rgb;
    let old = u.mode == 1.0 || (u.mode == 2.0 && px.x < u.split);
    if (old) { c = b.rgb; }
    else {
        if (u.clipping > 0.5) {
            let zebra = fract((px.x + px.y) / 10.0) < 0.55;
            if (max(c.r, max(c.g, c.b)) >= 0.9975 && zebra) { c = vec3f(1.0, 0.16, 0.2); }
            if (max(c.r, max(c.g, c.b)) <= 0.0025 && zebra) { c = vec3f(0.18, 0.45, 1.0); }
        }
        if (u.tint > 0.5) { c = mix(c, vec3f(1.0, 0.2, 0.32), a.a * 0.5); }
    }
    return vec4f(mix(background, c, u.fade), 1.0);
}
`;
