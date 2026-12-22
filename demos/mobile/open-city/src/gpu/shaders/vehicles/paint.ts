/*
 * What a car is made of: its paint (flakes under a varnish, dust, drops), the seams between its panels, its liveries,
 * the lamps, the cabin. The skin is cut here where its windows, its doors and its lamps begin.
 */
import { WGSL_LAMPS } from "./lamps.ts";
import { Joint, Stuff as S } from "./parts.ts";

export const WGSL_PAINT = `
struct COut {
    @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) lp: vec3f, @location(3) ln: vec3f, @location(4) ao: f32,
    @location(5) cur: vec4f, @location(6) prev: vec4f, @location(7) @interpolate(flat) id: u32, @location(8) @interpolate(flat) what: vec4u
};
fn blink() -> f32 { return step(0.45, fract(fr.cam.w * 1.45)); }
fn turning(c: Car, x: f32) -> f32 { return blink() * step(0.5, abs(c.g.x)) * f32(c.g.x > 1.5 || (c.g.x < 0.0) == (x > 0.0)); }
fn plastic() -> Surf { return surf(vec3f(0.020), 0.55, vec3f(0.0)); }

${WGSL_LAMPS}
// The skin is cut where it ends; the light bodies are painted instead
fn cutSkin(p: vec3f, joint: u32, s: Shape) -> bool {
    if (archCut(p, s) < 0.0 || cockpit(p, s) < 0.0 || glassCut(p, s) < 0.0) { return true; }
    let a = frontDoor(p, s); let b = rearDoor(p, s);
    if (joint == ${Joint.FrontDoor}u) { return a > 0.0; }
    if (joint == ${Joint.RearDoor}u) { return b > 0.0; }
    return min(a, b) < 0.0;
}
fn livery(p: vec3f, ln: vec3f, c: Car, s: Shape) -> vec3f {
    var col = c.col.rgb; let kind = i32(s.more.z); let side = abs(ln.x) > 0.4;
    if (kind == 1) {
        let doors = p.z < s.zs.x * 0.9 && p.z > s.zs.w && p.y < s.size.w + 0.02 && p.y > s.wheel.w + 0.12;
        col = select(vec3f(0.028, 0.045, 0.085), vec3f(0.74), doors || p.y > s.size.z - 0.10);
        let w = p.y - 0.58 - 0.045 * sin(p.z * 3.0); if (side && abs(w) < 0.030) { col = vec3f(0.0, 0.40, 0.40); } if (side && abs(w - 0.055) < 0.008) { col = vec3f(0.75, 0.32, 0.03); }
    }
    if (kind == 2 && side && abs(p.y - s.size.w + 0.30) < 0.042) { col = vec3f(select(0.02, 0.72, fract(p.z / 0.168 + step(s.size.w - 0.30, p.y) * 0.5) < 0.5)); }
    if (kind == 4) {
        let y = p.y - s.size.w + 0.16; if (abs(y) < 0.115) { col = vec3f(0.86, 0.22, 0.02); if (abs(y) < 0.10 && abs(y) > 0.085) { col = vec3f(0.8); } }
        let q = vec2f(p.z + 0.9, p.y - 1.75); if (side && max(min(abs(q.x), abs(q.y)) - 0.085, max(abs(q.x), abs(q.y)) - 0.26) < 0.0) { col = vec3f(0.0, 0.36, 0.42); }
    }
    return col;
}
// Deeper than the color it's named by, and more so at a slant
fn pigment(col: vec3f, facing: f32) -> vec3f { let top = max(max(col.r, col.g), max(col.b, 1e-3)); return col * pow(col / top, vec3f(0.85)) * mix(0.62, 1.0, facing) * mix(0.62, 1.0, min(col.r, min(col.g, col.b)) / top); }
fn drops(p: vec3f, n: vec3f, amount: f32) -> vec3f {             // the normal of the beads of water
    let uv = select(p.xz, select(p.zy, p.xy, abs(n.z) > abs(n.x)), abs(n.y) < 0.6) * 125.0; let k = floor(uv); let h = hash22(k); let r = (0.10 + 0.32 * h.x) * step(1.0 - amount * 0.75, hash21(k + 7.0));
    let q = uv - k - 0.5 - (h - 0.5) * 0.35; let d = length(q); let f = 1.0 - ramp(0.25, 1.1, max(fr.detail.w * fwidth(uv.x), fr.detail.w * fwidth(uv.y)));
    let t = q / max(r, 1e-3) * step(d, r) * f; let e = select(vec3f(t.x, 0.0, t.y), select(vec3f(0.0, t.y, t.x), vec3f(t.x, t.y, 0.0), abs(n.z) > abs(n.x)), abs(n.y) < 0.6);
    return normalize(n + e * 0.55);
}
// hole: what is seen there instead of the skin (0 to 2: what behind() takes, 3: the plate), 4 when it's the skin
fn paint(i: COut, c: Car, s: Shape, coarse: bool, front: bool, hole: ptr<function, u32>) -> Surf {
    let p = i.lp; var n = normalize(i.n); let hw = s.size.y * 0.5; let hl = s.size.x * 0.5; let px = max(length(fr.detail.w * fwidth(p)), 1e-5);
    if (!front) { var inside = surf(vec3f(0.055, 0.052, 0.048), 0.92, -n); inside.ao = 0.35; if (p.y > s.size.z - 0.14) { inside.albedo = vec3f(0.30, 0.28, 0.25); } return inside; }
    let opening = sideOpening(p, s); let wind = windshield(p, s); let back = rearWindow(p, s);
    // The frames of the windows: glossy black pillars, a joint of rubber
    if (min(opening, min(wind, back)) < 0.014) { var r = surf(vec3f(0.010), 0.30, n); r.coat = step(opening, 0.0); r.ao = i.ao; return r; }
    let sill = s.wheel.w + s.trim.y + 0.03; let arch = archCut(p, s);
    // Under the tail, black plastic around the exhausts
    let under = max(p.y - s.wheel.w - 0.17 + 0.10 * ramp(hw * 0.70, hw * 0.92, abs(p.x)), p.z + hl * 0.80) + step(1.5, s.more.z) * 1.0;
    let pipe = length(vec2f(select(abs(p.x) - hw * 0.60, abs(abs(p.x) - hw * 0.60) - 0.045, s.tailMore.w > 3.0) / 1.25, p.y - s.wheel.w - 0.09));
    if (coarse && s.tailMore.w > 0.5 && pipe < 0.040 && p.z < -hl * 0.85) { var r = surf(vec3f(0.78, 0.78, 0.76) * step(0.028, pipe), 0.15, n); r.metal = 1.0; return r; }
    if (p.y < sill || under < 0.0 || (s.trim.y > 0.12 && arch < 0.055)) {
        var r = surf(vec3f(0.022), 0.62, n); r.n = normalize(n + (tnoise(p.zy * 3.0).a - 0.5) * 0.10); r.ao = i.ao;
        let dust = c.f.w * tnoise(p.zy * 0.8).r; r.albedo = mix(r.albedo, vec3f(0.20, 0.17, 0.13), dust * 0.6); return r;
    }
    if (coarse && abs(p.x) < 0.166 && abs(p.y - select(s.tailMore.z, s.front.w, p.z > 0.0)) < 0.089 && abs(p.z) > hl * 0.8) { *hole = 3u; return surf(vec3f(0.0), 0.5, n); }
    var col = livery(p, i.ln, c, s); let finish = i32(c.g.z + 0.5);
    let v = normalize(fr.cam.xyz - i.wp);
    if (finish == 3) { col = mix(col, col.brg, 0.35 * pow(1.0 - max(dot(n, v), 0.0), 1.5)); }
    let facing = max(dot(n, v), 0.0);
    // Pigments under a varnish: what a color lacks, it lacks entirely, and it gets darker where it turns away
    col = pigment(col, facing);
    var r = surf(col, 0.42, n); r.coat = 1.0; r.coatRough = 0.025; r.f0 = 0.05; r.ao = i.ao;
    if (finish == 1 || finish == 3) {
        // Flakes: each grain of a millimeter is turned its own way, until they are smaller than a pixel. They lie flat:
        // bright where one looks straight at them, dark on the sides
        let q = select(p.zy, p.xz, abs(i.ln.y) > 0.6) * 4.6; let g = vec2f(tnoise(q).a, tnoise(q * 1.31 + 0.37).a) - 0.5;
        let seen = 1.0 - ramp(0.0006, 0.0022, px); r.metal = 0.85; r.albedo = min(col * mix(0.80, 1.55, facing * facing), vec3f(0.85)); r.rough = mix(0.36, 0.26, seen);
        r.n = normalize(n + (g.x * vec3f(0.6, 0.8, 0.0) + g.y * vec3f(0.0, 0.6, -0.8)) * 0.42 * seen);
    }
    if (!coarse) {
        let head = headCut(p, s); let tail = tailCut(p, s);
        *hole = select(select(select(4u, 2u, grilleCut(p, s) < 0.0), 1u, tail < 0.0), 0u, head < 0.0);
        if (*hole < 3u) { return r; }
        let rim = min(head, tail); if (rim < 0.004) { var k = surf(vec3f(0.01), 0.7, n); k.ao = 0.4; return k; }
    }
    if (finish == 2) { r.coat = 0.0; r.rough = 0.46; r.metal = 0.25; }
    // The seams: a dark line a few millimeters wide, and the panel that turns down into it
    var d = min(abs(frontDoor(p, s)), abs(rearDoor(p, s))); d = min(d, seams(p, s));
    let line = (1.0 - ramp(0.0011, 0.0018 + px * 0.55, d)) * min(1.0, 0.0038 / px); let edge = (1.0 - ramp(0.002, 0.009 + px, d)) * min(1.0, 0.02 / px);
    r.albedo *= 1.0 - 0.93 * line; r.coat *= 1.0 - line; r.metal *= 1.0 - line; r.ao *= 1.0 - 0.5 * edge; r.rough = mix(r.rough, 0.9, line);
    // What the road leaves on it: dust low and behind the wheels, streaks under the seams
    let low = ramp(0.95, 0.25, p.y); let spray = ramp(0.5, 0.05, arch) * ramp(0.8, 0.35, abs(i.ln.y)) * ramp(hw - 0.34, hw - 0.12, abs(p.x)); let g = tnoise(p.zy * vec2f(0.5, 0.9) + c.col.rg * 3.0);
    let dirt = clamp(c.f.w * (low * 0.75 + spray * 0.8 + 0.12) * (0.25 + 1.3 * g.r * g.g + 0.5 * tnoise(p.zy * 4.1).r), 0.0, 1.0);
    r.albedo = mix(r.albedo, vec3f(0.24, 0.20, 0.15), dirt * 0.8); r.rough = mix(r.rough, 0.85, dirt); r.coat *= 1.0 - dirt; r.metal *= 1.0 - dirt;
    // Scratches down to the primer where it was hit
    let hit = max(max(c.e.x * ramp(0.4, 1.0, p.z / hl), c.e.y * ramp(0.4, 1.0, -p.z / hl)), max(c.e.z * ramp(0.7, 1.0, p.x / hw), c.e.w * ramp(0.7, 1.0, -p.x / hw)));
    if (hit > 0.02) {
        let along = tnoise(p.zy * vec2f(0.35, 7.0)); let worn = tnoise(p.zy * 0.9 + p.xx * 0.7).r;
        let raw = ramp(0.60, 0.66, along.a * 0.35 + along.r * 0.35 + worn * 0.45) * ramp(0.05, 0.5, hit) * ramp(0.42, 0.62, worn + hit * 0.18);
        r.albedo = mix(r.albedo, mix(vec3f(0.30, 0.29, 0.28), vec3f(0.16, 0.10, 0.07), step(0.8, along.r)), raw); r.coat *= 1.0 - raw; r.metal = mix(r.metal, 0.7, raw); r.rough = mix(r.rough, 0.5, raw);
        let flat = normalize(cross(dpdy(i.wp), dpdx(i.wp))); r.n = normalize(mix(r.n, flat * sign(dot(flat, n)), min(hit * 0.9, 0.5)));
    }
    if (c.g.w > 0.01) { r.albedo = mix(r.albedo, vec3f(0.012) + 0.06 * g.r * g.r, c.g.w); r.coat *= 1.0 - c.g.w; r.rough = mix(r.rough, 0.95, c.g.w); r.metal *= 1.0 - c.g.w; }
    if (coarse) {
        if (glassCut(p, s) < 0.0) { return darkGlass(i, n, v); }
        if (cockpit(p, s) < 0.0) { return surf(vec3f(0.05, 0.035, 0.025), 0.8, n); }
        if (grilleCut(p, s) < 0.0) { var k = surf(vec3f(0.012) + 0.05 * step(0.7, fract(p.y / 0.045)), 0.4, n); k.ao = 0.4; return k; }
        if (headCut(p, s) < 0.0) { var k = surf(vec3f(0.34), 0.10, n); k.coat = 1.0; k.metal = 0.5; k.emit = vec3f(1.0, 0.94, 0.82) * (c.f.x * 24.0) * ramp(0.0, -0.03, headCut(p, s)) * (1.0 - c.e.x); return k; }
        if (tailCut(p, s) < 0.0) { var k = surf(vec3f(0.22, 0.006, 0.006), 0.12, n); k.coat = 1.0; k.emit = vec3f(1.0, 0.04, 0.02) * (c.f.x * 2.2 + c.f.y * 9.0) + vec3f(1.0, 0.42, 0.03) * 7.0 * turning(c, p.x); return k; }
    }
    return r;
}
fn darkGlass(i: COut, n: vec3f, v: vec3f) -> Surf {
    var r = surf(vec3f(0.008, 0.010, 0.010), 0.05, n); r.coat = 1.0; r.f0 = 0.0; r.emit = light.horizon.rgb * 0.018 + vec3f(0.012, 0.010, 0.008) * fr.env.x; return r;
}
// The bike, the boat, the helicopter
fn craftPaint(i: COut, c: Car, s: Shape, base: Surf) -> Surf {
    var r = base; let p = i.lp; r.albedo = pigment(c.col.rgb, 0.85); r.rough = 0.36; r.coat = 1.0; r.metal = select(0.0, 0.5, c.g.z == 1.0 || c.g.z == 3.0);
    if (s.more.w < 1.5) { let w = p.y - 0.845 + 0.12 * (0.1 - p.z); if (abs(p.x) > 0.06 && abs(w) < 0.014) { r.albedo = vec3f(0.75); r.metal = 0.0; } }
    else if (s.more.w < 2.5) {
        let edge = p.y - 0.80 - 0.028 * p.z; r.metal = 0.0; r.albedo = select(vec3f(0.76, 0.75, 0.72), c.col.rgb, edge < 0.0 && edge > -0.34 && i.ln.y < 0.8); if (abs(edge + 0.38) < 0.014) { r.albedo = c.col.rgb; }
        let moss = ramp(0.16, 0.02, p.y + 0.05 * tnoise(p.zx * 0.6).r); r.albedo = mix(r.albedo, vec3f(0.05, 0.10, 0.14), step(p.y, 0.06)); r.albedo = mix(r.albedo, vec3f(0.16, 0.16, 0.09), moss * 0.45); r.coat *= 1.0 - moss * 0.6;
    } else {
        let w = p.y - 1.42 - 0.09 * sin(p.z * 0.9 + 1.0); r.metal = 0.0; r.albedo = select(vec3f(0.76), vec3f(0.028, 0.045, 0.085), w < 0.0 || p.z < -4.6); if (abs(w) < 0.035) { r.albedo = vec3f(0.0, 0.40, 0.40); } if (abs(w - 0.07) < 0.012) { r.albedo = vec3f(0.75, 0.32, 0.03); }
        let door = min(abs(slab2(p.zy - vec2f(0.44, 1.42), vec2f(0.48, 0.66), 0.14)), abs(slab2(p.zy - vec2f(-0.50, 1.46), vec2f(0.43, 0.58), 0.14))); let px = length(fwidth(p));
        if (abs(p.x) > 0.5) { r.albedo *= 1.0 - 0.9 * (1.0 - ramp(0.004, 0.006 + px, door)) * min(1.0, 0.01 / px); }
        let rivet = length(vec2f(fract(p.z / 0.06) - 0.5, (p.y - 1.86) / 0.06)); if (p.z < -1.6 && rivet < 0.13) { r.albedo *= 0.75; }
    }
    let dirt = c.f.w * 0.6 * tnoise(p.zy * 0.8).r; r.albedo = mix(r.albedo, vec3f(0.24, 0.20, 0.15), dirt * 0.5); r.coat *= 1.0 - dirt;
    return r;
}
// Everything that isn't the skin
fn part(i: COut, c: Car, s: Shape, made: u32) -> Surf {
    var what = made; let lamp = i.lp - vec3f(0.0, 0.905, 0.505); let round1 = length(lamp.xy);          // the one of the bike is as round as this says, not as its triangles
    if (s.more.w > 0.5 && s.more.w < 1.5 && lamp.z > 0.026 && lamp.z < 0.09 && round1 < 0.10) { what = select(${S.Chrome}u, ${S.White}u, round1 < 0.0795); }
    let p = i.lp; let n = normalize(i.n); var r = surf(vec3f(0.02), 0.55, n); r.ao = i.ao; let cabin = p.y > s.wheel.w + 0.06 && abs(p.z) < s.size.x * 0.5 - 0.5;
    let broken = select(c.e.y, c.e.x, p.z > 0.0); let whole = step(broken, 0.55);
    switch (what) {
        case ${S.Seat}u: {
            let leather = fract(c.col.r * 7.3 + c.col.g * 3.1); r.albedo = select(vec3f(0.030, 0.030, 0.033), select(vec3f(0.30, 0.20, 0.12), vec3f(0.24, 0.23, 0.21), leather < 0.75), leather > 0.55);
            let t = tnoise(p.xz * 9.0 + p.yy * 7.0); r.rough = 0.62 + 0.2 * t.a; r.n = normalize(n + (t.r - 0.5) * 0.25); let q = abs(abs(p.x) - s.seat.x);
            if (abs(q - 0.145) < 0.0022) { r.albedo *= 0.35; } r.ao *= 0.62;
        }
        case ${S.Hull}u: {                              // black around the glass, as far as its joint goes
            r = craftPaint(i, c, s, r); let k = 1.0 - ramp(0.030, 0.030 + max(length(fwidth(p)), 0.001), heliGlass(p)); r.albedo *= 1.0 - k; r.metal *= 1.0 - k;
        }
        case ${S.Lining}u: { r.albedo = vec3f(0.17, 0.165, 0.155); r.rough = 0.85; r.ao *= 0.6; }
        case ${S.Dash}u: { r.albedo = vec3f(0.032); r.rough = 0.72; r.n = normalize(n + (tnoise(p.xz * 14.0 + p.yy * 9.0).a - 0.5) * 0.14); r.ao *= 0.7;
            if (p.z < s.zs.x && abs(p.x - s.seat.x) < 0.15 && abs(p.y - s.size.w + 0.045) < 0.05 && p.z > s.seat.z + 0.55 && i.ln.z < -0.6) {   // the dials
                let q = vec2f(abs(p.x - s.seat.x) - 0.070, p.y - s.size.w + 0.045); let a = atan2(q.y, q.x * sign(p.x - s.seat.x)); let d = length(q);
                let ring = 1.0 - ramp(0.0, 0.002, abs(d - 0.044) - 0.0012); let ticks = step(0.036, d) * step(d, 0.043) * step(0.75, fract(a * 3.8197)); let hand = step(abs(dot(q, vec2f(0.8, -0.6))), 0.0014) * step(d, 0.036) * step(0.0, dot(q, vec2f(0.6, 0.8)));
                r.emit = (vec3f(0.65, 0.8, 1.0) * (ring * 0.5 + ticks) + vec3f(1.0, 0.25, 0.05) * hand) * (0.25 + 1.4 * fr.env.x);
            }
        }
        case ${S.Carpet}u: { r.albedo = vec3f(0.028); r.rough = 0.98; r.ao *= 0.5; }
        case ${S.Screen}u: {
            if (p.z > s.zs.x + 0.3) { r.emit = mix(vec3f(0.92, 0.96, 1.0) * (5.0 + 9.0 * c.f.x), vec3f(1.0, 0.45, 0.04) * 14.0, turning(c, p.x)) * whole; r.albedo = vec3f(0.6); }
            else {
                let q = vec2f(-p.x, p.y - s.size.w + 0.03) * 7.0; let map = step(0.93, max(sin(q.x * 9.0 + q.y * 3.0), sin(q.y * 11.0 - q.x * 2.0))); let way = step(abs(q.x + 0.2 * sin(q.y * 5.0)), 0.035);
                r.albedo = vec3f(0.01); r.rough = 0.12; r.emit = (vec3f(0.03, 0.06, 0.09) + map * vec3f(0.10, 0.16, 0.20) + way * vec3f(0.1, 0.55, 1.0)) * (0.8 + 0.5 * fr.env.x);
            }
        }
        case ${S.Chrome}u: { r.albedo = vec3f(0.78, 0.78, 0.76); r.metal = 1.0; r.rough = 0.12; }
        case ${S.Reflector}u: { r.albedo = vec3f(0.80); r.metal = 1.0; r.rough = 0.16; r.ao *= 0.8; r.emit = select(vec3f(1.0, 0.03, 0.02) * (0.25 * c.f.x + 1.6 * c.f.y), vec3f(1.0, 0.94, 0.82) * c.f.x * 3.0, p.z > 0.0) * whole; if (p.z < 0.0) { r.albedo = vec3f(0.55, 0.02, 0.015); } }
        case ${S.White}u: { r.albedo = vec3f(0.30, 0.33, 0.36); r.rough = 0.05; r.f0 = 0.10; r.emit = vec3f(1.0, 0.94, 0.82) * c.f.x * 60.0 * whole;
            if (s.more.w < 1.5) {      // a reflector of facets behind a lens, a bulb
                let a = atan2(lamp.y, lamp.x); let facet = 0.5 + 0.5 * sin(a * 24.0) * sin(round1 * 260.0); r.albedo = vec3f(0.35 + 0.4 * facet); r.metal = 0.8; r.coat = 1.0; r.ao = mix(0.35, 1.0, round1 / 0.08);
                r.emit *= 0.10 + 0.25 * facet * ramp(0.08, 0.03, round1) + 1.2 * ramp(0.024, 0.012, round1); if (round1 > 0.0755) { r.albedo = vec3f(0.02); r.metal = 0.0; r.emit = vec3f(0.0); }
            } }
        case ${S.Red}u: { r.albedo = vec3f(0.45, 0.02, 0.015); r.rough = 0.25; r.emit = vec3f(1.0, 0.035, 0.015) * (0.06 + c.f.x * 5.0 + c.f.y * 34.0) * whole; }
        case ${S.Amber}u: { r.albedo = vec3f(0.55, 0.22, 0.02); r.rough = 0.25; r.emit = vec3f(1.0, 0.42, 0.03) * turning(c, p.x) * 30.0 * whole; }
        case ${S.Tyre}u: {
            let q = onWheel(p, s); let d = length(q.yz); let a = atan2(q.z, q.y);
            if (i.what.y > 127u && s.more.w < 0.5) { return wheelSide(q, c, s, r); }
            r.albedo = vec3f(0.017); r.rough = 0.86;
            let dust = 0.35 + 0.65 * c.f.w; r.albedo = mix(r.albedo, vec3f(0.10, 0.085, 0.065), dust * 0.35 * tnoise(vec2f(a * 0.4, d * 3.0)).r);
            if (d > 0.327) { let cut = fract(a * 11.0 + abs(q.x) * 22.0 + step(abs(q.x), 0.026) * 0.5); let k = step(cut, 0.16) * step(0.010, abs(q.x)); r.albedo *= 1.0 - 0.75 * k; r.ao *= 1.0 - 0.6 * k; r.albedo = mix(r.albedo, vec3f(0.055, 0.052, 0.048), 0.6 * (1.0 - k)); }
            else {      // the side: rings, and letters nobody reads
                let ring = step(abs(d - 0.262), 0.0012) + step(abs(d - 0.300), 0.0012); let word = step(abs(d - 0.283), 0.010) * step(0.35, tnoise(vec2f(a * 2.2, d * 6.0)).a) * step(0.55, abs(sin(a * 1.0))) * step(fract(a * 14.0), 0.72); r.albedo += 0.014 * word; r.rough -= 0.25 * word; r.ao *= 1.0 - 0.3 * ring;
            }
        }
        case ${S.Rim}u: { let k = i32(s.trim.x); r.albedo = select(vec3f(0.62, 0.62, 0.63), vec3f(0.045), k == 0 || k == 2 || k == 4); r.metal = 0.9; r.rough = 0.30; r.coat = 0.6;
            let q = onWheel(p, s); let l = length(q.yz); let a = atan2(q.z, q.y); let nut = length(vec2f((fract(a / 1.2566371 + 0.5) - 0.5) * 1.2566371 * 0.044, l - 0.044)); let px = max(length(fr.detail.w * fwidth(q)), 1e-5);
            if (q.x > 0.02 && l < 0.070) { r.albedo = mix(r.albedo, vec3f(0.008), 1.0 - ramp(0.0085, 0.0085 + px * 1.5, nut)); if (nut < 0.0052) { r.albedo = vec3f(0.5); } if (abs(l - 0.0255) < 0.0012 + px * 0.3) { r.albedo *= 0.25; } }
            if (l > 0.224) { r.albedo = mix(r.albedo, vec3f(0.6), step(0.092, q.x)); }
            let d = c.f.w * tnoise(p.zy * 1.7).r; r.albedo = mix(r.albedo, vec3f(0.14, 0.11, 0.08), d * 0.7); r.rough = mix(r.rough, 0.8, d); if (k == 4) { r.metal = 0.3; r.rough = 0.45; } }
        case ${S.Disc}u: { r.albedo = vec3f(0.50, 0.49, 0.47); r.metal = 1.0; r.rough = 0.34;
            let q = onWheel(p, s); let l = length(q.yz); let a = atan2(q.z, q.y); let hole = length(vec2f((fract(a * 24.0 / 6.2831853 + l * 14.0) - 0.5) * 0.26 * l, fract(l / 0.022) * 0.022 - 0.011)); let px = max(length(fr.detail.w * fwidth(q)), 1e-5);
            r.albedo *= 1.0 - 0.95 * (1.0 - ramp(0.0032, 0.0040 + px, hole)) * (1.0 - ramp(0.003, 0.010, px)); r.rough += 0.12 * sin(l * 2200.0) * (1.0 - ramp(0.0004, 0.002, px)); }
        case ${S.Caliper}u: { r.albedo = select(vec3f(0.16, 0.16, 0.17), vec3f(0.50, 0.015, 0.012), i32(s.trim.x) == 0 || i32(s.trim.x) == 2); r.rough = 0.35; r.coat = 0.7; }
        case ${S.Mirror}u: {
            let m = mirrorPlace(s); let q = vec3f(abs(p.x), p.yz) - m; let big = select(vec2f(0.115, 0.075), vec2f(0.095, 0.15), s.flags.z > 0.5); let e = slab2(vec2f(q.x, q.y - 0.12 * q.x), big, 0.055);
            if (q.z < -0.012 && e < -0.012) { r.albedo = vec3f(0.85); r.metal = 1.0; r.rough = 0.02; }
            else if (q.z > -0.012 - 0.03 && q.y > -0.045) { r.albedo = pigment(livery(p, vec3f(0.0, 1.0, 0.0), c, s), 0.85); r.rough = 0.4; r.coat = 1.0; r.metal = select(0.0, 0.5, c.g.z == 1.0 || c.g.z == 3.0); let d = q.x - 0.06 - q.y; if (q.z > 0.0 && abs(q.y - 0.012) < 0.008 && q.x > -0.02) { r = surf(vec3f(0.35, 0.12, 0.01), 0.15, n); r.emit = vec3f(1.0, 0.42, 0.03) * turning(c, p.x) * 22.0; } }
        }
        case ${S.Plate}u: {
            let q = vec2f(p.x * sign(p.z), p.y - select(s.tailMore.z, s.front.w, p.z > 0.0)); r.albedo = mix(vec3f(0.72, 0.74, 0.74), vec3f(0.05, 0.42, 0.50), ramp(-0.02, -0.075, q.y) * 0.8); r.rough = 0.35;
            let g = vec2f((q.x + 0.126) / 0.036, (q.y - 0.004) / 0.072 + 0.5); let k = floor(g.x);
            if (g.x > 0.0 && g.x < 7.0 && g.y > 0.0 && g.y < 1.0) { if (digit(vec2f(fract(g.x), g.y), i32(hash21(vec2f(k, f32(i.id) + 3.0)) * 10.0)) && k != 3.0) { r.albedo = vec3f(0.03, 0.05, 0.12); } }
            if (abs(q.y - 0.060) < 0.007 && abs(q.x) < 0.07 && fract(q.x / 0.0095) < 0.62) { r.albedo = vec3f(0.75, 0.25, 0.05); }
            r.emit = select(vec3f(0.0), r.albedo * 0.9 * c.f.x, p.z < 0.0);
        }
        case ${S.Steel}u: { r.albedo = vec3f(0.35); r.metal = 0.9; r.rough = 0.35; }
        case ${S.SirenRed}u, ${S.SirenBlue}u: {
            let red = what == ${S.SirenRed}u; let on = step(0.0, sin(fr.cam.w * 19.0 + select(3.14, 0.0, red) + step(0.35, abs(p.x)) * 1.6)) * c.f.z;
            r.albedo = select(vec3f(0.015, 0.05, 0.42), vec3f(0.42, 0.015, 0.012), red); r.rough = 0.08; r.coat = 1.0; r.emit = select(vec3f(0.10, 0.45, 9.0), vec3f(9.0, 0.22, 0.10), red) * on * 6.0 * (0.5 + 0.5 * step(0.3, fract(p.x / 0.05)));
        }
        case ${S.CabSign}u: {
            let q = vec2f(p.x * sign(p.z - mix(s.zs.y, s.zs.z, 0.32)) / 0.075 + 1.5, (p.y - s.size.z - 0.062) / 0.080 + 0.5); let k = i32(floor(q.x));       // C, A, B
            let word = k >= 0 && k < 3 && q.y > 0.0 && q.y < 1.0 && abs(i.ln.z) > 0.6 && bars(vec2f(fract(q.x), q.y), select(select(122, 63, k == 1), 83, k == 0));
            r.albedo = select(vec3f(0.80, 0.66, 0.20), vec3f(0.02), word); r.rough = 0.3; r.emit = r.albedo * vec3f(1.0, 0.8, 0.4) * (0.4 + 4.0 * fr.env.x);
        }
        case ${S.Shell}u: { r.albedo = vec3f(0.020); r.metal = 0.6; r.rough = 0.42; }
        case ${S.Grille}u: { r.albedo = vec3f(0.03) + 0.10 * step(0.6, fract(p.x / 0.006)); r.metal = 0.7; r.rough = 0.5; }
        case ${S.Glassy}u: { if (i.ln.z < -0.8) { r.albedo = vec3f(0.85); r.metal = 1.0; r.rough = 0.02; } }
        case ${S.Gelcoat}u: { r.albedo = vec3f(0.74, 0.73, 0.70); r.rough = 0.35; r.coat = 0.6; if (i.ln.y > 0.8 && p.y < 0.5) { let w = fract(p.x / 0.075); r.albedo = vec3f(0.36, 0.22, 0.12) * (0.75 + 0.5 * tnoise(p.xz * vec2f(3.0, 0.25)).r) * (0.25 + 0.75 * step(0.07, w)); r.coat = 0.0; r.rough = 0.7; } }
        case ${S.Vinyl}u: { r.albedo = select(vec3f(0.70, 0.68, 0.63), mix(c.col.rgb, vec3f(0.3), 0.2), abs(abs(p.x) - 0.42) < 0.05 && i.ln.y < 0.7); r.rough = 0.48; let t = tnoise(p.xz * 9.0 + p.yy * 7.0); r.n = normalize(n + (t.r - 0.5) * 0.12); }
        case ${S.Cowl}u: { r.albedo = vec3f(0.028); r.rough = 0.35; r.coat = 1.0; if (abs(p.y - 1.10) < 0.022 && abs(i.ln.x) > 0.5) { r.albedo = mix(c.col.rgb, vec3f(0.7), 0.4); } }
        case ${S.Glass}u: { return darkGlass(i, n, normalize(fr.cam.xyz - i.wp)); }
        case ${S.Painted}u: { if (s.more.w > 0.5) { return craftPaint(i, c, s, r); } r.albedo = pigment(livery(p, vec3f(0.0, 1.0, 0.0), c, s), 0.85); r.rough = 0.40; r.coat = 1.0; if (c.g.z > 0.5) { r.metal = 0.5; } if (p.y < s.size.w - 0.1 && s.trim.y > 0.12) { r = surf(vec3f(0.022), 0.6, n); } }
        case ${S.Rubber}u: { r.albedo = vec3f(0.012); r.rough = 0.92; r.ao *= 0.5; }
        default: {}
    }
    if (c.g.w > 0.01) { r.albedo = mix(r.albedo, vec3f(0.01), c.g.w); r.emit *= 1.0 - c.g.w; r.metal *= 1.0 - c.g.w; }
    return r;
}
// Seven bars that are on or off
// A wheel painted on a flat side: its tyre, the spokes of its rim, what is dark between them
fn wheelSide(q: vec3f, c: Car, s: Shape, base: Surf) -> Surf {
    var r = base; let d = length(q.yz); let k = i32(s.trim.x); let px = max(length(fwidth(q.yz)) * fr.detail.w, 0.002);
    var n = array<f32, 6>(5.0, 10.0, 5.0, 7.0, 6.0, 16.0); var wide = array<f32, 6>(0.42, 0.40, 0.46, 0.46, 0.60, 0.40); let j = clamp(k, 0, 5);
    let step1 = 6.2831853 / n[j]; let b = abs(fract(atan2(q.z, q.y) / step1 + 0.5) - 0.5) * 2.0; let soft = px / max(d * step1, 0.02);
    let spoke = max(1.0 - ramp(wide[j] - soft, wide[j] + soft, b), 1.0 - ramp(0.060, 0.060 + px, d)); let edge = ramp(0.205 - px, 0.205, d); let metal = max(spoke, edge);
    let rim = 1.0 - ramp(0.224 - px * 0.5, 0.224 + px * 0.5, d); let tint = select(vec3f(0.62, 0.62, 0.63), vec3f(0.045), k == 0 || k == 2 || k == 4);
    r.albedo = mix(vec3f(0.019), mix(vec3f(0.012), tint, metal), rim); r.metal = 0.9 * metal * rim; r.rough = mix(0.86, 0.38, metal * rim); r.ao = min(r.ao, mix(1.0, 0.45, rim * (1.0 - metal)));
    r.albedo = mix(r.albedo, vec3f(0.12, 0.10, 0.07), c.f.w * 0.35);
    return r;
}
// A point of a wheel, for a radius of 0.34
fn onWheel(p: vec3f, s: Shape) -> vec3f { if (s.more.w > 0.5) { return vec3f(p.x, p.y - s.wheel.z, p.z - select(s.wheel.y, s.wheel.x, p.z > 0.0)) * (0.34 / s.wheel.z); } return vec3f(abs(p.x) - s.size.y * 0.5 + 0.115, p.y - s.wheel.z, p.z - select(s.wheel.y, s.wheel.x, p.z > 0.0)) * (0.34 / s.wheel.z); }
fn digit(q: vec2f, k: i32) -> bool { var masks = array<i32, 10>(119, 36, 93, 109, 46, 107, 123, 37, 127, 111); return bars(q, masks[clamp(k, 0, 9)]); }
fn bars(q: vec2f, m: i32) -> bool {
    let x = (q.x - 0.5) * 1.25; let y = q.y - 0.5;
    if (abs(x) > 0.40 || abs(y) > 0.46) { return false; }
    let h = abs(x) < 0.34; let bit = select(select(select(-1, 3, abs(y) < 0.075), 0, y > 0.31), 6, y < -0.31);
    if (h && bit >= 0 && ((m >> u32(bit)) & 1) == 1) { return true; }
    if (abs(x) < 0.20) { return false; }
    let v = select(select(5, 4, x < 0.0), select(2, 1, x < 0.0), y > 0.0); return ((m >> u32(v)) & 1) == 1;
}
`;
