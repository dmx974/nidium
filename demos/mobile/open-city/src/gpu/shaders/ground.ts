/*
 * The roads, the sand, the rocks (one mesh), and the blocks with their sidewalks.
 */
import { WGSL_WHICH } from "./leaves.ts";
import { WGSL_LIGHT } from "./light.ts";
import { Stuffs } from "./materials/make.ts";
import { stuffBindings } from "./materials/read.ts";
import { WGSL_WAVES_AT } from "./waves.ts";

/* Stains, dead leaves */
const WGSL_BITS = `
fn stainsOf(p: vec2f, cell: f32, share: f32, least: f32, most: f32) -> f32 {       // round stains here and there: 1 in the middle
    let q = p / cell; let k = floor(q); if (hash21(k + 31.0) < 1.0 - share) { return 0.0; } let h = hash22(k + 5.0); let r = mix(least, most, h.x * h.y); let c = (h - 0.5) * (1.0 - 2.0 * most / cell);
    return (1.0 - smoothstep(0.55, 1.0, length((q - k - 0.5 - c) * cell + (tnoise(p * 0.9).rg - 0.5) * r * 0.9) / r));
}
struct Bit { there: f32, c: vec3f };
fn litter(p: vec2f, cell: f32, share: f32) -> Bit {                  // dead leaves, scraps of paper
    let q = p / cell; let k = floor(q); let h = hash22(k + 17.0); let pick = hash21(k + 3.0); let turn = h.x * 6.28; var d = (q - k - 0.5 - (h - 0.5) * 0.4) * cell;
    d = vec2f(cos(turn) * d.x + sin(turn) * d.y, -sin(turn) * d.x + cos(turn) * d.y); let long = 0.028 + 0.030 * h.y; let wide = 0.34 * long * (1.0 - sq(d.x / long));
    let leaf = step(abs(d.y), wide) * step(abs(d.x), long); let c = mix(vec3f(0.20, 0.115, 0.045), vec3f(0.17, 0.17, 0.05), step(0.6, fract(pick * 37.0))) * (0.7 + 0.6 * step(abs(d.y), 0.0018));
    return Bit(leaf * step(1.0 - share, pick), c);
}`;

export const WGSL_GROUND = WGSL_LIGHT + WGSL_WAVES_AT + stuffBindings(0) + `
struct VOut { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f };
@vertex fn vs(@location(0) xz: vec2f) -> VOut {
    var o: VOut; let p = vec3f(xz.x, groundHeight(xz), xz.y);
    o.wp = p; o.pos = fr.viewProj * vec4f(p, 1.0);
    let e = 0.5; o.n = normalize(vec3f(groundHeight(xz - vec2f(e, 0.0)) - groundHeight(xz + vec2f(e, 0.0)), 2.0 * e, groundHeight(xz - vec2f(0.0, e)) - groundHeight(xz + vec2f(0.0, e))));
    return o;
}
fn ripple(p: vec2f, t: f32) -> vec2f {                 // drops on a film of water: the slope
    var r = vec2f(0.0);
    for (var k = 0; k < 2; k++) {
        let q = p * (3.0 + f32(k) * 1.7) + f32(k) * 7.3; let c = floor(q); let h = hash22(c); let f = fract(q) - 0.5 - (h - 0.5) * 0.6;
        let a = fract(t * 1.3 + h.x * 5.0 + h.y * 3.0); let d = length(f); let w = d - a * 0.5;
        r += f / max(d, 0.01) * sin(w * 42.0) * exp(-abs(w) * 24.0) * (1.0 - a);
    }
    return r;
}
fn line(x: f32, c: f32, w: f32, fw: f32) -> f32 { return 1.0 - smoothstep(w - fw, w + fw, abs(x - c)); }
${WGSL_BITS}
fn road(p: vec2f) -> Surf {
    let i = round(p.x / PX); let j = round((p.y - Z0) / PZ);
    let f = vec2f(p.x - i * PX, p.y - Z0 - j * PZ); let av = abs(f.x) < RW; let str = abs(f.y) < RW;
    // As if every road was an avenue: a across, b along from the crossing
    var a = f.x; var b = f.y; let cross = av && str; var side = select(-1.0, 1.0, f.x * f.y > 0.0);
    if (!av) { a = f.y; b = f.x; side = select(1.0, -1.0, f.x * f.y > 0.0); }
    let la = abs(a); let ab = abs(b); let px = max(max(footprint(p.x), footprint(p.y)), 1e-4); let close = 1.0 - smoothstep(0.010, 0.035, px);
    let n1 = tnoise(p * 0.013); let n2 = tnoise(p * 0.11 + 0.3); let n3 = tnoise(p * 0.37); let g = groundGrain(${Stuffs.Asphalt}, p / 1.5);
    // Old tar turns gray, its stones show; every stretch was laid another year
    let age = clamp(0.25 + 0.9 * n1.r + 0.35 * (hash21(vec2f(i + 3.0, floor(p.y / 168.0))) - 0.5) + 0.30 * (n3.r - 0.5), 0.0, 1.0);
    var c = mix(vec3f(0.050, 0.050, 0.053), vec3f(0.128, 0.122, 0.112), age) * (0.42 + 1.25 * g.lum) * (0.86 + 0.28 * n2.r);
    var rough = 0.90 - 0.10 * g.height; var bump = g.slope * 1.1; var ao = g.ao;
    // Trenches that were dug and filled: another tar, a joint around it, a little lower
    let cell = vec2f(3.75, 17.0); let k = floor(vec2f(a, b) / cell); let ph = hash22(k + vec2f(i * 7.0, j * 13.0)); let pq = abs(vec2f(a, b) - (k + 0.5) * cell - (ph - 0.5) * vec2f(0.5, 6.0)) - vec2f(0.55 + ph.y * 1.1, 0.9 + ph.x * 4.2);
    let pd = max(pq.x, pq.y) + (n3.a - 0.5) * 0.012; let patchy = select(0.0, 1.0, fract(ph.x * 5.7) > 0.70 && !cross);
    if (patchy > 0.0) {
        let into = 1.0 - smoothstep(-0.008 - px, 0.008 + px, pd); c = mix(c, vec3f(0.040, 0.040, 0.043) * (0.5 + 1.0 * g.lum), into * (0.55 + 0.35 * ph.y)); rough = mix(rough, 0.82, into);
        let joint = line(pd, 0.0, 0.022, px + 0.004) * min(1.0, 0.03 / px); c = mix(c, vec3f(0.022), joint * 0.85); rough = mix(rough, 0.42, joint); bump *= 1.0 - 0.7 * joint;
    }
    // Cracks that wander, thin ones, and the ones that were sealed with tar
    // A phone has no pixels for them from some meters on
    let phone = fr.detail.x < 0.5; let fine = select(1.0, smoothstep(0.013, 0.008, px), phone);
    if (fine > 0.0) {
    let worn = fine * smoothstep(0.46, 0.62, n1.r * 0.6 + n1.g * 0.45); let d1 = wander(p, 0.031, 0.56); let w1 = 0.0035 + 0.006 * n3.r;
    let crack = (1.0 - smoothstep(w1, w1 + 0.004 + px, d1)) * min(1.0, 0.014 / px) * worn; c *= 1.0 - 0.80 * crack; ao *= 1.0 - 0.6 * crack; bump *= 1.0 - crack;
    }
    let wide = select(1.0, smoothstep(0.024, 0.016, px), phone);
    if (wide > 0.0) {
    let d2 = wander(p.yx + 71.0, 0.017, 0.47); let seal = (1.0 - smoothstep(0.030, 0.036 + px, d2 + (n3.a - 0.5) * 0.012)) * min(1.0, 0.06 / px) * wide * smoothstep(0.52, 0.58, tnoise(p * 0.0071).g);
    c = mix(c, vec3f(0.024, 0.024, 0.026), seal * 0.9); rough = mix(rough, 0.36, seal); bump *= 1.0 - 0.85 * seal;
    }
    if (!cross) {
        // Where the wheels go the stones are polished, between them the engines drip
        let lane = min(abs(la - 1.9), abs(la - 5.45)); let track = 1.0 - smoothstep(0.12, 0.46, abs(lane - 0.78) + (n2.r - 0.5) * 0.2); let mid = 1.0 - smoothstep(0.05, 0.50, lane + (n3.r - 0.5) * 0.3);
        c *= 1.0 + 0.16 * track; rough -= 0.16 * track; bump *= 1.0 - 0.45 * track;
        c *= 1.0 - (0.26 + 0.22 * smoothstep(30.0, 8.0, ab)) * mid * (0.5 + n2.r);
        let drip = max(stainsOf(p, 0.9, 0.30, 0.03, 0.13) * smoothstep(0.75, 0.2, lane), stainsOf(p + 3.3, 2.1, 0.45, 0.10, 0.42) * smoothstep(5.0, 5.6, la)); c = mix(c, c * 0.30, drip * 0.85); rough = mix(rough, 0.46, drip * 0.8);
        // Somebody braked too late
        let late = hash22(vec2f(i * 3.0 + sign(a), j * 5.0 + sign(b))); let skid = (1.0 - smoothstep(0.075, 0.10, abs(abs(la - 1.9 - (late.x - 0.5) * 0.5 - (ab - 14.0) * 0.012 * (late.y - 0.5)) - 0.74))) * step(0.45, late.y) * smoothstep(12.6, 13.4, ab) * smoothstep(20.0 + 12.0 * late.x, 14.0, ab);
        c *= 1.0 - 0.55 * skid * (0.4 + 0.6 * g.height); rough -= 0.10 * skid;
        // The paint: gone first where the stones stand out and where the wheels go
        let fw = max(footprint(a), 0.003); let hold = smoothstep(0.20, 0.46, n2.r * 0.55 + n3.r * 0.35 + 0.30 * (0.75 - g.height) + 0.04 - 0.20 * track);
        var white = 0.0; var yellow = 0.0;
        if (ab > RW + 5.6) {
            yellow = line(la, 0.17, 0.055, fw);
            white = line(la, 3.68, 0.055, fw) * step(fract((b + 100.0) / 9.0), 0.36);
        }
        white = max(white, line(ab, RW + 5.0, 0.22, max(footprint(b), 0.003)) * select(0.0, 1.0, side > 0.0) * step(0.4, la) * step(la, 7.0));
        if (ab > RW + 1.0 && ab < RW + 4.0) { white = max(white, 1.0 - smoothstep(0.24, 0.24 + fw, abs(fract(a / 1.1) - 0.5))); }
        let paint = max(white, yellow) * hold; let soot = 0.72 + 0.28 * n2.g - 0.18 * track;
        c = mix(c, select(vec3f(0.56, 0.55, 0.52), vec3f(0.56, 0.34, 0.045), yellow > white) * soot * (0.86 + 0.28 * g.lum), paint * 0.94); rough = mix(rough, 0.62, paint); bump *= 1.0 - 0.45 * paint; ao = mix(ao, 1.0, paint * 0.5);
        // The gutter of concrete, and what the wind brings along the curb
        let edge = smoothstep(RW - 0.46, RW - 0.45 + px, la);
        if (edge > 0.0) { let q = grainOf(${Stuffs.Concrete}, p / 2.0); let cut = line(abs(fract(b / 3.0) - 0.5) * 3.0, 1.5, 0.006, px) * min(1.0, 0.012 / px); c = mix(c, vec3f(0.27, 0.26, 0.24) * (0.45 + 0.8 * q.lum) * (0.75 + 0.4 * n2.r) * (1.0 - 0.7 * cut), edge); rough = mix(rough, 0.86, edge); bump = mix(bump, q.slope * 0.8, edge); ao = mix(ao, q.ao, edge); }
        c *= 1.0 - 0.6 * line(la, RW - 0.455, 0.008, px) * min(1.0, 0.016 / px);
        let dust = smoothstep(RW - 1.5, RW - 0.02, la + (n2.r - 0.5) * 1.5) * (0.35 + 0.65 * n3.r); c = mix(c, vec3f(0.20, 0.165, 0.12) * (0.6 + 0.8 * g.mask), dust * 0.62); rough = mix(rough, 0.95, dust); bump *= 1.0 - 0.5 * dust;
        if (close > 0.0) { let leaf = litter(p, 0.21, 0.05 + 0.34 * smoothstep(RW - 1.0, RW - 0.1, la) * smoothstep(0.35, 0.6, n2.r)); let seen = leaf.there * close; c = mix(c, leaf.c, seen); ao = mix(ao, 0.9, seen); }
        // An iron cover now and then
        let mh = vec2f(a - 1.9 * sign(a) - 0.5, (fract(b / 27.0) - 0.5) * 27.0 + 3.0); let md = length(mh);
        if (md < 0.40) {
            let q = mh * 11.0; let kq = vec2f(q.x + q.y, q.x - q.y) * 0.7; let bar = step(0.32, abs(fract(kq.x) - 0.5) + 0.0) * step(fract(kq.y), 0.72); let rim = step(0.355, md); let up = clamp(max(bar, rim), 0.0, 1.0);
            c = mix(vec3f(0.045, 0.040, 0.036), vec3f(0.17, 0.155, 0.14), up * (0.5 + 0.5 * n3.r)); rough = mix(0.8, 0.38, up); bump = vec2f(0.0); ao = mix(0.6, 1.0, up);
        }
        let ringed = line(md, 0.42, 0.018, px); c *= 1.0 - 0.75 * ringed; let collar = (1.0 - smoothstep(0.52, 0.53 + px, max(abs(mh.x), abs(mh.y)))) * step(0.43, md); c = mix(c, vec3f(0.19, 0.185, 0.175) * (0.5 + 0.8 * g.lum), collar * 0.7);
        // What the rain goes down by
        let grate = vec2f(la - RW + 0.23, (fract(b / 41.0) - 0.5) * 41.0 - 7.0); let gd = max(abs(grate.x) - 0.19, abs(grate.y) - 0.36);
        if (gd < 0.0) { let slot = step(0.45, fract(grate.y / 0.055)) * step(gd, -0.035); c = mix(vec3f(0.13, 0.12, 0.11), vec3f(0.004), slot); ao = mix(1.0, 0.15, slot); rough = 0.5; bump = vec2f(0.0); }
    } else {
        let turn = tnoise(vec2f(length(f - vec2f(9.0, 9.0) * sign(f)) * 0.21, 0.4)).r; c *= 0.84 + 0.30 * turn; rough -= 0.10 * turn; bump *= 0.75;
        let drip = stainsOf(p + 3.3, 2.1, 0.3, 0.06, 0.30); c *= 1.0 - 0.5 * drip;
    }
    let foot = footing(p); let q = vec2f(bump.x, bump.y) * mix(0.35, 1.0, close);
    var s = surf(c * mix(1.0, foot.x, 0.35), clamp(rough, 0.2, 1.0), normalize(vec3f(q.x, 1.0, q.y))); s.ao = ao * foot.x; s.porous = 0.7;
    // Water: a film everywhere in the rain, deeper where the road is low; some is always left along the gutters
    let low = smoothstep(0.50, 0.68, n1.r * 0.7 + n2.r * 0.36 + select(0.0, 0.10 * smoothstep(5.0, 7.4, la), !cross));
    let dry = smoothstep(0.66, 0.76, n1.r * 0.7 + n2.r * 0.36 + select(0.0, 0.12 * smoothstep(5.6, 7.4, la), !cross));
    let film = fr.env.y; let pud = max(low * smoothstep(0.2, 0.9, film), dry * 0.7);
    s = wet(s, film, pud);
    if (fr.env.z > 0.02 && pud + film > 0.3) { let r = ripple(p, fr.cam.w) * fr.env.z * 0.22 * max(pud, 0.4); s.n = normalize(s.n + vec3f(r.x, 0.0, r.y)); }
    return s;
}
// Somebody walked here: five paths along the beach. How deep a print is at a point, in meters
fn printAt(p: vec2f) -> f32 {
    let t = SHORE - p.x; let lane = clamp(round((t - 11.0) / 9.0), 0.0, 4.0); let z = p.y + lane * 13.7;
    let q = t - 11.0 - lane * 9.0 - 2.6 * sin(z / 31.0 + lane * 2.0) - 0.9 * sin(z / 11.0 + lane); var d = 0.0;
    for (var side = 0; side < 2; side++) {
        let s = z / 1.44 + f32(side) * 0.5; let k = floor(s); let h = hash22(vec2f(k, lane * 2.0 + f32(side))); if (h.x > 0.86) { continue; }
        let a = vec2f(q + (f32(side) - 0.5) * 0.24 + (h.y - 0.5) * 0.05, (s - k - 0.5) * 1.44 + (h.x - 0.5) * 0.10); let turn1 = (f32(side) - 0.5) * 0.28; let b = vec2f(a.x - a.y * turn1, a.y + a.x * turn1);
        let sole = min(length(b - vec2f(0.0, 0.065)) / 0.052 - 1.0, min(length(b + vec2f(0.0, 0.085)) / 0.040 - 1.0, max(abs(b.x) - 0.034, abs(b.y) - 0.09) / 0.045));
        d += 0.020 * smoothstep(0.25, -0.35, sole) - 0.006 * smoothstep(0.7, 0.3, abs(sole - 0.45));
    }
    return d;
}
fn sand(p: vec2f, n: vec3f) -> Surf {
    let n1 = tnoise(p * 0.017); let n2 = tnoise(p * 0.16); let n3 = tnoise(p * 1.3); let dist = distance(vec3f(p.x, 0.0, p.y), fr.cam.xyz);
    var c = vec3f(0.50, 0.395, 0.27) * (0.82 + 0.3 * n1.r) * (0.88 + 0.2 * n3.a); let gs = groundGrain(${Stuffs.Sand}, p.yx / 1.3); c *= 0.55 + 0.95 * gs.lum;
    // What the last waves left: a dark sand, a mirror where the water just went, bubbles, a line of weed further up
    let w = wash(p.y, fr.cam.w); let inland = p.x - WATERLINE; let edge = inland + (n2.r - 0.5) * 0.9; let wetness = smoothstep(w.y + 1.8, w.y - 0.3, edge); let gone = smoothstep(w.y - 0.2, w.y - 1.8, edge) * (1.0 - 0.45 * w.z);
    let dry = 1.0 - smoothstep(9.0, 6.0, edge);
    // It's walked on where it's dry, ribbed by the wind where nobody goes
    let much = dry * smoothstep(0.30, 0.62, n1.g); let o = 0.035; let heap = tnoise(p * 0.21 + 0.3).r; let slope1 = vec2f(tnoise(p * 0.21 + 0.3 + vec2f(o, 0.0)).r - heap, tnoise(p * 0.21 + 0.3 + vec2f(0.0, o)).r - heap) * 1.5 * much;
    var bump = slope1 + gs.slope.yx * mix(0.75, 0.25, much) * dry; var deep = 0.0;
    if (dist < 45.0) { let e1 = max(0.008, dist * 0.0012); deep = printAt(p); let k = smoothstep(45.0, 25.0, dist) * mix(0.35, 1.0, dry) * smoothstep(0.0, 2.0, inland - w.y + 1.0); bump += vec2f(printAt(p + vec2f(e1, 0.0)) - deep, printAt(p + vec2f(0.0, e1)) - deep) / e1 * k; deep *= k; }
    var s = surf(c * (1.0 - 14.0 * max(deep, 0.0)), 0.93, normalize(n + vec3f(bump.x, 0.0, bump.y))); s.ao = 1.0 - 12.0 * max(deep, 0.0);
    // Shells, pebbles, weed
    let g = p * 5.0; let id = floor(g); let h = hash22(id); let r = length(g - id - 0.3 - 0.4 * h); let shell = step(0.985, hash21(id + 3.0)) * smoothstep(0.12, 0.07, r); s.albedo = mix(s.albedo, mix(vec3f(0.62, 0.55, 0.48), vec3f(0.25, 0.20, 0.17), h.x), shell);
    let strand = tnoise(p * vec2f(3.1, 1.4)); let line1 = smoothstep(0.75, 0.0, abs(inland - 8.6 - 1.1 * sin(p.y / 13.0) - 2.2 * (n2.g - 0.5))) * smoothstep(0.42, 0.62, tnoise(p.yx * 0.071).r); let weed = line1 * smoothstep(0.50, 0.62, strand.r * 0.5 + n3.r * 0.5); s.albedo = mix(s.albedo, vec3f(0.050, 0.046, 0.022), weed * 0.85);
    s.albedo *= 1.0 - 0.55 * wetness; s.rough = mix(s.rough, 0.42, wetness); s.rough = mix(s.rough, 0.07, gone); s.ssr = gone * 0.9; s.n = normalize(mix(s.n, n + vec3f(gs.slope.y, 0.0, gs.slope.x) * 0.08, max(gone, wetness * 0.6))); s.f0 = mix(s.f0, 0.03, wetness);
    let scum = smoothstep(0.46, 0.60, grainOf(${Stuffs.Foam}, p / 2.1).lum) * smoothstep(0.45, 0.0, abs(edge - w.y + 0.2)) * (1.0 - w.z); s.albedo = mix(s.albedo, vec3f(0.62), scum * 0.6); return s;
}
fn earth(p: vec2f, n: vec3f, h: f32) -> Surf {
    let n1 = tnoise(p * 0.02); let n2 = tnoise(p * 0.23); let n3 = tnoise(p * 1.9);
    let grass = mix(vec3f(0.115, 0.165, 0.045), vec3f(0.22, 0.21, 0.075), n1.r) * (0.6 + 0.8 * n3.r);
    let rock = vec3f(0.30, 0.27, 0.23) * (0.4 + 0.9 * n2.r) * (0.45 + 0.55 * n2.b);
    let k = smoothstep(-0.05, -0.5, h);
    var s = surf(mix(grass, rock, k), 0.9, normalize(n + vec3f(n2.r - 0.5, 0.0, n2.g - 0.6) * (0.4 + k)));
    s.leaf = 0.25 * (1.0 - k); s.rough = mix(s.rough, 0.3, smoothstep(-0.9, -1.2, h)); return s;
}
fn look(i: VOut) -> Surf {
    let p = i.wp.xz; let n = normalize(i.n);
    if (p.x > SHORE && p.x < X1 && abs(p.y) < Z1) { return road(p); }
    if (p.x < SHORE && abs(p.y) < Z1 + 8.0) { return sand(p, n); }
    return earth(p, n, i.wp.y);
}
@fragment fn fs(i: VOut) -> GOut { return gout(look(i), i.wp, i.pos.xy, fr.viewProjU * vec4f(i.wp, 1.0), fr.prevViewProj * vec4f(i.wp, 1.0)); }
@fragment fn env(i: VOut) -> @location(0) vec4f {
    let s = look(i); let v = normalize(fr.cam.xyz - i.wp);
    let c = s.albedo * (light.key.rgb * max(fr.key.y, 0.0) * cascade(i.wp, s.n, 2, 0.5) * 0.3183 + irradiance(s.n)) + lampLight(i.wp, s.n, v, s, s.albedo, vec3f(0.04));
    return vec4f(haze(c, i.wp), 1.0);
}`;

export const WGSL_SLAB = WGSL_LIGHT + WGSL_WHICH + stuffBindings(1) + `
struct Inst { a: vec4f, b: vec4f, c: vec4f, d: vec4f };
@group(1) @binding(0) var<storage, read> insts: array<Inst>;
struct VIn { @location(0) pos: vec3f, @location(1) n: vec4f, @location(2) col: vec4f, @location(3) id: u32 };
struct VOut { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) lp: vec3f, @location(3) @interpolate(flat) d: vec4f, @location(4) @interpolate(flat) size: vec4f };
@vertex fn vs(v: VIn) -> VOut {
    let i = insts[whichOf(v.id)]; var o: VOut; let p = v.pos * i.b.xyz + i.a.xyz;
    o.wp = p; o.pos = fr.viewProj * vec4f(p, 1.0);
    o.n = v.n.xyz; o.lp = v.pos * i.b.xyz; o.d = i.d; o.size = vec4f(i.c.xy, v.col.a, 0.0); return o;
}
${WGSL_BITS}
fn look(i: VOut) -> Surf {
    let p = i.wp.xz; let n = normalize(i.n);
    let n1 = tnoise(p * 0.021); let n2 = tnoise(p * 0.19); let n3 = tnoise(p * 1.7);
    let half = i.size.xy * 0.5; let q = abs(i.lp.xz) - (half - 5.0); var ed = 0.0;       // to the edge of the block
    if (i.d.y < 0.5) { ed = 5.0 - (length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0)); } else { ed = min(half.x - abs(i.lp.x), half.y - abs(i.lp.z)); }
    let kind = i32(i.d.x);
    let px = max(max(footprint(p.x), footprint(p.y)), 1e-4); let close = 1.0 - smoothstep(0.010, 0.035, px); let g = groundGrain(${Stuffs.Concrete}, p / 2.0); var bump = g.slope * 0.8;
    // Slabs of concrete: each one was poured apart, and moved since. Gum, stains, moss in the joints
    let slabAt = floor(p / 1.5); let tile = fract(p / 1.5); let id = hash22(slabAt); let jt = min(min(tile.x, tile.y), min(1.0 - tile.x, 1.0 - tile.y)) * 1.5; let joint = (1.0 - smoothstep(0.006, 0.011 + px, jt)) * min(1.0, 0.02 / px);
    var c = mix(vec3f(0.30, 0.285, 0.26), vec3f(0.385, 0.375, 0.355), id.x) * (0.55 + 0.90 * g.lum) * (0.78 + 0.36 * n1.r); if (id.y > 0.93) { c *= 1.18; }
    c *= 1.0 - 0.30 * smoothstep(0.05, 0.0, jt) * n2.r; c = mix(c, mix(vec3f(0.05, 0.045, 0.035), vec3f(0.06, 0.075, 0.025), step(0.55, n2.g)), joint * 0.9);
    let stain = smoothstep(0.60, 0.78, n2.r * 0.75 + n1.g * 0.30); c *= 1.0 - 0.32 * stain;
    let gum = stainsOf(p, 0.42, 0.34, 0.012, 0.030) * close; c = mix(c, vec3f(0.075, 0.07, 0.065), gum * 0.8); let spill = stainsOf(p + 7.7, 2.7, 0.22, 0.12, 0.55); c *= 1.0 - 0.34 * spill;
    var crack = 0.0; let fine = select(1.0, smoothstep(0.013, 0.008, px), fr.detail.x < 0.5);
    if (fine > 0.0) { let broken = fine * step(0.80, hash21(slabAt + 9.0)); let d1 = wander(p, 0.047, 0.55); crack = (1.0 - smoothstep(0.0025, 0.0045 + px, d1)) * min(1.0, 0.009 / px) * broken; } c *= 1.0 - 0.75 * crack;
    let leaf = litter(p, 0.27, 0.035 + 0.12 * smoothstep(0.55, 0.7, n2.r)); 
    var s = surf(c, 0.86, normalize(vec3f((id.x - 0.5) * 0.016, 1.0, (id.y - 0.5) * 0.016))); s.ao = g.ao * (1.0 - 0.5 * joint) * (1.0 - 0.4 * crack);
    if (n.y < 0.5 || ed < 0.16) {
        let q = grainOf(${Stuffs.Concrete}, vec2f(p.x + p.y, i.lp.y * 2.0 + p.x - p.y) / 2.0); let along = p.x + p.y; let cut = line3(abs(fract(along / 3.0) - 0.5) * 3.0, 1.5, 0.005, px) * min(1.0, 0.01 / px);
        s.albedo = vec3f(0.34, 0.33, 0.305) * (0.45 + 0.95 * q.lum) * (0.70 + 0.45 * n2.r) * (1.0 - 0.7 * cut); s.n = n; s.ao = 0.95; bump = q.slope * 0.5; let foot = smoothstep(0.02, -0.10, i.lp.y + 0.0) * step(n.y, 0.5);
        let rubber = smoothstep(0.52, 0.72, tnoise(vec2f(along * 0.21, i.lp.y * 1.6)).r) * smoothstep(0.45, 0.65, n2.g); s.albedo *= 1.0 - 0.45 * rubber * step(n.y, 0.9) - 0.25 * foot; if (n.y < 0.5) { bump = vec2f(0.0); }
    } else if (kind == 4) {
        // The Strand: two colors of stone laid in long waves, as the sea draws the sand
        let w = p.x + 0.9 * sin(p.y * 0.42) + 0.3 * sin(p.y * 1.1 + 1.0); let f = fract(w / 2.6); let fw = footprint(w) / 2.6;
        let band = smoothstep(0.46 - fw, 0.46 + fw, f) - smoothstep(0.96 - fw, 0.96 + fw, f);
        let q = p / 0.115 + (tnoise(p * 0.8).rg - 0.5) * 0.35; let laidAt = vec2f(q.x + 0.5 * (floor(q.y) % 2.0), q.y); let one = hash22(floor(laidAt)); let e = min(min(fract(laidAt.x), fract(laidAt.y)), min(1.0 - fract(laidAt.x), 1.0 - fract(laidAt.y))) * 0.115; let far = 1.0 - smoothstep(0.006, 0.030, px);
        let gap = (1.0 - smoothstep(0.003, 0.009, e)) * far; let laid = 1.0 + (0.55 * (one.x - 0.5)) * far;
        s.albedo = mix(vec3f(0.47, 0.42, 0.35), vec3f(0.31, 0.165, 0.125), band) * laid * (0.80 + 0.30 * n1.r) * (0.75 + 0.45 * g.lum) * (1.0 - 0.25 * stain); s.albedo = mix(s.albedo, vec3f(0.15, 0.125, 0.09), gap * 0.85); s.rough = 0.74 - 0.1 * one.y; s.ao = 1.0 - 0.45 * gap;
        s.n = normalize(vec3f((one.x - 0.5) * 0.09 * far, 1.0, (one.y - 0.5) * 0.09 * far)); bump *= 0.5;
        let blown = smoothstep(0.56, 0.74, n2.r * 0.7 + n1.r * 0.35 + 0.14 * smoothstep(-13.0, -19.0, p.x)); s.albedo = mix(s.albedo, vec3f(0.44, 0.355, 0.25) * (0.7 + 0.5 * g.lum), blown * 0.8); s.rough = mix(s.rough, 0.95, blown);
    } else if (ed > 4.0 && i.d.y < 0.5) {
        if (kind == 1) {
            // A lawn, with a path across
            let path = abs(i.lp.x * 0.7 + i.lp.z * 0.4 + 5.0 * sin(i.lp.x * 0.09)); let t = groundGrain(${Stuffs.Grass}, p / 1.1); let gr = mix(vec3f(0.040, 0.075, 0.014), vec3f(0.105, 0.115, 0.034), clamp(n1.r * 0.7 + n2.r * 0.5 - 0.1, 0.0, 1.0)) * (0.35 + 1.6 * t.lum);
            let k = smoothstep(1.62, 1.98, min(path, ed - 4.0 + 1.7) + (n3.r - 0.5) * 0.35);
            s.albedo = mix(vec3f(0.36, 0.29, 0.20) * (0.55 + 0.9 * g.lum), gr, k); s.leaf = 0.35 * k; s.rough = 0.9; s.ao = mix(1.0, t.ao, k); bump = mix(bump, t.slope * 2.2, k);
        } else if (kind == 2) {
            // A parking lot
            let t = groundGrain(${Stuffs.Asphalt}, p / 1.5); s.albedo = vec3f(0.085) * (0.45 + 1.2 * t.lum) * (0.75 + 0.5 * n2.r); s.rough = 0.88; s.ao = t.ao; bump = t.slope;
            let drip = stainsOf(p, 1.4, 0.5, 0.06, 0.34); s.albedo *= 1.0 - 0.6 * drip;
            let r = abs(abs(i.lp.z) - 12.0); let l = line2(fract(i.lp.x / 2.8 + 0.5) * 2.8 - 1.4) * step(r, 2.6) * step(abs(i.lp.x), 26.0);
            s.albedo = mix(s.albedo, vec3f(0.5), l * 0.8 * smoothstep(0.25, 0.5, n2.g + 0.4 * (0.7 - t.height)));
        } else {
            let size = vec2f(0.42, 0.21); let b = p / size; let bb = vec2f(b.x + 0.5 * (floor(b.y) % 2.0), b.y); let hh = hash22(floor(bb)); let far = 1.0 - smoothstep(0.012, 0.06, px);
            let e = min(min(fract(bb.x), 1.0 - fract(bb.x)) * size.x, min(fract(bb.y), 1.0 - fract(bb.y)) * size.y); let gap = (1.0 - smoothstep(0.003, 0.007 + px, e)) * min(1.0, 0.016 / px);
            let bc = select(vec3f(0.31, 0.285, 0.245), mix(vec3f(0.33, 0.165, 0.105), vec3f(0.27, 0.115, 0.07), hh.y), kind == 3);
            s.albedo = bc * (1.0 + 0.5 * (hh.x - 0.5) * far) * (0.72 + 0.42 * n1.r) * (0.60 + 0.80 * g.lum) * (1.0 - 0.35 * stain) * (1.0 - 0.35 * spill); s.albedo = mix(s.albedo, vec3f(0.17, 0.15, 0.125), gap * 0.85); s.rough = 0.80 - 0.12 * hh.x; s.ao = 1.0 - 0.4 * gap;
            s.n = normalize(vec3f((hh.x - 0.5) * 0.03 * far, 1.0, (hh.y - 0.5) * 0.03 * far)); bump *= 0.7;
        }
    }
    if (n.y > 0.5) {
        let b = bump * mix(0.35, 1.0, close); s.n = normalize(s.n + vec3f(b.x, 0.0, b.y)); let foot = footing(p); let along = foot.y * (0.55 + 0.45 * n2.r) * (1.0 - s.leaf);
        s.albedo = mix(s.albedo, vec3f(0.085, 0.072, 0.055), along * 0.62) * mix(1.0, foot.x, 0.35); s.ao *= foot.x; s.rough = mix(s.rough, 0.95, along);
        if (s.leaf < 0.1) { s.albedo = mix(s.albedo, leaf.c, leaf.there * close); }
    }
    let film = fr.env.y; let pud = smoothstep(0.55, 0.7, n1.r * 0.6 + n2.r * 0.42) * smoothstep(0.3, 1.0, film) * step(0.5, n.y) * (1.0 - s.leaf * 2.0);
    s = wet(s, film * select(1.0, 0.4, s.leaf > 0.1), max(pud, 0.0)); if (s.leaf > 0.1) { s.ssr = 0.0; }
    return s;
}
fn line3(x: f32, c: f32, w: f32, fw: f32) -> f32 { return 1.0 - smoothstep(w - fw, w + fw, abs(x - c)); }
fn line2(x: f32) -> f32 { return 1.0 - smoothstep(0.045, 0.065, abs(x)); }
@fragment fn fs(i: VOut) -> GOut { return gout(look(i), i.wp, i.pos.xy, fr.viewProjU * vec4f(i.wp, 1.0), fr.prevViewProj * vec4f(i.wp, 1.0)); }
@fragment fn env(i: VOut) -> @location(0) vec4f {
    let s = look(i); let v = normalize(fr.cam.xyz - i.wp);
    let c = s.albedo * (light.key.rgb * max(fr.key.y, 0.0) * cascade(i.wp, s.n, 2, 0.5) * 0.3183 + irradiance(s.n)) + lampLight(i.wp, s.n, v, s, s.albedo, vec3f(0.04));
    return vec4f(haze(c, i.wp), 1.0);
}`;
