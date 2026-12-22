/*
 * What the game asks about the acts: how long they last, and where a hand is. The picture is made by the GPU, which
 * nobody waits for: a hand is told from the pose the act is made to have.
 */
import type { Point3 } from "../gpu/scene.ts";
import { Act, P, Stance } from "../gpu/person-record.ts";

/* Seconds; the loops give the length of one turn */
export const ACT_SECONDS: Readonly<Record<Act, number>> = {
    [Act.None]: 1, [Act.Fall]: 1.1, [Act.SitDown]: 1.3, [Act.HandsUp]: 0.6, [Act.Jump]: 0.55, [Act.Land]: 0.45, [Act.Climb]: 1.35,
    [Act.GetIn]: 1.9, [Act.GetOut]: 1.6, [Act.Mount]: 1.1, [Act.Dismount]: 1.0, [Act.PullOut]: 1.8, [Act.PulledOut]: 1.8,
    [Act.PunchLeft]: 0.55, [Act.PunchRight]: 0.65, [Act.Kick]: 0.9, [Act.Block]: 0.4, [Act.Flinch]: 0.6, [Act.GetUp]: 1.9,
    [Act.Aim]: 0.25, [Act.Fire]: 0.22, [Act.Reload]: 1.7,
    [Act.Phone]: 6, [Act.Talk]: 7, [Act.Film]: 5, [Act.Cower]: 2.4, [Act.Wave]: 1.8, [Act.Point]: 1.4, [Act.Smoke]: 6, [Act.Lean]: 6,
    [Act.Dance]: 8, [Act.PickUp]: 1.3, [Act.Type]: 3, [Act.CrossArms]: 6
};

/* Where a hand is in the world: what a flash, a bag that falls or a door needs. right: the one that holds */
export function handPosition(record: Float32Array, at: number, right: boolean, out: Point3): Point3 {
    const act = record[at + P.Act], stance = record[at + P.Stance], side = right ? -1 : 1;
    let left = 0.24 * side, up = 0.86, ahead = 0.06, yaw = record[at + P.Yaw];
    if (act >= Act.Aim && act <= Act.Reload) {
        const pitch = record[at + P.AimPitch], reach = 0.75;
        yaw += record[at + P.AimYaw];
        left = right ? -0.10 : -0.04;
        up = 1.44 + Math.sin(pitch) * reach;
        ahead = Math.cos(pitch) * reach;
    } else if (act == Act.Phone) { up = 1.52; ahead = 0.10; left = 0.10 * side; }
    if (stance == Stance.Crouch || stance == Stance.Cover) up -= 0.45;
    else if (stance == Stance.SeatCar || stance == Stance.SeatBike) up -= 0.85;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    out.x = record[at + P.X] + c * left + s * ahead;
    out.y = record[at + P.Y] + record[at + P.Air] + up;
    out.z = record[at + P.Z] - s * left + c * ahead;
    return out;
}
