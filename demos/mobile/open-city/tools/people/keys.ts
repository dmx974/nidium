/*
 * A clip told by some poses: where the hips, the hands and the feet are at some times. What is between goes through
 * them without stopping, and the limbs reach.
 */
import { JOINTS, Joint } from "../../src/animation/skeleton.ts";
import { reach } from "./ik.ts";
import { RADIANS, add, chain, heading, multiply, rotate, rx, ry, rz, slerp } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";
import { FPS, place } from "./take.ts";
import type { Pose, Take } from "./take.ts";

/* Meters and degrees, from the root on the ground; x to the left. What a pose doesn't say is as in the one before */
export interface Key {
    /* Of 0 to 1 */
    t: number;
    /* Where the hips are: aside, up, ahead; how they are turned: yaw, forward, to the left */
    hips?: V3; turn?: V3;
    /* The back, all of it: forward, twist to the left, to the left side; the head: yaw, down, aside */
    back?: V3; head?: V3;
    /* The hands, from the chest and turned as it is (or from the root when |loose|); the palm: degrees around the forearm, and the bend of the wrist */
    left?: V3; right?: V3; palmL?: readonly [number, number]; palmR?: readonly [number, number];
    /* Where the elbows go */
    elbowL?: V3; elbowR?: V3;
    /* The ankles, and how the feet are turned: down, yaw */
    footL?: V3; footR?: V3; soleL?: readonly [number, number]; soleR?: readonly [number, number];
    kneeL?: V3; kneeR?: V3;
    /* The shoulders: up */
    shrug?: number;
}
type Full = Required<Omit<Key, "t">>;

const STAND: Full = {
    hips: [0, 0.915, 0], turn: [0, 2, 0], back: [0, 0, 0], head: [0, 0, 0],
    left: [0.245, -0.355, 0.06], right: [-0.245, -0.355, 0.06], palmL: [0, 0], palmR: [0, 0], elbowL: [0.35, -0.2, -1], elbowR: [-0.35, -0.2, -1],
    footL: [0.10, 0.082, -0.03], footR: [-0.10, 0.082, -0.03], soleL: [0, 8], soleR: [0, -8], kneeL: [0.12, 0, 1], kneeR: [-0.12, 0, 1], shrug: 0
};
const TRUNK = [Joint.Hips, Joint.Spine, Joint.Spine1, Joint.Chest, Joint.Neck, Joint.Head] as const;
const NAMES = Object.keys(STAND) as (keyof Full)[];

export interface KeyOptions {
    seconds: number;
    loop?: boolean;
    /* The hands are told from the root: they hold something that doesn't move with the body */
    loose?: boolean;
    /* The back, the head and how the hips are turned come from a capture as long as this, as much as |much| says (0 to 1) */
    body?: { take: Take; much: (t: number) => number };
    /* How high the hips are, whatever the poses say */
    height?: (t: number) => number;
    /* Something added to each pose: what never stops in a loop. 0 to 1 */
    alive?: (t: number) => Partial<Full>;
}

const numbers = (v: number | readonly number[]): readonly number[] => typeof v == "number" ? [v] : v;

/* A curve through values at times: no faster than its neighbours ask, so it never goes past them */
function curve(times: readonly number[], values: readonly number[], t: number, loop: boolean): number {
    const n = times.length;
    if (n == 1 || t <= times[0] && !loop) return values[0];
    if (t >= times[n - 1]) return values[n - 1];
    let k = 0;
    while (times[k + 1] <= t) k++;
    const slope = (i: number): number => {
        const before = i > 0 ? i - 1 : loop ? n - 2 : -1, after = i < n - 1 ? i + 1 : loop ? 1 : -1;
        if (before < 0 || after < 0) return 0;
        const d0 = i > 0 ? times[i] - times[i - 1] : times[n - 1] - times[n - 2], d1 = i < n - 1 ? times[i + 1] - times[i] : times[1] - times[0];
        const a = (values[i] - values[before]) / d0, b = (values[after] - values[i]) / d1;
        return a * b <= 0 ? 0 : 3 * (d0 + d1) / ((2 * d1 + d0) / a + (d1 + 2 * d0) / b);
    };
    const d = times[k + 1] - times[k], u = (t - times[k]) / d, m0 = slope(k) * d, m1 = slope(k + 1) * d, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * values[k] + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * values[k + 1] + (u3 - u2) * m1;
}

export function keyed(name: string, keys: readonly Key[], options: KeyOptions): Take {
    const { seconds, loop = false } = options, full: Full[] = [];
    let last = STAND;
    for (const key of keys) full.push(last = { ...last, ...key });
    if (loop) full[full.length - 1] = full[0];
    const times = keys.map((k) => k.t), n = Math.max(2, Math.round(seconds * FPS) + (loop ? 1 : 0)), poses: Pose[] = [];
    for (let i = 0; i < n; i++) {
        const t = i / (n - 1), more = options.alive?.(t) as Record<string, number | readonly number[]> | undefined, at: Record<string, number | number[]> = {};
        for (const k of NAMES) {
            const size = numbers(STAND[k]).length, v = Array.from({ length: size }, (_, c) => curve(times, full.map((f) => numbers(f[k])[c]), t, loop) + (more && k in more ? numbers(more[k])[c] : 0));
            at[k] = size == 1 ? v[0] : v;
        }
        if (options.height) at.hips = [(at.hips as number[])[0], options.height(t), (at.hips as number[])[2]];
        const body = options.body;
        poses.push(solve(at as unknown as Full, !!options.loose, body?.take.poses[Math.min(i, body.take.poses.length - 1)], body?.much(t)));
    }
    return { name, poses };
}

function solve(k: Full, loose: boolean, body?: Pose, much = 0): Pose {
    const joints: Quat[] = Array.from({ length: JOINTS }, (): Quat => [0, 0, 0, 1]), [bend, twist, side] = k.back, [yaw, down, aside] = k.head;
    joints[Joint.Hips] = chain(ry(k.turn[0]), rx(k.turn[1]), rz(-k.turn[2]));
    [[Joint.Spine, 0.36, -3], [Joint.Spine1, 0.36, 0], [Joint.Chest, 0.28, 2]].forEach(([j, w, rest]) => { joints[j] = chain(ry(twist * w), rz(-side * w), rx(bend * w + rest)); });
    joints[Joint.Neck] = chain(ry(yaw * 0.45), rx(down * 0.45 + 4), rz(-aside * 0.5));
    joints[Joint.Head] = chain(ry(yaw * 0.55), rx(down * 0.55 - 5), rz(-aside * 0.5));
    joints[Joint.ClavicleL] = rz(-3 + k.shrug); joints[Joint.ClavicleR] = rz(3 - k.shrug);
    if (body && much > 0) for (const j of TRUNK) joints[j] = slerp(joints[j], body.joints[j], much);
    const pose: Pose = { hips: k.hips, joints }, at = place(pose), chest = at.positions[Joint.Chest], q = at.rotations[Joint.Chest];
    const arm = (a: number, hand: V3, pole: V3, [roll, wrist]: readonly [number, number], sign: 1 | -1): void => {
        /* A hand that goes far pulls its shoulder */
        const goal = loose ? hand : add(chest, rotate(q, hand));
        joints[a - 1] = multiply(joints[a - 1], chain(ry(-sign * Math.max(0, (loose ? hand[2] - chest[2] : hand[2]) - 0.25) * 60), rz(sign * Math.max(0, (loose ? hand[1] - chest[1] : hand[1]) - 0.2) * 45)));
        reach(pose, a, a + 1, a + 2, goal, loose ? pole : rotate(q, pole));
        joints[a + 2] = chain(rx(-roll), rz(sign * wrist));
        /* Half of what the hand turns is in the forearm already */
        joints[a + 1] = multiply(joints[a + 1], rx(-roll * 0.35)); joints[a + 2] = multiply(rx(roll * 0.35), joints[a + 2]);
    };
    arm(Joint.ArmL, k.left, k.elbowL, k.palmL, 1);
    arm(Joint.ArmR, k.right, k.elbowR, k.palmR, -1);
    const leg = (a: number, foot: V3, knee: V3, [pitch, turn]: readonly [number, number]): void => {
        reach(pose, a, a + 1, a + 2, foot, knee, multiply(heading(turn * RADIANS), rx(pitch)));
        joints[a + 3] = rx(-Math.max(0, pitch) * 0.6);
    };
    leg(Joint.ThighL, k.footL, k.kneeL, k.soleL);
    leg(Joint.ThighR, k.footR, k.kneeR, k.soleR);
    return pose;
}
