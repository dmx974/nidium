/*
 * All that floats around the way without being part of the game : the keels and pillars under the floors, the
 * far temples, towers and crystals.
 */

import { solid } from "../game/physics.ts";
import { random, type Random } from "../game/random.ts";
import type { MaterialName, Solid, SolidLook, SolidOptions, Vec3, World } from "../game/world.ts";

const MAT: Record<MaterialName, number> = { stone: 0, ice: 1, neon: 2, metal: 3, spring: 4, crumble: 5 };
export const GLOWS: Vec3[] = [[0.05, 0.85, 1.0], [1.0, 0.12, 0.7], [0.45, 0.25, 1.0]];

/* The material number, the colour and the theme of a solid, for the shaders */
export function dress(s: Solid, theme: number): SolidLook {
    if (s.look) return s.look;
    const k = Math.abs(Math.sin(s.x * 12.9898 + s.z * 78.233 + s.y * 3.7)) % 1;
    s.look = { theme, material: s.tint === "trim" ? 6 : MAT[s.mat], color: [0.96 + k * 0.08, 0.96 + k * 0.07, 0.96 + k * 0.06], slot: 0 };
    return s.look;
}

export function make(out: Solid[], theme: number, x: number, y: number, z: number, hx: number, hy: number, hz: number,
    opts: SolidOptions, material?: number, color?: Vec3): Solid {
    const s = solid(x, y, z, hx, hy, hz, opts);
    const look = dress(s, theme);
    if (material !== undefined) look.material = material;
    if (color) look.color = color;
    out.push(s);
    return s;
}

/* A little temple, a tower or a cluster of crystals, somewhere out there */
export function far(out: Solid[], theme: number, rng: Random, x: number, y: number, z: number): void {
    const k = rng.int(3);
    if (theme === 1) {
        const n = 2 + rng.int(3);
        for (let i = 0; i < n; i++) {
            const h = rng.range(6, 16), w = rng.range(0.8, 2.2);
            make(out, theme, x + i * rng.range(2, 3.5), y - h * 0.5 - rng.range(0, 6), z + rng.range(-3, 3), w, h, w, { bevel: 0.15 }, 2, GLOWS[rng.int(3)]);
        }
        if (k === 0) for (let i = 0; i < 4; i++) make(out, theme, x, y + 5 + i * 0.6, z, 3 - i * 0.5, 0.07, 0.07, { bevel: 0.06, yaw: i * 0.4 }, 2, GLOWS[rng.int(3)]);
    } else if (theme === 2) {
        const n = 4 + rng.int(4);
        for (let i = 0; i < n; i++) {
            const h = rng.range(1.5, 6);
            make(out, theme, x + rng.range(-3, 3), y + rng.range(-3, 1), z + rng.range(-3, 3), rng.range(0.3, 0.9), h, rng.range(0.3, 0.9),
                { bevel: 0.05, roll: rng.range(-0.5, 0.5), pitch: rng.range(-0.4, 0.4), yaw: rng.range(0, 3) }, 1);
        }
        make(out, theme, x, y - 7, z, 3.4, 1.2, 3.4, { bevel: 0.5, yaw: rng.range(0, 3) }, 7);
    } else if (k === 0) {                                   // a round temple : columns and a roof
        make(out, theme, x, y - 0.4, z, 3.2, 0.4, 3.2, { bevel: 0.1 }, 7);
        make(out, theme, x, y + 4.5, z, 3.3, 0.35, 3.3, { bevel: 0.08 }, 7);
        make(out, theme, x, y + 5.2, z, 2.4, 0.4, 2.4, { bevel: 0.08 }, 7);
        make(out, theme, x, y + 5.9, z, 1.4, 0.45, 1.4, { bevel: 0.45 }, 6);
        for (const dx of [-2.5, 2.5]) for (const dz of [-2.5, 2.5]) make(out, theme, x + dx, y + 2.1, z + dz, 0.38, 2.2, 0.38, { bevel: 0.36 }, 7);
        make(out, theme, x, y - 9, z, 1.6, 8.5, 1.6, { bevel: 0.2 }, 7);
    } else if (k === 1) {                                   // an arch over nothing
        for (const dx of [-3, 3]) make(out, theme, x + dx, y - 3, z, 0.7, 8, 0.7, { bevel: 0.1 }, 7);
        make(out, theme, x, y + 5.5, z, 4.2, 0.6, 0.9, { bevel: 0.1 }, 7);
        make(out, theme, x, y + 6.4, z, 2.6, 0.35, 0.8, { bevel: 0.1 }, 6);
    } else {                                                // a stair that goes nowhere
        const way = rng() < 0.5 ? 1 : -1;
        for (let i = 0; i < 7; i++) make(out, theme, x + way * i * 1.3, y + i * 0.7, z, 0.75, 0.3 + i * 0.05, 1.6, { bevel: 0.08 }, 7);
        make(out, theme, x + way * 3, y - 4, z, 1.2, 4, 1.2, { bevel: 0.1 }, 7);
    }
}

/* Under each floor its keel, and a pillar now and then ; around the way, the far things */
export function decorate(world: World, theme: number, seed: number): Solid[] {
    const out: Solid[] = [], rng = random(seed + 977);
    let zMin = 0;
    for (const s of world.solids) {
        dress(s, theme);
        zMin = Math.min(zMin, s.z - s.hz);
        if (s.move || s.breaks || s.spring || s.pitch || s.mat === "metal" || s.hx < 1.2 || s.hy > 0.6 || s.hz < 1.2) continue;
        const under = s.y - s.hy;
        const mat = theme === 1 ? 0 : 7;
        make(out, theme, s.x, under - 0.22, s.z, s.hx * 0.82, 0.24, s.hz * 0.9, { bevel: 0.06 }, mat);
        make(out, theme, s.x, under - 0.75, s.z, s.hx * 0.55, 0.3, s.hz * 0.6, { bevel: 0.06 }, mat);
        if (theme === 1) make(out, theme, s.x, under - 1.12, s.z, s.hx * 0.57, 0.04, s.hz * 0.62, { bevel: 0.03 }, 2, GLOWS[rng.int(3)]);
        else make(out, theme, s.x, under - 1.12, s.z, s.hx * 0.58, 0.07, s.hz * 0.63, { bevel: 0.05 }, 6);
        if (rng() < 0.7) {
            const w = Math.min(s.hx, s.hz) * 0.28;
            make(out, theme, s.x, under - 9.5, s.z, w, 8.5, w, { bevel: Math.min(w, 0.12) }, mat);
        } else {
            make(out, theme, s.x, under - 1.6, s.z, s.hx * 0.25, 0.55, s.hz * 0.25, { bevel: 0.2 }, mat);
        }
    }
    // Far things on both sides
    for (let z = 6, side = 1; z > zMin - 45; z -= 9, side = -side) {
        far(out, theme, rng, side * rng.range(13, 24), rng.range(-9, 0), z + rng.range(-3, 3));
        if (rng() < 0.6) far(out, theme, rng, -side * rng.range(26, 55), rng.range(-12, 6), z - rng.range(0, 8));
        // small stones adrift
        const x = (rng() < 0.5 ? -1 : 1) * rng.range(8, 14), y = rng.range(-6, 2), h = rng.range(0.25, 0.8);
        make(out, theme, x, y, z - rng.range(0, 6), h, h, h, { bevel: 0.08, yaw: rng.range(0, 3), roll: rng.range(-0.6, 0.6), pitch: rng.range(-0.6, 0.6) }, theme === 2 ? 1 : theme === 1 ? 2 : 7, theme === 1 ? GLOWS[rng.int(3)] : undefined);
    }
    // Under the goal : a crown of columns behind it
    const g = world.goal;
    if (g) {
        for (const dx of [-2.6, 2.6]) {
            make(out, theme, g.x + dx, g.y + 1.3, g.z - 2.1, 0.3, 1.4, 0.3, { bevel: 0.28 }, theme === 1 ? 2 : 0, theme === 1 ? GLOWS[0] : undefined);
            make(out, theme, g.x + dx, g.y + 2.85, g.z - 2.1, 0.45, 0.16, 0.45, { bevel: 0.06 }, 6);
        }
    }
    return out;
}
