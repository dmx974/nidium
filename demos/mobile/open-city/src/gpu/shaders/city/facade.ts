/*
 * The walls of the city, from one box each: plaster that aged, windows set back in it with frames that have a
 * thickness, curtains and blinds, shops with their doors. The numbers of styleOf() are also in src/world/buildings.ts.
 */
import { Stuffs } from "../materials/make.ts";

export const WGSL_FACADE = `
struct Style { fh: f32, bw: f32, ground: f32, w: vec2f, sill: f32, depth: f32 };
fn styleOf(k: i32) -> Style {
    if (k == 2) { return Style(3.8, 1.75, 5.5, vec2f(1.62, 3.0), 0.72, 0.05); }
    if (k == 3) { return Style(3.1, 4.2, 4.6, vec2f(3.5, 2.45), 0.12, 0.12); }
    if (k == 4) { return Style(3.2, 3.5, 4.2, vec2f(1.25, 1.65), 0.80, 0.24); }
    if (k == 12) { return Style(3.8, 4.0, 0.0, vec2f(3.2, 2.2), 0.8, 0.0); }
    return Style(3.3, 3.7, 4.4, vec2f(2.1, 1.55), 0.85, 0.28);
}
// How much of a pixel, w wide at x, is between a and b: a thin thing fades into what is around it, it never comes and goes
fn within(x: f32, a: f32, b: f32, w: f32) -> f32 { return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0); }
// The same for a bar whose edge is at a distance d (under 0 on it)
fn covers(d: f32, half: f32, w: f32) -> f32 { return within(d + half, -half, half, w); }
/* What the years did to a wall. q: along and up, in meters; under: how far a sill or a ledge is above, in the drip of it */
struct Worn { c: vec3f, slope: vec2f, rough: f32, ao: f32 };
fn age(paint: vec3f, q: vec2f, seed: f32, under: f32, foot: f32, px: f32, amount: f32) -> Worn {
    let wide = tnoise(q * vec2f(0.043, 0.031) + seed); let mid = tnoise(q * 0.17 + seed * 3.0); let phone = fr.detail.x < 0.5;
    // A phone leaves out what its pixels are too big for: the relief from 40 m on, the cracks, what was painted over
    var g: Grain; if (phone && px > 0.02) { let a = textureSampleBias(looks, smpR, q / 2.3 + seed, ${Stuffs.Plaster}, log2(fr.detail.w) - 0.2); g = Grain(a.r, a.g, a.b, a.a, vec2f(0.0), 0.5); } else { g = grainOf(${Stuffs.Plaster}, q / 2.3 + seed); }
    let run = textureSampleBias(looks, smpR, vec2f(q.x / 3.1 + seed, q.y / 7.0), ${Stuffs.Streaks}, log2(fr.detail.w));
    var o = Worn(paint, g.slope * 0.85, 0.80 + 0.14 * g.rough, mix(1.0, g.ao, 0.7));
    // Sun and salt take the color, unevenly; somebody painted over a part of it
    o.c *= (0.80 + 0.40 * g.lum) * (0.88 + 0.20 * wide.r); let l = lum(o.c); o.c = mix(o.c, vec3f(l) * vec3f(1.05, 1.0, 0.92) + 0.03, 0.34 * wide.r * amount);
    if (!phone) { o.c *= 1.0 - 0.07 * amount * smoothstep(0.605, 0.615, tnoise(floor(q / vec2f(0.03)) * 0.03 * 0.061 + seed * 7.0).r); }
    // Where the plaster came off, the gray one under it, with an edge
    let lost = mid.r * 0.62 + wide.g * 0.30 + 0.16 * smoothstep(1.4, 0.0, foot) + 0.05 * (g.lum - 0.5); let hole = smoothstep(0.715, 0.722 + px * 0.2, lost) * amount; let lip = smoothstep(0.690, 0.715, lost) * (1.0 - hole) * amount;
    o.c = mix(o.c, vec3f(0.30, 0.28, 0.25) * (0.5 + 0.9 * g.lum), hole); o.slope = mix(o.slope, o.slope * 2.2, hole); o.ao *= 1.0 - 0.25 * hole; o.c *= 1.0 + 0.10 * lip;
    // Water from the sills and the roof: gray threads, longer where more of it runs
    let thread = smoothstep(0.45, 0.95, run.r) * exp(-max(under, 0.0) / (0.35 + 1.5 * run.g)) * step(0.0, under) * amount; o.c = mix(o.c, o.c * vec3f(0.40, 0.38, 0.34), thread * 0.60);
    let rust = smoothstep(0.80, 0.90, run.r) * step(0.62, wide.a) * exp(-max(under, 0.0) / 0.8) * step(0.0, under) * amount; o.c = mix(o.c, o.c * vec3f(0.78, 0.45, 0.22), rust * 0.6);
    // Cracks, splashes and moss at the foot, the white of the salt over it
    if (!phone || px < 0.008) { let d = wander(q + seed * 40.0, 0.043, 0.535); let crack = (1.0 - smoothstep(0.0015, 0.0035 + px, d)) * min(1.0, 0.007 / px) * smoothstep(0.52, 0.62, wide.g) * amount; o.c *= 1.0 - 0.62 * crack; }
    let dirt = smoothstep(0.85, 0.0, foot + (mid.r - 0.5) * 0.9) * amount; o.c = mix(o.c, o.c * vec3f(0.42, 0.38, 0.31), dirt * 0.78); let salt = smoothstep(0.10, 0.0, abs(foot - 0.75 - (mid.g - 0.5) * 0.8)) * smoothstep(0.5, 0.7, mid.r) * amount; o.c = mix(o.c, vec3f(0.62, 0.60, 0.55), salt * 0.35);
    return o;
}
fn bars(g: vec2f, hw: vec2f, k: i32, shop: bool, door: bool) -> f32 {              // how far a point of the opening is from a bar, under 0 on it
    let e = max(abs(g.x) - hw.x, abs(g.y) - hw.y); var d = -e - 0.055;
    if (shop) { d = min(d, min(abs(g.x) - 0.028, abs(g.y - 0.78) - 0.026)); d = min(d, g.y + 1.52); if (door) { d = min(d, min(abs(abs(g.x) - 0.95) - 0.045, max(abs(g.y + 0.35) - 0.05, abs(g.x) - 0.95))); } return d; }
    if (k == 1) { return min(d, min(abs(g.x) - 0.03, abs(abs(g.y) - 0.26) - 0.016)); } if (k == 3) { return min(d, abs(abs(g.x) - hw.x * 0.33) - 0.03); } if (k == 4) { return min(d, min(abs(g.x) - 0.028, abs(g.y - 0.2) - 0.018)); }
    return d;
}
/* Curtains, blinds: color and how much is hidden; light goes through some */
fn drapes(g: vec2f, hw: vec2f, id: f32, close: f32) -> vec4f {
    let kind = hash11(id * 23.0); let h = hash22(vec2f(id * 19.0, 4.0)); let x = abs(g.x) / hw.x; let white = vec3f(0.60, 0.57, 0.50); let c = mix(white, mix(vec3f(0.42, 0.22, 0.12), vec3f(0.16, 0.26, 0.28), h.x), step(0.62, h.y));
    if (kind < 0.30) { return vec4f(0.0); }
    if (kind < 0.62) { let edge = mix(0.30, 0.92, h.x); let f = g.x * 38.0 + 3.0 * sin(g.x * 9.0 + h.y * 9.0) + g.y * 0.9 * sin(g.x * 21.0); return vec4f(c * (0.70 + 0.30 * sin(f) * close), step(1.0 - edge * (0.92 + 0.08 * sin(g.y * 2.0)), x)); }
    if (kind < 0.78) { let low = hw.y - 2.0 * hw.y * (0.15 + 0.80 * h.x); return vec4f(white * (0.96 - 0.10 * step(abs(g.y - low - 0.03), 0.02)), step(low, g.y)); }
    let low = hw.y - 2.0 * hw.y * select(1.0, 0.35 + 0.5 * h.x, h.y < 0.5); let f = fract(g.y / 0.052); return vec4f(vec3f(0.56, 0.55, 0.52) * mix(0.75, 0.45 + 0.65 * f, close), step(low, g.y) * mix(0.8, step(0.24, f), close));
}
/*
 * How much of the sky and of the street a wall still sees under what stands out of it: a ledge as deep as 'out', 'h'
 * above. What is small stays light, the occlusion of the screen has it too.
 */
fn under(h: f32, out: f32) -> f32 { return select(1.0, 1.0 - 0.72 * (1.0 - h / sqrt(h * h + out * out)), h > 0.0); }
fn covered(i: VOut, k: i32) -> f32 {
    let st = styleOf(k); let y = i.lp.y + i.size.y * 0.5; let fl = floor((y - st.ground) / st.fh); let fy = y - st.ground - fl * st.fh; let floors = floor((i.size.y - st.ground - 0.5) / st.fh); let tl = vec3f(i.ln.z, 0.0, -i.ln.x); let across = abs(dot(i.lp, tl)); var o = 1.0;
    if (k == 1 && (i.ln.x < -0.5 || i.kind.y > 0.5)) {                   // eyebrows, the canopy of the entrance
        if (fl >= 0.0 && fl < floors) { o = max(under(2.46 - fy, 0.60), 0.75); } if (y < 3.55 && i.kind.y < 0.5) { o = mix(under(3.55 - y, 3.1), 1.0, smoothstep(2.6, 4.6, across)); }
    }
    if (k == 3 && (abs(i.ln.x) > 0.5) == (i.size.z > i.size.x)) {        // a balcony over each floor
        let h = select(st.fh - 0.1 - fy, st.ground - 0.1 - y, y < st.ground); if (fl < floors - 1.0) { o = under(h, 1.8); }
    }
    if (k == 4) {                                                        // the ledge over the shops, their awning
        if (y < st.ground) { o = max(under(st.ground - 0.1 - y, 0.18), 0.75); }
        let side = select(select(4.0, 3.0, i.ln.z < 0.0), select(2.0, 1.0, i.ln.x < 0.0), abs(i.ln.x) > 0.5); if (abs(i.d.z - side) < 0.5 && y < 3.05) { o = under(3.05 - y, 1.9); }
    }
    return max(o, 0.45);
}
// The wall and its windows in one, with the light of both
fn averaged(i: VOut) -> Surf {
    let k = i32(i.kind.x + 0.5); let st = styleOf(k); let n = normalize(i.n); let y = i.lp.y + i.size.y * 0.5; let floors = floor((i.size.y - st.ground - 0.5) / st.fh);
    let share = select(0.0, st.w.x * st.w.y / (st.bw * st.fh), y > st.ground && y < st.ground + floors * st.fh);
    var s = surf(mix(select(i.ic.rgb * 0.86, vec3f(0.10, 0.11, 0.12) + i.ic.rgb * 0.25, k == 2), vec3f(0.02), share), mix(0.8, 0.30, share), n); s.sky = 1.0; s.f0 = mix(0.04, select(0.09, 0.24, k == 2), share); s.ao = 0.9;
    s.emit = share * (ambient(i.wp + n * 0.6, n) * 0.11 + fr.env.x * vec3f(0.11, 0.085, 0.055)); return s;
}
fn blend(a: Surf, b: Surf, t: f32) -> Surf {
    var s = a; s.albedo = mix(a.albedo, b.albedo, t); s.rough = mix(a.rough, b.rough, t); s.f0 = mix(a.f0, b.f0, t); s.emit = mix(a.emit, b.emit, t); s.ao = mix(a.ao, b.ao, t); s.metal = mix(a.metal, b.metal, t);
    s.lit = mix(a.lit, b.lit, t); s.sky = mix(a.sky, b.sky, t); s.n = normalize(mix(a.n, b.n, t)); return s;
}
fn facade(i: VOut, v: vec3f) -> Surf {
    if (abs(i.ln.y) > 0.5) { return opened(i, v); }
    // Where a window is about as small as a pixel, the wall is one even thing
    let even = smoothstep(0.30, 0.60, max(length(dpdx(i.lp)), length(dpdy(i.lp))) * fr.detail.w); var s: Surf;
    if (even < 1.0) { s = opened(i, v); } else { s = averaged(i); } if (even > 0.0 && even < 1.0) { s = blend(s, averaged(i), even); }
    let o = covered(i, i32(i.kind.x + 0.5)); s.ao = max(s.ao * o, 0.40); s.emit *= mix(0.4 + 0.6 * o, 1.0, fr.env.x); return s;
}
fn opened(i: VOut, v: vec3f) -> Surf {
    let k = i32(i.kind.x + 0.5); let st = styleOf(k); let seed = i.d.x; let base = i.ic.rgb; let trim = mix(vec3f(0.70, 0.68, 0.63), base, 0.15); let n = normalize(i.n);
    if (abs(i.ln.y) > 0.5) {                                             // a roof: gravel, puddles that dried, tar at its joints
        let g = groundGrain(${Stuffs.Concrete}, i.wp.xz / 2.0); let m = tnoise(i.wp.xz * 0.05); var s = surf(mix(vec3f(0.20, 0.19, 0.175), vec3f(0.40, 0.385, 0.35), m.r) * (0.5 + 0.9 * g.lum) * (1.0 - 0.35 * smoothstep(0.55, 0.7, m.g)), 0.92, normalize(n + vec3f(g.slope.x, 0.0, g.slope.y) * 0.8)); s.ao = 0.95; return s;
    }
    // Across the wall: u along it, y up, in meters
    let cyl = i.kind.y > 0.5; let tl = vec3f(i.ln.z, 0.0, -i.ln.x); var w = abs(i.size.x * tl.x) + abs(i.size.z * tl.z); var u = dot(i.lp, tl) + w * 0.5;
    if (cyl) { let r = i.size.x * 0.5; w = 6.2831853 * r; u = r * (atan2(i.ln.x, i.ln.z) + 3.14159265); }
    let y = i.lp.y + i.size.y * 0.5; let hgt = i.size.y; let tt = rotY(tl, i.size.w); let vt = vec3f(dot(v, tt), v.y, max(dot(v, n), 0.04)); let lt = vec3f(dot(fr.key.xyz, tt), fr.key.y, dot(fr.key.xyz, n));
    let fw = max(max(length(vec2f(dpdx(u), dpdy(u))), length(vec2f(dpdx(y), dpdy(y)))), 1e-4) * fr.detail.w; let far = clamp(fw / 0.42 - 0.35, 0.0, 1.0); let phone = fr.detail.x < 0.5; let close = 1.0 - smoothstep(0.010, 0.040, fw);
    let shop = y < st.ground && st.ground > 0.0 && i.d.y > 0.5; let bays = max(1.0, round(w / select(st.bw, 4.6, shop))); let bw = w / bays; let bay = min(floor(u / bw), bays - 1.0);
    var fh = st.fh; var fl = floor((y - st.ground) / fh); var fy = y - st.ground - fl * fh; let floors = floor((hgt - st.ground - 0.5) / fh); if (y < st.ground) { fh = st.ground; fl = -1.0; fy = y; }
    let fx = u - bay * bw; let face = floor(i.ln.x * 2.0 + i.ln.z * 5.0); let id = hash31(vec3f(bay + seed * 91.0, fl + 3.0, seed * 57.0 + face));

    // The opening of this cell
    var c = vec2f(bw * 0.5, st.sill + st.w.y * 0.5); var hw = min(st.w * 0.5, vec2f(bw * 0.5 - 0.06, 9.0)); var deep = st.depth;
    if (shop) { c = vec2f(bw * 0.5, 1.80); hw = vec2f(bw * 0.5 - 0.22, 1.80); deep = 0.42; } else if (y < st.ground) { c = vec2f(bw * 0.5, st.ground * 0.5); hw = vec2f(min(bw * 0.3, 1.2), 1.0); }
    let blank = fl >= floors || (fl < 0.0 && !shop && k != 2 && hash11(id * 9.0) < 0.35); let q0 = vec2f(fx, fy); let e0 = abs(q0 - c) - hw; let edge = max(e0.x, e0.y); let open = edge < 0.0 && !blank;

    // The wall
    var paint = base; var rough = 0.0; var metal = 0.0; var amount = 1.0; let top = hgt - y;
    if (k == 1) {
        if (top < 2.2 && top > 0.5) { paint = mix(paint, trim, mix(within(fract(top / 0.55), 0.0, 0.42, fw / 0.55), 0.42, smoothstep(0.3, 0.6, fw))); } if (fl >= 0.0) { paint = mix(paint, trim, within(fy, 0.0, 0.16, fw)); }
        if (abs(u - w * 0.5) < 0.9 + 0.8 * hash11(seed * 7.0) && w > 10.0 && y > st.ground) { paint = mix(hsv(vec3f(fract(seed * 3.1 + 0.05), 0.45, 0.62)), trim, mix(within(fract(u / 0.36), 0.5, 1.0, fw / 0.36), 0.5, smoothstep(0.2, 0.4, fw))); }
    } else if (k == 4 && fl >= 0.0) { paint = mix(paint, trim * 0.9, within(fy, 0.0, 0.10, fw)); }
    else if (k == 2) { paint = vec3f(0.10, 0.11, 0.12) + base * 0.25; rough = 0.35; metal = 0.6; amount = 0.25; } else if (k == 3) { paint = mix(paint, vec3f(0.62, 0.61, 0.58), 0.55); }
    if (shop && y > 3.62) { paint = mix(paint, trim, 0.6); }
    if (!open) {
        var under = 9.0; if (!blank && fl >= 0.0 && fy < c.y - hw.y && e0.x < 0.05) { under = c.y - hw.y - 0.10 - fy; } if (top > 0.0 && top < 5.0) { under = min(under, top - 0.4); } if (fl >= 0.0 && k != 2) { under = min(under, select(9.0, fh - fy + 0.15 + select(9.0, 0.0, hash11(fl + seed) > 0.4), fy > c.y + hw.y)); }
        let a = age(paint, vec2f(u, y), seed, select(under, -1.0, under > 8.0), y, fw, amount); var s = surf(a.c, max(a.rough, 0.3), n); s.ao = a.ao; s.metal = metal; if (rough > 0.0) { s.rough = rough; s.albedo = paint * (0.9 + 0.2 * tnoise(vec2f(u, y) * 0.1).r); }
        s.sky = smoothstep(25.0, 60.0, distance(i.wp, fr.cam.xyz)); var b = a.slope * (1.0 - far) * mix(0.3, 1.0, close) * select(1.0, 0.1, k == 2);
        if (!blank && k != 2) {
            s.ao *= 0.80 + 0.20 * smoothstep(0.0, 0.35, edge); if (fl >= 0.0 && edge > 0.0 && edge < 0.10 && k == 1) { s.albedo = mix(s.albedo, trim * (0.8 + 0.4 * tnoise(q0 * 0.7).r), 0.8 * min(1.0, 0.10 / fw)); b += select(vec2f(0.0, sign(q0.y - c.y)), vec2f(sign(q0.x - c.x), 0.0), e0.x > e0.y) * 0.5 * smoothstep(0.075, 0.10, edge); }
            if (k == 4 && fl >= 0.0 && far < 0.9) {                     // shutters, half of the houses
                let sx = abs(fx - c.x) - hw.x; if (sx > 0.03 && sx < 0.55 && abs(fy - c.y) < hw.y && hash11(seed * 13.0) > 0.4) { let f = fract(fy / 0.075); let rim = step(min(min(sx - 0.03, 0.55 - sx), hw.y - abs(fy - c.y)), 0.045); s.albedo = hsv(vec3f(fract(seed * 5.3 + 0.45), 0.4, 0.34)) * (0.75 + 0.35 * tnoise(q0 * 0.9 + id).r) * mix(mix(0.55 + 0.6 * f, 0.85, smoothstep(0.012, 0.035, fw)), 1.0, rim); b = vec2f(0.0, select(0.35, 0.0, rim > 0.5) * close); s.rough = 0.6; }
            }
            if (fl >= 0.0 && e0.y > 0.0 && e0.y < 0.10 && fy < c.y && e0.x < 0.08) { s.albedo = mix(s.albedo, trim * (0.72 + 0.4 * tnoise(q0 * 0.8).r), min(1.0, 0.10 / fw)); b = vec2f(0.0, 0.3 * close); }      // the sill
        }
        if (shop && e0.x > 0.0 && y > 0.45 && y < 3.5) { b.x += sign(q0.x - c.x) * 0.6 * smoothstep(0.03, 0.0, e0.x); }
        s.n = normalize(n + tt * b.x + vec3f(0.0, b.y, 0.0)); return s;
    }
    // Set back: the ray goes to the frame, then to the pane, or hits a side of the opening before
    var s = surf(paint, 0.85, n); s.sky = smoothstep(25.0, 60.0, distance(i.wp, fr.cam.xyz)); let slide = vt.xy / vt.z; let q = q0 - slide * deep; let e = abs(q - c) - hw;
    if (max(e.x, e.y) > 0.0 && far < 0.8) {
        var sn = vec3f(0.0); let tx = -e0.x / max(abs(vt.x), 1e-3); let ty = -e0.y / max(abs(vt.y), 1e-3); let dz = min(tx, ty) * vt.z; if (tx < ty) { sn = -sign(q.x - c.x) * tt; } else { sn = vec3f(0.0, -sign(q.y - c.y), 0.0); }
        let g = tnoise(vec2f(dz, q.x + q.y) * 1.3); s.albedo = mix(base, trim, 0.4) * (0.75 + 0.35 * g.r) * (1.0 - 0.45 * step(ty, tx) * step(q.y, c.y) * g.g); s.n = sn; s.ao = 0.75 - 0.45 * clamp(dz / deep, 0.0, 1.0); s.lit = step(0.0, dot(sn, fr.key.xyz)) * step(0.0, lt.z); return s;
    }
    let L = max(lt.z, 0.02); let g = q - c; let door = shop && hash11(id * 41.0) > 0.45; let thick = min(0.05, deep * 0.6); let q1 = q0 - slide * (deep - thick) - c; let b1 = bars(q1, hw, k, shop, door); let b2 = bars(g, hw, k, shop, door);
    let ls = q + lt.xy / L * deep; let es = max(abs(ls.x - c.x) - hw.x, abs(ls.y - c.y) - hw.y); let sunOn = mix(1.0 - smoothstep(-0.03, 0.03, es), 0.7, far) * step(0.0, lt.z);
    var handle = 1.0; if (door) { handle = max(abs(abs(q1.x - 0.72) - 0.0) - 0.014, abs(q1.y + 0.62) - 0.32); }
    // The bars: what they are made of, and how much of the pixel they take. Under a pixel, the pane shows through them
    let thin = fw > 0.022; let taken = select(0.0, max(covers(b1, 0.028, fw), 0.5 * covers(b2, 0.028, fw)), thin); var bar = s;
    if (((b1 < 0.0 || b2 < 0.0 || handle < 0.0) && !thin) || taken > 0.0) {
        let dark = k == 2 || shop; let front = b1 < 0.0 || handle < 0.0 || thin; let m = tnoise(q * 0.7 + id);
        bar.albedo = select(vec3f(0.58, 0.565, 0.53) * (0.75 + 0.35 * m.r), vec3f(0.055, 0.052, 0.050), dark); if (shop && hash11(floor(bay / 2.0) + seed * 9.0) > 0.6) { bar.albedo = vec3f(0.42, 0.40, 0.37); } if (handle < 0.0 && !thin) { bar.albedo = vec3f(0.7); bar.metal = 1.0; }
        bar.rough = 0.42; bar.lit = sunOn; bar.ao = select(0.45, 0.85, front);
        if (!thin) { if (front) { bar.n = normalize(n + (tt * sign(q1.x) + vec3f(0.0, sign(q1.y), 0.0)) * 0.25 * smoothstep(-0.012, 0.0, b1)); } else { bar.albedo *= 0.55; } return bar; }
    }
    // The pane: a room behind, the city on it. No pane is quite flat, nor parallel to the next
    let night = fr.env.x; let day = ambient(i.wp + n * 0.6, n); let suite = select(1.0, 2.0, shop && bays > 1.5); let room0 = floor(bay / suite); let rid = select(hash11(id * 5.7 + 0.1), hash31(vec3f(room0 + seed * 91.0, 7.0, seed * 57.0 + face)), shop);
    var seen = day * 0.10;
    // How much of the room is left out: on a phone it's an even light from some 50 m on, sooner upstairs, where one sees ceilings
    let vague = max(far, select(0.0, smoothstep(select(0.012, 0.025, shop), select(0.022, 0.045, shop), fw), phone));
    if (far < 0.95) {
        var r: Room; r.size = vec3f(bw * suite, select(fh - 0.25, 3.75, shop), select(4.2, 6.6, shop)); r.id = rid; r.px = fw;
        r.on = select(step(0.58, hash11(rid * 31.0 + 0.7)) * night * 0.75, mix(0.42, 0.72, night) * step(0.08, hash11(rid * 3.0)), shop); r.day = day; r.sun = light.key.rgb * 0.3183 * 0.8 * sunOn; r.l = vec3f(lt.xy, -lt.z);
        // The middle of a hotel is its lobby
        r.kind = i32(rid * 4.999); if (shop && k == 1 && room0 == floor(bays * 0.5 / suite) && !cyl) { r.kind = 5; }
        let x = fx + (bay - room0 * suite) * bw - slide.x * deep; let o = vec3f(x, q.y, 0.0); r.hole = vec4f(c.x + (bay - room0 * suite) * bw, c.y, hw);
        if (shop && lt.z > 0.0 && fr.detail.x > 0.5) { r.sun *= cascade(i.wp + n * 0.1 + tt * lt.x / L * 0.4, n, select(1, 0, distance(i.wp, fr.player.xyz) < fr.split.x * 0.8), 0.3); }
        let even = day * 0.12 + night * 0.25 * r.on * select(vec3f(1.0), vec3f(1.45, 0.98, 0.56), phone); if (vague < 1.0) { seen = mix(seenIn(o, vec3f(-vt.xy, vt.z), r, shop), even, vague); } else { seen = even; }
        if (!shop && k != 2) { let dr = drapes(g, hw, id, close); let through = day * 0.55 + light.key.rgb * sunOn * L * 0.12 + vec3f(1.0, 0.66, 0.36) * r.on * 0.55; seen = mix(seen, dr.rgb * through, dr.a); }
        if (shop) {                                                      // a paper on the pane, the name of nobody
            let bill = hash22(vec2f(id * 7.0, 2.0)); let bq = abs(g - vec2f((bill.x - 0.5) * hw.x * 1.4, -0.55 + 0.5 * bill.y)) - vec2f(0.15, 0.21); if (max(bq.x, bq.y) < 0.0 && bill.y > 0.55 && !door) { let ln = step(0.45, fract(g.y / 0.035)) * step(bq.y, -0.05) * step(bq.x, -0.025 - 0.08 * hash11(floor(g.y / 0.035))); seen = mix(vec3f(0.60, 0.58, 0.52), vec3f(0.12), ln * close) * (day * 0.9 + light.key.rgb * sunOn * L * 0.25); }
        }
    }
    let pane = vec2f(sign(g.x), step(0.78, g.y)); let wob = (hash22(vec2f(bay * 3.0 + seed * 9.0 + pane.x, fl + pane.y * 0.5)) - 0.5) * select(0.010, 0.022, k == 2) + (tnoise(vec2f(u, y) * 0.045).rg - 0.5) * select(0.02, 0.008, shop);
    let smear = tnoise(vec2f(u, y) * vec2f(0.6, 0.23) + id); let film = 0.05 * smear.r + 0.10 * smoothstep(0.35, 0.0, y) ; let glassy = select(vec3f(0.90, 0.96, 0.93), mix(vec3f(0.55, 0.75, 0.80), base, 0.5), k == 2);
    s.n = normalize(n + tt * wob.x + vec3f(0.0, wob.y, 0.0)); s.albedo = vec3f(0.22, 0.20, 0.17) * film * 2.0; s.rough = 0.04 + 0.05 * smear.g; s.metal = 0.0; s.f0 = select(0.09, 0.24, k == 2); s.emit = seen * glassy * (1.0 - film); s.lit = sunOn; s.ao = 1.0; s.porous = 0.0;
    s.sky = max(s.sky, select(select(0.35, 0.0, shop), 0.7, k == 2)); if (k == 2 && fy < st.sill - 0.05) { s.emit *= 0.1; }
    // From far a pane is as rough as what its pixel has of it
    s.rough = mix(s.rough, 0.22, far); if (taken > 0.0) { s.albedo = mix(s.albedo, bar.albedo, taken); s.rough = mix(s.rough, bar.rough, taken); s.f0 = mix(s.f0, 0.04, taken); s.emit *= 1.0 - taken; s.ao = mix(1.0, bar.ao, taken); }
    return s;
}
`;
