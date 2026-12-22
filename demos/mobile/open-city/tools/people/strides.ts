/*
 * A stride of a capture made into a walk that lasts: captures of steady steps are two seconds long, the game needs
 * them for as long as somebody walks.
 */
import { JOINTS } from "../../src/animation/skeleton.ts";
import { heading, headingOf, inverse, length, multiply, normalize, rotate, slerp, sub } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";
import { FPS, cut, place } from "./take.ts";
import type { Pose, Take } from "./take.ts";

const STILL: Quat = [0, 0, 0, 1];
/* Frames looked at on each side of both ends, for the speeds to agree as the poses do */
const AROUND = 2;

export interface Stride { from: number; to: number; apart: number }

/* Two frames a stride apart (left and right) that look the most alike: |apart| is in meters a joint */
export function strideOf(take: Take): Stride {
    const seen = take.poses.map((pose) => {
        const at = place(pose), back = inverse(heading(headingOf(at.rotations[0])));
        return at.positions.map((p) => rotate(back, [p[0] - pose.hips[0], p[1], p[2] - pose.hips[2]]));
    });
    let best: Stride = { from: 0, to: 0, apart: Infinity };
    for (let a = AROUND; a < seen.length; a++) for (let b = a + 16; b < Math.min(seen.length - AROUND, a + 48); b++) {
        let sum = 0;
        for (let k = -AROUND; k <= AROUND; k++) for (let j = 0; j < JOINTS; j++) sum += length(sub(seen[a + k][j], seen[b + k][j]));
        sum /= JOINTS * (2 * AROUND + 1);
        if (sum < best.apart) best = { from: a, to: b, apart: sum };
    }
    if (best.apart > 0.08) throw new Error(`${take.name}: no stride that comes back (${best.apart.toFixed(3)} m)`);
    return best;
}

/* The stride again and again, straight ahead, for |seconds|; |speed|: played that much faster */
export function lasting(take: Take, seconds: number, speed = 1): Take {
    const { from, to } = strideOf(take), n = to - from, a = take.poses[from], b = take.poses[to];
    /* What the end lacks to be the start is shared by the whole stride */
    const lack = a.joints.map((q, j) => normalize(multiply(q, inverse(b.joints[j])))), move = sub(b.hips, a.hips), poses: Pose[] = [];
    for (let i = 0; i < seconds * speed * FPS + 2; i++) {
        const k = i % n, turn = Math.floor(i / n), u = k / n, pose = take.poses[from + k];
        const hips: V3 = [pose.hips[0] + move[0] * turn, pose.hips[1] - move[1] * u, pose.hips[2] + move[2] * turn];
        poses.push({ hips, joints: pose.joints.map((q, j) => normalize(multiply(slerp(STILL, lack[j], u), q))) });
    }
    return cut({ name: take.name, poses }, 0, seconds * speed, `${take.name} x${speed}`, speed);
}

/* Meters a second of a take, over all of it */
export const paceOf = ({ poses }: Take): number => Math.hypot(poses[poses.length - 1].hips[0] - poses[0].hips[0], poses[poses.length - 1].hips[2] - poses[0].hips[2]) / (poses.length - 1) * FPS;
