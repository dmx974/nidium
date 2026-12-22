/*
 * Where each vertex of a car goes: its doors, its steering wheel, its wheels, what a crash did to it, then the body on
 * its springs, then the road. The same for the eye, the shadows and the frame before.
 */
import { SOLID_REACH } from "../solid.ts";
import { WGSL_PIVOTS } from "./crafts.ts";
import { Joint } from "./parts.ts";

export const WGSL_CAR_DATA = `
// Position + yaw; pitch, roll, steer, spin; the same place a frame before; paint + type; lamps, brake, strobe, dirt;
// doors; damage front, rear, left, right; indicator, rotor, finish, burnt
struct Car { p: vec4f, q: vec4f, pp: vec4f, col: vec4f, f: vec4f, d: vec4f, e: vec4f, g: vec4f };
@group(1) @binding(0) var<storage, read> cars: array<Car>;
@group(1) @binding(1) var<storage, read> shapes: array<Shape>;
`;

export const WGSL_BODY = WGSL_PIVOTS + `
struct CIn { @location(0) pos: vec4f, @location(1) n: vec2f, @location(2) what: u32, @location(3) id: u32 };
fn placeOf(v: CIn) -> vec3f { return v.pos.xyz * ${SOLID_REACH}.0; }
// Its part, its material (128 more for what is seen from far), its occlusion, the type of the car
fn whatOf(v: CIn, c: Car) -> vec4u { let w = v.what >> 16u; return vec4u(w & 15u, ((w >> 4u) & 63u) | ((w >> 3u) & 128u), w >> 11u, u32(c.col.w)); }
fn octDecode(e: vec2f) -> vec3f { let z = 1.0 - abs(e.x) - abs(e.y); let t = max(-z, 0.0); return normalize(vec3f(e.x + select(t, -t, e.x >= 0.0), e.y + select(t, -t, e.y >= 0.0), z)); }
// Folds: sharp ridges in no order, between flat parts
fn dents(p: vec3f) -> f32 {
    let q = p + 0.09 * vec3f(sin(p.y * 7.0 + p.z * 3.1), sin(p.z * 5.3 + p.x * 4.0), sin(p.x * 6.1 + p.y * 2.7));
    let a = 1.0 - abs(sin(q.x * 5.3 + q.y * 7.9 - q.z * 2.1 + 0.6)); let b = 1.0 - abs(sin(q.z * 6.7 - q.y * 9.4 + q.x * 3.3)); let c = sin(q.x * 11.0 + q.z * 17.0 + q.y * 21.0);
    return clamp(0.22 + 0.42 * a * a + 0.34 * b * b + 0.08 * c, 0.0, 1.0);
}
// What a crash moved: the ends are pushed in and folded, the sides are hollowed
fn crushed(p: vec3f, e: vec4f, s: Shape) -> vec3f {
    if (e.x + e.y + e.z + e.w < 0.01) { return p; }
    let hl = s.size.x * 0.5; let hw = s.size.y * 0.5; let k = dents(p); var q = p;
    let f = ramp(0.35, 1.0, p.z / hl) * e.x; let r = ramp(0.35, 1.0, -p.z / hl) * e.y;
    q.z += r * (0.12 + 0.30 * k) - f * (0.12 + 0.34 * k); q.y += (f + r) * (k - 0.5) * 0.12; q.x *= 1.0 - (f + r) * 0.10 * k;
    let up = 1.0 - ramp(s.size.w, s.size.z, p.y) * 0.8; let along = 1.0 - ramp(0.5, 1.0, abs(p.z) / hl) * 0.7;
    q.x -= ramp(0.55, 1.0, p.x / hw) * e.z * (0.02 + 0.13 * k) * up * along; q.x += ramp(0.55, 1.0, -p.x / hw) * e.w * (0.02 + 0.13 * k) * up * along;
    return q;
}
struct Moved { p: vec3f, n: vec3f };
// The fork, the motor, the propeller and the rotors
fn turned(pos: vec3f, normal: vec3f, joint: u32, c: Car) -> Moved {
    var p = pos; var n = normal; let angle = c.g.y;
    switch (joint) {
        case ${Joint.Rotor}u: { let o = vec3f(0.0, 0.0, MAST.y); return Moved(rotY(p - o, angle) + o, rotY(n, angle)); }
        case ${Joint.TailRotor}u: { let o = vec3f(0.0, TAIL_ROTOR.x, TAIL_ROTOR.y); return Moved(rotX(p - o, angle * 4.0) + o, rotX(n, angle * 4.0)); }
        case ${Joint.Fork}u: { p = onFork(p - FORK.xyz, c.q.z) + FORK.xyz; n = onFork(n, c.q.z); }
        case ${Joint.Propeller}u, ${Joint.Motor}u: {
            if (joint == ${Joint.Propeller}u) { let o = vec3f(0.0, PROPELLER.x, 0.0); p = rotZ(p - o, angle) + o; n = rotZ(n, angle); }
            p = rotY(p - MOTOR, -c.q.z) + MOTOR; n = rotY(n, -c.q.z);
        }
        default: {}
    }
    return Moved(p, n);
}
fn onFork(v: vec3f, steer: f32) -> vec3f { return rotX(rotY(rotX(v, FORK.w), steer), -FORK.w); }
fn moved(pos: vec3f, normal: vec3f, joint: u32, c: Car, s: Shape, spin: f32) -> Moved {
    var p = pos; var n = normal; let left = pos.x > 0.0;
    if (joint == ${Joint.Wheel}u || joint == ${Joint.Hub}u) {
        let front = pos.z > 0.0; let bike = s.more.w > 0.5; let hub = vec3f(select(select(-1.0, 1.0, left) * (s.size.y * 0.5 - 0.115), 0.0, bike), s.wheel.z, select(s.wheel.y, s.wheel.x, front));
        p -= hub;
        if (joint == ${Joint.Wheel}u) { p = rotX(p, spin); n = rotX(n, spin); }
        if (!bike) {
            if (front) { p = rotY(p, c.q.z); n = rotY(n, c.q.z); }
            return Moved(p + hub, n);
        }
        p += hub; if (front) { p = onFork(p - FORK.xyz, c.q.z) + FORK.xyz; n = onFork(n, c.q.z); }
    }
    if (joint >= ${Joint.Fork}u) { let m = turned(p, n, joint, c); p = m.p; n = m.n; }
    if (joint == ${Joint.Steering}u) {
        let a = -s.steer.w; let turn = -c.q.z * 5.0;
        p = rotX(rotZ(rotX(p - s.steer.xyz, a), turn), -a) + s.steer.xyz; n = rotX(rotZ(rotX(n, a), turn), -a);
    }
    p = crushed(p, c.e * select(1.0, 0.35, s.more.w > 0.5), s);
    if (joint == ${Joint.FrontDoor}u || joint == ${Joint.RearDoor}u) {
        let k = select(2u, 0u, joint == ${Joint.FrontDoor}u) + select(1u, 0u, left); let open = c.d[k];
        if (open > 0.001) {
            let hinge = vec3f(select(-1.0, 1.0, left) * (s.size.y * 0.5 - 0.05), 0.0, select(s.more.x, min(s.zs.x - 0.14, s.wheel.x - s.wheel.z - s.arch.y - 0.09), joint == ${Joint.FrontDoor}u) - 0.02);
            let a = open * 1.12 * select(1.0, -1.0, left); p = rotY(p - hinge, a) + hinge; n = rotY(n, a);
        }
    }
    let pivot = vec3f(0.0, select(0.45, select(0.0, 1.4, s.more.w > 2.5), s.more.w > 0.5), 0.0);
    return Moved(rotZ(rotX(p - pivot, -c.q.x), c.q.y) + pivot, rotZ(rotX(n, -c.q.x), c.q.y));
}
`;
