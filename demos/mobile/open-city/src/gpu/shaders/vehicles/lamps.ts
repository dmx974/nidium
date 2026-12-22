/*
 * What is behind the glass of the lamps and in the grille: found along the ray of each pixel, in the depth of the body,
 * so it has the detail of the picture and no triangle.
 */
import { Stuff as S } from "./parts.ts";

export const WGSL_LAMPS = `
// Across a lamp: x from the start of the band, y from its middle, z out of the skin
fn lampPlace(p: vec3f, s: Shape, at: vec4f, slant: f32) -> vec3f {
    let u = abs(p.x) - at.x * s.size.y * 0.5; return vec3f(u, p.y - at.y - slant * u, hull(p, s));
}
fn headLamp(p: vec3f, s: Shape) -> vec2f {          // distance, material
    let cut = headCut(p, s); let q = lampPlace(p, s, s.head, s.headMore.x); let style = i32(s.headMore.y); let h = q.z;
    var r = vec2f(min(-cut + 0.003, h + 0.115), ${S.Plastic}.0);
    if (style == 1) {
        let a = length(q.xy); let turn = atan2(q.y, q.x);
        r = near(r, h + 0.092 - a * a * 0.62 / max(s.head.z, 0.05) - 0.0012 * abs(sin(turn * 14.0)) * step(0.03, a), ${S.Reflector}.0);
        r = near(r, max(length(vec3f(q.xy, h + 0.050)) - 0.019, h + 0.036), ${S.White}.0);
        r = near(r, max(a - 0.021, abs(h + 0.033) - 0.004), ${S.Chrome}.0);
        r = near(r, max(abs(q.x) - 0.003, max(abs(h + 0.030) - 0.003, a - s.head.z)), ${S.Chrome}.0);
        return near(r, max(s.head.z - 0.011 - a, -h - 0.030), ${S.Chrome}.0);
    }
    if (style == 3) {           // a big square one: a ribbed mirror, its bulb, a frame of metal
        let x = q.x - 0.5 * (1.0 - s.head.x) * s.size.y * 0.5; r = near(r, h + 0.075 - x * x * 1.2 - q.y * q.y * 3.0 - 0.0025 * abs(sin(x * 210.0)), ${S.Reflector}.0);
        r = near(r, max(length(vec3f(x, q.y, h + 0.045)) - 0.018, h + 0.032), ${S.White}.0); r = near(r, max(length(vec2f(x, q.y)) - 0.020, abs(h + 0.030) - 0.004), ${S.Chrome}.0);
        return near(r, max(-cut - 0.009, -h - 0.02), ${S.Chrome}.0);
    }
    let big = s.head.z * select(0.66, 0.80, style == 0); let n = select(3.0, 2.0, style == 0); let pitch = big * 2.35;
    let c = clamp(round((q.x - 0.085 - big) / pitch), 0.0, n - 1.0); let e = vec2f(q.x - 0.085 - big - c * pitch, q.y); let a = length(e);
    // A mask of dark plastic with round holes, a ring of metal in each one, a ball of glass at the bottom
    let step1 = 0.006 * ramp(0.0, 0.004, abs(fract((q.x + q.y * 0.6) / 0.030) - 0.5) * 0.030 - 0.004);
    r = near(r, smax(h + 0.052 + step1, big - a, 0.004), ${S.Plastic}.0);
    r = near(r, max(abs(a - big * 0.93) - big * 0.07, abs(h + 0.052) - 0.008), ${S.Chrome}.0);
    r = near(r, max(h + 0.085 - 0.03 * ramp(big * 0.6, big, a), a - big), ${S.Reflector}.0);
    r = near(r, length(vec3f(e, (h + 0.092) * 1.2)) - big * 0.74, ${S.White}.0);
    // The strip that is lit all day along the edge of the lamp, the turn signal at its end
    let edge = max(abs(cut + 0.0150) - 0.0045, abs(h + 0.030) - 0.012);
    return near(r, max(edge, select(-(q.y + s.head.z * 0.10), q.y + s.head.z * 0.15, style == 2)), ${S.Screen}.0);
}
fn tailLamp(p: vec3f, s: Shape) -> vec2f {
    let cut = tailCut(p, s); let q = lampPlace(p, s, s.tail, s.tailMore.x); let h = q.z; let style = i32(s.tailMore.y);
    // The back is a mirror pressed in small pyramids
    let g = abs(fract(vec2f(q.x + q.y, q.x - q.y) / 0.017) - 0.5); let r0 = h + 0.060 - 0.006 * (g.x + g.y);
    var r = near(vec2f(-cut + 0.003, ${S.Plastic}.0), r0, ${S.Reflector}.0);
    if (style == 3) {
        let v = vec2f(abs(q.x) - 0.095, q.y); let a = length(v);
        r = near(r, max(abs(a - s.tail.z * 0.66) - 0.008, abs(h + 0.026) - 0.012), ${S.Red}.0);
        r = near(r, max(a - s.tail.z * 0.44, h + 0.030), ${S.Plastic}.0);
        return near(r, max(a - s.tail.z * 0.36, h + 0.024), select(${S.Red}.0, ${S.Amber}.0, q.x < 0.0));
    }
    r = near(r, max(abs(cut + 0.0175) - 0.0055, abs(h + 0.022) - 0.010), ${S.Red}.0);
    if (style == 1) {
        let x = abs(fract(q.x / 0.026) - 0.5) * 0.026; return near(r, max(max(x - 0.008, abs(q.y) - s.tail.z * 0.34), abs(h + 0.040) - 0.006), ${S.Red}.0);
    }
    let low = q.y + s.tail.z * 0.10; r = near(r, max(abs(low) - 0.0035, h + 0.012), ${S.Plastic}.0);
    let cell = vec2f(fract(q.x / 0.030) - 0.5, fract(q.y / 0.030) - 0.5) * 0.030;
    r = near(r, max(length(vec3f(cell, h + 0.050)) - 0.0115, max(cut + 0.030, -low + 0.012)), ${S.Red}.0);
    return near(r, max(max(abs(low + s.tail.z * 0.42) - s.tail.z * 0.20, abs(h + 0.040) - 0.008), max(cut + 0.026, abs(q.x - 0.13) - 0.075)), ${S.Amber}.0);
}
fn grilleAt(p: vec3f, s: Shape) -> vec2f {
    let cut = grilleCut(p, s); let h = hull(p, s); let low = p.y < s.headMore.z - 0.008; let style = select(i32(s.trim.x) % 3, 1, low);
    let bright = i32(s.more.z) == 0 && !low && (i32(s.trim.x) % 5 == 0 || i32(s.trim.x) == 3);
    var bars = abs(fract(p.y / 0.045) - 0.5) * 0.045 - 0.0055 - 0.05 * max(-h - 0.03, 0.0);
    if (style == 1) {
        let g = vec2f(p.x, p.y * 1.1547) / 0.030; let odd = fract(floor(g.y) * 0.5) * 2.0; let k = abs(vec2f(fract(g.x + 0.5 * odd), fract(g.y)) - 0.5);
        bars = (min(0.5 - k.y, 0.5 - max(k.x, k.x * 0.5 + k.y * 0.75)) - 0.10) * 0.028;
    }
    if (style == 2) { bars = min(abs(fract(p.x / 0.040) - 0.5) * 0.040 - 0.0045, abs(p.y - 0.5 * (s.headMore.z + s.headMore.w)) - 0.011); }
    var r = vec2f(h + 0.13, ${S.Rubber}.0);
    r = near(r, max(bars, abs(h + 0.034) - 0.014), select(${S.Plastic}.0, ${S.Chrome}.0, bright));
    r = near(r, max(-cut - 0.007, -h - 0.030), select(${S.Plastic}.0, ${S.Chrome}.0, bright));
    r = near(r, -cut + 0.002, ${S.Plastic}.0);
    // The radiator and the bar of the bumper far behind
    return near(r, max(abs(p.y - 0.40) - 0.05, h + 0.105), ${S.Steel}.0);
}
fn inside(p: vec3f, s: Shape, which: u32) -> vec2f {
    if (which == 0u) { return headLamp(p, s); } if (which == 1u) { return tailLamp(p, s); } return grilleAt(p, s);
}
fn toWorld(n: vec3f, c: Car) -> vec3f { return rotY(rotZ(rotX(n, -c.q.x), c.q.y), c.p.w); }
fn toCar(n: vec3f, c: Car) -> vec3f { return rotX(rotZ(rotY(n, -c.p.w), -c.q.y), c.q.x); }
// What the ray of a pixel finds behind the skin: 0 a head lamp, 1 a tail lamp, 2 the grille. Where it is, what it is
// (Stuff) and how deep. The shader calls part() and this once each: a compiler writes a function again for each call
struct Found { at: COut, what: u32, deep: f32 };
fn behind(i: COut, c: Car, s: Shape, which: u32) -> Found {
    let dir = toCar(normalize(i.wp - fr.cam.xyz), c); let far = distance(i.wp, fr.cam.xyz); let least = max(0.0004, far * 0.0005);
    // The glass bends the ray inwards
    let d = select(normalize(dir - i.ln * 0.35), dir, which == 2u); var t = 0.001; var hit = vec2f(0.0);
    let steps = select(26, 14, far > 6.0);
    // The ray goes on until it's there, then what is around says how it's turned: x, y, z, the point itself (j)
    var p = i.lp + d * t; let e = max(0.0009, least); var around = vec4f(0.0); var j = -1;
    for (var k = 0; k < steps + 4; k++) {
        let found = inside(p + e * vec3f(f32(j == 0), f32(j == 1), f32(j == 2)), s, which);
        if (j >= 0) { around[j] = found.x; j++; if (j > 3) { break; } continue; }
        hit = found; let there = hit.x < least || t > 0.40;
        if (!there) { t += hit.x * 0.92; p = i.lp + d * t; }
        if (there || k == steps - 1) { j = 0; }
    }
    let g = normalize(around.xyz - around.w + vec3f(1e-7));
    let m = u32(hit.y + 0.5); var o = i; o.lp = p; o.n = toWorld(g, c); o.ln = g; return Found(o, m, clamp(-hull(p, s) / 0.12, 0.0, 1.0));
}
// The same as it's seen, under its glass; n: the normal of the skin over it
fn glazed(seen: Surf, m: u32, deep: f32, c: Car, n: vec3f, which: u32) -> Surf {
    var r = seen;
    if (m == ${S.Plastic}u) { r.albedo = select(vec3f(0.012), vec3f(0.02), which == 2u); r.rough = select(0.30, 0.45, which == 2u); }
    r.ao = min(r.ao, mix(1.0, 0.22, deep)); if (which == 2u) { return r; }
    if (which == 1u && m != ${S.Amber}u) { r.albedo *= vec3f(1.0, 0.05, 0.04); r.emit *= vec3f(1.0, 0.25, 0.25); }
    // The glass over it is the varnish: what the sky and the street leave on it
    r.coat = 1.0; r.cn = n; r.coatRough = 0.04; r.f0 = max(r.f0, 0.04);
    let hurt = select(c.e.y, c.e.x, which == 0u); if (hurt > 0.55) { r.coat = 0.0; r.albedo *= 0.4; }
    return r;
}
`;
