/*
 * The sky behind everything: the disk of the sun, the moon, the stars, the clouds.
 */
import { WGSL_LIGHT } from "./light.ts";

export const WGSL_SKY = WGSL_LIGHT + `
struct VOut { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
    let p = vec2f(f32((i << 1) & 2), f32(i & 2)) * 2.0 - 1.0; return VOut(vec4f(p, 0.0, 1.0), p);
}
fn stars(d: vec3f) -> vec3f {
    let q = d * 160.0; let c = floor(q); let h = hash31(c); let f = length(fract(q) - 0.5 - (vec3f(hash31(c + 1.0), hash31(c + 2.0), hash31(c + 3.0)) - 0.5) * 0.6);
    return mix(vec3f(1.0, 0.85, 0.7), vec3f(0.7, 0.85, 1.0), hash31(c + 5.0)) * step(0.985, h) * smoothstep(0.16, 0.0, f) * (0.4 + 2.4 * fract(h * 900.0));
}
fn whole(d: vec3f) -> vec3f {
    var c = skyClear(d); let k = cloudAt(d);
    if (d.y > 0.0) {
        let a = dot(d, fr.sun.xyz); let r = acos(clamp(a, -1.0, 1.0));
        c += light.sun.rgb * (26.0 * (1.0 - smoothstep(0.0085, 0.0105, r)) + 0.35 * exp(-r * 32.0) + 0.05 * exp(-r * 7.0));
        c += stars(d) * fr.env.x * smoothstep(0.0, 0.3, d.y) * 0.35;
        if (fr.key.w < 0.5) {
            let m = acos(clamp(dot(d, fr.key.xyz), -1.0, 1.0)); let t = tnoiseL(d.xy * 9.0);
            c += vec3f(0.9, 0.95, 1.0) * fr.env.x * (1.6 * (1.0 - smoothstep(0.0150, 0.0165, m)) * (0.55 + 0.7 * t) + 0.03 * exp(-m * 9.0));
        }
    }
    if (d.y > -0.01) { c = c * k.a + k.rgb * (1.0 + fr.more.x * 6.0); }
    return c + fr.more.x * vec3f(0.35, 0.4, 0.6);
}
fn tnoiseL(p: vec2f) -> f32 { return textureSampleLevel(noiseTex, smpR, p * 0.3, 0.0).r; }
fn dirOf(ndc: vec2f) -> vec3f { let q = fr.invViewProj * vec4f(ndc, 0.01, 1.0); return normalize(q.xyz / q.w - fr.cam.xyz); }
@fragment fn fs(i: VOut) -> GOut {
    let d = dirOf(i.ndc); let far = fr.cam.xyz + d * 1e5;
    return GOut(vec4f(min(whole(d), vec3f(600.0)), 0.0), vec4f(0.5, 0.5, 1.0, 0.0), velocity(fr.viewProjU * vec4f(far, 1.0), fr.prevViewProj * vec4f(far, 1.0)), vec4f(0.0));
}
@fragment fn env(i: VOut) -> @location(0) vec4f {
    let d = dirOf(i.ndc); return vec4f(min(whole(d), vec3f(60.0)), 1.0);
}`;
