/*
 * The shape of a car: a body and a cabin, as distances to a point (meters, z to the front, y up), and where its
 * windows, doors, lamps and wheel arches are cut in it. The mesher (src/gpu/shaders/solid.ts) makes the skin from it,
 * the shader that paints the skin cuts it with the same functions: an edge is where it says at any level of detail.
 */

export const WGSL_SHAPE = `
struct Shape {
    size: vec4f,        // length, width, height, height of the belt line
    wheel: vec4f,       // z of the front axle, of the rear one, radius, clearance
    zs: vec4f,          // foot of the windshield, its top, top of the rear window, its foot
    more: vec4f,        // the seam between the doors, the one behind the rear door (-9: none), kind, shape
    end: vec4f,         // height of the nose, of the deck, how much the front and the tail lean
    side: vec4f,        // how much the glass leans in, how much the front and the tail get narrower, how hollow the doors are
    arch: vec4f,        // how much the wings swell, the gap around a wheel, the radius of the shoulder, of the corners
    head: vec4f,        // front lamps: where they start from the middle, their height, half of how tall, how far they go back
    headMore: vec4f,    // slant, style, grille: from, to
    front: vec4f,       // half width of the grille, top of the lower intake, its half width, height of the plate
    tail: vec4f,        // the same as head
    tailMore: vec4f,    // slant, style, height of the plate, exhausts
    glass: vec4f,       // width of the first pillar, of the last one, how much the roof falls to the front, to the back
    flags: vec4f,       // open, bed, windows of a van, rails on the roof
    trim: vec4f,        // rims, height of the plastic along the sills, wing, scoop
    seat: vec4f,        // the driver's hips; how many rows
    steer: vec4f        // the steering wheel, how much it leans
};
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
// The nearer of two things, with what it is made of
fn near(a: vec2f, d: f32, stuff: f32) -> vec2f { return select(a, vec2f(d, stuff), d < a.x); }
fn smax(a: f32, b: f32, k: f32) -> f32 { let h = max(k - abs(a - b), 0.0) / k; return max(a, b) + h * h * k * 0.25; }
fn smin(a: f32, b: f32, k: f32) -> f32 { return -smax(-a, -b, k); }
fn slab(p: vec3f, half: vec3f, r: f32) -> f32 { let q = abs(p) - half + r; return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
fn slab2(p: vec2f, half: vec2f, r: f32) -> f32 { let q = abs(p) - half + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }
fn rod(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 { let d = b - a; let q = p - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)) - r; }

fn cowl(s: Shape) -> f32 { return s.size.w + 0.03; }
// The top of the body along the car: the hood, the belt line, the deck
fn topLine(z: f32, s: Shape) -> f32 {
    let hl = s.size.x * 0.5;
    if (z > s.zs.x) { let t = clamp((hl - z) / (hl - s.zs.x), 0.0, 1.0); return mix(s.end.x, cowl(s), 1.0 - pow(1.0 - t, 1.6)); }
    if (z < s.zs.w) { let t = clamp((z + hl) / max(s.zs.w + hl, 0.05), 0.0, 1.0); return mix(s.end.y, s.size.w + 0.02, t * (2.0 - t)); }
    return s.size.w + 0.02;
}
fn halfWidth(z: f32, y: f32, s: Shape) -> f32 {
    let hl = s.size.x * 0.5; let belt = s.size.w;
    let f0 = s.wheel.x * 0.35; let r0 = -s.wheel.y * 0.35;
    let f = max(0.0, (z - f0) / (hl - f0)); let r = max(0.0, (-z - r0) / (hl - r0));
    var w = s.size.y * 0.5 - s.side.y * f * f - s.side.z * r * r * r;
    w -= sq2(max(y - belt + 0.17, 0.0)) * 1.5 + sq2(max(s.wheel.w + 0.24 - y, 0.0)) * 1.2;
    let c = y - belt + 0.19 + 0.05 * z / hl;                 // the crease under the windows, and what it throws in the shade
    w -= s.side.w * (1.0 - ramp(-0.055, 0.0, c)) * ramp(-0.44, -0.10, c);
    let a = min(length(vec2f(z - s.wheel.x, y - s.wheel.z)), length(vec2f(z - s.wheel.y, y - s.wheel.z))) - s.wheel.z - s.arch.y;
    return w + s.arch.x * (1.0 - ramp(0.0, 0.24, a));
}
fn sq2(x: f32) -> f32 { return x * x; }
fn roofLine(z: f32, s: Shape) -> f32 {
    let m = mix(s.zs.y, s.zs.z, 0.4); let f = max(0.0, (z - m) / (s.zs.y - m)); let r = max(0.0, (m - z) / (m - s.zs.z));
    return s.size.z - s.glass.z * f * f - s.glass.w * r * r;
}
// How far a point is before the windshield, behind the rear window, out of the side of the cabin
fn windshieldAt(p: vec3f, s: Shape) -> f32 {
    let y0 = cowl(s); let up = s.size.z - s.glass.z - y0; let back = s.zs.x + 0.04 - s.zs.y; let x = p.x / (s.size.y * 0.5);
    return dot(vec2f(p.z - s.zs.x - 0.04, p.y - y0), vec2f(up, back) / length(vec2f(up, back))) + 0.11 * x * x;
}
fn rearAt(p: vec3f, s: Shape) -> f32 {
    let y0 = s.size.w; let up = s.size.z - s.glass.w - y0; let back = s.zs.z - s.zs.w; let x = p.x / (s.size.y * 0.5);
    return dot(vec2f(p.z - s.zs.w, p.y - y0), vec2f(-up, back) / length(vec2f(up, back))) + 0.08 * x * x;
}
fn cabinSide(p: vec3f, s: Shape) -> f32 {
    let up = max(p.y - s.size.w, 0.0);
    return abs(p.x) - (halfWidth(p.z, s.size.w, s) - 0.035 - up * s.side.x - up * up * 0.10);
}
fn hull(p: vec3f, s: Shape) -> f32 {
    let hl = s.size.x * 0.5; let hw = s.size.y * 0.5; let x2 = sq2(p.x / hw); let bumper = 0.5 * (s.wheel.w + s.end.x) * 0.92;
    let up = max(p.y - bumper, 0.0) / max(s.end.x - bumper, 0.1); let low = max(bumper - 0.12 - p.y, 0.0);
    let upR = max(p.y - bumper, 0.0) / max(s.end.y - bumper, 0.1);
    let side = abs(p.x) - halfWidth(p.z, p.y, s);
    let front = p.z - (hl - s.end.z * up * up - low * low * 1.1 - 0.07 * x2);
    let tail = -p.z - (hl - s.end.w * upR * upR - low * low * 1.4 - 0.05 * x2);
    // The wings stand over the wheels, whatever the hood does
    let wing = s.wheel.z + s.arch.y + 0.055; let near2 = min(abs(p.z - s.wheel.x), abs(p.z - s.wheel.y));
    let over = s.wheel.z + sqrt(max(wing * wing - near2 * near2, 0.0)) + 0.035 - 0.9 * max(0.72 - abs(p.x) / hw, 0.0);
    var top = p.y - smax(topLine(p.z, s) - 0.035 * x2, over, 0.09) + 0.022;
    if (p.z > s.zs.x) { top -= s.trim.w * (1.0 - ramp(0.26, 0.34, abs(p.x))) * ramp(0.0, 0.25, hl - 0.25 - p.z) * 0.035; }
    var d = smax(side, front, s.arch.w); d = smax(d, tail, s.arch.w * 0.8);
    d = smax(d, top, s.arch.z); d = smax(d, s.wheel.w + 0.05 * ramp(0.7, 1.0, abs(p.z) / hl) - p.y, 0.05);
    if (s.flags.y > 0.5) {
        let bed = max(max(abs(p.x) - hw + 0.13, s.wheel.w + 0.42 - p.y), max(p.z - s.zs.w + 0.05, -p.z - hl + 0.11));
        d = smax(d, -bed, 0.03);
    }
    let ws = windshieldAt(p, s); let cs = cabinSide(p, s); let roof = p.y - roofLine(p.z, s) + 0.045 * x2;
    if (s.flags.x > 0.5) {                                  // without a roof: the frame of the windshield, and two hoops
        let frame = smax(smax(abs(ws + 0.03) - 0.030, cs, 0.04), max(p.y - s.size.z, s.size.w - 0.1 - p.y), 0.03);
        let hoop = slab(vec3f(abs(p.x) - s.seat.x, p.y - s.size.w - 0.06, p.z - s.seat.z + 0.62), vec3f(0.125, 0.13, 0.036), 0.034);
        return smin(d, min(frame, hoop), 0.03);
    }
    var g = smax(roof, ws, 0.12); g = smax(g, rearAt(p, s), 0.12); g = smax(g, cs, 0.14); g = max(g, s.size.w - 0.14 - p.y);
    if (s.trim.z > 0.5) { d = min(d, tailWing(p, s)); }
    return smin(d, g, 0.04);
}
// A lip on the deck
fn tailWing(p: vec3f, s: Shape) -> f32 {
    let q = vec3f(p.x, p.y - s.end.y - 0.02 - 0.03 * s.trim.z, p.z + s.size.x * 0.5 - 0.17 - s.end.w * 0.5);
    return slab(vec3f(q.x, q.y + 0.25 * q.z, q.z), vec3f(s.size.y * 0.40, 0.035, 0.10), 0.03);
}

/* What is cut in the skin: negative inside */
fn archCut(p: vec3f, s: Shape) -> f32 {
    if (abs(p.x) < s.size.y * 0.5 - 0.34) { return 1.0; }
    let r = s.wheel.z + s.arch.y; let y = max(p.y - s.wheel.z, 0.0);
    return min(length(vec2f(p.z - s.wheel.x, y)), length(vec2f(p.z - s.wheel.y, y))) - r;
}
// The opening of the side windows, pillars included
fn sideOpening(p: vec3f, s: Shape) -> f32 {
    if (s.flags.x > 0.5) { return 1.0; }
    var d = smax(s.size.w + 0.05 - p.y, p.y - roofLine(p.z, s) + 0.085, 0.05);
    d = smax(d, windshieldAt(p, s) + s.glass.x, 0.05); d = smax(d, rearAt(p, s) + s.glass.y, 0.07);
    if (s.flags.z > 0.5) { d = smax(d, s.more.x + 0.06 - p.z, 0.05); }
    return max(d, -0.06 - cabinSide(p, s));
}
fn pillars(p: vec3f, s: Shape) -> f32 {
    let lean = (p.y - s.size.w) * 0.12;
    return min(abs(p.z - s.more.x + lean) - 0.04, abs(p.z - s.more.y - lean) - 0.035);
}
fn sideGlass(p: vec3f, s: Shape) -> f32 { return max(sideOpening(p, s), -pillars(p, s)); }
fn windshield(p: vec3f, s: Shape) -> f32 {
    let up = max(p.y - s.size.w, 0.0); let wide = halfWidth(p.z, s.size.w, s) - 0.035 - up * s.side.x - up * up * 0.10;
    var d = smax(abs(p.x) - wide + 0.075, cowl(s) + 0.025 - p.y, 0.05); d = smax(d, p.y - s.size.z + s.glass.z + 0.065, 0.06);
    return max(d, max(s.zs.y - 0.35 - p.z, -0.10 - windshieldAt(p, s)));
}
fn rearWindow(p: vec3f, s: Shape) -> f32 {
    if (s.flags.x > 0.5) { return 1.0; }
    let behind = max(p.z - s.zs.z - 0.30, -0.10 - rearAt(p, s));
    if (s.flags.z > 0.5) { return max(slab2(vec2f(abs(p.x) - 0.42, p.y - s.size.w - 0.36), vec2f(0.28, 0.22), 0.05), behind); }
    let up = max(p.y - s.size.w, 0.0); let wide = halfWidth(p.z, s.size.w, s) - 0.035 - up * s.side.x - up * up * 0.10;
    var d = smax(abs(p.x) - wide + 0.10, s.size.w + 0.06 - p.y, 0.05); d = smax(d, p.y - s.size.z + s.glass.w + 0.075, 0.07);
    return max(d, behind);
}
fn glassCut(p: vec3f, s: Shape) -> f32 { return min(sideGlass(p, s), min(windshield(p, s), rearWindow(p, s))); }
// Where one sits, open to the sky
fn cockpit(p: vec3f, s: Shape) -> f32 {
    if (s.flags.x < 0.5) { return 1.0; }
    return max(slab2(vec2f(p.x, p.z - 0.5 * (s.zs.x - 0.16 + s.seat.z - 0.52)), vec2f(s.size.y * 0.5 - 0.16, 0.5 * (s.zs.x - 0.16 - s.seat.z + 0.52)), 0.10), max(s.size.w - 0.10 - p.y, p.y - s.size.w - 0.045));
}
fn doorA(s: Shape) -> f32 { return min(s.zs.x - 0.14, s.wheel.x - s.wheel.z - s.arch.y - 0.09); }
fn mirrorPlace(s: Shape) -> vec3f { return vec3f(s.size.y * 0.5 + 0.085, s.size.w + 0.115, doorA(s) - 0.10); }
fn frontDoor(p: vec3f, s: Shape) -> f32 {
    if (s.more.x < -5.0 || abs(p.x) < s.size.y * 0.27) { return 1.0; }
    let lean = max(p.y - s.size.w, 0.0) * 0.12;
    var d = smax(p.z - doorA(s), s.more.x - lean - p.z, 0.05); d = smax(d, s.wheel.w + 0.13 - p.y, 0.06);
    if (s.flags.x > 0.5) { return max(d, p.y - s.size.w - 0.04); }
    d = smax(d, p.y - roofLine(p.z, s) + 0.05, 0.05);
    return smax(d, windshieldAt(p, s) + 0.03, 0.04);
}
fn rearDoor(p: vec3f, s: Shape) -> f32 {
    if (s.more.y < -5.0 || abs(p.x) < s.size.y * 0.27) { return 1.0; }
    let lean = max(p.y - s.size.w, 0.0) * 0.12;
    var d = smax(p.z - s.more.x + lean, s.more.y - 0.26 * ramp(s.wheel.z + 0.1, s.size.w, p.y) - p.z, 0.05); d = smax(d, s.wheel.w + 0.13 - p.y, 0.06);
    d = smax(d, p.y - roofLine(p.z, s) + 0.05, 0.05); d = smax(d, rearAt(p, s) + 0.05, 0.05);
    return smax(d, -(archCut(p, s) - 0.05), 0.04);
}
// A lamp: a band around the corner of the car
fn lampCut(p: vec3f, s: Shape, at: vec4f, slant: f32, way: f32) -> f32 {
    let x = abs(p.x); let hw = s.size.y * 0.5; let hl = s.size.x * 0.5; let u = x - at.x * hw;
    let y = p.y - at.y - slant * u; let tall = at.z * (1.0 - 0.25 * ramp(0.0, 0.5, u));
    var d = smax(abs(y) - tall, -u - 0.35 * abs(y), 0.035);
    return smax(d, hl - at.w - way * p.z - y * 0.8, 0.04);
}
fn headCut(p: vec3f, s: Shape) -> f32 {
    if (i32(s.headMore.y) == 1) { return max(length(vec2f(abs(p.x) - s.head.x * s.size.y * 0.5, p.y - s.head.y)) - s.head.z, s.size.x * 0.5 - s.head.w - p.z); }
    return lampCut(p, s, s.head, s.headMore.x, 1.0);
}
fn tailCut(p: vec3f, s: Shape) -> f32 {
    let kind = i32(s.tailMore.y);
    if (kind == 3) { return max(length(vec2f(abs(abs(p.x) - s.tail.x * s.size.y * 0.5) - 0.095, p.y - s.tail.y)) - s.tail.z, s.size.x * 0.5 - s.tail.w + p.z); }
    var d = lampCut(p, s, s.tail, s.tailMore.x, -1.0);
    if (kind == 1) { d = min(d, max(max(abs(p.y - s.tail.y) - s.tail.z * 0.45, abs(p.x) - s.tail.x * s.size.y * 0.5 - 0.03), s.size.x * 0.5 - s.tail.w + p.z)); }
    return d;
}
fn lensCut(p: vec3f, s: Shape) -> f32 { return min(headCut(p, s), tailCut(p, s)); }
fn grilleCut(p: vec3f, s: Shape) -> f32 {
    let hw = s.size.y * 0.5; let ahead = s.size.x * 0.5 - 0.42 - p.z; let x = abs(p.x);
    let mid = 0.5 * (s.headMore.z + s.headMore.w); let half = 0.5 * (s.headMore.w - s.headMore.z);
    let a = slab2(vec2f(x - 0.12 * (p.y - mid), p.y - mid), vec2f(s.front.x * hw, half), min(half, 0.045));
    let low = 0.5 * (s.wheel.w + 0.07 + s.front.y); let b = slab2(vec2f(x + 0.35 * (p.y - low), p.y - low), vec2f(s.front.z * hw, 0.5 * (s.front.y - s.wheel.w - 0.07)), 0.03);
    return max(min(a, b), ahead);
}
/* Seams that are only painted: the hood, the trunk or the tailgate, the bumpers, the flap of the tank */
fn seams(p: vec3f, s: Shape) -> f32 {
    let hl = s.size.x * 0.5; let hw = s.size.y * 0.5; let x = abs(p.x); var d = 1.0;
    if (p.z > s.zs.x - 0.02 && p.y > s.end.x - 0.25) { d = abs(slab2(vec2f(x, p.z - 0.5 * (s.zs.x + hl - 0.30)), vec2f(hw * (0.80 - 0.10 * ramp(s.zs.x, hl, p.z)), 0.5 * (hl - 0.30 - s.zs.x)), 0.12)); }
    if (p.z < s.zs.w + 0.10 && s.flags.y < 0.5 && s.flags.z < 0.5) {
        let sill = s.tailMore.z - 0.14;
        d = abs(max(x - hw * 0.72 + 0.10 * (p.y - s.size.w), max(sill - p.y, p.z - s.zs.w - 0.08)));
    }
    if (s.flags.y > 0.5 && p.z < -hl + 0.3) { d = min(d, abs(max(x - hw + 0.14, 0.55 - p.y))); }
    if (s.flags.z > 0.5) {
        if (p.z < -hl + 0.4) { d = min(d, min(max(abs(p.x), 0.5 - p.y), abs(max(x - hw + 0.14, max(0.5 - p.y, p.y - s.size.z + 0.15))))); }
        else if (p.x < 0.0 && p.z < s.more.x) { d = min(d, abs(slab2(vec2f(p.z - s.more.x + 0.72, p.y - 0.5 * (s.size.z + s.wheel.w)), vec2f(0.62, 0.5 * (s.size.z - s.wheel.w) - 0.14), 0.08))); }
    }
    if (x > hw * 0.6) {
        if (p.z > s.wheel.x) { d = min(d, max(abs(x - hw * 0.93 - 0.10 * (p.y - s.head.y)), max(p.y - s.head.y + s.head.z * 0.5, s.wheel.w + 0.10 - p.y))); }
        if (p.z < s.wheel.y) { d = min(d, max(abs(p.y - s.tail.y + s.tail.z + 0.09), max(p.z - s.wheel.y + s.wheel.z * 0.7, hw * 0.86 - x))); }
        if (p.x < 0.0 && archCut(p, s) > 0.12) { d = min(d, abs(slab2(vec2f(p.z - s.wheel.y + 0.06, p.y - s.size.w + 0.13), vec2f(0.085, 0.075), 0.03))); }
    }
    return d;
}
`;
