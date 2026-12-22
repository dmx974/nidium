/*
 * A limb of two bones that reaches a point, for the tools.
 */
import { JOINT_PARENT } from "../../src/animation/skeleton.ts";
import { add, around, between, cross, dot, inverse, length, multiply, rotate, scale, sub, unit } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";
import { place } from "./take.ts";
import type { Pose } from "./take.ts";

/*
 * Turns joint |a| and the one after it, |b|, for the end |c| to get to a point; |pole|: the way the knee or the elbow
 * goes. |turned|: how the end is then turned in the world, else as it was.
 */
export function reach(pose: Pose, a: number, b: number, c: number, point: V3, pole: V3, turned?: Quat): void {
    const at = place(pose), pa = at.positions[a], pb = at.positions[b], pc = at.positions[c], l1 = length(sub(pb, pa)), l2 = length(sub(pc, pb));
    const to = sub(point, pa), d = Math.min(Math.max(length(to), Math.abs(l1 - l2) * 1.02 + 1e-3), (l1 + l2) * 0.9995), n = unit(to);
    const side = unit(sub(pole, scale(n, dot(pole, n)))), k = (l1 * l1 + d * d - l2 * l2) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - k * k));
    const elbow = add(pa, add(scale(n, k), scale(side, h))), end = add(pa, scale(n, d));
    const parent = JOINT_PARENT[a] < 0 ? [0, 0, 0, 1] as Quat : at.rotations[JOINT_PARENT[a]];
    /* The hinge stays across the plane of the limb: the knee doesn't turn on itself */
    const frame = (q: Quat, bone: V3, wanted: V3, hinge: V3, axis: V3): Quat => {
        const first = multiply(between(rotate(q, bone), wanted), q), now = rotate(first, hinge), w = unit(wanted);
        const flat = unit(sub(now, scale(w, dot(now, w)))), goal = unit(sub(axis, scale(w, dot(axis, w))));
        return multiply(around(w, Math.atan2(dot(cross(flat, goal), w), dot(flat, goal))), first);
    };
    const bone1 = rotate(inverse(at.rotations[a]), sub(pb, pa)), bone2 = rotate(inverse(at.rotations[b]), sub(pc, pb));
    const leg = Math.abs(bone1[1]) > Math.abs(bone1[0]), axis = unit(cross(n, side));
    /* In the T pose: a knee turns around x, an elbow around y */
    const hinge: V3 = leg ? [-1, 0, 0] : [0, bone1[0] > 0 ? -1 : 1, 0];
    const ga = frame(at.rotations[a], bone1, sub(elbow, pa), hinge, axis), gb = frame(at.rotations[b], bone2, sub(end, elbow), hinge, axis);
    const gc = turned || at.rotations[c];
    pose.joints[a] = multiply(inverse(parent), ga);
    pose.joints[b] = multiply(inverse(ga), gb);
    pose.joints[c] = multiply(inverse(gb), gc);
}
