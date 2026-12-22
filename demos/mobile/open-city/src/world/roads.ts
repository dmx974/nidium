/*
 * The roads as who drives by himself knows them: crossings joined by lanes. From a crossing one leaves in one of four
 * directions; cars keep to the right.
 */
import { PLAN, nodeX, nodeZ } from "./plan.ts";
import type { Axis } from "./plan.ts";

/* Toward +z, +x, -z, -x: the yaw of a car is a quarter of a turn times this */
export type Heading = 0 | 1 | 2 | 3;

export const HEADINGS: readonly Heading[] = [0, 1, 2, 3];
export const DX = [0, 1, 0, -1] as const, DZ = [1, 0, -1, 0] as const;

/* The right of a heading, where its lane is */
export const rightX = (h: Heading): number => -DZ[h];
export const rightZ = (h: Heading): number => DX[h];
export const axisOf = (h: Heading): Axis => (h % 2) as Axis;
export const lengthOf = (h: Heading): number => h % 2 ? PLAN.PX : PLAN.PZ;
export const opposite = (h: Heading): Heading => ((h + 2) % 4) as Heading;

export function canLeave(i: number, j: number, h: Heading): boolean {
    const ni = i + DX[h], nj = j + DZ[h];
    return ni >= 0 && ni <= PLAN.NX && nj >= 0 && nj <= PLAN.NZ;
}

export const nearestI = (x: number): number => Math.min(PLAN.NX, Math.max(0, Math.round(x / PLAN.PX)));
export const nearestJ = (z: number): number => Math.min(PLAN.NZ, Math.max(0, Math.round((z - PLAN.Z0) / PLAN.PZ)));

/* The heading that gets closer to a place from a crossing, the way it came last if there is nothing else */
export function headingToward(i: number, j: number, x: number, z: number, from: Heading): Heading {
    let best: Heading = opposite(from), most = -Infinity;
    for (const h of HEADINGS) {
        if (h == opposite(from) || !canLeave(i, j, h)) continue;
        const gain = (x - nodeX(i)) * DX[h] + (z - nodeZ(j)) * DZ[h];
        if (gain > most) { most = gain; best = h; }
    }
    return best;
}
