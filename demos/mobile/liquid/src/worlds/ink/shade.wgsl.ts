/*
 * The same ink, seen four ways: in a sheet of paper that drinks it, as light, as a film of oil on black water, as a
 * smoke with a lamp in it. |P.look| says how much of each, so that one becomes another.
 */
import { SHARED } from "./shared.wgsl.ts";

export const SHADE = `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var smp : sampler;
@group(0) @binding(3) var ink : texture_2d<f32>;
` + SHARED + `
fn read(uv : vec2f) -> vec4f { return textureSampleLevel(ink, smp, uv, 0.0); }
fn amount(uv : vec2f) -> f32 { return read(uv).w; }
fn fibres(p : vec2f) -> f32 {
    // Long threads that cross, over a softer tooth
    let a = noise2(vec2f(p.x * 0.10 + fbm2(p * 0.03) * 4.0, p.y * 0.9));
    let b = noise2(vec2f(p.y * 0.08 - p.x * 0.04, p.x * 0.8 + p.y * 0.3) + 31.0);
    return 0.42 * a + 0.33 * b + 0.25 * noise2(p * 1.7);
}
fn paper(uv : vec2f, dye : vec4f, slope : vec2f) -> vec3f {
    let p = uv * F.view.xy;
    let f = fibres(p);
    let e = vec2f(fibres(p + vec2f(0.8, 0)) - f, fibres(p + vec2f(0, 0.8)) - f);
    let rag = fbm2(p * 0.012);
    var sheet = P.paper.rgb * (0.955 + 0.045 * rag + 0.045 * f) * (1.0 + dot(e, normalize(P.light.xy + 1e-4)) * 0.30);
    // Ink settles in the hollows of the paper, and gathers where a stain stops
    let steep = length(slope) / (dye.w + 0.12);
    let settle = (0.72 + 0.56 * f) * (1.0 + 0.85 * smoothstep(0.02, 0.22, steep));
    let wet = dye.rgb * settle;
    return sheet * exp(-wet * 1.25);
}
fn neon(uv : vec2f, dye : vec4f, slope : vec2f) -> vec3f {
    let n = normalize(vec3f(-slope * 3.0, 1.0));
    let shine = pow(max(dot(n, normalize(vec3f(P.light.xy, 0.9))), 0.0), 40.0) * smoothstep(0.02, 0.6, dye.w);
    let edge = smoothstep(0.03, 0.30, length(slope) / (dye.w + 0.05));
    let pure = dye.rgb / (1.0 + 0.30 * dye.w);
    let c = pure * (0.45 + 1.9 * edge) + pure * pure * 0.7;
    return P.paper.rgb * (1.0 - 0.6 * length(uv - 0.5)) + c + shine * 0.35 * (dye.rgb / max(dye.w, 0.2) + 0.2);
}
fn oil(uv : vec2f, dye : vec4f, slope : vec2f) -> vec3f {
    // Light that bounces on both sides of a thin film: each color is stronger at some thicknesses
    let thick = 1.0 - exp(-dye.w * 0.55);
    let n = normalize(vec3f(-slope * 2.2, 1.0));
    let look = normalize(vec3f((uv - 0.5) * vec2f(0.7, 1.0), 1.0));
    let path = (0.30 + 1.30 * thick + 0.06 * fbm2(uv * aspect() * 9.0)) * (0.75 + 0.25 * dot(n, look));
    let bands = 0.5 - 0.5 * cos(2.0 * PI * path * vec3f(1.0, 1.22, 1.52));
    let r = reflect(-look, n);
    let lamp = smoothstep(0.95, 0.15, length(r.xy - P.light.xy * 0.55)) + 0.5 * smoothstep(0.16, 0.0, abs(r.x * 0.8 + r.y + 0.55));
    let film = smoothstep(0.01, 0.20, dye.w);
    let tint = mix(vec3f(1), dye.rgb / max(dye.w, 0.05) * 1.5, 0.45);
    return P.paper.rgb + (P.paper.rgb * 2.0 + vec3f(0.10, 0.11, 0.13)) * lamp * (1.0 - film)
        + film * mix(vec3f(0.25), bands, 0.85) * tint * (0.16 + 1.7 * lamp + 0.35 * (1.0 - n.z));
}
fn smoke(uv : vec2f, dye : vec4f, jitter : f32) -> vec3f {
    // The lamp is a place in the picture: the smoke between it and here takes some of its light
    let lamp = vec2f(0.5) + P.light.xy * vec2f(0.42, 0.40);
    let way = lamp - uv;
    var shade = 0.0;
    for (var i = 0; i < 12; i++) { shade += amount(uv + way * (f32(i) + jitter) / 12.0 * 0.55); }
    let d = length(way * aspect());
    let light = P.light.z * exp(-shade * 0.22 * min(d * 2.0, 1.0)) * 3.6 / (0.55 + d * d * 1.3);
    let body = 1.0 - exp(-dye.w * 0.85);
    let tint = dye.rgb / max(dye.w, 0.02);
    let warm = mix(P.colors[0].rgb, vec3f(1), 0.55);
    return P.paper.rgb * (0.5 + 0.9 / (0.6 + d * d * 2.2)) * (1.0 - body * 0.8) + body * tint * (warm * light + vec3f(0.035, 0.05, 0.085))
        + warm * P.light.z * 0.05 / (0.10 + d * d * 7.0);
}
@fragment fn shade(s : Screen) -> @location(0) vec4f {
    let dye = max(read(s.uv), vec4f(0));
    let t = 1.0 / P.size.zw;
    // The size of a slope is the one it has for the eye, whatever the pixels of the ink
    let slope = vec2f(amount(s.uv + vec2f(t.x, 0)) - amount(s.uv - vec2f(t.x, 0)), amount(s.uv + vec2f(0, t.y)) - amount(s.uv - vec2f(0, t.y)))
        * 0.5 * min(P.size.z, P.size.w) / 720.0;
    let jitter = hash21(s.pos.xy + F.more.x * 57.0);
    var c = vec3f(0);
    if (P.look.x > 0.003) { c += P.look.x * paper(s.uv, dye, slope) * (0.72 + 0.28 * P.light.z); }
    if (P.look.y > 0.003) { c += P.look.y * neon(s.uv, dye, slope) * P.light.z * (1.0 + 0.5 * F.clock.z); }
    if (P.look.z > 0.003) { c += P.look.z * oil(s.uv, dye, slope) * P.light.z * (1.0 + 0.3 * F.clock.z); }
    if (P.look.w > 0.003) { c += P.look.w * smoke(s.uv, dye, jitter) * (1.0 + 0.4 * F.clock.w); }
    return vec4f(max(c, vec3f(0)), 1);
}
`;
