/*
 * Rotations for the tools: quaternions as x, y, z, w. Nothing here runs in the game.
 */
export type V3 = [number, number, number];
export type Quat = [number, number, number, number];

export const RADIANS = Math.PI / 180;
export const IDENTITY: Quat = [0, 0, 0, 1];

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: V3): V3 => scale(a, 1 / (length(a) || 1));
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function multiply(a: Quat, b: Quat): Quat {
    return [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
    ];
}
export const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export function normalize(q: Quat): Quat {
    const l = 1 / (Math.hypot(...q) || 1);
    return [q[0] * l, q[1] * l, q[2] * l, q[3] * l];
}
export function rotate(q: Quat, v: V3): V3 {
    const u: V3 = [q[0], q[1], q[2]], t = scale(cross(u, v), 2);
    return add(add(v, scale(t, q[3])), cross(u, t));
}
/* Around an axis, in radians */
export function around(axis: V3, angle: number): Quat {
    const a = unit(axis), s = Math.sin(angle / 2);
    return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
}
export const rx = (degrees: number): Quat => around([1, 0, 0], degrees * RADIANS);
export const ry = (degrees: number): Quat => around([0, 1, 0], degrees * RADIANS);
export const rz = (degrees: number): Quat => around([0, 0, 1], degrees * RADIANS);
export const chain = (...list: Quat[]): Quat => list.reduce(multiply);

/* The shortest turn from a direction to another */
export function between(from: V3, to: V3): Quat {
    const a = unit(from), b = unit(to), d = dot(a, b);
    if (d < -0.99999) return around(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]), Math.PI);
    const c = cross(a, b);
    return normalize([c[0], c[1], c[2], 1 + d]);
}
export function slerp(a: Quat, b: Quat, t: number): Quat {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const s = d < 0 ? -1 : 1;
    d *= s;
    if (d > 0.9995) return normalize([a[0] + (b[0] * s - a[0]) * t, a[1] + (b[1] * s - a[1]) * t, a[2] + (b[2] * s - a[2]) * t, a[3] + (b[3] * s - a[3]) * t]);
    const o = Math.acos(d), p = Math.sin((1 - t) * o) / Math.sin(o), q = Math.sin(t * o) / Math.sin(o) * s;
    return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q, a[3] * p + b[3] * q];
}
/* The axis times the angle, and back */
export function log(q: Quat): V3 {
    const p: Quat = q[3] < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q, l = Math.hypot(p[0], p[1], p[2]);
    return l < 1e-8 ? [0, 0, 0] : scale([p[0], p[1], p[2]], 2 * Math.atan2(l, p[3]) / l);
}
/* The heading of who is turned so: the angle around y of its z axis */
export function headingOf(q: Quat): number {
    const f = rotate(q, [0, 0, 1]);
    return Math.atan2(f[0], f[2]);
}
export const heading = (angle: number): Quat => around([0, 1, 0], angle);
