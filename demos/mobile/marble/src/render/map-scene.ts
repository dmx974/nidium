/* The level select : an island for each level, and one for the endless way */

import { emptyWorld } from "../game/builder.ts";
import { random } from "../game/random.ts";
import { GLOWS, make, far } from "./scenery.ts";
import type { Solid, Vec3, World } from "../game/world.ts";

/* ------------------------------------------------------------------ the map : an island for each level */

export function nodePosition(i: number): Vec3 {
    return [Math.sin(i * 1.25) * 2.6, i * 0.45, -i * 6.5];
}

export function buildMap(): { world: World; deco: Solid[] } {
    const world = emptyWorld();
    const deco: Solid[] = [], rng = random(31);
    for (let i = 0; i <= 12; i++) {
        const [x, y, z] = nodePosition(i), theme = i === 12 ? 1 : Math.floor(i / 4);
        make(world.solids, theme, x, y - 0.35, z, 1.45, 0.35, 1.45, { bevel: 0.14, yaw: 0 });
        make(deco, theme, x, y - 0.95, z, 1.1, 0.28, 1.1, { bevel: 0.08 }, theme === 1 ? 0 : 7);
        make(deco, theme, x, y - 1.5, z, 0.7, 0.3, 0.7, { bevel: 0.08 }, theme === 1 ? 0 : 7);
        make(deco, theme, x, y - 1.9, z, 0.73, 0.06, 0.73, { bevel: 0.05 }, theme === 1 ? 2 : 6, theme === 1 ? GLOWS[i % 3] : undefined);
        make(deco, theme, x, y - 10, z, 0.34, 8, 0.34, { bevel: 0.12 }, theme === 1 ? 0 : 7);
        if (i < 12) {
            const [a, b, c] = nodePosition(i + 1);
            for (let k = 1; k <= 3; k++) {
                const f = 0.18 + k * 0.16;
                make(deco, theme, x + (a - x) * f, y + (b - y) * f - 0.55, z + (c - z) * f, 0.26, 0.09, 0.26, { bevel: 0.08, yaw: k * 0.3 }, 6);
            }
        }
        if (i % 2 === 0) far(deco, theme, rng, (i % 4 ? -1 : 1) * rng.range(10, 17), y - rng.range(3, 9), z - rng.range(0, 6));
        if (i % 3 === 1) far(deco, theme, rng, (i % 2 ? 1 : -1) * rng.range(24, 40), y - rng.range(4, 10), z - 10);
    }
    return { world, deco };
}

/* The island under a point of the screen (points), seen with |viewProj| ; -1 when none is close */
export function pickIsland(viewProj: Float32Array, x: number, y: number, width: number, height: number, except: number): number {
    const m = viewProj;
    let best = -1, near = 70;
    for (let i = 0; i <= 12; i++) {
        const [wx, wy, wz] = nodePosition(i);
        const w = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (w <= 0 || i === except) continue;
        const sx = ((m[0] * wx + m[4] * wy + m[8] * wz + m[12]) / w * 0.5 + 0.5) * width;
        const sy = (0.5 - (m[1] * wx + m[5] * wy + m[9] * wz + m[13]) / w * 0.5) * height;
        const d = Math.hypot(sx - x, sy - y);
        if (d < near) { near = d; best = i; }
    }
    return best;
}
