/*
 * Twenty letters in bottles, left all over the island. A light shows the one that is close.
 */
import type { Colliders } from "../world/colliders.ts";
import { PLAN, nodeX, nodeZ, standHeight } from "../world/plan.ts";

export interface Find { readonly x: number; readonly z: number }

const REACH = 1.7, SHOWS = 55;
/* On the beach, on the piers, and at corners nobody looks at */
const BEACH = [-440, -300, -176, -70, 120, 236, 372, 470].map((z, k): Find => ({ x: k % 2 ? -74 : -38, z }));
const PIERS = [0, 4, 8, 12].map((k): Find => ({ x: PLAN.X1 + 60, z: -430 + k * 62 }));
const CORNERS = [[1, 1], [2, 4], [3, 6], [5, 2], [4, 8], [5, 10], [2, 9], [1, 11]].map(([i, j]): Find => ({ x: nodeX(i) + PLAN.RW + 2.6, z: nodeZ(j) + 30 }));

export class Finds {
    readonly found = new Set<number>();
    readonly all: readonly Find[];

    constructor(colliders: Colliders) {
        /* Never in a wall: along the street until there is room */
        this.all = [...BEACH, ...PIERS, ...CORNERS].map(({ x, z }) => {
            let at = z;
            for (let k = 0; k < 40 && colliders.touch(x, at, 0.6, standHeight(x, at)); k++) at += 1;
            return { x, z: at };
        });
    }

    /* The one that was just picked up, or -1 */
    take(x: number, z: number): number {
        const k = this.all.findIndex((find, n) => !this.found.has(n) && Math.hypot(find.x - x, find.z - z) < REACH);
        if (k >= 0) this.found.add(k);
        return k;
    }

    /* Close enough for its light to show */
    near(x: number, z: number): Find | null {
        let best: Find | null = null, least = SHOWS;
        this.all.forEach((find, n) => {
            const d = Math.hypot(find.x - x, find.z - z);
            if (d < least && !this.found.has(n)) { best = find; least = d; }
        });
        return best;
    }
}
