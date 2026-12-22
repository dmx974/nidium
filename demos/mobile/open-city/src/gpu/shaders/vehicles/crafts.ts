/*
 * What isn't a car: the motorbike, the boat and the helicopter, as solids (meters, z to the front, y up). A boat floats
 * at y = 0. The wheels and the seats are the ones of the cars.
 */
import { Joint as J, Part as P, Stuff as S } from "./parts.ts";

/* Where the fork of the bike, the outboard motor and the rotors turn, and where the hull of the helicopter is glass: also read by body.ts and cars.ts */
export const WGSL_PIVOTS = `
const FORK = vec4f(0.0, 0.98, 0.36, 0.45);          // a point of the axis, how much it leans back
const MOTOR = vec3f(0.0, 0.0, -3.62);
const PROPELLER = vec2f(-0.52, -3.78);              // y and z of its shaft
const MAST = vec2f(2.72, 0.10);                     // the top of the main rotor: y and z
const TAIL_ROTOR = vec2f(1.98, -5.35);
// The windshield of the boat, bent around the console: how far a point is out of its outline, and before it
fn boatPane(p: vec3f) -> vec2f {
    let q = p - vec3f(0.0, 1.16, 0.60 - 0.30 * p.x * p.x / 0.9025); let c = cos(0.52); let s = sin(0.52); let y = c * q.y - s * q.z;
    return vec2f(slab2(vec2f(q.x, y), vec2f(0.90 - 0.18 * max(y, 0.0), 0.21), 0.07), s * q.y + c * q.z);
}
fn egg(p: vec3f) -> f32 {
    let z = p.z - 0.42; let back = ramp(0.2, -2.3, z); let long = select(1.75, 2.10, z < 0.0);
    let c = vec3f(p.x / (1.03 - 0.10 * ramp(0.5, 1.6, z)), (p.y - 1.42 - 0.34 * back) / (0.95 - 0.38 * back), z / long); var d = (length(c) - 1.0) * 0.86; return smax(d, 0.60 - p.y, 0.16);
}
fn heliGlass(p: vec3f) -> f32 {                     // where the hull is glass: the bubble, the two windows of the doors
    let x = abs(p.x); let front = smax(smax(0.99 - p.z - 0.22 * (p.y - 1.3), 0.96 - p.y + 0.22 * ramp(1.6, 2.2, p.z), 0.16), p.y - 2.08, 0.16); let keel = 0.035 - x;
    var d = smax(front, keel, 0.03); d = smax(d, abs(egg(p)) - 0.10, 0.01);
    let one = slab2(p.zy - vec2f(0.37 - 0.16 * (p.y - 1.6), 1.60), vec2f(0.36, 0.35), 0.12); let two = slab2(p.zy - vec2f(-0.50, 1.66), vec2f(0.38, 0.30), 0.13);
    return min(d, max(min(one, two), 0.55 - x));
}
`;

export const WGSL_CRAFTS = WGSL_PIVOTS + `
// A sheet can't be thinner than what the mesher sees: half of its thickness
fn sheet(half: f32) -> f32 { return max(half, vol.cell * 0.85); }
fn tubeRing(p: vec3f, c: vec3f, r: f32, thick: f32) -> f32 { let q = p - c; return length(vec2f(length(q.yz) - r, q.x)) - thick; }
/* The motorbike: what is on its frame */
fn bikeBody(p: vec3f, s: Shape) -> vec2f {
    let x = abs(p.x); let side = vec3f(x, p.y, p.z);
    // The tank, hollowed for the knees, and the tail under the seat
    let t = (p - vec3f(0.0, 0.865 - 0.10 * (0.12 - p.z), 0.12)) / vec3f(0.165, 0.130, 0.285);
    var tank = (length(t) - 1.0) * 0.13; tank = smax(tank, 0.78 - p.y, 0.05); tank = smax(tank, -(length(side - vec3f(0.245, 0.84, -0.07)) - 0.135), 0.05);
    let rise = 0.16 * ramp(-0.30, -0.85, p.z);
    let tail = slab(vec3f(p.x * (1.0 + 0.7 * ramp(-0.4, -0.9, p.z)), p.y - 0.745 - rise, p.z + 0.56), vec3f(0.115, 0.050, 0.32), 0.045);
    var o = vec2f(min(tank, tail), ${S.Painted}.0);
    o = near(o, max(length(p.xz - vec2f(0.0, 0.17)) - 0.036, abs(p.y - 0.995) - 0.012), ${S.Chrome}.0);
    // The saddle: the driver's, then a step up
    let step1 = 0.055 * ramp(-0.36, -0.44, p.z);
    var saddle = slab(vec3f(p.x, p.y - 0.765 - step1 - 0.05 * sq2(x / 0.14) * -1.0 * 0.4, p.z + 0.38), vec3f(0.128 - 0.035 * ramp(-0.25, 0.0, p.z), 0.040, 0.34), 0.035);
    if (vol.kind == ${P.BikeSaddle}u) { return vec2f(saddle, ${S.Seat}.0); }
    if (vol.coarse == 1u) { o = near(o, saddle, ${S.Seat}.0); }
    // The engine: cases, two cylinders with their fins, the covers
    var block = slab(p - vec3f(0.0, 0.385, 0.02), vec3f(0.125, 0.115, 0.215), 0.05); block = smin(block, slab(p - vec3f(0.0, 0.47, -0.13), vec3f(0.115, 0.08, 0.10), 0.04), 0.04);
    let q = turnX(p - vec3f(0.0, 0.60, 0.09), 0.30); let fins = 0.010 * step(0.5, fract(q.y / 0.024)) * step(abs(q.y), 0.10);
    let head = slab(q, vec3f(0.135 - fins, 0.135, 0.095 - fins), 0.02); block = min(block, head);
    block = min(block, max(length(side.yz - vec2f(0.375, 0.10)) - 0.092, x - 0.155)); block = min(block, max(length(side.yz - vec2f(0.375, -0.10)) - 0.070, x - 0.150));
    o = near(o, block, ${S.Steel}.0);
    o = near(o, max(length(side.yz - vec2f(0.375, 0.10)) - 0.055, x - 0.163), ${S.Chrome}.0);
    // The frame: a cradle of tubes, the arm of the rear wheel, its spring
    var tube = rod(side, vec3f(0.035, 0.93, 0.33), vec3f(0.11, 0.42, 0.25), 0.016); tube = min(tube, rod(side, vec3f(0.11, 0.42, 0.25), vec3f(0.11, 0.27, 0.14), 0.016)); tube = min(tube, rod(side, vec3f(0.11, 0.27, 0.14), vec3f(0.11, 0.27, -0.16), 0.016));
    tube = min(tube, rod(side, vec3f(0.03, 0.90, 0.30), vec3f(0.115, 0.70, -0.22), 0.018)); tube = min(tube, rod(side, vec3f(0.115, 0.70, -0.22), vec3f(0.115, 0.27, -0.18), 0.017)); tube = min(tube, rod(side, vec3f(0.115, 0.70, -0.22), vec3f(0.07, 0.79, -0.72), 0.013));
    tube = min(tube, max(length(p.xy - vec2f(0.0, 0.0)) - 10.0, 1.0)); tube = min(tube, rod(p, vec3f(0.0, 1.0, 0.35), vec3f(0.0, 0.83, 0.43), 0.032));
    o = near(o, tube, ${S.Shell}.0);
    var arm = slab(turnX(side - vec3f(0.098, 0.335, -0.43), -0.06), vec3f(0.016, 0.028, 0.29), 0.012); arm = min(arm, max(length(side.yz - vec2f(s.wheel.z, s.wheel.y)) - 0.034, abs(x - 0.10) - 0.022));
    o = near(o, arm, ${S.Steel}.0);
    let d = rod(side, vec3f(0.105, 0.72, -0.38), vec3f(0.105, 0.36, -0.60), 0.014 + 0.013 * step(0.5, fract((p.y) / 0.021)) * step(abs(p.y - 0.56), 0.10)); o = near(o, d, ${S.Caliper}.0);
    // Two pipes that join under the engine, and what quiets them
    var pipe = rod(side, vec3f(0.055, 0.60, 0.19), vec3f(0.070, 0.42, 0.30), 0.020); pipe = min(pipe, rod(side, vec3f(0.070, 0.42, 0.30), vec3f(0.060, 0.24, 0.17), 0.020)); pipe = min(pipe, rod(p, vec3f(-0.06, 0.24, 0.17), vec3f(-0.13, 0.25, -0.24), 0.026));
    pipe = min(pipe, rod(p, vec3f(-0.13, 0.25, -0.24), vec3f(-0.165, 0.33, -0.44), 0.026));
    let can = rod(p, vec3f(-0.168, 0.34, -0.46), vec3f(-0.19, 0.47, -0.84), 0.047); pipe = min(pipe, max(can, -rod(p, vec3f(-0.18, 0.40, -0.66), vec3f(-0.196, 0.505, -0.94), 0.030)));
    o = near(o, pipe, ${S.Chrome}.0);
    // The radiator, the pegs, the lamp and the plate behind, the stand, the chain
    o = near(o, slab(turnX(p - vec3f(0.0, 0.60, 0.315), -0.22), vec3f(0.125, 0.125, 0.017), 0.008), ${S.Grille}.0);
    var small = rod(side, vec3f(0.12, 0.385, -0.16), vec3f(0.235, 0.38, -0.17), 0.014); small = min(small, rod(side, vec3f(0.12, 0.50, -0.46), vec3f(0.215, 0.50, -0.47), 0.012)); small = min(small, rod(p, vec3f(0.12, 0.29, -0.05), vec3f(0.17, 0.12, -0.32), 0.011));
    small = min(small, rod(p, vec3f(0.0, 0.86, -0.86), vec3f(0.0, 0.62, -0.99), 0.014)); small = min(small, slab(turnX(p - vec3f(0.0, 0.62, -0.985), 0.25), vec3f(0.095, 0.075, 0.006), 0.004));
    let ch = abs(slab2(p.yz - vec2f(0.345, -0.40), vec2f(0.052, 0.36), 0.05)) - 0.009; small = min(small, max(ch, abs(p.x - 0.075) - 0.007));
    let mud = max(abs(length(p.yz - vec2f(s.wheel.z, s.wheel.y)) - 0.350) - 0.006, max(x - 0.075, max(-p.y + 0.44, p.z + 0.62))); small = min(small, mud);
    o = near(o, small, ${S.Rubber}.0);
    o = near(o, slab(p - vec3f(0.0, 0.895, -0.885), vec3f(0.062, 0.020, 0.022), 0.012), ${S.Red}.0);
    return near(o, length((side - vec3f(0.115, 0.855, -0.86)) * vec3f(0.8, 1.2, 1.2)) - 0.024, ${S.Amber}.0);
}
/* What turns with the handlebar */
fn bikeFork(p: vec3f, s: Shape) -> vec2f {
    let x = abs(p.x); let q = vec3f(x, p.y, p.z); let hub = vec3f(0.0, s.wheel.z, s.wheel.x);
    var o = vec2f(rod(q, vec3f(0.098, 1.005, 0.345), vec3f(0.098, 0.60, 0.555), 0.021), ${S.Chrome}.0);
    o = near(o, rod(q, vec3f(0.098, 0.66, 0.525), vec3f(0.098, s.wheel.z, s.wheel.x - 0.005), 0.028), ${S.Shell}.0);
    o = near(o, max(length(p.yz - hub.yz) - 0.020, x - 0.125), ${S.Steel}.0);
    let mud = max(abs(length(p.yz - hub.yz) - 0.340) - 0.006, max(x - 0.072 + 0.4 * max(0.0, abs(p.z - hub.z) - 0.1) , max(hub.y + 0.12 - p.y, 0.30 * (p.z - hub.z - 0.19)))); o = near(o, mud, ${S.Painted}.0);
    // The two bridges, the bar, the grips where the hands are, the levers
    var bar = slab(turnX(p - vec3f(0.0, 0.985, 0.355), 0.46), vec3f(0.125, 0.014, 0.034), 0.012); bar = min(bar, slab(turnX(p - vec3f(0.0, 0.825, 0.44), 0.46), vec3f(0.125, 0.016, 0.034), 0.012));
    bar = min(bar, rod(q, vec3f(0.0, 1.03, 0.335), vec3f(0.10, 1.03, 0.335), 0.013)); bar = min(bar, rod(q, vec3f(0.10, 1.03, 0.335), vec3f(0.215, 1.055, 0.322), 0.013)); bar = min(bar, rod(q, vec3f(0.215, 1.055, 0.322), vec3f(0.40, 1.038, 0.285), 0.011));
    bar = min(bar, rod(q, vec3f(0.225, 1.05, 0.352), vec3f(0.375, 1.028, 0.355), sheet(0.006))); bar = min(bar, slab(q - vec3f(0.225, 1.06, 0.345), vec3f(0.022, 0.022, 0.026), 0.008));
    o = near(o, bar, ${S.Shell}.0);
    o = near(o, rod(q, vec3f(0.275, 1.049, 0.310), vec3f(0.405, 1.037, 0.284), 0.0175), ${S.Rubber}.0);
    // The lamp, the two dials, the mirrors
    let l = p - vec3f(0.0, 0.905, 0.505); let bowl = max((length(l * vec3f(1.0, 1.0, 0.85)) - 0.092), l.z - 0.040);
    o = near(o, bowl, ${S.Painted}.0);
    o = near(o, length(vec2f(length(l.xy) - 0.086, l.z - 0.040)) - 0.008, ${S.Chrome}.0); o = near(o, max(length(l * vec3f(1.0, 1.0, 1.0) + vec3f(0.0, 0.0, 0.09)) - 0.155, max(0.03 - l.z, length(l.xy) - 0.084)), ${S.White}.0);
    let dial = turnX(vec3f(x - 0.058, p.y - 1.045, p.z - 0.415), 0.62); o = near(o, max(length(dial.xz) - 0.044, abs(dial.y) - 0.022), ${S.Shell}.0);
    o = near(o, rod(q, vec3f(0.225, 1.07, 0.33), vec3f(0.285, 1.21, 0.33), sheet(0.006)), ${S.Shell}.0);
    let m = turnX(q - vec3f(0.305, 1.235, 0.325), -0.10); o = near(o, max(length(m * vec3f(0.62, 1.0, 1.0)) - 0.044, abs(m.z) - 0.014), ${S.Glassy}.0);
    return near(o, length((q - vec3f(0.155, 0.90, 0.455)) * vec3f(0.8, 1.2, 1.2)) - 0.024, ${S.Amber}.0);
}
/* The boat: half of its width at a height, from the keel to its edge */
fn sheer(z: f32) -> f32 { return 0.78 + 0.34 * sq2(clamp((z + 0.5) / 4.1, 0.0, 1.0)); }
fn hullWidth(y: f32, z: f32) -> f32 {
    let f = clamp((z + 0.2) / 3.85, 0.0, 1.0); let keel = -0.46 + 1.35 * pow(f, 3.4); let t = clamp((y - keel) / (sheer(z) - keel), 0.0, 1.0);
    let beam = 1.24 * sqrt(max(1.0 - pow(f, 2.3), 0.0)); let chine = ramp(0.0, 0.46, t);
    return beam * (0.80 * pow(chine, 0.72 + 0.6 * f) + 0.20 * t);
}
fn boatHull(p: vec3f) -> f32 {
    let x = abs(p.x); let f = clamp((p.z + 0.2) / 3.85, 0.0, 1.0); let keel = -0.46 + 1.35 * pow(f, 3.4);
    var d = (x - hullWidth(p.y, p.z)) * 0.72; d = smax(d, keel - p.y, 0.03); d = smax(d, p.y - sheer(p.z) - 0.05 * (1.0 - sq2(x / 1.3)), 0.06); d = smax(d, -3.55 - p.z, 0.05); return smax(d, p.z - 3.63, 0.05);
}
fn boatRub(p: vec3f, r: f32) -> f32 {               // the rubber along its edge
    let x = abs(p.x); return max(length(vec2f((x - hullWidth(p.y, p.z)) * 0.8 - 0.012, p.y - sheer(p.z) + 0.06)) - r, -3.56 - p.z);
}
fn boatArch(p: vec3f) -> f32 {                      // over the well
    let q = vec3f(abs(p.x), p.y, p.z); return min(rod(q, vec3f(1.06, 0.82, -2.05), vec3f(0.92, 1.80, -1.62), sheet(0.028)), rod(q, vec3f(0.92, 1.80, -1.62), vec3f(0.0, 1.88, -1.58), sheet(0.028)));
}
fn boatBody(p: vec3f) -> vec2f {
    let x = abs(p.x); var d = boatHull(p);
    // The well where one stands, the one of the bow, the step behind
    let well = slab(vec3f(p.x, p.y - 1.02, p.z + 1.20), vec3f(1.02, 0.78, 2.02), 0.14); let bowWell = slab(vec3f(p.x * (1.0 + 0.25 * max(p.z - 1.2, 0.0)), p.y - 1.06, p.z - 1.75), vec3f(0.74, 0.58, 0.82), 0.16);
    let step1 = slab(p - vec3f(0.0, 0.98, -3.55), vec3f(0.36, 0.46, 0.35), 0.06);
    d = smax(d, -min(well, min(bowWell, step1)), 0.035);
    var o = vec2f(d, ${S.Painted}.0); if (well < 0.04 || bowWell < 0.04) { o.y = ${S.Gelcoat}.0; }
    if (vol.coarse == 1u) { o = near(o, boatRub(p, vol.cell * 1.3), ${S.Rubber}.0); }
    // The console of the driver, its dash, the bench behind, the cushions of the bow
    let c = p - vec3f(0.42, 0.62, 0.42); var desk = slab(vec3f(c.x, c.y, c.z + 0.10 * c.y), vec3f(0.40, 0.40, 0.24), 0.07); desk = min(desk, slab(vec3f(p.x + 0.52, p.y - 0.60, p.z - 0.46), vec3f(0.36, 0.38, 0.20), 0.07));
    desk = smin(desk, slab(turnX(p - vec3f(0.42, 0.985, 0.30), -0.62), vec3f(0.33, 0.07, 0.14), 0.04), 0.05); o = near(o, desk, ${S.Gelcoat}.0);
    let cushions = min(chair(vec3f(x - 0.42, p.y - 0.72, p.z + 0.35), 0.235), chair(vec3f(p.x, p.y - 0.62, p.z + 2.70), 0.78)); o = near(o, cushions, ${S.Vinyl}.0);
    o = near(o, slab(vec3f(x - 0.30 , p.y - 0.62, p.z - 1.60), vec3f(0.26, 0.07, 0.52), 0.05), ${S.Vinyl}.0);
    o = near(o, max(length(vec2f(x - 0.42, p.z + 0.33)) - 0.05, abs(p.y - 0.42) - 0.18), ${S.Steel}.0);
    // Cleats, the lever of the throttle
    let cl = vec3f(x - 1.06, p.y - sheer(p.z) - 0.045, min(abs(p.z + 2.9), abs(p.z - 0.6))); var rail = rod(cl, vec3f(0.0, 0.02, 0.0), vec3f(0.0, 0.02, 0.09), sheet(0.012));
    rail = min(rail, rod(p, vec3f(0.80, 0.96, 0.20), vec3f(0.83, 1.10, 0.10), 0.030)); o = near(o, rail, ${S.Shell}.0);
    // The lamp of the arch
    if (vol.coarse == 1u) { o = near(o, boatArch(p), ${S.Steel}.0); }
    o = near(o, max(length(p.xz - vec2f(0.0, -1.58)) - 0.030, abs(p.y - 1.955) - 0.05), ${S.White}.0);
    return near(o, length((vec3f(x, p.y, p.z) - vec3f(0.26, 1.02, 3.22)) * vec3f(1.0, 1.4, 1.0)) - 0.045, ${S.Red}.0);
}
fn boatRails(p: vec3f) -> f32 {                     // around the bow
    let x = abs(p.x);
    var rail = rod(vec3f(x, p.y, p.z), vec3f(0.98, sheer(1.7) + 0.24, 1.5), vec3f(0.56, sheer(3.0) + 0.24, 3.02), sheet(0.014)); rail = min(rail, rod(vec3f(x, p.y, p.z), vec3f(0.56, sheer(3.0) + 0.24, 3.02), vec3f(0.0, sheer(3.4) + 0.24, 3.42), sheet(0.014)));
    rail = min(rail, rod(vec3f(x, p.y, p.z), vec3f(0.98, sheer(1.7) + 0.24, 1.5), vec3f(1.05, 0.88, 1.2), sheet(0.014))); rail = min(rail, rod(vec3f(x, p.y, p.z), vec3f(0.56, sheer(3.0) + 0.24, 3.02), vec3f(0.56, 1.0, 2.98), sheet(0.012)));
    return rail;
}
fn outboard(p: vec3f) -> vec2f {
    let z = p.z + 3.80; let taper = 1.0 + 0.5 * ramp(0.80, 1.30, p.y);
    var o = vec2f(slab(vec3f(p.x * taper, p.y - 1.06, (z + 0.04) * (1.0 + 0.25 * (p.y - 1.0))), vec3f(0.215, 0.235, 0.32), 0.11), ${S.Cowl}.0);
    var leg = slab(vec3f(p.x, p.y - 0.42, z), vec3f(0.095, 0.46, 0.15), 0.05); leg = smin(leg, slab(vec3f(p.x, p.y + 0.22, z), vec3f(0.030, 0.42, 0.13), 0.028), 0.08);
    leg = min(leg, slab(vec3f(p.x, p.y + 0.22, z + 0.05), vec3f(0.12, 0.010, 0.21), 0.008)); leg = smin(leg, length(vec3f(p.x, p.y - PROPELLER.x, (z - 0.03) * 0.32)) - 0.062, 0.03); leg = min(leg, slab(vec3f(p.x, p.y + 0.68, z - 0.02), vec3f(0.010, 0.13, 0.085), 0.008));
    leg = min(leg, slab(vec3f(p.x, p.y - 0.60, p.z + 3.57), vec3f(0.15, 0.17, 0.07), 0.03)); return near(o, leg, ${S.Steel}.0);
}
fn blades(p: vec3f, r: f32, n: f32, wide: f32) -> f32 {      // around z
    let l = length(p.xy); let st = 6.2831853 / n; let a = (fract(atan2(p.y, p.x) / st + 0.5) - 0.5) * st; let across = a * l; let twist = 0.65 * (1.0 - 0.5 * l / r);
    return max(max(length(vec2f(across, l - r * 0.55) / vec2f(wide, r * 0.46)) * 0.05 - 0.05, abs(p.z - across * twist) - sheet(0.007)), l - r);
}
/* The helicopter: an egg of glass and metal, a boom, two rotors */
fn heliHull(p: vec3f) -> f32 {
    let r = mix(0.27, 0.105, ramp(-1.2, -5.2, p.z)); let boom = max(length(p.xy - vec2f(0.0, 1.86 + 0.02 * (p.z + 1.0) * -1.0)) - r, max(p.z + 0.9, -5.42 - p.z));
    var d = smin(egg(p), boom, 0.34); d = smin(d, slab(vec3f(p.x, p.y - 2.32, p.z + 0.22), vec3f(0.36, 0.17, 0.80), 0.15), 0.12);
    return d;
}
fn heliBody(p: vec3f) -> vec2f {
    let x = abs(p.x); let q = vec3f(x, p.y, p.z); let hull0 = heliHull(p);
    var o = vec2f(max(hull0, -hull0 - 2.0 * sheet(0.0175)), ${S.Hull}.0); if (hull0 < -0.02) { o.y = ${S.Lining}.0; }          // whole: the shader cuts its windows
    // The floor, the dash and its hood, the seats
    // Behind the glass they stop before the hull, or the shader would cut them open with it
    let inside = hull0 + select(0.03, 2.0 * sheet(0.0175) + 1.5 * vol.cell, heliGlass(p) < 0.12); o = near(o, max(abs(p.y - 0.68) - 0.02, inside), ${S.Carpet}.0); o = near(o, max(slab(p - vec3f(0.0, 1.10, 1.62), vec3f(0.42, 0.42, 0.13), 0.06), inside), ${S.Dash}.0); o = near(o, max(max(abs(p.z + 1.05) - 0.03, p.y - 2.2), inside), ${S.Dash}.0);
    let sit = min(chair(vec3f(x - 0.42, p.y - 0.95, p.z - 0.60), 0.24), chair(vec3f(p.x, p.y - 0.95, p.z + 0.45), 0.72)); o = near(o, max(sit, inside), ${S.Seat}.0);
    o = near(o, min(rod(q, vec3f(0.42, 0.70, 1.12), vec3f(0.42, 1.06, 1.02), 0.014), rod(q, vec3f(0.42, 1.06, 1.02), vec3f(0.42, 1.18, 1.03), 0.022)), ${S.Shell}.0);
    // The skids
    var leg = rod(q, vec3f(1.02, 0.045, -1.35), vec3f(1.02, 0.045, 1.55), 0.036); leg = min(leg, rod(q, vec3f(1.02, 0.045, 1.55), vec3f(1.02, 0.20, 1.86), 0.034)); leg = min(leg, rod(q, vec3f(1.02, 0.05, 0.95), vec3f(0.55, 0.66, 0.85), 0.030)); leg = min(leg, rod(q, vec3f(1.02, 0.05, -0.75), vec3f(0.55, 0.66, -0.68), 0.030));
    leg = min(leg, slab(q - vec3f(1.02, 0.36, 0.55), vec3f(0.07, 0.014, 0.22), 0.01)); o = near(o, leg - max(0.0, vol.cell * 0.9 - 0.030), ${S.Shell}.0);
    // The fin, the tail plane, the mast, the pipe
    let up = p.y - 1.85; let fz = p.z + 5.15 + 0.50 * up; var fin = max(max(abs(p.x) - sheet(0.035 * (1.0 - 0.5 * abs(up))), abs(fz) - 0.30 + 0.14 * abs(up)), abs(up - 0.18) - 0.78); fin = min(fin, max(max(abs(p.y - 1.90) - sheet(0.020), abs(p.z + 4.05) - 0.19), x - 0.82)); fin = min(fin, max(max(abs(x - 0.82) - sheet(0.014), abs(p.y - 1.95) - 0.22), abs(p.z + 4.08) - 0.20));
    o = near(o, fin, ${S.Painted}.0);
    o = near(o, max(length(p.xz - vec2f(0.0, MAST.y)) - 0.05, abs(p.y - 2.58) - 0.16), ${S.Steel}.0); o = near(o, max(abs(length((q - vec3f(0.27, 2.42, -1.08)).xy) - 0.085) - sheet(0.008), abs(p.z + 1.02) - 0.20), ${S.Steel}.0);
    // The lamps: white under the nose, red on the back
    o = near(o, length(p - vec3f(0.0, 0.70, 1.62)) - 0.10, ${S.White}.0); o = near(o, length(p - vec3f(0.0, 2.66, -5.42)) - 0.045, ${S.Red}.0); return near(o, max(length(p.xz - vec2f(0.0, -0.75)) - 0.055, abs(p.y - 2.52) - 0.07), ${S.SirenRed}.0);
}
fn mainRotor(p: vec3f) -> f32 {
    let l = length(p.xz); let q = p - vec3f(0.0, 0.0, 0.0); var d = 10.0;
    for (var k = 0; k < 2; k++) { let r = select(q.xz, vec2f(-q.z, q.x), k == 1); let droop = 0.012 * r.x * r.x; let y = q.y + droop + 0.10 * r.y * sign(r.x); d = min(d, max(max(abs(y) - sheet(0.012 * (1.0 - sq2(r.y / 0.12)) + 0.003), abs(r.y) - 0.115), max(abs(r.x) - 4.55, 0.45 - abs(r.x)))); d = min(d, max(max(abs(q.y) - 0.018, abs(r.y) - 0.045), abs(r.x) - 0.50)); }
    return min(d, max(l - 0.11, abs(q.y) - 0.07));
}
fn craft(p: vec3f, s: Shape) -> vec2f {
    switch (vol.kind) {
        case ${P.BikeBody}u, ${P.BikeSaddle}u: { return bikeBody(p, s); }
        case ${P.BikeFork}u: { return bikeFork(p, s); }
        case ${P.BoatBody}u: { return boatBody(p); }
        case ${P.BoatGlass}u: { let g = boatPane(p); return vec2f(max(abs(g.y) / length(vec2f(1.0, 0.6 * p.x)) - sheet(0.005), g.x - 0.05), ${S.Glass}.0); }
        case ${P.BoatRub}u: { return vec2f(boatRub(p, 0.046), ${S.Rubber}.0); }
        case ${P.BoatRails}u: { return vec2f(select(boatRails(p), boatArch(p), vol.more.x > 0.5), ${S.Chrome}.0); }
        case ${P.BoatRim}u: { return vec2f(length(boatPane(p)) - 0.0125, ${S.Steel}.0); }
        case ${P.Outboard}u: { return outboard(p); }
        case ${P.Propeller}u: { let q = p - vec3f(0.0, PROPELLER.x, PROPELLER.y - 0.30); return vec2f(min(blades(q, 0.19, 3.0, 0.075), length(q * vec3f(1.0, 1.0, 0.5)) - 0.045), ${S.Steel}.0); }
        case ${P.HeliBody}u: { return heliBody(p); }
        case ${P.HeliGlass}u: { let h = heliHull(p); return vec2f(max(abs(h + 0.004 + sheet(0.006)) - sheet(0.006), heliGlass(p) - 0.05), ${S.Glass}.0); }
        case ${P.HeliSeal}u: { return vec2f(length(vec2f((heliHull(p) + 0.020) * 0.8, heliGlass(p))) - 0.022, ${S.Rubber}.0); }
        case ${P.Rotor}u: { return vec2f(mainRotor(p - vec3f(0.0, MAST.x, MAST.y)), ${S.Shell}.0); }
        default: { let q = p - vec3f(0.16, TAIL_ROTOR.x, TAIL_ROTOR.y); return vec2f(min(max(max(abs(q.x + 0.1 * q.z * sign(q.y)) - sheet(0.008), abs(q.z) - 0.05), abs(q.y) - 0.62), max(length(q.yz) - 0.05, abs(q.x + 0.04) - 0.08)), ${S.Shell}.0); }
    }
}
fn craftJoint() -> u32 {
    switch (vol.kind) {
        case ${P.BikeFork}u: { return ${J.Fork}u; }
        case ${P.Outboard}u: { return ${J.Motor}u; }
        case ${P.Propeller}u: { return ${J.Propeller}u; }
        case ${P.Rotor}u: { return ${J.Rotor}u; }
        case ${P.TailRotor}u: { return ${J.TailRotor}u; }
        default: { return ${J.Body}u; }
    }
}
`;
