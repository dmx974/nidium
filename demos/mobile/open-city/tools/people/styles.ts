/*
 * The captures of the 100STYLE dataset (Ian Mason, Sebastian Starke and Taku Komura, CC BY 4.0) as takes: walks, runs,
 * steps aside and back, and what is between them. The tables of the dataset say which frames are good.
 */
import { readFileSync } from "node:fs";
import { Joint } from "../../src/animation/skeleton.ts";
import { parseBvh, readTake } from "./bvh.ts";
import { multiply, rx } from "./quat.ts";
import { FPS } from "./take.ts";
import type { Take } from "./take.ts";

const JOINTS: Readonly<Record<number, string>> = {
    [Joint.Hips]: "Hips", [Joint.Spine]: "Chest", [Joint.Spine1]: "Chest2", [Joint.Chest]: "Chest4", [Joint.Neck]: "Neck", [Joint.Head]: "Head",
    [Joint.ClavicleL]: "LeftCollar", [Joint.ArmL]: "LeftShoulder", [Joint.ForearmL]: "LeftElbow", [Joint.HandL]: "LeftWrist",
    [Joint.ClavicleR]: "RightCollar", [Joint.ArmR]: "RightShoulder", [Joint.ForearmR]: "RightElbow", [Joint.HandR]: "RightWrist",
    [Joint.ThighL]: "LeftHip", [Joint.CalfL]: "LeftKnee", [Joint.FootL]: "LeftAnkle", [Joint.ToeL]: "LeftToe",
    [Joint.ThighR]: "RightHip", [Joint.CalfR]: "RightKnee", [Joint.FootR]: "RightAnkle", [Joint.ToeR]: "RightToe"
};

const NECK = -19;

/* FW: walks ahead; FR: runs; BW, BR: back; SW, SR: aside; ID: stands; TR1..3: from one to the other */
export type Kind = "FW" | "FR" | "BW" | "BR" | "SW" | "SR" | "ID" | "TR1" | "TR2" | "TR3";

export function readStyle(folder: string, style: string, kind: Kind, seconds = Infinity): Take {
    const [names, ...rows] = readFileSync(`${folder}/100STYLE/Frame_Cuts.csv`, "utf8").trim().split(/\r?\n/).map((line: string) => line.split(",")), row = rows.find((r: string[]) => r[0] == style);
    const from = row && +row[names.indexOf(`${kind}_START`)], to = row && +row[names.indexOf(`${kind}_STOP`)];
    if (!from || !to) throw new Error(`The dataset has no ${kind} of ${style}`);
    const bvh = parseBvh(readFileSync(`${folder}/${style}/${style}_${kind}.bvh`, "utf8")), t = bvh.frameTime;
    const take = readTake(`${style} ${kind}`, bvh, { joints: JOINTS, from: from * t, to: Math.min(to * t, from * t + seconds + 2 / FPS) });
    /* The neck of its skeleton isn't bent in the pose its rotations are told from: everybody would look at their feet */
    for (const pose of take.poses) pose.joints[Joint.Neck] = multiply(rx(NECK), pose.joints[Joint.Neck]);
    return take;
}
