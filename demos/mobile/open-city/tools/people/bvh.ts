/*
 * Reads a BVH file (the text format motion capture is given in) and puts it on the joints of the clips.
 */
import { JOINTS, Joint, T_POSE } from "../../src/animation/skeleton.ts";
import { RADIANS, add, around, between, inverse, length, multiply, normalize, rotate, scale, sub } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";
import { FPS, blend, local } from "./take.ts";
import type { Pose, Take } from "./take.ts";

export interface Bvh {
    names: string[];
    parents: number[];
    offsets: V3[];
    /* Of each joint: the channel of the file, and what it turns or moves */
    channels: { at: number; kind: string }[][];
    frameTime: number;
    frames: number;
    width: number;
    values: Float64Array;
}

export function parseBvh(text: string): Bvh {
    const words = text.split(/\s+/), names: string[] = [], parents: number[] = [], offsets: V3[] = [], channels: Bvh["channels"] = [], stack: number[] = [];
    if (!words.includes("MOTION")) throw new Error("This isn't a BVH file");
    let i = 0, width = 0, current = -1, skipped = 0;
    for (; words[i] != "MOTION"; i++) {
        const w = words[i];
        if (w == "ROOT" || w == "JOINT") {
            /* A name can have spaces: up to the brace */
            const name: string[] = [];
            while (words[i + 1] != "{") name.push(words[++i]);
            parents.push(stack.length ? stack[stack.length - 1] : -1);
            current = names.push(name.join(" ")) - 1;
            offsets.push([0, 0, 0]); channels.push([]);
        } else if (w == "End") { skipped = 1; while (words[i + 1] != "{") i++; }
        else if (w == "{") { if (skipped == 1) skipped = 2; else stack.push(current); }
        else if (w == "}") { if (skipped == 2) skipped = 0; else stack.pop(); }
        else if (w == "OFFSET" && !skipped) offsets[current] = [+words[i + 1], +words[i + 2], +words[i + 3]];
        else if (w == "CHANNELS") for (let k = 0, n = +words[i + 1]; k < n; k++) channels[current].push({ at: width++, kind: words[i + 2 + k] });
    }
    while (words[i] != "Frames:") i++;
    const frames = +words[++i];
    while (words[i] != "Time:") i++;
    const frameTime = +words[++i], values = new Float64Array(frames * width);
    for (let k = 0; k < values.length; k++) values[k] = +words[i + 1 + k];
    return { names, parents, offsets, channels, frameTime, frames, width, values };
}

/* The names other skeletons give to our joints, tried in this order (without prefix, in lower case) */
const NAMES: Readonly<Record<number, readonly string[]>> = {
    [Joint.Hips]: ["hips", "pelvis", "root"], [Joint.Spine]: ["spine", "chest", "lowerback", "spine_01", "torso"], [Joint.Spine1]: ["spine1", "chest2", "spine_02", "spine2"],
    [Joint.Chest]: ["spine3", "chest4", "chest3", "spine2", "spine_03", "spine1", "upperchest", "chest"], [Joint.Neck]: ["neck", "neck1", "neck_01"], [Joint.Head]: ["head"],
    [Joint.ClavicleL]: ["leftshoulder", "leftcollar", "lshoulder", "clavicle_l"], [Joint.ArmL]: ["leftarm", "leftuparm", "leftupperarm", "leftshoulder", "upperarm_l"],
    [Joint.ForearmL]: ["leftforearm", "leftlowarm", "leftlowerarm", "leftelbow", "lowerarm_l"], [Joint.HandL]: ["lefthand", "leftwrist", "hand_l"],
    [Joint.ThighL]: ["leftupleg", "leftupperleg", "lefthip", "thigh_l"], [Joint.CalfL]: ["leftleg", "leftlowleg", "leftlowerleg", "leftknee", "calf_l"],
    [Joint.FootL]: ["leftfoot", "leftankle", "foot_l"], [Joint.ToeL]: ["lefttoebase", "lefttoe", "ball_l"]
};
const RIGHT: Readonly<Record<number, number>> = {
    [Joint.ClavicleR]: Joint.ClavicleL, [Joint.ArmR]: Joint.ArmL, [Joint.ForearmR]: Joint.ForearmL, [Joint.HandR]: Joint.HandL,
    [Joint.ThighR]: Joint.ThighL, [Joint.CalfR]: Joint.CalfL, [Joint.FootR]: Joint.FootL, [Joint.ToeR]: Joint.ToeL
};

/* The joint of a file for each of ours, -1 when it has none. |given| wins over the usual names */
export function mapJoints(names: readonly string[], given: Readonly<Record<number, string>> = {}): number[] {
    const plain = names.map((n) => n.replace(/^.*[:|]/, "").toLowerCase()), map: number[] = [], used = new Set<number>();
    for (let j = 0; j < JOINTS; j++) {
        const side = RIGHT[j] !== undefined, list = given[j] ? [given[j].toLowerCase()] : NAMES[side ? RIGHT[j] : j].map((n) => side ? n.replace("left", "right").replace(/_l$/, "_r").replace(/^lsh/, "rsh") : n);
        const found = list.map((n) => plain.indexOf(n)).find((k) => k >= 0 && !used.has(k));
        map.push(found ?? -1);
        if (found !== undefined) used.add(found);
    }
    return map;
}

/* Where each joint of the file is, and how it's turned, at a frame (-1: as the file is written, without a rotation) */
function solve(bvh: Bvh, frame: number): { positions: V3[]; rotations: Quat[] } {
    const positions: V3[] = [], rotations: Quat[] = [];
    bvh.names.forEach((_, j) => {
        let move: V3 = [...bvh.offsets[j]], turn: Quat = [0, 0, 0, 1];
        const p = bvh.parents[j];
        if (frame >= 0) for (const { at, kind } of bvh.channels[j]) {
            const v = bvh.values[frame * bvh.width + at], axis = "XYZ".indexOf(kind[0]);
            if (kind.endsWith("position")) { if (p < 0) move[axis] = v; }
            else turn = multiply(turn, around([+(axis == 0), +(axis == 1), +(axis == 2)] as V3, v * RADIANS));
        }
        rotations.push(p < 0 ? turn : multiply(rotations[p], turn));
        positions.push(p < 0 ? move : add(positions[p], rotate(rotations[p], move)));
    });
    return { positions, rotations };
}

export interface ReadOptions {
    /* The frame where who was captured stands in the T pose; -1: the file without its rotations is in one */
    reference?: number;
    joints?: Readonly<Record<number, string>>;
    /* Seconds of the file */
    from?: number; to?: number;
}

/*
 * Every rotation is told from the T pose. A bone that isn't as ours in the pose of reference (an arm that hangs a
 * little, a foot that turns out) is brought to it first, so that the reference gives our T pose exactly.
 */
export function readTake(name: string, bvh: Bvh, options: ReadOptions = {}): Take {
    const map = mapJoints(bvh.names, options.joints), ref = solve(bvh, options.reference ?? -1), to = (j: number): V3 => [...T_POSE[j]] as V3;
    const missing = [Joint.Hips, Joint.Head, Joint.ArmL, Joint.HandR, Joint.CalfL, Joint.FootR].filter((j) => map[j] < 0);
    if (missing.length) throw new Error(`${name}: no joint for ${missing.map((j) => Joint[j]).join(", ")} in ${bvh.names.join(" ")}`);
    /* The end of the bone of each joint, for its direction */
    const next: Partial<Record<Joint, Joint>> = {
        [Joint.ArmL]: Joint.ForearmL, [Joint.ForearmL]: Joint.HandL, [Joint.ArmR]: Joint.ForearmR, [Joint.ForearmR]: Joint.HandR,
        [Joint.ThighL]: Joint.CalfL, [Joint.CalfL]: Joint.FootL, [Joint.ThighR]: Joint.CalfR, [Joint.CalfR]: Joint.FootR,
        [Joint.FootL]: Joint.ToeL, [Joint.FootR]: Joint.ToeR
    };
    const fix: Quat[] = [];
    for (let j = 0; j < JOINTS; j++) {
        const n = next[j as Joint], a = map[j], b = n === undefined ? -1 : map[n];
        fix.push(a < 0 || b < 0 ? [0, 0, 0, 1] : between(sub(to(n!), to(j)), sub(ref.positions[b], ref.positions[a])));
    }
    fix[Joint.HandL] = fix[Joint.ForearmL]; fix[Joint.HandR] = fix[Joint.ForearmR];
    fix[Joint.ToeL] = fix[Joint.FootL]; fix[Joint.ToeR] = fix[Joint.FootR];

    const leg = (p: readonly V3[], hip: number, knee: number, foot: number): number => length(sub(p[hip], p[knee])) + length(sub(p[knee], p[foot]));
    const size = leg(T_POSE as unknown as V3[], Joint.ThighL, Joint.CalfL, Joint.FootL) / leg(ref.positions, map[Joint.ThighL], map[Joint.CalfL], map[Joint.FootL]);
    const start = Math.round((options.from ?? 0) / bvh.frameTime), end = Math.min(bvh.frames, options.to === undefined ? bvh.frames : Math.round(options.to / bvh.frameTime));
    const all: Pose[] = [];
    const poseAt = (frame: number): Pose => {
        const at = solve(bvh, frame), world: Quat[] = [];
        for (let j = 0; j < JOINTS; j++) {
            const k = map[j];
            /* A joint the file doesn't have goes with the one before it */
            world.push(k < 0 ? world[Math.max(0, j - 1)] : normalize(multiply(multiply(at.rotations[k], inverse(ref.rotations[k])), fix[j])));
        }
        return { hips: scale(at.positions[map[Joint.Hips]], size), joints: local(world) };
    };
    const step = 1 / FPS / bvh.frameTime;
    for (let f = start; f < end - 1; f += step) {
        const i = Math.floor(f);
        all.push(f - i < 1e-3 ? poseAt(i) : blend(poseAt(i), poseAt(i + 1), f - i));
    }
    return { name, poses: all };
}

/* So that a tool can say what a file has */
export const describe = (bvh: Bvh): string => `${bvh.names.length} joints, ${bvh.frames} frames of ${(bvh.frameTime * 1000).toFixed(1)} ms: ${bvh.names.join(" ")}`;
