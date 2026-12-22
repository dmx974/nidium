/*
 * The last pass, what a camera does with the light: the sharpness, the movement while the shutter is open, the halo of
 * the lens, the balance of its white, the film, the grain. Then the looks of the photographs, and the minimap.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_QUAD } from "./screen.ts";

export const WGSL_COMPOSITE = WGSL_FRAME + WGSL_QUAD + `
struct Blip { p: vec4f, c: vec4f };                          // x, z, kind (0 dot, 1 ring, 2 arrow), radius; color
// rect: minimap in pixels; map: center, meters per pixel, turn; sun: uv, strength; more: number of blips, fade, saturation, search radius
// white: the balance, contrast; film: black, bloom, grain, sharpness; lens: focus on, look, its amount, hurt; split: where the picture is split (-1: not), unused
struct U { rect: vec4f, map: vec4f, sun: vec4f, more: vec4f, white: vec4f, film: vec4f, lens: vec4f, split: vec4f, blips: array<Blip, 24> };
@group(1) @binding(0) var src: texture_2d<f32>;
@group(1) @binding(1) var bloom: texture_2d<f32>;
@group(1) @binding(2) var velTex: texture_2d<f32>;
@group(1) @binding(3) var smp: sampler;
@group(1) @binding(4) var<storage, read> expo: vec4f;
@group(1) @binding(5) var<uniform> u: U;
@group(1) @binding(6) var mapTex: texture_2d<f32>;
@group(1) @binding(7) var blurred: texture_2d<f32>;         // out of focus: color, how much
@group(1) @binding(8) var drawn: texture_2d<f32>;           // before the reconstruction
// Film: its three layers see a little of each other's light, so what is very bright goes to white; a curve with a foot and a shoulder
fn film(c: vec3f, contrast: f32) -> vec3f {
    let x = mat3x3f(0.8566, 0.0708, 0.0512, 0.0951, 0.8648, 0.0953, 0.0483, 0.0644, 0.8535) * max(c, vec3f(0.0));
    let s = pow(0.18, contrast) * (1.0 / 0.185 - 1.0); let y = pow(x, vec3f(contrast)); var v = y / (y + s) * 1.025;
    v = mat3x3f(1.1276, -0.0641, -0.0470, -0.0820, 1.1246, -0.0826, -0.0456, -0.0605, 1.1296) * v;
    return clamp(v, vec3f(0.0), vec3f(1.0));
}
fn encode(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
fn at(uv: vec2f) -> vec3f { return textureSampleLevel(src, smp, uv, 0.0).rgb; }
// The disk was turned from a pixel to the next: 9 of them together have no grain
fn outOfFocus(uv: vec2f) -> vec4f {
    let e = 1.0 / vec2f(textureDimensions(blurred)); var s = vec4f(0.0); var w = 0.0;
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let q = textureSampleLevel(blurred, smp, uv + vec2f(f32(x), f32(y)) * e, 0.0); let k = 0.15 + q.a; s += vec4f(q.rgb * k, q.a); w += k; } }
    return vec4f(s.rgb / w, s.a / 9.0);
}
fn minimap(base: vec3f, px: vec2f) -> vec3f {
    let r = u.rect; let c = r.xy + r.zw * 0.5; let d = px - c; let half = r.zw * 0.5; let rad = half.x; let e = length(d) - rad; if (e > 3.0) { return base; }
    let one = r.z / 110.0;                                  // a point, in pixels
    let cs = cos(u.map.w); let sn = sin(u.map.w); let q = vec2f(cs * d.x - sn * d.y, sn * d.x + cs * d.y) * u.map.z; let w = u.map.xy + q;
    var m = textureSampleLevel(mapTex, smp, (w + vec2f(140.0, 560.0)) / vec2f(840.0, 1120.0), 0.0).rgb; m = mix(base * 0.35, m, 0.86);
    if (u.more.w > 0.0) { let l = length(w - u.blips[0].p.xy); m = mix(m, vec3f(0.9, 0.18, 0.12), 0.30 * step(l, u.more.w) * (0.75 + 0.25 * sin(fr.cam.w * 6.0))); }
    for (var k = 0; k < i32(u.more.x); k++) {
        let b = u.blips[k]; var o = (b.p.xy - u.map.xy) / u.map.z; o = vec2f(cs * o.x + sn * o.y, -sn * o.x + cs * o.y);
        let l = length(o); let lim = rad - 7.0 * one; if (l > lim) { if (b.p.z < 0.5) { continue; } o *= lim / l; }
        let f = d - o; let s = b.p.w * one; var a = smoothstep(s + 0.8, s - 0.8, length(f)); var rim = smoothstep(s + 2.4 * one, s + 1.2 * one, length(f));
        if (b.p.z > 1.5 && b.p.z < 2.5) { let t = max(0.93 * abs(f.x) - 0.37 * (f.y + 1.1 * s), 0.894 * (f.y - 0.5 * s) - 0.447 * abs(f.x)); a = smoothstep(0.8, -0.8, t * 0.8); rim = smoothstep(2.6 * one, 1.0 * one, t * 0.8); }
        m = mix(m, vec3f(0.02), rim * 0.6); m = mix(m, b.c.rgb, a);
    }
    m = mix(m, vec3f(1.0), 0.75 * smoothstep(1.3 * one, 0.3 * one, abs(e + 1.0 * one))); return mix(base, m, smoothstep(0.8, -0.8, e) * u.rect.w / max(u.rect.w, 1.0));
}
// What a photograph is given, after the film
fn looked(c: vec3f, look: i32, uv: vec2f) -> vec3f {
    let l = lum(c); var o = c;
    switch (look) {
        case 1: { o = mix(vec3f(l), c, 1.18); o = pow(o, vec3f(0.94, 1.0, 1.10)) * vec3f(1.03, 1.0, 0.93); }
        case 2: { let k = dot(c, vec3f(0.38, 0.50, 0.12)); o = vec3f(smoothstep(-0.03, 1.02, k)); }
        case 3: { o = mix(vec3f(l), c, 0.72) * 0.86 + vec3f(0.085, 0.075, 0.095); o *= vec3f(1.04, 1.0, 0.94); }
        case 4: { o = mix(vec3f(l), c, 1.25); o += mix(vec3f(-0.03, 0.045, 0.07), vec3f(0.07, -0.02, 0.05), smoothstep(0.1, 0.65, l)); }
        case 5: { o = mix(vec3f(l), c, 0.55); o = mix(o, smoothstep(vec3f(0.0), vec3f(0.92), o), 0.6) * vec3f(1.05, 1.02, 0.95); }
        default: {}
    }
    return clamp(o, vec3f(0.0), vec3f(1.0));
}
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let noise = fract(52.9829189 * fract(dot(i.pos.xy, vec2f(0.06711056, 0.00583715)))); let t = 1.0 / vec2f(textureDimensions(src));
    // The fastest thing around: what moves blurs past its own edges
    var vel = vec2f(0.0); var fast = 0.0;
    if (fr.more.y > 0.0) {
        for (var k = 0; k < 5; k++) {
            let a = f32(k) * 1.2566 + noise * 6.28; let q = textureSampleLevel(velTex, smp, i.uv + vec2f(cos(a), sin(a)) * 0.007 * f32(min(k, 1)), 0.0).xy; let l = dot(q, q);
            if (l > fast) { fast = l; vel = q; }
        }
        vel *= fr.more.y; vel *= min(1.0, 0.022 / max(length(vel), 1e-5));
    }
    var c = at(i.uv); let split = u.split.x; let before = split >= 0.0 && i.uv.x < split;
    if (before) { c = textureLoad(drawn, vec2i(clamp((i.uv + fr.jitter.xy) * fr.size.xy, vec2f(0.0), fr.size.xy - 1.0)), 0).rgb; }
    else {
        if (u.film.w > 0.0) {
            let nb = (at(i.uv + vec2f(t.x, 0.0)) + at(i.uv - vec2f(t.x, 0.0)) + at(i.uv + vec2f(0.0, t.y)) + at(i.uv - vec2f(0.0, t.y))) * 0.25;
            let k = u.film.w / (1.0 + lum(abs(c - nb)) * expo.x * 4.0); c = max(c + (c - nb) * k, min(c, nb) * 0.6);
        }
        if (dot(vel, vel) > 4.0 * dot(t, t)) { var s = c; for (var k = 0; k < 7; k++) { s += at(i.uv - vel * ((f32(k) + noise) / 7.0 - 0.5)); } c = s / 8.0; }
        if (u.lens.x > 0.0) { let b = outOfFocus(i.uv); c = mix(c, b.rgb, b.a); }
    }
    let halo = textureSampleLevel(bloom, smp, i.uv, 0.0).rgb; c = mix(c, halo, u.film.y);
    if (u.sun.z > 0.0) {                                    // rays from the sun, between what hides it
        var g = vec3f(0.0); let d = (u.sun.xy - i.uv) / 9.0;
        for (var k = 0; k < 8; k++) { g += max(textureSampleLevel(bloom, smp, i.uv + d * (f32(k) + noise), 0.0).rgb - 4.0, vec3f(0.0)) * (1.0 - f32(k) / 8.0); }
        c += g * 0.007 * u.sun.z * exp(-length(u.sun.xy - i.uv) * 1.6);
    }
    let q = (i.uv - 0.5) * vec2f(min(fr.size.x * fr.size.w, 1.0), min(fr.size.y * fr.size.z, 1.0)); let edge = dot(q, q); c *= 1.0 / sq(1.0 + edge * 0.42);
    var o = film(c * u.white.rgb * expo.x, u.white.w); o = max(o - u.film.x, vec3f(0.0)) / (1.0 - u.film.x);
    let l = lum(o); o = clamp(mix(vec3f(l), o, u.more.z), vec3f(0.0), vec3f(1.0));
    o = encode(o); let g = lum(o);
    // Grain: what a sensor adds, seen in the middle tones, more in the dark of a night
    let r = hash22(i.pos.xy + vec2f(fr.wind.z % 97.0, fr.wind.z % 89.0) * 1.7); o += (r.x + r.y - 1.0) * u.film.z * (0.35 + g * (1.0 - g) * 2.6);
    if (u.lens.y > 0.0) { o = mix(o, looked(o, i32(u.lens.y + 0.5), i.uv), u.lens.z); }
    if (u.lens.w > 0.0) { let k = u.lens.w * smoothstep(0.02, 0.34, edge); o = mix(o, vec3f(lum(o)), u.lens.w * 0.6); o = mix(o, o * vec3f(0.75, 0.07, 0.05), k); }
    if (split >= 0.0 && abs(i.uv.x - split) < 1.2 * t.x) { o = vec3f(1.0); }
    o *= u.more.y;
    if (u.rect.z > 0.0) { o = minimap(o, i.pos.xy); }
    return vec4f(o, 1.0);
}`;
