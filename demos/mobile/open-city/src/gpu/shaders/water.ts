/*
 * The sea: its waves and their foam, the sand one sees through it, the sky on it.
 */
import { WGSL_LIGHT } from "./light.ts";
import { Stuffs } from "./materials/make.ts";
import { stuffBindings } from "./materials/read.ts";
import { WGSL_WAVES_AT } from "./waves.ts";

export const WGSL_WATER = WGSL_LIGHT + WGSL_WAVES_AT + stuffBindings(1) + `
@group(1) @binding(0) var waveTex: texture_2d<f32>;
const STRIP = vec2f(-12.0, 64.0);                    // what the fine mesh along the beach covers, from the waterline
struct VOut { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) cur: vec4f, @location(2) prev: vec4f, @location(3) still: vec3f };
// Where a point of a still sea is; fade: the far ones don't move, their mesh is too coarse
fn moved(p: vec2f, t: f32, fade: f32) -> vec3f {
    let storm = fr.env.z; let r = roller(p.x, p.y, t, storm); var y = SEA + swell(p, t, storm) * fade + r.h; let inland = p.x - WATERLINE;
    // The sheet that runs up the sand, thinner toward its edge
    if (inland > -3.0 && inland < 14.0 && abs(p.y) < 526.0) { let left = wash(p.y, t).x - inland; let film = select(left * 0.10, 0.075 * sqrt(max(left, 0.0) * 0.2), left > 0.0); y = max(select(-9.0, y, inland < 0.0), groundHeight(p) + film); }
    return vec3f(p.x + r.lean, y, p.y);
}
@vertex fn vs(@location(0) q: vec2f) -> VOut {
    // The points of the strip are told by their x: 10000 less
    let strip = q.x < -5000.0; let at = select(floor(fr.cam.xz / 4.0) * 4.0 + q, vec2f(WATERLINE - (q.x + 10000.0), clamp(floor(fr.cam.z) + q.y, -526.0, 526.0)), strip);
    let fade = select(1.0 - smoothstep(150.0, 600.0, length(q)), 1.0, strip); let p = moved(at, fr.cam.w, fade); let b = moved(at, fr.cam.w - fr.sun.w, fade);
    var o: VOut; o.wp = p; o.pos = fr.viewProj * vec4f(p, 1.0); o.cur = fr.viewProjU * vec4f(p, 1.0); o.prev = fr.prevViewProj * vec4f(b, 1.0); o.still = vec3f(at, select(0.0, 1.0, strip)); return o;
}
fn slope(p: vec2f, t: f32, dist: f32) -> vec2f {
    let a = textureSample(waveTex, smpR, p / 47.0 + vec2f(0.021, 0.006) * t).rg - 0.5;
    let b = textureSample(waveTex, smpR, p.yx / 13.0 + vec2f(-0.03, 0.05) * t).gr - 0.5;
    let c = textureSample(waveTex, smpR, p / 211.0 + vec2f(0.006, -0.002) * t).rg - 0.5;
    let d = textureSample(waveTex, smpR, p / 3.7 + vec2f(0.12, 0.05) * t).rg - 0.5;
    return a * 0.30 + b * 0.22 * clamp(1.0 - dist / 300.0, 0.15, 1.0) + c * 0.22 + d * 0.16 * clamp(1.0 - dist / 40.0, 0.0, 1.0);
}
// The threads of a foam that spreads: they get thin, then there are holes, then nothing
fn threads(p: vec2f, t: f32, much: f32) -> vec2f {
    let bend = (tnoise(p * 0.043 + t * 0.004).rg - 0.5) * 2.4; let a = grainOf(${Stuffs.Foam}, (p + bend) / 5.2 + t * 0.004); let q = vec2f(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y) + bend.yx;
    let b = grainOf(${Stuffs.Foam}, q / 2.3 - t * 0.006); let v = a.lum * 0.62 + b.lum * 0.38; return vec2f(smoothstep(1.0 - much, 1.22 - much * 0.9, v), a.mask);
}
fn water(i: VOut, vv: vec3f, depth: f32) -> Surf {
    let p = i.still.xy; let t = fr.cam.w; let dist = distance(i.wp, fr.cam.xyz); let storm = fr.env.z; let r = roller(p.x, p.y, t, storm);
    let calm = clamp(depth * 0.5, 0.12, 1.0); let fine = slope(p, t, dist) * calm * (1.0 + storm);
    // The waves as they stand, then what the wind draws on them
    let e = max(0.06, dist * 0.003); let fade = 1.0 - smoothstep(150.0, 600.0, dist); let here = moved(p, t, fade); let dx = moved(p + vec2f(e, 0.0), t, fade) - here; let dz = moved(p + vec2f(0.0, e), t, fade) - here;
    var n = normalize(cross(dz, dx)); if (n.y < 0.0) { n = -n; } n = normalize(n + vec3f(-fine.x, 0.0, -fine.y));
    var s = surf(vec3f(0.0), 0.05 + 0.22 * smoothstep(20.0, 1500.0, dist) + storm * 0.05, n); s.f0 = 0.02; s.ssr = 1.0 - smoothstep(300.0, 700.0, dist); s.sky = 1.0;
    // What the light finds under: the sand where the bent ray meets it, through water that takes the red first
    let light0 = light.key.rgb * max(fr.key.y, 0.0) * 0.3183 + irradiance(vec3f(0.0, 1.0, 0.0)); let down = refract(-vv, n, 0.75); let long = depth / max(-down.y, 0.35); let bed = i.wp.xz + down.xz * long;
    let gs = grainOf(${Stuffs.Sand}, bed.yx / 1.3); let net = textureSample(waveTex, smpR, bed / 4.1 + 0.016 * t).b + textureSample(waveTex, smpR, bed.yx / 2.9 - 0.021 * t).b - 1.0;
    let caust = pow(clamp(1.0 - abs(net) * 2.4, 0.0, 1.0), 4.0); let sand = vec3f(0.44, 0.36, 0.25) * (0.55 + 0.9 * gs.lum) * (0.90 + caust * 0.42 * smoothstep(0.05, 0.6, depth) * smoothstep(5.0, 1.5, depth) * (1.0 - r.steep * r.top) * smoothstep(40.0, 15.0, dist));
    let way = depth + long; let clear = exp(-way * vec3f(0.42, 0.095, 0.080)); let body = vec3f(0.010, 0.060, 0.068) * (1.0 - exp(-way * 0.20));
    var c = (sand * clear + body * mix(1.0, 0.45, smoothstep(3.0, 12.0, depth))) * light0;
    // A wave that stands up lets the light through its top
    let through = r.steep * r.top * (1.0 - r.broken) * smoothstep(0.15, 0.6, r.h); c += vec3f(0.030, 0.175, 0.135) * light0 * through * (0.7 + 1.6 * pow(max(dot(-vv, fr.key.xyz), 0.0), 2.0));
    c += vec3f(0.02, 0.16, 0.14) * light.key.rgb * 0.05 * pow(max(dot(-vv, fr.key.xyz), 0.0), 3.0) * clamp(fine.x + 0.12, 0.0, 0.4) * smoothstep(0.5, 3.0, depth);
    // Foam: the lip, what it throws down, what stays behind it, the edge that runs up the sand, the wind out at sea
    let u = WATERLINE - p.x; let beach = smoothstep(530.0, 515.0, abs(p.y)) * step(-14.0, u); let ahead = 1.0 - r.since; let n1 = tnoise(p * 0.11); let n2 = tnoise(vec2f(p.y * 0.21, floor(t * 0.14) * 0.37));
    var much = r.broken * (1.25 * exp(-sq(ahead / 0.035)) + 1.15 * exp(-r.since * 7.0) + 0.32) + r.steep * (1.0 - r.broken) * exp(-sq(min(ahead * 1.6, r.since) / 0.020)) * (0.45 + 0.8 * smoothstep(0.35, 0.6, n2.r));
    much += smoothstep(34.0, 8.0, u) * smoothstep(-1.5, 3.0, u) * (0.34 + 0.34 * exp(-r.since * 3.0)) * smoothstep(0.30, 0.62, n1.r); let w = wash(p.y, t); let left = w.x + u;
    if (u < 7.0) { much = max(much, smoothstep(7.0, 0.5, u) * (smoothstep(0.42, 0.10, left) * 1.1 * step(-12.2, u) + 0.55 * (1.0 - 0.6 * w.z) * smoothstep(5.0, 0.0, left) + 0.30 * (1.0 - w.z))); }
    much = much * beach + smoothstep(0.74, 0.86, tnoise(p * 0.013 + t * 0.002).r + 0.12 * n1.r + 0.16 * storm) * 0.75 * smoothstep(1.0, 4.0, depth);
    if (p.x > SHORE) { much = max(much, smoothstep(0.5, 0.0, depth) * 0.75); }
    let lace = threads(p, t, clamp(much, 0.0, 1.0)); let foam = clamp(max(lace.x, smoothstep(0.85, 1.25, much)), 0.0, 1.0) * smoothstep(0.0, 0.05, much);
    let thick = foam * mix(0.55, 1.0, clamp(much, 0.0, 1.0)); s.albedo = vec3f(0.74, 0.76, 0.76) * thick * (0.80 + 0.25 * lace.y); s.rough = mix(s.rough, 0.75, foam); s.ssr *= 1.0 - foam; s.f0 = mix(0.02, 0.03, foam);
    s.n = normalize(s.n + vec3f(lace.y - 0.5, 0.0, n1.g - 0.5) * foam * 0.5); s.emit = c * (1.0 - thick); s.leaf = 0.35 * foam; return s;
}
@fragment fn fs(i: VOut) -> GOut {
    let v = normalize(fr.cam.xyz - i.wp); let u = WATERLINE - i.still.x; let depth = i.wp.y - groundHeight(i.wp.xz);
    if (depth < 0.004 || (i.still.z < 0.5 && u > STRIP.x + 1.0 && u < STRIP.y - 1.0 && abs(i.still.y) < 520.0 && abs(i.still.y - fr.cam.z) < 380.0)) { discard; }
    var s = water(i, v, depth); if (dot(s.n, v) < 0.05) { s.n = normalize(s.n + v * (0.12 - dot(s.n, v))); }
    s.emit *= 1.0 - (0.02 + 0.98 * pow(1.0 - max(dot(s.n, v), 0.0), 5.0));
    return gout(s, i.wp, i.pos.xy, i.cur, i.prev);
}`;
