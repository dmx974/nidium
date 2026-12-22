/* The three worlds and their twelve levels */

import { Builder } from "../builder.ts";
import { DAWN } from "./dawn.ts";
import { NEON } from "./neon.ts";
import { ICE } from "./ice.ts";
import type { Level } from "./level.ts";
import type { World } from "../world.ts";

export interface WorldInfo {
    name: string;
    sub: string;
    /* The score of the Sound library, and the scale its crystals play */
    score: string;
    root: number;
    steps: number[];
}

export const WORLDS: WorldInfo[] = [
    { name: "Dawn Temples", sub: "Marble above a sea of cloud", score: "wonder", root: 62, steps: [0, 2, 4, 7, 9] },
    { name: "Neon Night", sub: "Light in the dark", score: "drive", root: 57, steps: [0, 3, 5, 7, 10] },
    { name: "Aurora Ice", sub: "Cold, quiet, slippery", score: "calm", root: 60, steps: [0, 2, 4, 7, 9] }
];

export const LEVELS: Level[] = [...DAWN, ...NEON, ...ICE];

/* The number that stands for the endless way, after the levels */
export const ENDLESS = LEVELS.length;

export function worldOf(level: number): number {
    return level === ENDLESS ? 1 : Math.floor(level / 4);
}

export function buildLevel(index: number): World {
    const b = new Builder();
    LEVELS[index].build(b);
    const world = b.world;
    world.theme = worldOf(index);
    let low = 0;
    for (const s of world.solids) low = Math.min(low, s.y - (s.move ? Math.abs(s.move.dy) : 0));
    world.killY = low - 7;
    // Checkpoints know where the route goes on from them
    for (const c of world.checkpoints) c.route = world.route.findIndex((p) => -p.s < c.z - 0.2);
    return world;
}
