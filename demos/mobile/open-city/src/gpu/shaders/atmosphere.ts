/*
 * The atmosphere, in compute shaders, after "A Scalable and Production Ready Sky and Atmosphere Rendering
 * Technique" (S. Hillaire, 2020): a table of what the air lets through, one of the light that bounced several times
 * (both made once), the sky as seen from the ground (when the sun moves), and the light it gives (spherical harmonics).
 */
import { WGSL_SKYMAP } from "./sky-map.ts";

export const WGSL_ATM = `
const RG = 6360.0; const RT = 6460.0; const PI = 3.14159265;
const SUN_E = vec3f(20.0, 19.6, 19.0);
struct Air { r: vec3f, m: f32, ext: vec3f };
fn air(h: f32) -> Air {
    let dr = exp(-h / 8.0); let dm = exp(-h / 1.2) * 1.5; let o = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
    let r = vec3f(5.802e-3, 13.558e-3, 33.1e-3) * dr; let m = 3.996e-3 * dm;
    return Air(r, m, r + 4.44e-3 * dm + vec3f(0.650e-3, 1.881e-3, 0.085e-3) * o);
}
fn hit(ro: vec3f, rd: vec3f, rad: f32) -> f32 {      // the first point ahead on a sphere, -1 without
    let b = dot(ro, rd); let c = dot(ro, ro) - rad * rad; let d = b * b - c;
    if (d < 0.0) { return -1.0; }
    let s = sqrt(d);
    if (-b - s > 0.0) { return -b - s; }
    return select(-1.0, -b + s, -b + s > 0.0);
}
fn lutUV(h: f32, mu: f32) -> vec2f { return vec2f(0.5 + 0.5 * sign(mu) * sqrt(abs(mu)), clamp(sqrt(max(h, 0.0) / 100.0), 0.0, 1.0)); }
fn phaseR(c: f32) -> f32 { return 0.0596831 * (1.0 + c * c); }
fn phaseM(c: f32) -> f32 { let g = 0.8; return 0.1193662 * (1.0 - g * g) / (2.0 + g * g) * (1.0 + c * c) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
`;

export const WGSL_TRANSMITTANCE = WGSL_ATM + `
@group(0) @binding(0) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let uv = (vec2f(id.xy) + 0.5) / vec2f(256.0, 64.0);
    let x = uv.x * 2.0 - 1.0; let mu = sign(x) * x * x; let h = uv.y * uv.y * 100.0;
    let ro = vec3f(0.0, RG + h + 0.01, 0.0); let rd = vec3f(sqrt(max(1.0 - mu * mu, 0.0)), mu, 0.0);
    var t = vec3f(0.0);
    if (hit(ro, rd, RG) < 0.0) {
        let e = hit(ro, rd, RT) / 40.0;
        for (var i = 0; i < 40; i++) { t += air(length(ro + rd * (f32(i) + 0.5) * e) - RG).ext * e; }
        t = exp(-t);
    }
    textureStore(dst, id.xy, vec4f(t, 1.0));
}`;

export const WGSL_MULTI = WGSL_ATM + `
@group(0) @binding(0) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var trans: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let uv = (vec2f(id.xy) + 0.5) / 32.0;
    let mu = uv.x * 2.0 - 1.0; let h = uv.y * 100.0;
    let sun = vec3f(sqrt(max(1.0 - mu * mu, 0.0)), mu, 0.0); let ro = vec3f(0.0, RG + h + 0.01, 0.0);
    var lum = vec3f(0.0); var fms = vec3f(0.0);
    for (var k = 0; k < 64; k++) {
        let y = 1.0 - (f32(k) + 0.5) / 32.0; let a = f32(k) * 2.399963; let r = sqrt(1.0 - y * y);
        let rd = vec3f(cos(a) * r, y, sin(a) * r);
        let tg = hit(ro, rd, RG); let tm = select(hit(ro, rd, RT), tg, tg > 0.0); let e = tm / 20.0;
        var t = vec3f(1.0);
        for (var i = 0; i < 20; i++) {
            let p = ro + rd * (f32(i) + 0.5) * e; let hh = length(p) - RG; let q = air(hh);
            let up = p / length(p); let st = exp(-q.ext * e); let sc = q.r + q.m;
            let ts = textureSampleLevel(trans, smp, lutUV(hh, dot(up, sun)), 0.0).rgb;
            let w = (1.0 - st) / max(q.ext, vec3f(1e-7));
            lum += t * ts * sc * w * 0.0795775; fms += t * sc * w; t *= st;
        }
        if (tg > 0.0) {
            let p = ro + rd * tg; let up = p / length(p);
            lum += t * textureSampleLevel(trans, smp, lutUV(0.0, dot(up, sun)), 0.0).rgb * max(dot(up, sun), 0.0) * 0.3 / PI;
        }
    }
    textureStore(dst, id.xy, vec4f(lum / 64.0 / (1.0 - fms / 64.0), 1.0));
}`;

export const WGSL_SKYVIEW = WGSL_ATM + `
struct In { sun: vec4f };
@group(0) @binding(0) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var trans: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var multi: texture_2d<f32>;
@group(0) @binding(4) var<uniform> u: In;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let uv = vec2f(f32(id.x) / 191.0, (f32(id.y) + 0.5) / 128.0);
    let v = uv.y * 2.0 - 1.0; let lat = sign(v) * v * v * 1.5707963; let az = uv.x * PI;
    let rd = vec3f(cos(lat) * cos(az), sin(lat), cos(lat) * sin(az));
    let sun = vec3f(sqrt(max(1.0 - u.sun.y * u.sun.y, 0.0)), u.sun.y, 0.0);
    let ro = vec3f(0.0, RG + 0.15, 0.0);
    let tg = hit(ro, rd, RG); let tm = select(hit(ro, rd, RT), tg, tg > 0.0);
    let c = dot(rd, sun); let pr = phaseR(c); let pm = phaseM(c);
    var t = vec3f(1.0); var lum = vec3f(0.0); var last = 0.0;
    for (var i = 0; i < 32; i++) {
        let f = (f32(i) + 1.0) / 32.0; let next = tm * f * f; let e = next - last;
        let p = ro + rd * (last + e * 0.4); last = next;
        let h = length(p) - RG; let up = p / length(p); let q = air(h); let mu = dot(up, sun);
        let ts = textureSampleLevel(trans, smp, lutUV(h, mu), 0.0).rgb;
        let ms = textureSampleLevel(multi, smp, vec2f(mu * 0.5 + 0.5, clamp(h / 100.0, 0.0, 1.0)), 0.0).rgb;
        let s = (q.r * pr + q.m * pm) * ts + (q.r + q.m) * ms;
        let st = exp(-q.ext * e);
        lum += t * s * (1.0 - st) / max(q.ext, vec3f(1e-7)); t *= st;
    }
    textureStore(dst, id.xy, vec4f(lum * SUN_E, 1.0));
}`;

export const WGSL_AMBIENT = WGSL_ATM + WGSL_SKYMAP + `
struct In { sun: vec4f, key: vec4f, env: vec4f };                    // key.w: 1 the sun; env: night, cloud cover, layer, flash
struct Light { sh: array<vec4f, 9>, key: vec4f, sun: vec4f, zenith: vec4f, horizon: vec4f };
@group(0) @binding(0) var<storage, read_write> light: Light;
@group(0) @binding(1) var<uniform> u: In;
@group(0) @binding(2) var trans: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var skyTex: texture_2d<f32>;
@group(0) @binding(5) var cloudTex: texture_2d_array<f32>;
fn at(d: vec3f) -> vec3f {
    let c = textureSampleLevel(skyTex, smp, skyUV(d, u.sun.xyz), 0.0).rgb + u.env.x * nightGlow(d);
    let k = textureSampleLevel(cloudTex, smp, domeUV(d), i32(u.env.z), 0.0);
    return c * k.a + k.rgb;
}
@compute @workgroup_size(1) fn main() {
    let cover = smoothstep(0.55, 1.0, u.env.y);
    let ts = textureSampleLevel(trans, smp, lutUV(0.02, u.sun.y), 0.0).rgb;
    let sun = SUN_E * ts * smoothstep(-0.02, 0.03, u.sun.y) * mix(1.0, 0.04, cover);
    let moon = vec3f(0.085, 0.115, 0.19) * smoothstep(0.02, 0.2, u.key.y) * u.env.x * mix(1.0, 0.1, cover);
    let key = select(moon, sun, u.key.w > 0.5);
    var sh: array<vec3f, 9>; var up = vec3f(0.0); var hor = vec3f(0.0); var zen = vec3f(0.0); var wh = 0.0; var wz = 0.0;
    var dirs: array<vec3f, 48>; var cols: array<vec3f, 48>;
    for (var k = 0; k < 48; k++) {
        let y = (f32(k) + 0.5) / 48.0; let a = f32(k) * 2.399963; let r = sqrt(1.0 - y * y);
        let d = vec3f(cos(a) * r, y, sin(a) * r); let c = min(at(d), vec3f(12.0));
        dirs[k] = d; cols[k] = c; up += c * y / 24.0;                 // irradiance over PI
        let h = 1.0 - smoothstep(0.05, 0.35, y); hor += c * h; wh += h; let z = smoothstep(0.5, 0.9, y); zen += c * z; wz += z;
    }
    // What the ground sends back up: sand, stone and asphalt in the sun
    let ground = vec3f(0.27, 0.24, 0.20) * (key * max(u.key.y, 0.0) / PI * 0.62 + up * 0.8) + u.env.x * vec3f(0.030, 0.022, 0.015);
    for (var k = 0; k < 96; k++) {
        var d = dirs[k % 48]; var c = cols[k % 48];
        if (k >= 48) { d.y = -d.y; c = ground; }
        let w = 4.0 * PI / 96.0;
        sh[0] += c * 0.282095 * w; sh[1] += c * 0.488603 * d.y * w; sh[2] += c * 0.488603 * d.z * w; sh[3] += c * 0.488603 * d.x * w;
        sh[4] += c * 1.092548 * d.x * d.y * w; sh[5] += c * 1.092548 * d.y * d.z * w; sh[6] += c * 0.315392 * (3.0 * d.z * d.z - 1.0) * w;
        sh[7] += c * 1.092548 * d.x * d.z * w; sh[8] += c * 0.546274 * (d.x * d.x - d.y * d.y) * w;
    }
    // Convolved with the cosine, over PI, with the constants of the basis
    light.sh[0] = vec4f(sh[0] * 0.282095, 0.0);
    light.sh[1] = vec4f(sh[1] * 0.488603 * 0.666667, 0.0); light.sh[2] = vec4f(sh[2] * 0.488603 * 0.666667, 0.0); light.sh[3] = vec4f(sh[3] * 0.488603 * 0.666667, 0.0);
    light.sh[4] = vec4f(sh[4] * 1.092548 * 0.25, 0.0); light.sh[5] = vec4f(sh[5] * 1.092548 * 0.25, 0.0); light.sh[6] = vec4f(sh[6] * 0.315392 * 0.25, 0.0);
    light.sh[7] = vec4f(sh[7] * 1.092548 * 0.25, 0.0); light.sh[8] = vec4f(sh[8] * 0.546274 * 0.25, 0.0);
    light.key = vec4f(key, 1.0); light.sun = vec4f(sun, 1.0);
    light.zenith = vec4f(zen / wz, 1.0); light.horizon = vec4f(hor / wh, 1.0);
}`;
