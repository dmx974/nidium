/*
 * What is out of focus: each point spreads in a disk, as wide as it is far from what the lens looks at. Only for the
 * scenes that ask for it, at half the size of the picture.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_QUAD } from "./screen.ts";

export const WGSL_FOCUS = WGSL_FRAME + WGSL_QUAD + `
@group(1) @binding(0) var src: texture_2d<f32>;
@group(1) @binding(1) var depthTex: texture_depth_2d;
@group(1) @binding(2) var smp: sampler;
@group(1) @binding(3) var<uniform> u: vec4f;                // focus (m), aperture, exposure bias, unused
@group(1) @binding(4) var<storage, read> expo: vec4f;
const WIDEST = 0.030;                                       // of the height of the picture
fn spread(uv: vec2f) -> f32 {                               // behind what is sharp: over 0
    let z = 0.12 / max(textureLoad(depthTex, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * fr.size.xy), 0), 1e-6);
    return clamp((1.0 / u.x - 1.0 / z) * 0.055 * u.y, -WIDEST, WIDEST);
}
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let mine = spread(i.uv); let asp = vec2f(fr.size.y * fr.size.z, 1.0); let turn = ign(i.pos.xy) * 6.2831853; let count = select(44, 26, fr.detail.x < 0.5);
    // No wider than the widest disk around: the samples then are close enough to each other
    var wide = abs(mine); for (var k = 0; k < 12; k++) { let a = f32(k) * 2.399963 + turn; wide = max(wide, abs(spread(i.uv + vec2f(cos(a), sin(a)) * sqrt((f32(k) + 0.5) / 12.0) * WIDEST * asp))); }
    if (wide < 0.0006) { return vec4f(textureSampleLevel(src, smp, i.uv, 0.0).rgb, 0.0); }
    let soft = wide * 0.09 + 0.0004;
    var sum = textureSampleLevel(src, smp, i.uv, 0.0).rgb; sum = sum / (1.0 + lum(sum) * expo.x * 0.12); var w = 1.0; var cover = abs(mine);
    for (var k = 0; k < count; k++) {
        let r = sqrt((f32(k) + 0.5) / f32(count)) * wide; let a = f32(k) * 2.399963 + turn; let q = i.uv + vec2f(cos(a), sin(a)) * r * asp;
        // A point gets there when its own disk is wide enough; one behind what is here isn't wider than what is here
        let other = spread(q); let s = select(abs(other), min(abs(other), abs(mine)), other > mine); let m = smoothstep(r - soft, r + soft * 0.2, s);
        if (m <= 0.0) { continue; }
        let c = textureSampleLevel(src, smp, q, 0.0).rgb; sum += c / (1.0 + lum(c) * expo.x * 0.12) * m; w += m; if (other < 0.0) { cover = max(cover, abs(other) * m); }
    }
    let c = sum / w; return vec4f(c / max(1.0 - lum(c) * expo.x * 0.12, 0.05), smoothstep(0.0008, 0.0035, cover));
}`;
