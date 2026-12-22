/*
 * What a car has in and on its skin, as solids: the cabin, the seats, what is behind the lenses, the grille, the
 * mirrors, the handles, the wipers, the plates. Each one is meshed in a volume of its own (src/gpu/car-library.ts).
 */

/* Which solid a volume looks for */
export enum Part { Skin, Cabin, Seats, Steering, DoorCard, Liner, Mirror, Handle, Wiper, Plate, Exhaust, Roof, Tyre, Rim, Brake,
    BikeBody, BikeFork, BoatBody, BoatGlass, Outboard, Propeller, HeliBody, HeliGlass, Rotor, TailRotor, HeliSeal, BoatRim, BoatRails, BoatRub, BikeSaddle }

/* What moves together */
export enum Joint { Body, FrontDoor, RearDoor, Steering, Wheel, Hub, Fork, Motor, Propeller, Rotor, TailRotor }

/* What it's made of, for src/gpu/shaders/vehicles/paint.ts */
export enum Stuff {
    Skin, Glass, Lens, Plastic, Seat, Dash, Chrome, Reflector, White, Red, Amber, Tyre, Rim, Disc, Caliper, Carpet, Screen, Mirror, Plate, Grille,
    Steel, SirenRed, SirenBlue, CabSign, Painted, Rubber,
    /* Of the bike, the boat and the helicopter: black metal, a mirror, white resin, the white cushions, the hood of the motor */
    Shell, Glassy, Gelcoat, Vinyl, Cowl,
    /* The skin of the helicopter, out and in */
    Hull, Lining
}

const S = Stuff, J = Joint, P = Part;

/* A point near the skin: right of the middle, up, and out of the skin instead of along the car */
export const WGSL_PARTS = `
fn turnX(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
fn cabin(p: vec3f, s: Shape) -> f32 {
    let hw = s.size.y * 0.5; let floor = s.wheel.w + 0.05; let belt = s.size.w; let seat = s.seat; let x = abs(p.x);
    let face = seat.z + 0.60; let back = max(s.zs.w + 0.15, -s.size.x * 0.5 + 0.35);
    var d = slab(vec3f(p.x, p.y - floor, p.z - 0.5 * (back + s.zs.x)), vec3f(hw - 0.13, 0.03, 0.5 * (s.zs.x - back)), 0.02);
    d = min(d, slab(vec3f(p.x, p.y - 0.5 * (floor + belt - 0.05), p.z - s.zs.x - 0.02), vec3f(hw - 0.15, 0.5 * (belt - floor), 0.03), 0.02));
    // The dashboard: a soft top that turns down to the face, a hood over the dials, vents
    let dash = p.y - (belt - 0.015 - 0.05 * ramp(face + 0.10, face - 0.02, p.z) + 0.045 * (1.0 - ramp(0.17, 0.23, abs(p.x - seat.x))) * ramp(face + 0.24, face + 0.08, p.z));
    var b = smax(dash, face - p.z + 0.06 * ramp(belt - 0.12, belt - 0.32, p.y), 0.05); b = smax(b, belt - 0.36 - p.y, 0.05);
    b = max(b, p.z - s.zs.x); b = max(b, -slab(vec3f(p.x - seat.x, p.y - belt + 0.045, p.z - face), vec3f(0.155, 0.055, 0.05), 0.03));
    for (var k = 0; k < 2; k++) { let q = vec3f(x - select(hw - 0.24, 0.17, k == 1), p.y - belt + 0.10, p.z - face); b = max(b, -slab(q, vec3f(0.055, 0.026, 0.03), 0.01)); }
    d = min(d, b);
    // The screen, the tunnel between the seats and its lever, the arm rest
    d = min(d, slab(turnX(vec3f(p.x, p.y - belt + 0.03, p.z - face + 0.025), -0.2), vec3f(0.135, 0.078, 0.011), 0.008));
    d = min(d, slab(vec3f(p.x, p.y - 0.5 * (floor + seat.y - 0.01), p.z - 0.5 * (face + seat.z - 0.25)), vec3f(0.105, 0.5 * (seat.y - 0.01 - floor), 0.5 * (face - seat.z + 0.30)), 0.035));
    d = min(d, slab(vec3f(p.x, p.y - seat.y - 0.045, p.z - seat.z + 0.06), vec3f(0.085, 0.045, 0.16), 0.03));
    d = min(d, min(rod(p, vec3f(0.0, seat.y - 0.02, seat.z + 0.30), vec3f(0.0, seat.y + 0.06, seat.z + 0.28), 0.012), length(p - vec3f(0.0, seat.y + 0.07, seat.z + 0.28)) - 0.024));
    // The pedals
    let q = turnX(vec3f(p.x - seat.x + 0.02, p.y - floor - 0.12, p.z - face - 0.17), 0.5);
    d = min(d, min(slab(q - vec3f(-0.09, 0.0, 0.0), vec3f(0.024, 0.06, 0.008), 0.006), slab(q - vec3f(0.02, 0.02, 0.0), vec3f(0.036, 0.03, 0.008), 0.006)));
    // The shelf or the wall behind the last row
    let end = seat.z - 0.55 - 0.85 * (seat.w - 1.0);
    if (s.flags.x > 0.5 || s.flags.y > 0.5 || seat.w < 1.5) { d = min(d, slab(vec3f(p.x, p.y - 0.5 * (floor + belt), p.z - end), vec3f(hw - 0.13, 0.5 * (belt - floor), 0.025), 0.02)); }
    else { d = min(d, slab(vec3f(p.x, p.y - belt + 0.08, p.z - end + 0.12), vec3f(hw - 0.15, 0.015, 0.20), 0.012)); }
    return max(d, hull(p, s) + 0.035);
}
fn chair(p: vec3f, wide: f32) -> f32 {             // from the middle of the top of the cushion
    let x = abs(p.x); let roll = 0.035 * ramp(wide * 0.55, wide * 0.9, x);
    var d = slab(turnX(p - vec3f(0.0, -0.065 + roll, 0.03), 0.10), vec3f(wide, 0.075, 0.26), 0.055);
    let q = turnX(p - vec3f(0.0, -0.02, -0.20), 0.34);
    d = smin(d, slab(q - vec3f(0.0, 0.29, -0.06 + roll * 1.6), vec3f(wide * (1.0 - 0.18 * ramp(0.25, 0.6, q.y)), 0.31, 0.06), 0.052), 0.04);
    d = min(d, slab(q - vec3f(0.0, 0.70, -0.045), vec3f(0.125, 0.085, 0.045), 0.04));
    d = min(d, rod(vec3f(x, q.y, q.z), vec3f(0.055, 0.55, -0.055), vec3f(0.055, 0.66, -0.05), 0.007));
    d = min(d, slab(p - vec3f(0.0, -0.18, 0.0), vec3f(wide * 0.8, 0.06, 0.20), 0.02));
    // The stitched panels
    return d + 0.004 * ramp(0.92, 1.0, abs(sin(p.x * 30.0))) * step(x, wide * 0.62);
}
fn seats(p: vec3f, s: Shape) -> f32 {
    let seat = s.seat;
    var d = chair(vec3f(abs(p.x) - seat.x, p.y - seat.y, p.z - seat.z), 0.25);
    if (seat.w > 1.5) {
        let row = seat.z - 0.80; let wide = s.size.y * 0.5 - 0.20;
        d = min(d, min(chair(vec3f(p.x, p.y - seat.y - 0.02, p.z - row), wide), slab(vec3f(abs(p.x) - seat.x, p.y - seat.y - 0.66, p.z - row + 0.42), vec3f(0.12, 0.07, 0.04), 0.035)));
    }
    return max(d, hull(p, s) + 0.03);
}
fn steering(p: vec3f, s: Shape) -> f32 {           // in the plane of the wheel: y up, z to the dials
    let q = turnX(p - s.steer.xyz, -s.steer.w); let r = length(q.xy);
    var d = length(vec2f(r - 0.178, q.z)) - 0.0155;
    d = min(d, slab(q - vec3f(0.0, -0.005, 0.02), vec3f(0.068, 0.055, 0.022), 0.02));
    let arm = max(abs(q.z - 0.012) - 0.007, r - 0.175);
    d = smin(d, max(arm, min(abs(q.y - 0.005) - 0.018, max(abs(q.x) - 0.02, q.y))), 0.012);
    return min(d, rod(q, vec3f(0.0, 0.0, 0.02), vec3f(0.0, -0.02, 0.20), 0.028));
}
fn doorCard(p: vec3f, s: Shape, door: f32) -> f32 {
    let h = hull(p, s); let y = p.y - s.size.w; let u = p.z - s.seat.z;
    let inner = -0.085 - 0.014 * ramp(0.05, 0.0, abs(y + 0.22) - 0.012) + 0.02 * ramp(0.03, 0.0, slab2(vec2f(u - 0.15, y + 0.45), vec2f(0.34, 0.07), 0.04));
    return max(max(inner - h, h + 0.02), max(door + 0.012, y + 0.01));
}
fn liner(p: vec3f, s: Shape, z: f32) -> f32 {
    let r = length(vec2f(p.z - z, max(p.y - s.wheel.z, 0.0))) - s.wheel.z - s.arch.y; let x = s.size.y * 0.5 - 0.36 - abs(p.x);
    let shell = max(abs(max(r, x) - 0.034) - 0.030, hull(p, s) + 0.012);
    return max(shell, s.wheel.w + 0.02 - p.y);
}
fn mirror(p: vec3f, s: Shape) -> f32 {
    let c = mirrorPlace(s); let q = p - c; let big = select(vec3f(0.115, 0.075, 0.075), vec3f(0.095, 0.15, 0.07), s.flags.z > 0.5);
    var d = slab(vec3f(q.x, q.y - 0.12 * q.x, q.z - 0.10 * q.x), big, 0.055);
    d = smax(d, -(q.z - 0.10 * q.x) - big.z * 0.52, 0.012);
    d = max(d, -slab(vec3f(q.x, q.y - 0.12 * q.x, q.z - 0.10 * q.x + big.z * 0.55), vec3f(big.x - 0.013, big.y - 0.013, 0.012), 0.04));
    return smin(d, rod(p, c - vec3f(0.05, 0.05, 0.0), vec3f(c.x - 0.19, s.size.w + 0.01, c.z - 0.01), 0.017), 0.02);
}
fn handle(p: vec3f, s: Shape) -> f32 {
    let h = hull(p, s); let y = p.y - s.size.w + 0.135; let z = min(abs(p.z - s.more.x - 0.155), abs(p.z - s.more.y - 0.02 - 0.155));
    let grip = length(max(abs(vec2f(z, y)) - vec2f(0.085, 0.006), vec2f(0.0)));
    return min(length(vec2f(grip, h - 0.030 + 0.9 * z * z)) - 0.0105, length(vec2f(length(vec2f(z - 0.088, y)), max(abs(h - 0.012) - 0.016, 0.0))) - 0.0115);
}
fn wiper(p: vec3f, s: Shape) -> f32 {
    let g = windshieldAt(p, s); let rise = s.size.z - s.glass.z - cowl(s); let run = s.zs.x + 0.04 - s.zs.y; let way = vec2f(run, rise) / length(vec2f(run, rise));
    let up = (p.y - cowl(s) - 0.02 - g * way.x) / way.y; var d = 1.0;                // along the glass
    for (var k = 0; k < 2; k++) {
        let x = p.x - select(0.10, -0.62, k == 1) * s.size.y * 0.5; let t = clamp(x, 0.0, 0.56);
        let blade = vec3f(x - t, up - 0.045 - 0.05 * t, g - 0.013);
        d = min(d, min(length(blade * vec3f(1.0, 1.0, 0.6)) - 0.0085, length(vec3f(x - clamp(x, 0.0, 0.30), up + 0.03 - 0.24 * clamp(x, 0.0, 0.30), g - 0.028)) - 0.0095));
    }
    return d;
}
fn plate(p: vec3f, s: Shape) -> f32 {
    let y = select(s.tailMore.z, s.front.w, p.z > 0.0); let h = hull(vec3f(p.x * 0.4, y, p.z), s);
    return min(slab(vec3f(p.x, p.y - y, h - 0.008), vec3f(0.155, 0.078, 0.004), 0.003), slab(vec3f(p.x, p.y - y, h - 0.004), vec3f(0.166, 0.089, 0.006), 0.004));
}
fn exhaust(p: vec3f, s: Shape) -> f32 {
    let q = vec3f(abs(p.x) - s.size.y * 0.5 * 0.60, p.y - s.wheel.w - 0.09, p.z + s.size.x * 0.5 - 0.04);
    let a = length(vec2f(select(q.x, abs(q.x) - 0.045, s.tailMore.w > 3.0) / 1.25, q.y));
    let wall = sheet(0.0045); return max(abs(a - 0.0385 + wall) - wall, abs(q.z) - 0.075);
}
fn roofThings(p: vec3f, s: Shape) -> vec2f {
    let top = roofLine(p.z, s) - 0.045 * sq2(p.x / (s.size.y * 0.5)); let y = p.y - top; let mid = mix(s.zs.y, s.zs.z, 0.32); let kind = i32(s.more.z); var r = vec2f(1.0, 0.0);
    if (kind == 1 || kind == 4) {
        let bar = slab(vec3f(p.x, y - 0.085, p.z - mid), vec3f(0.60, 0.052, 0.14), 0.045);
        r = near(r, bar, select(${S.SirenBlue}.0, ${S.SirenRed}.0, (p.x > 0.0) == (kind == 1 || abs(p.x) > 0.3)));
        if (abs(p.x) < 0.10) { r.y = ${S.Plastic}.0; }
        r = near(r, slab(vec3f(abs(p.x) - 0.45, y - 0.02, p.z - mid), vec3f(0.03, 0.03, 0.10), 0.01), ${S.Plastic}.0);
    }
    if (kind == 2) { r = near(r, slab(vec3f(p.x, y - 0.085, p.z - mid), vec3f(0.24 - 0.35 * max(y - 0.05, 0.0), 0.075, 0.06), 0.03), ${S.CabSign}.0); }
    if (s.flags.w > 0.5) {
        let x = abs(p.x) - (s.size.y * 0.5 - 0.035 - (s.size.z - s.size.w) * s.side.x - 0.17); let z = p.z - mix(s.zs.y, s.zs.z, 0.5); let long = 0.5 * (s.zs.y - s.zs.z) - 0.10;
        r = near(r, slab(vec3f(x, y - 0.055 + 0.05 * ramp(long - 0.15, long, abs(z)), z), vec3f(0.014, 0.015, long), 0.012), ${S.Steel}.0);
        r = near(r, slab(vec3f(x, y - 0.02, abs(z) - long * 0.62), vec3f(0.012, 0.035, 0.05), 0.01), ${S.Plastic}.0);
    }
    if (s.flags.x < 0.5) {                                  // the fin of the radio
        let z = p.z - s.zs.z - 0.10; r = near(r, smax(abs(p.x) - 0.021 + 0.25 * max(y, 0.0), max(y - 0.026 + 0.30 * max(z + 0.06, -z * 3.0 - 0.24), -y - 0.03), 0.014), ${S.Painted}.0);
    }
    return r;
}
/* A wheel, spun around x, which goes out; in meters for a radius of 0.34 */
fn hubPlace(p: vec3f, s: Shape, z: f32) -> vec3f { if (s.more.w > 0.5) { return vec3f(p.x * select(1.45, 1.12, z < 0.0), p.y - s.wheel.z, p.z - z) * (0.34 / s.wheel.z); } return (p - vec3f(s.size.y * 0.5 - 0.115, s.wheel.z, z)) * (0.34 / s.wheel.z); }
fn tyre(p: vec3f) -> f32 {
    let r = length(p.yz); let x = abs(p.x); let q = vec2f(max(x - 0.072, 0.0), r - 0.285);
    var d = max(length(vec2f(q.x, max(abs(q.y) - 0.012, 0.0)) * vec2f(1.0, 1.0)) - 0.043, 0.222 - r); d = smax(d, r - 0.340 + 0.9 * sq2(max(x - 0.03, 0.0)) , 0.012);
    let groove = min(abs(x - 0.026), abs(x - 0.066)) - 0.0042; d = max(d, -max(groove, 0.332 - r));
    return d;
}
fn disc(p: vec3f) -> f32 { return smax(length(p.yz) - 0.335, abs(p.x) - 0.098, 0.02); }        // a wheel from across the street
fn rim(p: vec3f, style: i32) -> vec2f {
    let r = length(p.yz); let a = atan2(p.z, p.y); let x = p.x;
    let wall = sheet(0.014); var d = max(abs(r - 0.250 + wall) - wall, abs(x) - 0.104);           // the barrel and its edge
    d = min(d, length(vec2f(x - 0.112 + sheet(0.013), r - 0.246 + sheet(0.013))) - sheet(0.013));
    var n = 5.0; var wide = 0.030; var dish = 0.022; var twin = 0.0;
    if (style == 1) { n = 10.0; wide = 0.013; } if (style == 2) { n = 5.0; wide = 0.013; twin = 0.10; dish = 0.035; }
    if (style == 3) { n = 7.0; wide = 0.024; dish = 0.010; } if (style == 4) { n = 6.0; wide = 0.040; dish = 0.0; } if (style == 5) { n = 16.0; wide = 0.007; dish = 0.03; }
    let step = 6.2831853 / n; let b = (fract(a / step + 0.5) - 0.5) * step; let across = abs(abs(b) - twin * ramp(0.06, 0.20, r)) * r;
    let face = 0.072 - dish * (1.0 - r / 0.23) - dish * 1.2 * exp(-sq2((r - 0.14) / 0.06));
    let spoke = smax(across - wide * (0.75 + 0.9 * r), max(abs(x - face + 0.012) - 0.016, max(r - 0.228, 0.03 - r)), 0.010);
    d = smin(d, spoke, 0.014);
    d = smin(d, max(r - 0.062, abs(x - face + 0.014) - 0.018), 0.012);
    return near(vec2f(d, ${S.Rim}.0), max(r - 0.026, abs(x - face) - 0.012), ${S.Rim}.0);
}
fn brake(p: vec3f) -> vec2f {
    let r = length(p.yz); let x = p.x - 0.018; let a = atan2(p.z, p.y);
    var d = max(max(r - 0.172, 0.085 - r), abs(x) - 0.012); d = max(d, -max(abs(x) - 0.004, 0.10 - r));
    var o = vec2f(d, ${S.Disc}.0);
    o = near(o, max(r - 0.088, abs(x - 0.008) - 0.028), ${S.Steel}.0);
    let c = vec3f(p.x - 0.020, r - 0.150, abs(a - 1.75) * 0.15);
    return near(o, max(slab(c, vec3f(0.042, 0.040, 0.085), 0.018), -slab(c + vec3f(0.0, 0.02, 0.0), vec3f(0.016, 0.05, 0.2), 0.004)), ${S.Caliper}.0);
}
`;

/* How the mesher sees all of it */
export const WGSL_CAR_SOLIDS = `
@group(0) @binding(6) var<storage, read> shapes: array<Shape>;
fn both(p: vec3f) -> vec2f {
    let s = shapes[vol.kindOf]; if (vol.kind >= ${P.BikeBody}u) { return craft(p, s); }
    switch (vol.kind) {
        case ${P.Skin}u: { return vec2f(hull(p, s), ${S.Skin}.0); }
        case ${P.Cabin}u: { return vec2f(cabin(p, s), ${S.Plastic}.0); }
        case ${P.Seats}u: { return vec2f(seats(p, s), ${S.Seat}.0); }
        case ${P.Steering}u: { return vec2f(steering(p, s), ${S.Dash}.0); }
        case ${P.DoorCard}u: { return vec2f(min(doorCard(p, s, frontDoor(p, s)), doorCard(p, s, rearDoor(p, s))), ${S.Dash}.0); }
        case ${P.Liner}u: { return vec2f(liner(p, s, vol.more.x), ${S.Rubber}.0); }
        case ${P.Mirror}u: { return vec2f(mirror(p, s), ${S.Painted}.0); }
        case ${P.Handle}u: { return vec2f(handle(p, s), ${S.Painted}.0); }
        case ${P.Wiper}u: { return vec2f(wiper(p, s), ${S.Rubber}.0); }
        case ${P.Plate}u: { return vec2f(plate(p, s), ${S.Plate}.0); }
        case ${P.Exhaust}u: { return vec2f(exhaust(p, s), ${S.Chrome}.0); }
        case ${P.Roof}u: { return roofThings(p, s); }
        case ${P.Tyre}u: { let q = hubPlace(p, s, vol.more.x); return vec2f(select(tyre(q), disc(q), vol.coarse == 1u && s.more.w < 0.5), ${S.Tyre}.0); }
        case ${P.Rim}u: { return rim(hubPlace(p, s, vol.more.x), i32(s.trim.x)); }
        default: { return brake(hubPlace(p, s, vol.more.x)); }
    }
}
fn solid(p: vec3f) -> f32 { return both(p).x; }
fn layers(p: vec3f, cell: f32) -> u32 {
    if (vol.kind == ${P.BoatGlass}u || vol.kind == ${P.HeliGlass}u) { return select(16u, 1u, vol.coarse == 1u); }
    if (vol.kind != ${P.Skin}u || vol.coarse == 1u) { return 1u; }
    let s = shapes[vol.kindOf]; let m = cell * 1.8;
    let one = frontDoor(p, s); let two = rearDoor(p, s); let glass = glassCut(p, s);
    let hole = min(archCut(p, s), cockpit(p, s));
    if (hole < -m) { return 0u; }
    var mask = 0u; let whole = glass > -m;
    if (whole && min(one, two) > -m) { mask |= 1u; }
    if (whole && one < m) { mask |= 2u; } if (whole && two < m) { mask |= 4u; }
    if (glass < m) { if (min(one, two) > -m) { mask |= 16u; } if (one < m) { mask |= 32u; } if (two < m) { mask |= 64u; } }
    return mask;
}
fn stuff(p: vec3f, n: vec3f, layer: u32) -> vec2u {
    let s = shapes[vol.kindOf]; if (vol.kind >= ${P.BikeBody}u) { return vec2u(craftJoint(), u32(craft(p, s).y + 0.5) | (vol.coarse << 7u)); } var what = u32(both(p).y + 0.5); var joint = ${J.Body}u;
    switch (vol.kind) {
        case ${P.Skin}u: {
            if (layer == 1u || layer == 5u) { joint = ${J.FrontDoor}u; } if (layer == 2u || layer == 6u) { joint = ${J.RearDoor}u; }
            if (layer >= 4u) { what = ${S.Glass}u; }
        }
        case ${P.Cabin}u: {
            let face = s.seat.z + 0.60; what = ${S.Dash}u;
            if (p.y < s.wheel.w + 0.10) { what = ${S.Carpet}u; }
            if (abs(p.x) < 0.128 && abs(p.y - s.size.w + 0.03) < 0.075 && p.z < face - 0.012 && n.z < -0.7) { what = ${S.Screen}u; }
            if (abs(p.x) < 0.09 && p.y < s.size.w - 0.2 && n.y > 0.5 && p.z > s.seat.z + 0.15) { what = ${S.Plastic}u; }
        }
        case ${P.Steering}u: { joint = ${J.Steering}u; if (length(turnX(p - s.steer.xyz, -s.steer.w).xy) < 0.14) { what = ${S.Plastic}u; } }
        case ${P.DoorCard}u: { joint = select(${J.FrontDoor}u, ${J.RearDoor}u, frontDoor(p, s) > rearDoor(p, s)); }
        case ${P.Mirror}u: { joint = ${J.FrontDoor}u; what = ${S.Mirror}u; }
        case ${P.Handle}u: { joint = select(${J.FrontDoor}u, ${J.RearDoor}u, p.z < s.more.x + 0.02); }
        case ${P.Plate}u: { if (max(abs(p.x) - 0.156, abs(p.y - select(s.tailMore.z, s.front.w, p.z > 0.0)) - 0.079) > 0.0) { what = ${S.Plastic}u; } }
        case ${P.Tyre}u, ${P.Rim}u: { joint = ${J.Wheel}u; }
        case ${P.Brake}u: { joint = select(${J.Hub}u, ${J.Wheel}u, what != ${S.Caliper}u); }
        default: {}
    }
    return vec2u(joint, what | (vol.coarse << 7u));
}
`;
