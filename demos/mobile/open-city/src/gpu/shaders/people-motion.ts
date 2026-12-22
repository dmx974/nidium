/*
 * The bodies in movement, computed on the GPU for everybody at once, in three steps:
 *
 *   plan    what each person is about to do, as the 28 numbers of a frame of the clips: its feet as they are now, and the
 *           path that goes from its velocity to the one it wants
 *   search  the frame of the clips that is the closest to it (motion matching), among thousands
 *   pose    the clip goes on from the frame it had, or from the one that was found; what the jump would change at once is
 *           kept aside and fades (inertialization), the act goes over the steps, the head looks, the feet are planted
 *           where they came down and the legs reach them; then a matrix for each bone, next to the one of the frame before
 *
 * The records are the ones of src/gpu/person-record.ts, the clips the ones of src/animation/library.ts.
 */
import { BONES, BONE_PARENT, FACE, JOINTS, JOINT_BONE, JOINT_PARENT } from "../../animation/skeleton.ts";
import { FEATURE_RANGE, FEATURE_WORDS, FRAME_WORDS, More } from "../../animation/library.ts";
import { Act, Stance } from "../person-record.ts";
import { WGSL_RECORD } from "./people-record.ts";
import { PLAN_WGSL } from "./plan.ts";

/* Numbers kept of each person from a frame to the next, in vectors of 4 */
export const STATE_VECTORS = 16 + JOINTS * 2;
/* What a body is measured by: three vectors for each bone */
export const MODEL_VECTORS = BONES * 3;
/* Frames looked at by one invocation of the search */
const RUN = 8;

const list = (name: string, values: readonly number[]): string => `const ${name} = array<i32, ${values.length}>(${values.join(", ")});\n`;

const WGSL_MOTION = PLAN_WGSL + WGSL_RECORD + `
const JOINTS = ${JOINTS}; const BONES = ${BONES}; const FRAME = ${FRAME_WORDS}u; const FEATURE = ${FEATURE_WORDS}u; const FEATURE_RANGE = ${FEATURE_RANGE}.0;
` + list("PARENT", JOINT_PARENT) + list("BONE", JOINT_BONE) + list("OVER", BONE_PARENT) + `
struct State {
    base: vec4f,        // frame of the clip (absolute), number of the clip (-1: the steps), seconds since the last search, 1 once it lives
    over: vec4f,        // the same for what goes over it: frame, clip (-1: none), 0, seed
    root: vec4f,        // height of the ground under the feet (smoothed), how much the hips come down for the legs to reach, their speeds
    look: vec4f,        // yaw and pitch of the head, their speeds
    footL: vec4f,       // where it was put down, 1 while it's there
    footR: vec4f,
    slipL: vec4f,       // what is left of the way from there to where the clip has it, 1 while it's brought back
    slipR: vec4f,
    hip: vec4f,         // what is left of a jump of the hips, and its speed
    hipV: vec4f,
    lean: vec4f,        // forward and aside, their speeds
    swing: vec4f,       // of the hair and of what hangs: two angles, their speeds
    head: vec4f,        // where the head was, for the swing
    spare: array<vec4f, 3>,
    off: array<vec4f, JOINTS>,      // what is left of a jump of each joint: axis times angle
    vel: array<vec4f, JOINTS>       // and its speed
};
struct Clip { first: f32, count: f32, flags: u32, pad: u32 };
struct Tables {
    now: vec4f,                     // dt, time, people, 1 when everything starts again
    turn: vec4u,                    // half of the bones that is written, frame number, frames that are searched, MAX_PEOPLE
    acts: array<vec4i, 16>,         // the clip of each act
    stances: array<vec4i, 4>,
    manners: array<vec4u, 8>,       // first frame, frames
    mean: array<vec4f, 7>, scale: array<vec4f, 7>,
    clips: array<Clip, 96>
};
@group(0) @binding(0) var<uniform> tb: Tables;
@group(0) @binding(1) var<storage, read> men: array<Man>;
@group(0) @binding(2) var<storage, read_write> states: array<State>;
@group(0) @binding(3) var<storage, read> frames: array<u32>;
@group(0) @binding(4) var<storage, read> features: array<u32>;

fn hash(p: f32) -> f32 { var x = fract(p * 0.1031); x *= x + 33.33; x *= x + x; return fract(x); }
fn qmul(a: vec4f, b: vec4f) -> vec4f { return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
fn qinv(q: vec4f) -> vec4f { return vec4f(-q.xyz, q.w); }
fn qrot(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
fn qaxis(axis: vec3f, a: f32) -> vec4f { return vec4f(axis * sin(a * 0.5), cos(a * 0.5)); }
fn qx(a: f32) -> vec4f { return qaxis(vec3f(1.0, 0.0, 0.0), a); }
fn qy(a: f32) -> vec4f { return qaxis(vec3f(0.0, 1.0, 0.0), a); }
fn qz(a: f32) -> vec4f { return qaxis(vec3f(0.0, 0.0, 1.0), a); }
fn qlerp(a: vec4f, b: vec4f, t: f32) -> vec4f { return normalize(mix(a, select(b, -b, dot(a, b) < 0.0), t)); }
fn qlog(p: vec4f) -> vec3f { let q = select(p, -p, p.w < 0.0); let l = length(q.xyz); return select(q.xyz * (2.0 * atan2(l, q.w) / max(l, 1e-6)), 2.0 * q.xyz, l < 1e-5); }
fn qexp(v: vec3f) -> vec4f { let a = length(v); return select(vec4f(v * (sin(a * 0.5) / max(a, 1e-6)), cos(a * 0.5)), vec4f(v * 0.5, 1.0), a < 1e-5); }
fn qbetween(a: vec3f, b: vec3f) -> vec4f { let u = normalize(a); let w = normalize(b); return normalize(vec4f(cross(u, w), 1.0 + dot(u, w) + 1e-5)); }

struct Moment { x: f32, z: f32, y: f32, left: f32, feet: vec2f, v: vec3f };     // of the hips, frames left; velocity and turn of the root
fn s16(w: u32) -> vec2f { return unpack2x16snorm(w); }
fn momentAt(f: f32) -> Moment {
    let i = u32(f); let o = i * FRAME + 33u; let w = frames[o + 1u]; let t = fract(f) * select(0.0, 1.0, ((w >> 16u) & 255u) > 0u);
    let a = s16(frames[o]) * 2.0; let b = s16(frames[o + FRAME]) * 2.0; let v = mix(s16(frames[o + 2u]), s16(frames[o + FRAME + 2u]), t) * 16.0;
    let h = mix(f32(w & 0xffffu), f32(frames[o + 1u + FRAME] & 0xffffu), t) / 65535.0 * 2.0; let p = mix(a, b, t);
    return Moment(p.x, p.y, h, f32((w >> 16u) & 255u), vec2f(f32((w >> 24u) & 1u), f32((w >> 25u) & 1u)), vec3f(v, s16(frames[o + 3u]).x * 16.0));
}
fn half16(o: u32, k: u32) -> u32 { return (frames[o + (k >> 1u)] >> ((k & 1u) * 16u)) & 0xffffu; }
fn quatAt(i: u32, j: i32) -> vec4f {
    let o = i * FRAME; let k = u32(j) * 3u; let a = half16(o, k); let b = half16(o, k + 1u); let c = half16(o, k + 2u);
    let v = (vec3f(f32(a & 0x7fffu), f32(b & 0x7fffu), f32(c & 0x7fffu)) / 32767.0 * 2.0 - 1.0) * 0.70710678; let w = sqrt(max(0.0, 1.0 - dot(v, v)));
    switch ((a >> 15u) | ((b >> 15u) << 1u)) { case 0u: { return vec4f(w, v); } case 1u: { return vec4f(v.x, w, v.yz); } case 2u: { return vec4f(v.xy, w, v.z); } default: { return vec4f(v, w); } }
}
fn jointAt(f: f32, j: i32, go: bool) -> vec4f { let i = u32(f); let a = quatAt(i, j); if (!go) { return a; } return qlerp(a, quatAt(i + 1u, j), fract(f)); }
fn feature(i: u32, k: u32) -> vec2f { return s16(features[i * FEATURE + k]) * FEATURE_RANGE; }
fn clipOf(k: i32) -> Clip { return tb.clips[max(k, 0)]; }
// Who walks as what: a man, a woman, somebody who hides
fn mannerOf(m: ptr<function, Man>) -> u32 { return select(select(0u, 1u, (*m).v[P_Body] > 0.5), 2u, i32((*m).v[P_Stance]) == 1 && (*m).v[P_StanceWeight] > 0.5); }
// There are several ways to sit, to wait, to jump: the seed or the speed tells which one
fn stanceClip(m: ptr<function, Man>) -> i32 {
    let s = i32((*m).v[P_Stance]); let own = hash((*m).v[P_Seed] + 11.3); if (s <= 0) { return -1; }
    if (s == ${Stance.Sit} && own > 0.4) { return placeOf(select(${More.SitThinking}, ${More.SitUpright}, own > 0.62)); }
    return tb.stances[s >> 2][s & 3];
}
fn placeOf(a: i32) -> i32 { return tb.acts[a >> 2][a & 3]; }
fn actClip(m: ptr<function, Man>) -> i32 {
    var a = i32((*m).v[P_Act]); if (a <= 0 || (*m).v[P_Weight] < 0.02) { return -1; } let fast = length(vec2f((*m).v[P_VelX], (*m).v[P_VelZ])) > 1.6;
    if (fast && a == ${Act.Jump}) { a = ${More.JumpRunning}; } if (fast && a == ${Act.Land}) { a = ${More.LandRunning}; }
    if (a == ${Act.Talk} && hash((*m).v[P_Seed] + 2.9) > 0.72 && (*m).v[P_Talk] < 0.05) { a = ${More.Laughing}; }
    return placeOf(a);
}
// Half of a spring that never overshoots: what is left of x after dt, half of it gone in h
fn decay(x: ptr<function, vec3f>, v: ptr<function, vec3f>, h: f32, dt: f32) { let y = 1.3863 / h; let j = *v + *x * y; let e = exp(-y * dt); *x = e * (*x + j * dt); *v = e * (*v - j * y * dt); }
`;

export const WGSL_MOTION_PLAN = WGSL_MOTION + `
struct Query { v: array<vec4f, 7>, range: vec4u };
@group(0) @binding(5) var<storage, read_write> queries: array<Query>;
@group(0) @binding(6) var<storage, read_write> best: array<u32>;
@compute @workgroup_size(16) fn main(@builtin(global_invocation_id) id: vec3u) {
    let n = id.x; if (n >= u32(tb.now.z)) { return; }
    best[n] = 0xffffffffu; queries[n].range = vec4u(0u);
    var m = men[n]; if (m.v[P_Y] < -100.0) { return; }
    let s = states[n]; let alive = s.base.w > 0.5 && tb.now.w < 0.5;
    // The steps are looked for ten times a second, or at once when what is wanted changed
    let want = vec2f(m.v[P_WantX], m.v[P_WantZ]); let vel = vec2f(m.v[P_VelX], m.v[P_VelZ]); let away = length(want - vel);
    let every = select(0.1, 0.05, away > 1.0); let left = momentAt(s.base.x).left;
    if (stanceClip(&m) >= 0 && m.v[P_StanceWeight] > 0.5) { return; }
    let mine = tb.manners[mannerOf(&m)]; let among = s.base.x >= f32(mine.x) && s.base.x < f32(mine.x + mine.y);
    if (alive && among && s.base.y < 0.0 && s.base.z < every && left > 1.0) { return; }
    let yaw = m.v[P_Yaw]; let c = cos(yaw); let q = sin(yaw);
    let into = mat2x2f(vec2f(c, q), vec2f(-q, c));      // the world to the axes of the person: left, ahead
    var f: array<f32, 28>;
    // The feet as they are: the ones of the frame that is shown. Nobody lives yet: as somebody who stands
    let manner = tb.manners[mannerOf(&m)]; let going = alive && s.base.y < 0.0; let here = u32(select(f32(manner.x), s.base.x, going));
    { for (var k = 0u; k < 8u; k++) { let v = feature(here, k); f[k * 2u] = v.x; f[k * 2u + 1u] = v.y; } }
    let v0 = into * vel; let v1 = into * want; let half = select(select(0.20, 0.28, length(want) > 4.8), 0.15, length(want) < length(vel) - 0.3); let y = 1.3863 / half;
    let turn = m.v[P_WantYaw] - yaw; let a0 = atan2(sin(turn), cos(turn)); let yt = 1.3863 / (0.16 * (1.0 + length(vel) * 0.06));
    for (var k = 0u; k < 3u; k++) {
        let t = f32(k + 1u) / 3.0; let e = exp(-y * t);
        let p = v1 * t + (v0 - v1) * (2.0 / y - e * (t + 2.0 / y)); let a = a0 * (1.0 - (1.0 + yt * t) * exp(-yt * t));
        f[15u + k * 2u] = p.x; f[16u + k * 2u] = p.y; f[21u + k * 2u] = sin(a); f[22u + k * 2u] = cos(a);
    }
    for (var k = 0u; k < 28u; k++) {
        if (k >= 15u) { f[k] = (f[k] - tb.mean[k / 4u][k % 4u]) / tb.scale[k / 4u][k % 4u]; }
        queries[n].v[k / 4u][k % 4u] = f[k];
    }
    queries[n].v[6].w = 0.0;
    queries[n].range = vec4u(manner.x, manner.x + manner.y, 1u, 0u);
    // To go on with the clip it plays is worth something: only what is better by a fifth is jumped to
    if (going && among && left > 8.0) {
        var c = 0.0;
        for (var k = 0u; k < 14u; k++) { let v = feature(here, k); let d = v - vec2f(f[k * 2u], f[k * 2u + 1u]) * select(vec2f(1.0), vec2f(1.0, 0.0), k == 13u); c += dot(d, d); }
        best[n] = (min(u32(sqrt(c) * 0.8 * 2048.0), 65534u) << 16u) | here;
    }
}`;

export const WGSL_MOTION_SEARCH = WGSL_MOTION + `
struct Query { v: array<vec4f, 7>, range: vec4u };
@group(0) @binding(5) var<storage, read> queries: array<Query>;
@group(0) @binding(6) var<storage, read_write> best: array<atomic<u32>>;
// The cost (its square root, 16 bits) and the frame, in one number the least of which is kept
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    let n = id.y; if (n >= u32(tb.now.z)) { return; }
    let range = queries[n].range; let first = range.x + id.x * ${RUN}u; if (range.z == 0u || first >= range.y) { return; }
    var q: array<vec2f, 14>; for (var k = 0u; k < 14u; k++) { let v = queries[n].v[k / 2u]; q[k] = select(v.xy, v.zw, (k & 1u) == 1u); }
    var least = 0xffffffffu;
    for (var i = first; i < min(first + ${RUN}u, range.y); i++) {
        // Not the end of a clip: there would be nothing to go on with
        if (((frames[i * FRAME + 34u] >> 16u) & 255u) < 8u) { continue; }
        var c = 0.0;
        for (var k = 0u; k < 14u; k++) { let d = feature(i, k) - q[k]; c += dot(d, d); }
        least = min(least, (min(u32(sqrt(c) * 2048.0), 65534u) << 16u) | i);
    }
    if (least != 0xffffffffu) { atomicMin(&best[n], least); }
}`;

export const SEARCH_RUN = RUN * 64;

export const WGSL_MOTION_POSE = WGSL_MOTION + `
@group(0) @binding(5) var<storage, read> best: array<u32>;
@group(0) @binding(6) var<storage, read> models: array<vec4f>;          // of each bone: its place from its parent in the T pose (w of the first: the size of the legs), where it is in the mesh, the turn from the mesh to the T pose
@group(0) @binding(7) var<storage, read_write> bones: array<mat3x4f>;

struct Body { hips: vec3f, q: array<vec4f, JOINTS> };
struct Sources { base: f32, clip: i32, over: f32, overClip: i32 };
// What goes over the steps: the whole body, what is over the hips, or an arm
fn covers(flags: u32, j: i32) -> f32 {
    if ((flags & 2u) != 0u) { if (j == 0 || j >= 14) { return 0.0; } return select(1.0, select(0.45, 0.8, j == 2), j <= 2); }
    if ((flags & 4u) != 0u) { return select(0.0, 1.0, j >= 10 && j <= 13) + select(0.0, 0.6, j == 4 || j == 5); }
    return 1.0;
}
fn target_(s: Sources) -> Body {
    var b: Body; let a = momentAt(s.base); let go = a.left > 0.0;
    b.hips = vec3f(a.x, a.y, a.z);
    for (var j = 0; j < JOINTS; j++) { b.q[j] = jointAt(s.base, j, go); }
    if (s.overClip >= 0) {
        let c = clipOf(s.overClip); let o = momentAt(s.over); let og = o.left > 0.0;
        if ((c.flags & 6u) == 0u) { b.hips = vec3f(o.x, o.y, o.z); }
        for (var j = 0; j < JOINTS; j++) { let w = covers(c.flags, j); if (w > 0.0) { b.q[j] = qlerp(b.q[j], jointAt(s.over, j, og), w); } }
    }
    return b;
}
// The clip of a stance or of an act goes on with its time, or is where the game says
fn advance(f: f32, k: i32, time: f32, dt: f32) -> f32 {
    let c = clipOf(k); let last = c.first + c.count - 1.001;
    if ((c.flags & 16u) != 0u) { return clamp(c.first + time * (c.count - 1.0), c.first, last); }
    let n = f + dt * 30.0;
    if (n > last) { return select(last, c.first + (n - last) % (c.count - 1.0), (c.flags & 1u) != 0u); }
    return max(n, c.first);
}
var<private> D: array<vec4f, BONES>;
var<private> X: array<vec3f, BONES>;
var<private> TALL: f32 = 1.0;                    // next to who the skeleton was made for
fn model(k: u32, b: i32, v: u32) -> vec4f { let m = models[k * ${MODEL_VECTORS}u + u32(b) * 3u + v]; return select(m, m * TALL, v < 2u); }

// Two bones reach a point: a and b turn, c stays turned as it is
fn reach(k: u32, a: i32, b: i32, c: i32, goal: vec3f, ahead: vec3f) {
    let pa = X[a]; let pb = X[b]; let pc = X[c]; let l1 = distance(pa, pb); let l2 = distance(pb, pc);
    var d = goal - pa; let l = clamp(length(d), abs(l1 - l2) + 0.02, (l1 + l2) * 0.9995); let n = normalize(d);
    var side = pb - mix(pa, pc, 0.5); side = side - n * dot(side, n) + (ahead - n * dot(ahead, n)) * 0.02; side = normalize(side);
    let x = (l1 * l1 + l * l - l2 * l2) / (2.0 * l); let h = sqrt(max(0.0, l1 * l1 - x * x)); let knee = pa + n * x + side * h; let end = pa + n * l;
    D[a] = qmul(qbetween(pb - pa, knee - pa), D[a]); D[b] = qmul(qbetween(pc - pb, end - knee), D[b]);
    X[b] = knee; X[c] = end;
}
// How much b is turned along the bone a, in radians, the shortest way
fn rolled(a: vec4f, b: vec4f) -> f32 { let w = qmul(qinv(a), b); return 2.0 * atan2(w.x * select(-1.0, 1.0, w.w >= 0.0), abs(w.w)); }
// The turn that takes the axes to these three
fn qof(x: vec3f, y: vec3f, z: vec3f) -> vec4f {
    let q = sqrt(max(vec4f(1.0 + x.x - y.y - z.z, 1.0 - x.x + y.y - z.z, 1.0 - x.x - y.y + z.z, 1.0 + x.x + y.y + z.z), vec4f(0.0))) * 0.5;
    return normalize(vec4f(select(-q.x, q.x, y.z >= z.y), select(-q.y, q.y, z.x >= x.z), select(-q.z, q.z, x.y >= y.x), q.w));
}
struct Hold { at: vec3f, q: vec4f };
// Where who sits has a hand (side: 1 the left one), whatever the length of the arms: on the rim of the wheel, which turns
// five times what the front wheels do, on a grip of the bars, or on the knee of who doesn't drive
// (Actor.side is 2); a pilot (3) has the right one on the stick between the knees, the other one on a knee
fn held(side: f32, stance: i32, lean: f32, who: f32, hip: vec3f, knee: vec3f) -> Hold {
    var h: Hold; var at: vec3f; let steer = lean / 1.6; let rider = who > 1.5;
    if (rider && stance == 2 && !(side < 0.0 && who > 2.5)) {
        let f = normalize(knee - hip); let up = normalize(vec3f(0.0, 1.0, 0.0) - f * f.y); at = mix(hip, knee, 0.74) + up * 0.085;
        h.q = qof(f * side, up, cross(f * side, up)); h.at = at - f * 0.085; return h;
    }
    if (rider && stance == 3) {
        // Behind the driver of a motorbike: around the waist, whose seat is 0.30 ahead and a little lower
        let f = normalize(vec3f(-0.5 * side, -0.12, 0.86)); let out = normalize(vec3f(side, 0.25, 0.58) - f * dot(vec3f(side, 0.25, 0.58), f));
        h.q = qof(f * side, out, cross(f * side, out)); h.at = vec3f(0.185 * side, 0.13, 0.33) - f * 0.09; return h;
    }
    if (rider) {
        let up = normalize(vec3f(-lean * 0.2, 1.0, 0.1)); let f = normalize(vec3f(0.55, 0.0, 0.83) - up * dot(vec3f(0.55, 0.0, 0.83), up)); at = vec3f(0.0, 0.0, 0.40) + up * 0.25;
        h.q = qof(-f, cross(up, -f), up); h.at = at - qrot(h.q, vec3f(-0.09, -0.028, 0.0)); return h;
    }
    if (stance == 3) {
        let turned = qy(steer * 0.8); let f = qrot(turned, normalize(vec3f(-0.15 * side, -0.35, 0.92))); let along = qrot(turned, vec3f(-side, 0.0, 0.0));
        at = vec3f(0.0, 0.24, 0.42) + qrot(turned, vec3f(0.335 * side, 0.0, 0.10)); let x = normalize(f - along * dot(f, along)) * side;
        h.q = qof(x, cross(along, x), along);
    } else {
        // Upright, then turned with the wheel; the fingers go around the rim a little inwards
        let up = vec3f(0.0, cos(0.44), sin(0.44)); let axis = vec3f(0.0, -sin(0.44), cos(0.44)); let turn = qaxis(axis, -clamp(steer * 5.0, -1.9, 1.9));
        let out = qrot(turn, vec3f(side, 0.0, 0.0)); let along = qrot(turn, up); at = vec3f(0.0, 0.30, 0.42) + out * 0.178;
        let f = normalize(axis - out * 0.45); h.q = qof(f * side, cross(along, f * side), along);
    }
    h.at = at - qrot(h.q, vec3f(side * 0.092, -0.028, 0.0)); return h;
}
fn bone(k: u32, b: i32, p: i32, q: vec4f) { D[b] = qmul(D[p], q); X[b] = X[p] + qrot(D[p], model(k, b, 0u).xyz); }

// The face: lids that blink and follow the eyes, lips that speak, brows
fn face(k: u32, time: f32, seed: f32, say: f32, voice: f32, eye: vec2f) {
    for (var c = ${FACE}; c < BONES; c++) { let p = OVER[c]; D[c] = D[p]; X[c] = X[p] + qrot(D[p], model(k, c, 0u).xyz); }
    let turn = floor(time * 0.29); let at = fract(time * 0.29) - 0.1 - 0.7 * hash(turn + seed); let blink = smoothstep(0.0, 0.022, at) * (1.0 - smoothstep(0.030, 0.065, at));
    let up = qrot(D[5], vec3f(0.0, 1.0, 0.0)); let out = qrot(D[5], vec3f(1.0, 0.0, 0.0)); let ahead = qrot(D[5], vec3f(0.0, 0.0, 1.0));
    for (var i = 0; i < 2; i++) {
        // A lid turns around its eye
        let c = X[7 + i]; let top = 64 + i * 2; let a = qmul(D[5], qmul(qx(blink * 0.62 - eye.y * 0.5), qinv(D[5]))); let b = qmul(D[5], qmul(qx(-blink * 0.10 - eye.y * 0.25), qinv(D[5])));
        X[top] = c + qrot(a, X[top] - c); D[top] = qmul(a, D[top]); X[top + 1] = c + qrot(b, X[top + 1] - c); D[top + 1] = qmul(b, D[top + 1]);
    }
    let wide = voice * (sin(time * 7.3 + seed) * 0.5 + sin(time * 12.1) * 0.3); let raise = (sin(time * 0.43 + seed) * 0.5 + 0.5) * 0.0012 + voice * max(sin(time * 2.3 + seed), 0.0) * 0.004;
    for (var i = 0; i < 2; i++) {
        let side = 1.0 - 2.0 * f32(i); X[78 + i] += out * (side * wide * 0.005) + ahead * (min(wide, 0.0) * -0.004) + up * (wide * 0.0015);
        X[68 + i * 2] += up * raise; X[69 + i * 2] += up * (raise * 1.2); X[74 + i] += up * (say * 0.0012);
    }
    X[72] += up * raise; X[73] += up * (say * 0.002) - ahead * (min(wide, 0.0) * 0.004); X[85] += -ahead * (min(wide, 0.0) * 0.004);
}

@compute @workgroup_size(4) fn main(@builtin(global_invocation_id) id: vec3u) {
    let n = id.x; if (n >= u32(tb.now.z)) { return; }
    var m = men[n]; if (m.v[P_Y] < -100.0) { states[n].base.w = 0.0; return; }
    let k = u32(m.v[P_Free1]); TALL = m.v[P_Free0]; let dt = tb.now.x; let seed = m.v[P_Seed]; let time = tb.now.y + hash(seed) * 40.0;
    var s = states[n]; let fresh = s.base.w < 0.5 || tb.now.w > 0.5 || s.over.w != seed;
    // Put somewhere else at once: nothing of where it was is kept, but what it does
    let place = vec3f(m.v[P_X], m.v[P_Y], m.v[P_Z]); let elsewhere = distance(place.xz, s.head.xz) > 3.0 && m.v[P_StanceWeight] * m.v[P_Stance] < 0.5; let yaw = m.v[P_Yaw]; 
    // Who sits leans with what it sits in: Rise is then its roll, and Air its pitch (radians, as the car says them)
    let seated = (i32(m.v[P_Stance]) == 2 || i32(m.v[P_Stance]) == 3) && m.v[P_StanceWeight] > 0.5; var turned = qy(yaw); if (seated) { turned = qmul(turned, qmul(qz(m.v[P_Rise]), qx(m.v[P_Air]))); m.v[P_Air] = 0.0; }
    let vel = vec2f(m.v[P_VelX], m.v[P_VelZ]); let speed = length(vel);

    // What the clips are at this frame, and what they would have been
    var to = Sources(s.base.x, i32(s.base.y), s.over.x, i32(s.over.y)); s.base.z += dt; var jump = false; let first = fresh || elsewhere;
    if (fresh) { to = Sources(f32(tb.manners[mannerOf(&m)].x), -1, 0.0, -1); }
    var stance = select(-1, stanceClip(&m), m.v[P_StanceWeight] > 0.5); var act = actClip(&m);
    // A jump or a landing ends as it began, whatever its speed becomes
    if (to.overClip >= 0 && act != to.overClip) { let a = i32(m.v[P_Act]); let other = select(select(-1, ${More.LandRunning}, a == ${Act.Land}), ${More.JumpRunning}, a == ${Act.Jump}); if (other > 0 && (to.overClip == placeOf(a) || to.overClip == placeOf(other))) { act = to.overClip; } }
    // Who stands somewhere for a while does it its own way
    let waits = i32(m.v[P_Stance]) == 0 && speed < 0.05 && abs(m.v[P_WantX]) + abs(m.v[P_WantZ]) < 0.05 && abs(m.v[P_Turn]) < 0.3; s.lean.z = select(0.0, s.lean.z + dt, waits && !elsewhere);
    if (s.lean.z > 1.2 + 3.0 * hash(seed + 4.4) && n != 0u) {
        let own = hash(seed + 17.7); if (own > 0.32) { stance = placeOf(select(select(${More.HandsOnHips}, ${More.Shifting}, own > 0.50), ${More.Proud}, own > 0.78)); }
    }
    if (to.clip >= 0) { to.base = advance(to.base, to.clip, 0.0, dt); }
    else { let a = momentAt(to.base); let v = length(a.v.xy); to.base += dt * 30.0 * select(1.0, clamp(speed / max(v, 0.1), 0.85, 1.2), v > 0.5 && speed > 0.5); if (a.left < 1.0) { to.base = floor(to.base); } }
    if (to.overClip >= 0) { to.over = advance(to.over, to.overClip, m.v[P_Time], dt); }
    var was = to;
    if (stance != to.clip) {
        jump = true; to.clip = stance;
        if (stance >= 0) { to.base = clipOf(stance).first + floor(hash(seed + 3.1) * clipOf(stance).count * f32(clipOf(stance).flags & 1u)); }
    }
    if (to.clip < 0 && best[n] != 0xffffffffu) {
        let found = f32(best[n] & 0xffffu); s.base.z = 0.0;
        if (abs(found - to.base) > 6.0 || was.clip >= 0) { jump = true; to.base = found; }
    }
    if (act != to.overClip) {
        jump = true; to.overClip = act;
        if (act >= 0) { let c = clipOf(act); to.over = advance(c.first + floor(hash(seed + 7.7) * c.count * f32(c.flags & 1u)), act, m.v[P_Time], 0.0); }
    }
    var b = target_(to);
    let h = 0.09;
    if (first) { for (var j = 0; j < JOINTS; j++) { s.off[j] = vec4f(0.0); s.vel[j] = vec4f(0.0); } s.hip = vec4f(0.0); s.hipV = vec4f(0.0); s.root = vec4f(place.y, 0.0, 0.0, 0.0); s.look = vec4f(0.0); s.footL = vec4f(0.0); s.footR = vec4f(0.0); s.slipL = vec4f(0.0); s.slipR = vec4f(0.0); s.lean = vec4f(0.0); s.swing = vec4f(0.0); }
    else if (jump) {
        // What the jump changes at once, in place and in speed, is added to what was left of the ones before
        let o = target_(was); var w1 = was; var t1 = to; w1.base += 1.0; t1.base += 1.0; if (momentAt(was.base).left < 1.0) { w1.base = was.base; } if (momentAt(to.base).left < 1.0) { t1.base = to.base; }
        let o1 = target_(w1); let b1 = target_(t1);
        for (var j = 0; j < JOINTS; j++) {
            let d = qmul(o.q[j], qinv(b.q[j])); let left = qmul(qexp(s.off[j].xyz), d);
            let wo = qlog(qmul(o1.q[j], qinv(o.q[j]))) * 30.0; let wb = qlog(qmul(b1.q[j], qinv(b.q[j]))) * 30.0;
            s.off[j] = vec4f(qlog(left), 0.0); s.vel[j] = vec4f(clamp(s.vel[j].xyz + wo - wb, vec3f(-12.0), vec3f(12.0)), 0.0);
        }
        s.hip = vec4f(s.hip.xyz + o.hips - b.hips, 0.0); s.hipV = vec4f(clamp(s.hipV.xyz + (o1.hips - o.hips - b1.hips + b.hips) * 30.0, vec3f(-2.0), vec3f(2.0)), 0.0);
    }
    if (!first) {
        for (var j = 0; j < JOINTS; j++) { var x = s.off[j].xyz; var v = s.vel[j].xyz; decay(&x, &v, h, dt); s.off[j] = vec4f(x, 0.0); s.vel[j] = vec4f(v, 0.0); b.q[j] = qmul(qexp(x), b.q[j]); }
        var x = s.hip.xyz; var v = s.hipV.xyz; decay(&x, &v, h, dt); s.hip = vec4f(x, 0.0); s.hipV = vec4f(v, 0.0); b.hips += x;
    }

    let overFlags = select(0u, clipOf(to.overClip).flags, to.overClip >= 0); let baseFlags = select(0u, clipOf(to.clip).flags, to.clip >= 0);
    let whole = to.overClip >= 0 && (overFlags & 6u) == 0u; let free = select(baseFlags, overFlags, whole) & 8u;
    // Over the clips: it breathes, leans in its turn, looks somewhere
    let calm = 1.0 - smoothstep(0.3, 2.0, speed); let breath = sin(time * 1.7) * (0.010 + 0.012 * (1.0 - calm));
    b.q[2] = qmul(b.q[2], qx(breath)); b.q[3] = qmul(b.q[3], qx(-breath * 1.4)); b.q[6] = qmul(b.q[6], qz(breath * 0.7)); b.q[10] = qmul(b.q[10], qz(-breath * 0.7));
    let into = select(-1.0, 1.0, to.clip >= 0 && i32(m.v[P_Stance]) == 4) * m.v[P_Lean];
    s.lean.y += (m.v[P_Lean] - s.lean.y) * (1.0 - exp(-dt * 9.0));
    b.q[0] = qmul(qz(-s.lean.y * 0.13 * smoothstep(1.0, 4.0, speed) * f32(free == 0u)), b.q[0]);
    var gaze = vec2f(m.v[P_HeadYaw], m.v[P_HeadPitch]); if (abs(gaze.x) + abs(gaze.y) < 0.02) { gaze = vec2f(sin(time * 0.37) * 0.22 + sin(time * 0.91 + seed) * 0.12, sin(time * 0.53) * 0.05) * calm; }
    let aims = i32(m.v[P_Act]) >= ${Act.Aim} && i32(m.v[P_Act]) <= ${Act.Reload} && m.v[P_Weight] > 0.02;
    if (aims) { gaze = vec2f(m.v[P_AimYaw], m.v[P_AimPitch]); }
    s.look.x += (clamp(gaze.x, -1.25, 1.25) - s.look.x) * (1.0 - exp(-dt * 7.0)); s.look.y += (clamp(gaze.y, -0.7, 0.7) - s.look.y) * (1.0 - exp(-dt * 7.0));

    // Who holds a handle: the hand of that side goes there, unless it's behind; as much as the arm is too short for it (the
    // door of a low car), the back leans that way and, on its feet, the knees bend
    let grips = select(-1.0, 1.0, m.v[P_Grip] > 0.0); var hold = abs(m.v[P_Grip]); var bends = 0.0; var drop = 0.0; var towards = vec3f(0.0, 0.0, 1.0);
    if (hold > 0.0) {
        let way = qrot(qinv(turned), vec3f(m.v[P_GripX], m.v[P_GripY], m.v[P_GripZ]) - place); let shoulder = vec3f(grips * 0.18, b.hips.y * model(k, 0, 0u).w + 0.48 * TALL, b.hips.z);
        towards = normalize(vec3f(way.x - shoulder.x, 0.0, way.z - shoulder.z)); hold *= smoothstep(-0.35, 0.25, towards.z);
        let short = hold * max(0.0, distance(way, shoulder) - 0.60 * TALL); bends = min(short * 1.7, 0.7); drop = select(min(short * 0.6, 0.20), 0.0, seated);
    }

    // From the parents down
    let legs = model(k, 0, 0u).w; let size = legs; var X0 = vec3f(b.hips.x, b.hips.y * legs - drop, b.hips.z);
    D[0] = b.q[0]; X[0] = X0;
    for (var j = 1; j < JOINTS; j++) {
        let c = BONE[j]; let p = BONE[PARENT[j]]; bone(k, c, p, b.q[j]);
        // What it aims at, and what it looks at, is shared by the back and the neck, along the axes of the person
        if (aims && j >= 1 && j <= 3) { D[c] = qmul(qmul(qy(m.v[P_AimYaw] / 3.0), qaxis(vec3f(cos(m.v[P_AimYaw]), 0.0, -sin(m.v[P_AimYaw])), -m.v[P_AimPitch] / 3.0)), D[c]); }
        if (bends > 0.0 && j <= 3) { D[c] = qmul(qaxis(vec3f(towards.z, 0.0, -towards.x), bends / 3.0), D[c]); }
        if (j == 3 && !aims) { D[c] = qmul(qy(s.look.x * 0.16), D[c]); }
        // A bike leans, the eyes of who rides it stay level
        if ((j == 4 || j == 5) && seated && i32(m.v[P_Stance]) == 3) { D[c] = qmul(qz(-m.v[P_Rise] * 0.40), D[c]); }
        if (j == 4 || j == 5) { let w = select(0.44, 0.3, aims); let rest = select(s.look.xy, vec2f(0.0), vec2<bool>(aims, aims)); D[c] = qmul(qmul(qy(rest.x * w), qx(-rest.y * w)), D[c]); }
    }

    // The feet. Each one stays where it was put down as long as the clip has it on the ground
    let ground = standHeight(place.xz + vec2f(0.0)); s.root.x = select(mix(s.root.x, place.y, 1.0 - exp(-dt * 12.0)), place.y, first || free != 0u);
    var origin = vec3f(place.x, s.root.x + m.v[P_Air], place.z); let moment = momentAt(select(to.base, to.over, whole)); let onFloor = free == 0u && m.v[P_Air] < 0.03; var low = 0.0;
    var goals: array<vec3f, 2>;
    for (var i = 0; i < 2; i++) {
        let foot = 54 + i * 5; let toe = foot + 1; var lock = select(s.footL, s.footR, i == 1); var slip = select(s.slipL, s.slipR, i == 1).xyz; var steps = select(s.slipL, s.slipR, i == 1).w;
        var p = origin + qrot(turned, X[foot]); let sole = model(k, foot, 1u).y; let q = qmul(turned, D[foot]);
        if (onFloor) {
            let g = standHeight(p.xz); let down = moment.feet[i] > 0.5;
            // Neither the heel nor the ball goes under the ground, and one of them is on it when it stands
            let heel = qrot(q, vec3f(0.0, -sole, -0.05 * legs)).y; let ball = qrot(q, vec3f(0.0, -sole, 0.13 * legs)).y; let under = p.y + min(heel, ball) - g;
            if (under < 0.0 || down) { p.y -= under; }
            if (down) {
                if (lock.w < 0.5) { lock = vec4f(p.x + slip.x, p.y, p.z + slip.z, 1.0); }
                let gap = lock.xz - p.xz;
                // Too far from where the body is: it lets go, and catches up
                if (length(gap) > 0.16 + 0.03 * speed) { lock.w = 0.0; slip = vec3f(gap.x, 0.0, gap.y) * min(1.0, 0.4 / length(gap)); } else { slip = vec3f(gap.x, 0.0, gap.y); }
                // Who stands with a foot out of place brings it back with a small step, one foot after the other
                let out = length(slip); let other = select(s.slipR, s.slipL, i == 1).w;
                if (speed >= 0.3 || out < 0.02) { steps = 0.0; } else if (out > 0.10 && other < 0.5) { steps = 1.0; }
                if (steps > 0.5) { slip *= exp(-dt * 9.0); lock = vec4f(p.x + slip.x, p.y, p.z + slip.z, 1.0); p.y += min(out * 0.35, 0.05); }
            } else { lock.w = 0.0; slip *= exp(-dt * 9.0); }
            p += slip;
        } else { lock.w = 0.0; slip *= exp(-dt * 12.0); }
        goals[i] = p; let hip = origin + qrot(turned, X[51 + i * 5]); let most = (length(model(k, 53 + i * 5, 0u).xyz) + length(model(k, foot, 0u).xyz)) * 0.997;
        if (onFloor) { let flat = length(p.xz - hip.xz); low = max(low, hip.y - p.y - sqrt(max(0.0, most * most - flat * flat))); }
        if (i == 0) { s.footL = lock; s.slipL = vec4f(slip, steps); } else { s.footR = lock; s.slipR = vec4f(slip, steps); }
    }
    s.root.y = select(mix(s.root.y, min(low, 0.25), 1.0 - exp(-dt * 18.0)), 0.0, first);
    for (var c = 0; c < BONES; c++) { X[c].y -= s.root.y; }
    if (free == 0u) {
        let back = qinv(turned);
        for (var i = 0; i < 2; i++) {
            let a = 51 + i * 5; let f = a + 3; let toe = f + 1; let q = D[f];
            reach(k, a, a + 2, f, qrot(back, goals[i] - origin), vec3f(0.0, 0.0, 1.0)); D[f] = q;
            X[toe] = X[f] + qrot(q, model(k, toe, 0u).xyz);
        }
    }

    // What the arm is still too short for, the whole body gives, over feet that stay
    if (hold > 0.0 && !seated) {
        let a = select(31, 10, grips > 0.0); let far = qrot(qinv(turned), vec3f(m.v[P_GripX], m.v[P_GripY], m.v[P_GripZ]) - origin) - towards * 0.08 + vec3f(0.0, 0.07, 0.0) - X[a];
        let gives = hold * clamp(length(far) - 0.96 * (distance(X[a], X[a + 2]) + distance(X[a + 2], X[a + 4])), 0.0, 0.30) * normalize(far);
        let kept = array<vec3f, 2>(X[54], X[59]); for (var c = 0; c < BONES; c++) { X[c] += gives; }
        for (var i = 0; i < 2; i++) { let f = 54 + i * 5; let q = D[f]; reach(k, f - 3, f - 1, f, kept[i] + vec3f(0.0, select(0.0, drop, free != 0u), 0.0), vec3f(0.0, 0.0, 1.0)); D[f] = q; X[f + 1] = X[f] + qrot(q, model(k, f + 1, 0u).xyz); }
    }

    // The cushion gives way under who is tall: a head stays under the roof
    if (i32(m.v[P_Stance]) == 2 && m.v[P_StanceWeight] > 0.5) { let sunk = clamp(X[5].y + 0.20 - 0.88, 0.0, 0.07) * s.over.z; for (var c = 0; c < BONES; c++) { X[c].y -= sunk; } }
    // Who sits holds the wheel, once it's done with what its hands did
    let sits = (i32(m.v[P_Stance]) == 2 || i32(m.v[P_Stance]) == 3) && m.v[P_StanceWeight] > 0.5 && to.overClip < 0; let rider = m.v[P_ActSide] > 1.5;
    s.over.z = select(mix(s.over.z, f32(sits), 1.0 - exp(-dt * 11.0)), f32(sits), first); let holds = s.over.z * f32(!rider);
    if (s.over.z > 0.01) {
        // The pedals of a pilot are closer than the ones of a car
        if (m.v[P_ActSide] > 2.5) { for (var a = 51; a < 57; a += 5) { let q = D[a + 3]; reach(k, a, a + 2, a + 3, X[a + 3] + vec3f(0.0, 0.07, -0.20), vec3f(0.0, 1.0, 0.4)); D[a + 3] = q; X[a + 4] = X[a + 3] + qrot(q, model(k, a + 4, 0u).xyz); } }
        for (var i = 0; i < 2; i++) {
            let side = 1.0 - 2.0 * f32(i); let a = 10 + i * 21; let h = held(side, i32(m.v[P_Stance]), s.lean.y, m.v[P_ActSide], X[51 + i * 5], X[53 + i * 5]);
            let q = qlerp(D[a + 4], h.q, s.over.z); reach(k, a, a + 2, a + 4, mix(X[a + 4], h.at, s.over.z), vec3f(side * select(0.3, 0.45, rider || i32(m.v[P_Stance]) == 3), -1.0, -0.3)); D[a + 4] = q;
        }
    }

    // Who climbs holds the edge until a foot is on it. The game says how high it is over where the climb began (a fence is
    // gone over lower than it is); how far ahead it is comes from goOver() in src/game/player/on-foot.ts
    let climbs = i32(m.v[P_Act]) == ${Act.Climb} && m.v[P_ActSide] > 0.3; if (!climbs) { s.look.z = 0.0; s.look.w = 0.0; }
    if (climbs) {
        if (s.look.w < 0.5) { s.look.z = origin.y + m.v[P_ActSide]; s.look.w = 1.0; }
        let t = m.v[P_Time]; let edge = vec3f(0.0, s.look.z - origin.y, 0.50 - 0.95 * smoothstep(0.35, 1.0, t));
        let hang = smoothstep(0.02, 0.16, t) * (1.0 - smoothstep(0.56, 0.72, t)); let stands = smoothstep(0.34, 0.48, t) * (1.0 - smoothstep(0.70, 0.86, t));
        for (var i = 0; i < 2; i++) {
            let side = 1.0 - 2.0 * f32(i); let a = 10 + i * 21; let q = qlerp(D[a + 4], qof(vec3f(0.0, 0.0, side), vec3f(0.0, 1.0, 0.0), vec3f(-side, 0.0, 0.0)), hang);
            reach(k, a, a + 2, a + 4, mix(X[a + 4], edge + vec3f(side * 0.23, 0.035, 0.03), hang), vec3f(side * 0.7, -0.4, -0.6)); D[a + 4] = q;
        }
        let q = qlerp(D[54], vec4f(0.0, 0.0, 0.0, 1.0), stands); reach(k, 51, 53, 54, mix(X[54], edge + vec3f(0.13, model(k, 54, 1u).y, 0.16), stands), vec3f(0.3, 0.3, 1.0)); D[54] = q; X[55] = X[54] + qrot(q, model(k, 55, 0u).xyz);
    }

    // Its fingers go over the handle, the palm down
    if (hold > 0.0) {
        let a = select(31, 10, grips > 0.0); let goal = qrot(qinv(turned), vec3f(m.v[P_GripX], m.v[P_GripY], m.v[P_GripZ]) - origin); let f = normalize(towards * 0.86 - vec3f(0.0, 0.5, 0.0)); let up = normalize(vec3f(0.0, 1.0, 0.0) - f * f.y);
        let own = qof(f * grips, up, cross(f * grips, up)); let q = qlerp(D[a + 4], own, hold); reach(k, a, a + 2, a + 4, mix(X[a + 4], goal - qrot(own, vec3f(grips * 0.092, -0.028, 0.0)), hold), vec3f(grips * 0.7, -0.6, -0.4)); D[a + 4] = q;
    }

    let fists = i32(m.v[P_Act]) >= ${Act.PunchLeft} && i32(m.v[P_Act]) <= ${Act.Block};
    // What follows: half of the turn of a hand is in the forearm, the fingers close, the eyes lead the head
    for (var i = 0; i < 2; i++) {
        let a = 9 + i * 21; let arm = a + 1; let fore = a + 3; let hand = a + 5; let sx = 1.0 - 2.0 * f32(i);
        // An elbow is a hinge: what it was given to turn along the arm (reach() turns each bone the shortest way) goes to the wrist
        let twist = rolled(D[arm], D[fore]); D[fore] = qmul(D[fore], qx(clamp(twist, -0.6, 0.6) - twist));
        let roll = rolled(D[fore], D[hand]); bone(k, a + 4, fore, qx(roll * 0.5));
        let u = qmul(qinv(D[a]), D[arm]); let r2 = 2.0 * atan2(u.x, u.w); X[a + 2] = X[arm] + qrot(D[arm], model(k, a + 2, 0u).xyz); D[a + 2] = D[arm];
        let grip = select(0.0, 1.0, i == 1 && m.v[P_Held] > 0.5); let run = smoothstep(2.2, 4.0, speed);
        for (var f = 0; f < 5; f++) {
            let o = a + 6 + f * 3;
            var curl = mix(0.30 + 0.05 * f32(f) + 0.05 * sin(time * 0.6 + f32(f)), 0.72, run); if (fists) { curl = 1.25; } curl = mix(mix(curl, 1.15, grip), 0.95, max(holds, s.over.z * f32(m.v[P_ActSide] > 2.5 && i == 1))); if (grip > 0.5 && f == 1 && m.v[P_Held] > 1.5 && m.v[P_Held] < 4.5) { curl = 0.45; }
            curl = mix(curl, 1.0, hold * f32(sx == grips));
            for (var e = 0; e < 3; e++) {
                var q = qz(-sx * curl * select(1.0, 0.8, e == 2)); if (f == 0) { q = qmul(qy(sx * (0.10 + 0.2 * curl)), qz(sx * select(-curl * 0.35, 0.46 - curl * 0.45, e == 0))); }
                bone(k, o + e, select(o + e - 1, hand, e == 0), q);
            }
        }
        let t = 51 + i * 5; X[t + 1] = X[t] + qrot(D[t], model(k, t + 1, 0u).xyz); D[t + 1] = D[t];
    }
    // The jaw opens with the voice; the eyes go first where the head goes, and never rest
    let voice = m.v[P_Talk]; let say = voice * clamp(sin(time * 17.0) * 0.5 + sin(time * 11.3 + 1.0) * 0.4 + sin(time * 5.1) * 0.35, 0.0, 1.0); bone(k, 6, 5, qx(say * 0.13));
    let dart = floor(time * 1.7); let eye = vec2f(hash(dart + seed) - 0.5, hash(dart * 1.7 + seed + 5.0) - 0.5) * vec2f(0.16, 0.08) + clamp((gaze - s.look.xy) * 0.8, vec2f(-0.5), vec2f(0.5));
    bone(k, 7, 5, qmul(qy(eye.x), qx(-eye.y))); bone(k, 8, 5, qmul(qy(eye.x), qx(-eye.y)));
    face(k, time, seed, say, voice, eye);
    // What hangs swings after the head moved
    let now = origin + qrot(turned, X[5]); let push = select((now - s.head.xyz) / max(dt, 1e-3), vec3f(0.0), first || dt <= 0.0 || distance(now, s.head.xyz) > 1.0);
    let drift = qrot(qinv(turned), push); let goal = clamp(vec2f(-drift.z * 0.10, drift.x * 0.10), vec2f(-0.5), vec2f(0.5)); var sw = s.swing; let ds = min(dt, 0.033);
    sw = vec4f(sw.xy, sw.zw + ((goal - sw.xy) * 90.0 - sw.zw * 9.0) * ds); sw = vec4f(sw.xy + sw.zw * ds, sw.zw); s.swing = sw; s.head = vec4f(now, 0.0);
    bone(k, 61, 5, qmul(qx(-sw.x), qz(sw.y))); bone(k, 62, 3, qmul(qx(-sw.x * 0.12), qz(sw.y * 0.1))); bone(k, 63, 0, qmul(qx(-sw.x * 0.5), qz(sw.y * 0.5)));

    s.base = vec4f(to.base, f32(to.clip), s.base.z, 1.0); s.over = vec4f(to.over, f32(to.overClip), s.over.z, seed);
    states[n] = s;

    // The matrices: from the mesh as it was made to the world. The other half of the buffer has the ones of the frame before
    let half = tb.turn.x; let o = (half * tb.turn.w + n) * ${BONES}u;
    let other = ((1u - half) * tb.turn.w + n) * ${BONES}u;
    for (var c = 0; c < BONES; c++) {
        let q = qmul(turned, qmul(D[c], model(k, c, 2u))); let bind = model(k, c, 1u).xyz; let p = origin + qrot(turned, X[c]) - qrot(q, bind);
        let ax = qrot(q, vec3f(TALL, 0.0, 0.0)); let ay = qrot(q, vec3f(0.0, TALL, 0.0)); let az = qrot(q, vec3f(0.0, 0.0, TALL));
        let mat = mat3x4f(vec4f(ax.x, ay.x, az.x, p.x), vec4f(ax.y, ay.y, az.y, p.y), vec4f(ax.z, ay.z, az.z, p.z));
        bones[o + u32(c)] = mat; if (first) { bones[other + u32(c)] = mat; }
    }
}`;
