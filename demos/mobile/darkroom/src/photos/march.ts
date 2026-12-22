/* Ray marching of the still lifes: normals, soft shadows, ambient occlusion and a lens. */
export const MARCH = `
struct Hit { t: f32, m: i32 };
fn smin(a: f32, b: f32, k: f32) -> f32 { let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
fn capsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
    let pa = p - a; let ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}
fn marchRay(o: vec3f, d: vec3f) -> Hit {
    var t = 0.02;
    for (var i = 0; i < 180; i++) {
        let s = map(o + d * t);
        if (abs(s.x) < 0.0004 * t) { return Hit(t, i32(s.y)); }
        t += s.x * 0.9;
        if (t > 30.0) { break; }
    }
    return Hit(-1.0, 0);
}
fn normalAt(p: vec3f) -> vec3f {
    let e = vec2f(0.0012, -0.0012);
    return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x + e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x);
}
fn softShadow(p: vec3f, l: vec3f) -> f32 {
    var res = 1.0;
    var t = 0.015;
    for (var i = 0; i < 56; i++) {
        let h = map(p + l * t).x;
        res = min(res, 22.0 * h / t);
        t += clamp(h, 0.012, 0.25);
        if (res < 0.005 || t > 8.0) { break; }
    }
    return clamp(res, 0.0, 1.0);
}
fn occlusion(p: vec3f, n: vec3f) -> f32 {
    var o = 0.0;
    var w = 1.0;
    for (var i = 1; i <= 5; i++) {
        let h = 0.045 * f32(i);
        o += (h - map(p + n * h).x) * w;
        w *= 0.72;
    }
    return clamp(1.0 - 2.4 * o, 0.05, 1.0);
}
fn jitterLight(l: vec3f, spread: f32) -> vec3f {
    return normalize(l + (vec3f(rnd(), rnd(), rnd()) - 0.5) * spread);
}
`;
