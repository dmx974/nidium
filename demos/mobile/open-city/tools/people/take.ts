/*
 * A take: some seconds of somebody who moves, on the 22 joints of the clips, whatever it comes from (a capture, or
 * the walk made up by gait.ts). 30 poses a second; the hips in meters, the rotations from the parent.
 */
import { JOINTS, Joint, JOINT_MIRROR, JOINT_PARENT, T_POSE } from "../../src/animation/skeleton.ts";
import { add, inverse, multiply, rotate, slerp, sub } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";

export const FPS = 30;
/* How high the ball of a foot is when it stands */
export const SOLE = T_POSE[Joint.ToeL][1];

export interface Pose { hips: V3; joints: Quat[] }
export interface Take { name: string; poses: Pose[] }

const OFFSET: readonly V3[] = T_POSE.map((p, j) => JOINT_PARENT[j] < 0 ? [...p] as V3 : sub([...p] as V3, [...T_POSE[JOINT_PARENT[j]]] as V3));

export interface Placed { positions: V3[]; rotations: Quat[] }

/* Where each joint is, and how it's turned, in the world of the take */
export function place(pose: Pose): Placed {
    const positions: V3[] = [], rotations: Quat[] = [];
    for (let j = 0; j < JOINTS; j++) {
        const p = JOINT_PARENT[j];
        if (p < 0) { positions.push(pose.hips); rotations.push(pose.joints[j]); continue; }
        rotations.push(multiply(rotations[p], pose.joints[j]));
        positions.push(add(positions[p], rotate(rotations[p], OFFSET[j])));
    }
    return { positions, rotations };
}

/* From rotations in the world to rotations from the parent */
export function local(rotations: readonly Quat[]): Quat[] {
    return rotations.map((q, j) => JOINT_PARENT[j] < 0 ? q : multiply(inverse(rotations[JOINT_PARENT[j]]), q));
}

export function blend(a: Pose, b: Pose, t: number): Pose {
    return {
        hips: [a.hips[0] + (b.hips[0] - a.hips[0]) * t, a.hips[1] + (b.hips[1] - a.hips[1]) * t, a.hips[2] + (b.hips[2] - a.hips[2]) * t],
        joints: a.joints.map((q, j) => slerp(q, b.joints[j], t))
    };
}

/* Left and right exchanged */
export function mirror(take: Take): Take {
    const flip = (q: Quat): Quat => [q[0], -q[1], -q[2], q[3]];
    return {
        name: take.name + " (mirror)",
        poses: take.poses.map((pose) => ({ hips: [-pose.hips[0], pose.hips[1], pose.hips[2]], joints: JOINT_MIRROR.map((j) => flip(pose.joints[j])) }))
    };
}

/* Some seconds of it, at another speed if asked */
export function cut(take: Take, from: number, to: number, name = take.name, speed = 1): Take {
    const poses: Pose[] = [];
    for (let t = from; t < to; t += speed / FPS) {
        const f = Math.min(take.poses.length - 1.001, Math.max(0, t * FPS)), i = Math.floor(f);
        poses.push(blend(take.poses[i], take.poses[i + 1], f - i));
    }
    return { name, poses };
}

/* What is made for a loop: its end becomes its start over some frames */
export function closeLoop(take: Take, seconds = 0.3): Take {
    const n = take.poses.length, k = Math.min(Math.round(seconds * FPS), n >> 1), first = take.poses[0], last = take.poses[n - 1];
    const poses = take.poses.map((pose, i) => {
        if (i < n - k) return pose;
        const t = (i - (n - k)) / (k - 1), w = t * t * (3 - 2 * t), here: V3 = [last.hips[0], 0, last.hips[2]];
        const goal: Pose = { hips: add([first.hips[0], first.hips[1], first.hips[2]], [here[0] - first.hips[0], 0, here[2] - first.hips[2]]), joints: first.joints };
        return blend(pose, goal, w);
    });
    return { name: take.name, poses };
}

export const lift = (pose: Pose, up: number): Pose => ({ ...pose, hips: [pose.hips[0], pose.hips[1] + up, pose.hips[2]] });

/*
 * A capture whose ground isn't quite ours (some are 6 cm over it): its lowest foot is on the ground. |part| of its frames
 * can be lower, which is what a toe that was badly seen for a moment is.
 */
export function level(take: Take, part = 0): Take {
    const heights = take.poses.map((pose) => { const at = place(pose).positions; return Math.min(at[Joint.ToeL][1], at[Joint.ToeR][1]); }).sort((a, b) => a - b), low = heights[Math.floor(part * heights.length)];
    return { name: take.name, poses: take.poses.map((pose) => lift(pose, SOLE - low)) };
}
