/*
 * What the surfaces of the city are made of, seen from a hand away: pictures that tile, made once by the GPU. The first
 * array has how bright a grain is, a mask of its own, its height and what its hollows hide; the second its slope and
 * how rough it is.
 */

/* The layers of both arrays */
export enum Stuffs { Asphalt, Concrete, Plaster, Sand, Grass, Bark, Wood, Streaks, Foam }
export const STUFFS = 9;

const NOISES = `
fn h2(p: vec2f) -> vec2f { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
fn wrap(p: vec2f, n: vec2f) -> vec2f { return p - floor(p / n) * n; }
fn value(uv: vec2f, n: vec2f) -> f32 {
    let p = uv * n; let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(wrap(i, n)).x, h2(wrap(i + vec2f(1.0, 0.0), n)).x, u.x), mix(h2(wrap(i + vec2f(0.0, 1.0), n)).x, h2(wrap(i + 1.0, n)).x, u.x), u.y);
}
fn fbm(uv: vec2f, n: vec2f, octaves: i32) -> f32 {
    var v = 0.0; var a = 0.5; var m = n; var s = 0.0;
    for (var k = 0; k < octaves; k++) { v += value(uv + f32(k) * 0.37, m) * a; s += a; a *= 0.55; m *= 2.0; }
    return v / s;
}
struct Cells { near: f32, edge: f32, id: vec2f };
fn cellsOf(uv: vec2f, n: f32) -> Cells {
    let p = uv * n; let i = floor(p); let f = p - i; var a = 9.0; var b = 9.0; var id = vec2f(0.0);
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
        let o = vec2f(f32(x), f32(y)); let h = h2(wrap(i + o, vec2f(n)) + 3.0); let q = o + h - f; let d = dot(q, q);
        if (d < a) { b = a; a = d; id = h; } else if (d < b) { b = d; }
    } }
    return Cells(sqrt(a), sqrt(b) - sqrt(a), id);
}
`;

/* Bright, mask, height, rough of a point of a tile */
export const WGSL_STUFFS = NOISES + `
@group(0) @binding(0) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(1) var<uniform> layer: vec4u;
fn made(uv: vec2f) -> vec4f {
    let fine = fbm(uv, vec2f(96.0), 4); let wide = fbm(uv + 0.21, vec2f(5.0), 4);
    switch (layer.x) {
        case ${Stuffs.Asphalt}u: {                      // stones of two sizes in tar, the big ones worn flat
            let w = uv + (vec2f(value(uv, vec2f(40.0)), value(uv + 0.5, vec2f(40.0))) - 0.5) * 0.006;
            let a = cellsOf(w, 132.0); let b = cellsOf(w + 0.13, 270.0); let there = step(0.34, a.id.y);
            let stone = smoothstep(0.03, 0.22, a.edge) * there; let small = smoothstep(0.05, 0.30, b.edge) * 0.55;
            let h = max(stone * (0.72 + 0.28 * a.id.x), small) * (0.86 + 0.14 * fine) - 0.30 * smoothstep(0.66, 0.74, fbm(uv + 0.4, vec2f(30.0), 3));
            let lum = mix(0.26, mix(0.42, 0.95, a.id.x * a.id.x), stone) + (small * (0.12 + 0.18 * b.id.x)) * (1.0 - stone);
            return vec4f(lum * (0.8 + 0.4 * wide), a.id.x, h, 0.92 - 0.30 * stone);
        }
        case ${Stuffs.Concrete}u: {                     // sand and cement, a few pores, the lines of the broom
            let pore = cellsOf(uv, 60.0); let hole = (1.0 - smoothstep(0.05, 0.16, pore.near)) * step(0.80, pore.id.x);
            let broom = value(uv, vec2f(8.0, 260.0)) * 0.5 + value(uv + 0.3, vec2f(20.0, 420.0)) * 0.5; let grit = cellsOf(uv, 300.0);
            return vec4f(0.42 + 0.30 * (fine - 0.5) + 0.34 * (wide - 0.5) + 0.12 * grit.id.x - 0.34 * hole, wide, 0.55 + 0.22 * broom + 0.18 * fine - 0.55 * hole, 0.80 + 0.12 * fine);
        }
        case ${Stuffs.Plaster}u: {                      // laid by hand: soft waves, sand, what the float left
            let a = fbm(uv, vec2f(9.0), 3); let arc = value(uv + a * 0.05, vec2f(26.0, 34.0)); let grit = cellsOf(uv, 230.0);
            return vec4f(0.5 + 0.22 * (wide - 0.5) + 0.12 * (fine - 0.5), wide, 0.30 * a + 0.30 * arc + 0.22 * fine + 0.18 * smoothstep(0.5, 0.1, grit.near), 0.86 + 0.1 * fine);
        }
        case ${Stuffs.Sand}u: {
            let b = sin((uv.y * 11.0 + (fbm(uv, vec2f(4.0), 3) - 0.5) * 1.6) * 6.2831853); let g = cellsOf(uv, 330.0);
            return vec4f(0.46 + 0.16 * (g.id.x - 0.5) + 0.12 * (fine - 0.5) + 0.05 * b, g.id.y, 0.5 + 0.20 * b * (0.4 + wide) + 0.18 * (wide - 0.5) + 0.10 * g.id.x, 0.95);
        }
        case ${Stuffs.Grass}u: {
            var h = 0.0; var id = 0.0;
            for (var k = 0; k < 4; k++) { let t = f32(k) * 0.23; let q = vec2f(uv.x + (value(uv + t, vec2f(16.0)) - 0.5) * 0.05, uv.y + t); let n = vec2f(170.0 - f32(k) * 20.0, 22.0 + f32(k) * 6.0); let b = value(select(q, q.yx, k % 2 == 1), n) * (0.55 + 0.15 * f32(k)); if (b > h) { h = b; id = f32(k) / 3.0; } }
            return vec4f(0.10 + 0.75 * h * h + 0.2 * (wide - 0.5), id, h, 0.75);
        }
        case ${Stuffs.Bark}u: {
            let f = value(uv + vec2f(value(uv, vec2f(8.0)) * 0.03, 0.0), vec2f(46.0, 5.0)); let ring = abs(fract(uv.y * 9.0 + value(uv, vec2f(7.0, 9.0)) * 0.35) - 0.5) * 2.0; let cut = smoothstep(0.0, 0.14, ring);
            return vec4f((0.30 + 0.35 * f + 0.2 * (fine - 0.5)) * (0.45 + 0.55 * cut), wide, (0.4 + 0.4 * f + 0.15 * fine) * cut, 0.92);
        }
        case ${Stuffs.Wood}u: {
            let g = value(uv + vec2f(fbm(uv, vec2f(3.0), 3) * 0.05, 0.0), vec2f(54.0, 2.0)); let p = value(uv, vec2f(180.0, 9.0));
            return vec4f(0.34 + 0.30 * g + 0.14 * p + 0.1 * (wide - 0.5), wide, 0.5 + 0.3 * g + 0.2 * p, 0.62 + 0.2 * p);
        }
        case ${Stuffs.Foam}u: {                         // threads around bubbles of all sizes
            let w = uv + (vec2f(fbm(uv, vec2f(5.0), 4), fbm(uv + 0.5, vec2f(5.0), 4)) - 0.5) * 0.16; let a = cellsOf(w, 6.0); let b = cellsOf(w + 0.17, 15.0); let c = cellsOf(w + 0.41, 38.0);
            let ring = max(1.0 - smoothstep(0.0, 0.34, a.edge), max(0.86 * (1.0 - smoothstep(0.0, 0.40, b.edge)), 0.70 * (1.0 - smoothstep(0.0, 0.5, c.edge)))); let v = ring * 0.62 + wide * 0.34 + 0.16 * (fine - 0.5);
            return vec4f(v, 0.5 + 0.5 * (fine - 0.5) + 0.35 * (c.id.x - 0.5), v, 0.8);
        }
        default: {                                      // what water leaves down a wall: many threads, of all lengths
            let a = value(uv, vec2f(60.0, 2.0)); let b = value(uv + 0.3, vec2f(150.0, 5.0)); let c = fbm(uv, vec2f(14.0, 7.0), 4);
            return vec4f(a * 0.55 + b * 0.45, c, wide, 0.9);
        }
    }
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let size = vec2f(textureDimensions(dst)); let m = clamp(made((vec2f(id.xy) + 0.5) / size), vec4f(0.0), vec4f(1.0));
    textureStore(dst, id.xy, m);
}`;

/* The slope of the heights and what they hide. The rough of the first one goes to the second, its place is for the hollows */
export const WGSL_SLOPES = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var looks: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var slopes: texture_storage_2d<rgba8unorm, write>;
fn at(p: vec2i) -> f32 { let n = vec2i(textureDimensions(src)); return textureLoad(src, ((p % n) + n) % n, 0).b; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let p = vec2i(id.xy); let m = textureLoad(src, p, 0); let k = f32(textureDimensions(src).x) / 1024.0;
    let d = vec2f(at(p + vec2i(1, 0)) - at(p - vec2i(1, 0)), at(p + vec2i(0, 1)) - at(p - vec2i(0, 1))) * k;
    var hidden = 0.0; for (var i = 0; i < 8; i++) { let a = f32(i) * 0.7854; for (var r = 2; r <= 5; r += 3) { hidden += max(at(p + vec2i(vec2f(cos(a), sin(a)) * f32(r))) - m.b, 0.0); } }
    textureStore(looks, p, vec4f(m.rgb, clamp(1.0 - hidden * 0.22, 0.0, 1.0)));
    textureStore(slopes, p, vec4f(clamp(d * 1.2 + 0.5, vec2f(0.0), vec2f(1.0)), m.a, 1.0));
}`;
