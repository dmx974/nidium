/*
 * The acts that were captured: jumps, landings, strikes, a kick, how one gets up, swims, sits, waits and phones. They
 * take the place of the ones told by hand (repertory.ts), which stay for what no capture has (a door, a wheel, a wall).
 */
import { ClipFlag, More } from "../../src/animation/library.ts";
import { ACT_SECONDS } from "../../src/animation/acts.ts";
import { Joint, T_POSE } from "../../src/animation/skeleton.ts";
import { Act, Stance } from "../../src/gpu/person-record.ts";
import { readCmu } from "./captures.ts";
import type { LibraryMaker } from "./library.ts";
import { heading, headingOf, inverse, multiply, rotate } from "./quat.ts";
import type { V3 } from "./quat.ts";
import { readStyle } from "./styles.ts";
import { FPS, blend, closeLoop, cut, mirror, place } from "./take.ts";
import type { Pose, Take } from "./take.ts";

const { Loop, Upper, Arm, Free, Timed } = ClipFlag;
/* How high the ball of a foot is when it stands */
const SOLE = T_POSE[Joint.ToeL][1];

/* Where the root is in a take: on the ground under the hips at its start, at its end, or all along */
type Root = "start" | "end" | "always";

/* Where who lies on its front goes: where its head is */
function headFirst(pose: Pose): number {
    const { positions: p } = place(pose);
    return Math.atan2(p[Joint.Head][0] - p[Joint.Hips][0], p[Joint.Head][2] - p[Joint.Hips][2]);
}
/* A part of a capture that lasts |seconds|, around its root and in front of it */
function part(take: Take, from: number, to: number, seconds: number, root: Root = "start", lies = false): Take {
    const made = cut(take, from, to, take.name, (to - from) / seconds), { poses } = made, n = poses.length - 1, at = root == "end" ? n : 0, { hips, joints } = poses[at];
    const back = inverse(heading(lies ? headFirst(poses[at]) : headingOf(joints[Joint.Hips]))), last = poses[n].hips;
    return { name: take.name, poses: poses.map((pose, i) => {
        const u = root == "always" ? i / n : 0, from: V3 = [pose.hips[0] - hips[0] - (last[0] - hips[0]) * u, 0, pose.hips[2] - hips[2] - (last[2] - hips[2]) * u], [x, , z] = rotate(back, from);
        return { hips: [x, pose.hips[1], z], joints: pose.joints.map((q, j) => j ? q : multiply(back, q)) };
    }) };
}

const lift = (pose: Pose, up: number): Pose => ({ ...pose, hips: [pose.hips[0], pose.hips[1] + up, pose.hips[2]] });
/* Its lowest foot as if on the ground: how high it is in the air is told by the game */
function grounded(take: Take): Take {
    return { name: take.name, poses: take.poses.map((pose) => { const at = place(pose).positions; return lift(pose, SOLE - Math.min(at[Joint.ToeL][1], at[Joint.ToeR][1])); }) };
}
/* A capture whose ground isn't quite ours: its lowest foot, at the lowest, is on the ground */
function level(take: Take): Take {
    const low = Math.min(...take.poses.map((pose) => { const at = place(pose).positions; return Math.min(at[Joint.ToeL][1], at[Joint.ToeR][1]); }));
    return { name: take.name, poses: take.poses.map((pose) => lift(pose, SOLE - low)) };
}
/* The hips where the game wants them: on a cushion, in the water */
function hipsAt(take: Take, height: number): Take {
    const mean = take.poses.reduce((s, p) => s + p.hips[1], 0) / take.poses.length;
    return { name: take.name, poses: take.poses.map((pose) => lift(pose, height - mean)) };
}
/* The back, the head and the arms of a capture over the legs of another one, which is as long at least */
function over(legs: Take, take: Take): Take {
    return { name: take.name, poses: take.poses.map((pose, i) => ({ hips: legs.poses[i].hips, joints: pose.joints.map((q, j) => j == Joint.Hips || j >= Joint.ThighL ? legs.poses[i].joints[j] : q) })) };
}

/* What goes through these places at these times */
const along = (points: readonly (readonly [number, number])[]) => (t: number): number => {
    const i = Math.max(1, points.findIndex(([at]) => at >= t)), [a, from] = points[i - 1], [b, to] = points[i];
    return from + (to - from) * Math.min(1, (t - a) / (b - a));
};
/* A capture of somebody who gets up from the ground, around where it stands in the end: its clips, and how it lies */
function lying(take: Take): { still: Take; up: (when: (t: number) => number, seconds: number) => Take } {
    const STANDS = 4.8, { hips, joints } = take.poses[Math.round(STANDS * FPS)], back = inverse(heading(headingOf(joints[Joint.Hips])));
    const at = (t: number): Pose => {
        const f = Math.min(take.poses.length - 1.001, Math.max(0, t * FPS)), i = Math.floor(f), pose = blend(take.poses[i], take.poses[i + 1], f - i), [x, , z] = rotate(back, [pose.hips[0] - hips[0], 0, pose.hips[2] - hips[2]]);
        return { hips: [x, pose.hips[1], z], joints: pose.joints.map((q, j) => j ? q : multiply(back, q)) };
    };
    const up = (when: (t: number) => number, seconds: number): Take => { const n = Math.round(seconds * FPS); return { name: take.name, poses: Array.from({ length: n + 1 }, (_, i) => at(when(i / n))) }; };
    /* It breathes: from one end of a moment to the other, and back */
    return { still: up((t) => 0.15 - 0.13 * Math.cos(t * 2 * Math.PI), 4), up };
}

/* For what is told by hand on top of them (repertory.ts): somebody who sits down, and who gets up from a low seat */
export const sits = (cmu: string): readonly [Take, Take] => [level(part(readCmu(cmu, "13_05"), 1.35, 3.1, 1.75, "always")), level(part(readCmu(cmu, "13_05"), 10.3, 11.8, 1.5, "always"))];

export function addCaptured(library: LibraryMaker, cmu: string, styles: string): void {
    const of = (name: string): Take => readCmu(cmu, name), once = (act: Act, take: Take, flags = 0): void => library.act(act, { name: `${Act[act]} ${take.name}`, take, flags: flags | Timed });
    const more = (slot: More, take: Take, flags: number): void => library.more(slot, { name: `${More[slot]} ${take.name}`, take, flags });

    /* The time of a jump is in seconds: what is after the flight is for a longer fall */
    const fall = (take: Take): Take => ({ name: take.name, poses: [...take.poses, ...Array.from({ length: Math.max(0, FPS + 1 - take.poses.length) }, () => take.poses[take.poses.length - 1])] });
    once(Act.Jump, fall(grounded(part(of("16_04"), 1.30, 1.90, 0.70, "always"))), Free);
    more(More.JumpRunning, fall(grounded(part(of("127_21"), 0.56, 1.12, 0.70, "always"))), Free | Timed);
    once(Act.Land, level(part(of("16_04"), 1.90, 2.60, 0.5)));
    more(More.LandRunning, level(part(of("127_26"), 1.12, 1.55, 0.4, "always")), Timed);

    once(Act.PunchLeft, level(part(of("144_11"), 20.95, 21.95, ACT_SECONDS[Act.PunchLeft], "always")));
    once(Act.PunchRight, level(mirror(part(of("144_11"), 20.90, 21.95, ACT_SECONDS[Act.PunchRight], "always"))));
    once(Act.Kick, level(part(of("144_05"), 0.72, 1.82, ACT_SECONDS[Act.Kick], "always")));
    library.act(Act.Block, { name: "Block", take: closeLoop(level(part(of("144_05"), 5.7, 7.3, 1.6, "always"))), flags: Loop });

    /*
     * Somebody who gets up from its back: the same capture is also who lies there, and played backwards, as fast as one
     * falls, who is thrown on the ground. The three have one root, where it stands.
     */
    const { still, up } = lying(level(of("140_09")));
    once(Act.GetUp, up((t) => 0.3 + 4.5 * t, ACT_SECONDS[Act.GetUp]), Free);
    once(Act.Fall, up(along([[0, 4.75], [0.16, 4.45], [0.34, 3.95], [0.50, 3.05], [0.66, 1.95], [0.78, 1.15], [0.92, 0.35], [1, 0.1]]), ACT_SECONDS[Act.Fall]), Free);
    library.stance(Stance.Down, { name: "Down", take: still, flags: Loop | Free });

    library.stance(Stance.Swim, { name: "Swim", take: hipsAt(closeLoop(part(of("125_01"), 21.30, 22.88, 1.5, "always", true), 0.25), -0.22), flags: Loop | Free });
    const seat = (name: string, from: number, to: number): Take => hipsAt(closeLoop(part(of(name), from, to, to - from, "always"), 0.6), 0.10);
    library.stance(Stance.Sit, { name: "Sit", take: seat("13_04", 4.7, 7.5), flags: Loop | Free });
    more(More.SitThinking, seat("13_05", 6.2, 9.4), Loop | Free);
    more(More.SitUpright, seat("13_05", 17.6, 21), Loop | Free);

    const wait = (take: Take, from: number, to: number): Take => closeLoop(level(part(take, from, to, to - from, "always")), 0.8);
    const stands = wait(readStyle(styles, "Neutral", "ID"), 1, 8);
    /* Its legs are the ones of somebody on a stool */
    more(More.HandsOnHips, closeLoop(over(stands, part(of("13_01"), 5.3, 7.0, 5, "always")), 0.8), Loop);
    more(More.Shifting, wait(readStyle(styles, "Drunk", "ID"), 3.8, 8.2), Loop);
    more(More.Proud, wait(readStyle(styles, "Proud", "ID"), 0.2, 6.6), Loop);
    library.act(Act.Phone, { name: "Phone", take: mirror(wait(readStyle(styles, "OnPhoneLeft", "ID"), 1, 9)), flags: Loop | Arm });
    more(More.Laughing, wait(of("13_14"), 3.4, 9.4), Loop | Upper);
}
