/*
 * Pictures that tile, made once by the GPU: a volume for the clouds, a noise every surface of the city reads, and
 * the slopes of a small sea.
 */

export const WGSL_NOISE3 = `
@group(0) @binding(0) var dst: texture_storage_3d<rgba8unorm, write>;
fn h3(p: vec3f) -> vec3f { var q = fract(p * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
fn wrap(p: vec3f, n: f32) -> vec3f { return p - floor(p / n) * n; }
fn grad(p: vec3f, n: f32) -> f32 {
    let i = floor(p); let f = p - i; let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    var r = 0.0;
    for (var k = 0; k < 8; k++) {
        let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
        let g = normalize(h3(wrap(i + o, n) + 7.0) * 2.0 - 1.0);
        let w = mix(1.0 - u, u, o);
        r += dot(g, f - o) * w.x * w.y * w.z;
    }
    return r;
}
fn cells(p: vec3f, n: f32) -> f32 {
    let i = floor(p); let f = p - i; var d = 1.0;
    for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
        let o = vec3f(f32(x), f32(y), f32(z)); let q = o + h3(wrap(i + o, n)) - f; d = min(d, dot(q, q));
    } } }
    return 1.0 - sqrt(d);
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
    let p = (vec3f(id) + 0.5) / 64.0;
    let w1 = cells(p * 4.0, 4.0) * 0.625 + cells(p * 8.0, 8.0) * 0.25 + cells(p * 16.0, 16.0) * 0.125;
    let w2 = cells(p * 8.0, 8.0) * 0.625 + cells(p * 16.0, 16.0) * 0.375;
    let pn = clamp(grad(p * 4.0, 4.0) * 0.7 + grad(p * 8.0, 8.0) * 0.35 + grad(p * 16.0, 16.0) * 0.17 + 0.5, 0.0, 1.0);
    let pw = clamp((pn - (w1 - 1.0)) / (2.0 - w1), 0.0, 1.0);
    textureStore(dst, id, vec4f(pw, w1, w2, pn));
}`;

export const WGSL_NOISE2 = `
@group(0) @binding(0) var dst: texture_storage_2d<rgba8unorm, write>;
fn h2(p: vec2f) -> vec2f { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
fn wrap(p: vec2f, n: f32) -> vec2f { return p - floor(p / n) * n; }
fn value(p: vec2f, n: f32) -> f32 {
    let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(wrap(i, n)).x, h2(wrap(i + vec2f(1.0, 0.0), n)).x, u.x), mix(h2(wrap(i + vec2f(0.0, 1.0), n)).x, h2(wrap(i + 1.0, n)).x, u.x), u.y);
}
fn cells(p: vec2f, n: f32) -> vec2f {
    let i = floor(p); let f = p - i; var a = 9.0; var b = 9.0;
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
        let o = vec2f(f32(x), f32(y)); let q = o + h2(wrap(i + o, n) + 3.0) - f; let d = dot(q, q);
        if (d < a) { b = a; a = d; } else if (d < b) { b = d; }
    } }
    return sqrt(vec2f(a, b));
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let p = (vec2f(id.xy) + 0.5) / 512.0;
    var v = 0.0; var a = 0.5; var n = 4.0; var r = 0.0;
    for (var k = 0; k < 7; k++) { let q = value(p * n, n); v += q * a; r += (1.0 - abs(q * 2.0 - 1.0)) * a; a *= 0.5; n *= 2.0; }
    let c = cells(p * 12.0 + (v - 0.5) * 0.9, 12.0);
    textureStore(dst, id.xy, vec4f(v, r, smoothstep(0.0, 0.09, c.y - c.x), h2(vec2f(id.xy) + 11.0).x));
}`;

export const WGSL_WAVES = `
// The slope of a small sea that tiles: many sines whose length divides the tile, as a wind makes them
@group(0) @binding(0) var dst: texture_storage_2d<rgba8unorm, write>;
fn h1(p: f32) -> f32 { return fract(sin(p * 127.1) * 43758.5453); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let p = (vec2f(id.xy) + 0.5) / 512.0 * 6.2831853; var s = vec2f(0.0); var h = 0.0;
    for (var k = 1; k < 64; k++) {
        let f = f32(k); let a = (h1(f) - 0.5) * 2.6; let r = 1.0 + pow(h1(f * 3.3), 1.6) * 26.0;
        let d = round(vec2f(cos(a), sin(a)) * r); let l = max(length(d), 1.0); let amp = 0.10 / pow(l, 1.35); let ph = dot(d, p) + h1(f * 7.7) * 6.28;
        s += d * cos(ph) * amp; h += sin(ph) * amp;
    }
    textureStore(dst, id.xy, vec4f(clamp(s * 0.5 + 0.5, vec2f(0.0), vec2f(1.0)), h * 1.5 + 0.5, 1.0));
}`;
