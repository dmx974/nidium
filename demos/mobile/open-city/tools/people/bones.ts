/*
 * The bones of a body from the places of its joints: what is between two of them, and what follows.
 */
import { BONES, Bone, JOINTS, JOINT_BONE, Joint, T_POSE } from "../../src/animation/skeleton.ts";
import { add, lerp } from "./quat.ts";
import type { V3 } from "./quat.ts";

/* A hand in the T pose, palm down, from the wrist: three bones for each finger from the thumb, for the left one */
export const FINGERS: readonly V3[] = [
    [0.022, -0.008, 0.024], [0.055, -0.014, 0.050], [0.084, -0.017, 0.066], [0.092, 0.002, 0.026], [0.134, 0, 0.030], [0.158, -0.002, 0.032], [0.096, 0.004, 0.004], [0.142, 0.003, 0.005], [0.169, 0.001, 0.006],
    [0.090, 0.002, -0.016], [0.132, 0.001, -0.019], [0.157, -0.001, -0.021], [0.082, -0.003, -0.034], [0.114, -0.005, -0.040], [0.133, -0.007, -0.043]
];

export interface Extra { jaw?: V3; eyes?: V3; fingers?: readonly V3[]; hand?: number }

export function bonesOf(joints: readonly V3[] = T_POSE as unknown as V3[], extra: Extra = {}): V3[] {
    const at: V3[] = Array.from({ length: BONES }, (): V3 => [0, 0, 0]), head = joints[Joint.Head], size = extra.hand ?? 1;
    for (let j = 0; j < JOINTS; j++) at[JOINT_BONE[j]] = [...joints[j]] as V3;
    at[Bone.Jaw] = extra.jaw || add(head, [0, 0.03, 0.012]);
    const eye = extra.eyes || add(head, [0.031, 0.098, 0.075]);
    at[Bone.EyeL] = eye; at[Bone.EyeR] = [-eye[0], eye[1], eye[2]];
    for (const [side, clavicle, thigh] of [[1, Bone.ClavicleL, Bone.ThighL], [-1, Bone.ClavicleR, Bone.ThighR]] as const) {
        const arm = clavicle + 1, fore = clavicle + 3, hand = clavicle + 5;
        at[clavicle + 2] = lerp(at[arm], at[fore], 0.5); at[clavicle + 4] = lerp(at[fore], at[hand], 0.5);
        for (let f = 0; f < 15; f++) { const [x, y, z] = (extra.fingers || FINGERS)[f]; at[clavicle + 6 + f] = add(at[hand], [side * x * size, y * size, z * size]); }
        at[thigh + 1] = lerp(at[thigh], at[thigh + 2], 0.5);
    }
    at[Bone.Back] = add(head, [0, 0.06, -0.09]);
    at[Bone.Front] = add(at[Bone.Chest], [0, 0.04, 0.09]);
    at[Bone.Hem] = add(at[Bone.Hips], [0, 0.06, 0]);
    return at;
}
