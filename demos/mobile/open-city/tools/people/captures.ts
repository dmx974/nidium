/*
 * The steps of the game, from captures of people who walk, run, start, stop and turn: the CMU Graphics Lab Motion
 * Capture Database (mocap.cs.cmu.edu) and the 100STYLE dataset (see styles.ts). What the captures are too slow for is
 * the closest one played faster.
 */
import { readFileSync } from "node:fs";
import { parseBvh, readTake } from "./bvh.ts";
import { lasting, paceOf, strideOf } from "./strides.ts";
import { readStyle } from "./styles.ts";
import { FPS, level, mirror } from "./take.ts";
import type { Take } from "./take.ts";

/* The first frame of each file is the T pose its rotations are told from, the next ones are what was captured */
export function readCmu(folder: string, name: string, from = 0, to?: number): Take {
    const bvh = parseBvh(readFileSync(`${folder}/${name.split("_")[0].padStart(3, "0")}/${name}.bvh`, "utf8"));
    return readTake(name, bvh, { reference: 0, from: from + bvh.frameTime * 1.5, to: to === undefined ? undefined : to + bvh.frameTime * 1.5 });
}

/* A capture, and how much faster its stride is played */
const STEADY: readonly (readonly [string, ...number[]])[] = [
    ["16_16", 0.75, 1], ["16_47", 1], ["16_58", 1.05], ["16_21", 0.94, 1.12], ["16_22", 1.2], ["16_36", 0.85, 1, 1.18], ["02_03", 1.06], ["16_46", 0.9, 1, 1.15], ["16_45", 1.3], ["127_08", 1, 1.2, 1.36]
];
/* What isn't steady: as it was */
const GOING: readonly string[] = [
    "16_31", "16_32", "16_33", "16_34", "16_55", "16_56", "16_57", "16_08", "127_03", "127_04", "127_05", "127_06", "127_07", "127_16", "127_17", "127_18", "127_19", "127_20",
    "16_11", "16_13", "16_17", "16_18", "16_19", "16_20", "16_23", "16_25", "16_27", "16_28", "16_29", "16_30", "16_37", "16_39", "16_41", "16_42", "16_43", "16_44", "16_48", "16_49", "16_51", "16_52", "16_53", "16_54",
    "127_09", "127_10", "127_11", "127_12", "127_13", "127_14", "127_15"
];

const both = (take: Take): Take[] => [take, mirror(take)];
/* Without it no foot is ever seen standing, and who waits in one of these frames floats */
const onGround = (take: Take): Take => level(take, 0.04);

export function standing(cmu: string, styles: string): Take[] {
    const takes: Take[] = [readStyle(styles, "Neutral", "ID", 12)];
    for (const [name, ...speeds] of STEADY) {
        const take = readCmu(cmu, name), { apart, from, to } = strideOf(take);
        for (const speed of speeds) {
            const made = onGround(lasting(take, 3, speed));
            takes.push(...both(made));
            console.log(`  ${made.name}: ${paceOf(made).toFixed(2)} m/s, ${(2 * FPS * speed / (to - from)).toFixed(2)} steps a second, ${(apart * 1000).toFixed(0)} mm off`);
        }
    }
    for (const name of GOING) takes.push(...both(onGround(readCmu(cmu, name))));
    takes.push(...both(readStyle(styles, "Neutral", "TR1", 50)), ...both(readStyle(styles, "Neutral", "SW", 14)), ...both(readStyle(styles, "Neutral", "BW", 12)), ...both(readStyle(styles, "Neutral", "SR", 10)), ...both(readStyle(styles, "Neutral", "BR", 8)));
    return takes;
}

export function crouching(styles: string): Take[] {
    return [readStyle(styles, "Crouched", "ID", 8), ...both(readStyle(styles, "Crouched", "FW", 20)), ...both(readStyle(styles, "Crouched", "TR1", 30)), ...both(readStyle(styles, "Crouched", "SW", 10)), ...both(readStyle(styles, "Crouched", "BW", 10)), ...both(readStyle(styles, "Crouched", "FR", 14))];
}
