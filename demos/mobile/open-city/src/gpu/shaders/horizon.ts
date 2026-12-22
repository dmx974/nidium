/*
 * What the buildings hide. The city is boxes that stand on the ground: along each of the directions the eye looks in, how
 * high they rise tells what is behind them, at each distance. A ray per direction, and for each one the steepest line of
 * sight that is stopped, by the distance from which it is.
 */
export const RAYS = 384, BINS = 64;

/* What is asked by who looks for what is seen; the buffers are declared by each one */
export const WGSL_HORIZON = `
const RAYS = ${RAYS}; const BINS = ${BINS}; const HORIZON_FAR = 640.0;
// eye.w: the direction of the look around y; key.w: how far the rays go on each side of it, 0 when nothing is known;
// near: until where the cascade before the middle and the far one is read, from the player; turns, goes: how much the eye
// turns and how far it goes while each cascade is kept, 0 for one that is drawn at each frame
struct Outlook { eye: vec4f, key: vec4f, player: vec4f, near: vec4f, box: vec4f, turns: vec4f, goes: vec4f };      // box: how many, a pixel a meter away, how much sooner the levels come for it
fn binOf(d: f32) -> f32 { return f32(BINS) * pow(clamp(d / HORIZON_FAR, 0.0, 1.0), 0.6); }
`;

/* Whether nothing is seen of what stands in a circle of radius r, under top */
export const WGSL_HIDDEN = `
fn hidden(c: vec3f, r: f32, top: f32) -> bool {
    let to = c.xz - look.eye.xz; let d = length(to); let first = d - r; if (look.key.w <= 0.0 || first < 4.0 || r > 0.7 * d) { return false; }
    let up = top - look.eye.y; let slope = up / select(d + r, first, up > 0.0) + 0.002;
    var turn = atan2(to.x, to.y) - look.eye.w; turn -= round(turn / 6.2831853) * 6.2831853;
    let half = asin(r / d); let unit = f32(RAYS - 1) / (2.0 * look.key.w); let a = i32(floor((turn - half + look.key.w) * unit)); let b = i32(ceil((turn + half + look.key.w) * unit));
    if (b < 0 || a > RAYS - 1 || b - a > 64) { return false; }
    let bin = min(i32(binOf(first)), BINS - 1);
    for (var k = max(a, 0); k <= min(b, RAYS - 1); k++) { if (horizon[k * BINS + bin] < slope) { return false; } }
    return true;
}
`;

/*
 * Whether what casts a shadow is of no use: its shadow is on nothing the eye sees. From where it is to where the light
 * that passes over it meets the ground, all of it is out of the picture, behind the buildings, or where a finer cascade
 * is read, by the time the cascade is drawn again. soft: how far from a shadow its edge is felt
 */
export const WGSL_CASTER = `
fn needless(c: vec3f, r: f32, top: f32, cascade: u32) -> bool {
    let l = look.key.xyz; if (l.y < 0.06) { return false; }
    let slack = look.turns[cascade]; let end = c - l * ((top + 2.5) / l.y);
    let soft = array(0.45, 0.8, 1.6, 0.45)[cascade];
    if (cascade == 1u || cascade == 2u) { let within = look.near[cascade - 1u] - soft; if (distance(c, look.player.xyz) + r < within && distance(end, look.player.xyz) + r < within) { return true; } }
    for (var k = 0; k < 4; k++) {
        let p = eyes.planes[k]; let m = r + soft + look.goes[cascade];
        if (dot(p.xyz, c) + p.w < -m - slack * distance(c, look.eye.xyz) && dot(p.xyz, end) + p.w < -m - slack * distance(end, look.eye.xyz)) { return true; }
    }
    // What hides it hides it now, from here
    return slack == 0.0 && hidden((c + end) * 0.5, r + 0.5 * length(c.xz - end.xz), top);
}
`;

export const WGSL_MAKE_HORIZON = WGSL_HORIZON + `
struct Box { a: vec2f, b: vec2f, top: f32, x: f32, y: f32, z: f32 };
@group(0) @binding(0) var<storage, read> boxes: array<Box>;
@group(0) @binding(1) var<storage, read_write> horizon: array<f32>;
@group(0) @binding(2) var<uniform> look: Outlook;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id: vec3u) {
    let turn = look.eye.w + (f32(id.x) / f32(RAYS - 1) * 2.0 - 1.0) * look.key.w; var dir = vec2f(sin(turn), cos(turn));
    dir = select(dir, vec2f(1e-6), abs(dir) < vec2f(1e-6)); var steepest: array<f32, BINS>;
    for (var k = 0; k < BINS; k++) { steepest[k] = -100.0; }
    for (var i = 0u; i < u32(look.box.x); i++) {
        let b = boxes[i]; let t0 = (b.a - look.eye.xz) / dir; let t1 = (b.b - look.eye.xz) / dir; let lo = min(t0, t1); let hi = max(t0, t1);
        let enter = max(lo.x, lo.y); let leave = min(hi.x, hi.y); if (enter >= leave || enter < 0.5) { continue; }
        // From above, a line of sight is stopped by the far edge of a roof
        let up = b.top - look.eye.y; let at = select(leave, enter, up > 0.0); let bin = i32(ceil(binOf(at))); if (bin >= BINS) { continue; }
        steepest[bin] = max(steepest[bin], up / at);
    }
    var most = -100.0; for (var k = 0; k < BINS; k++) { most = max(most, steepest[k]); horizon[i32(id.x) * BINS + k] = most; }
}`;
