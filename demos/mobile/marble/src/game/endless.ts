/* An endless way made of pieces drawn from a seed : the same seed gives the same way */

import { Builder } from "./builder.ts";
import { random } from "./random.ts";
import type { World } from "./world.ts";

export function buildEndless(seed: number): World {
    const b = new Builder(), rng = random(seed);
    let s = 8, x = 0, y = 0, pieces = 0, last = -1;
    b.start(0, 0);
    b.floor(0, -2.5, 8, 5); b.bar(0, -2.4, 5);
    const route = b.world.route;

    const piece = (): void => {
        const hard = Math.min(1, pieces / 30);
        let kind = pieces < 2 ? 0 : rng.int(7);
        if (kind === last) kind = (kind + 1) % 7;
        last = kind;
        const w = 4.2 - 1.8 * hard;
        if (kind === 0) {                  // a way that moves aside
            const nx = Math.max(-5, Math.min(5, x + rng.range(-3, 3)));
            b.floor(x, s, s + 4, Math.max(w, 3.4), y);
            b.floor((x + nx) / 2, s + 4, s + 7, Math.abs(nx - x) + w, y);
            b.floor(nx, s + 7, s + 11, w, y);
            b.crystal(x, s + 2, y); b.crystal(nx, s + 9, y);
            route.push({ x, s: s + 4.5 }, { x: nx, s: s + 6 }, { x: nx, s: s + 10 });
            x = nx; s += 11;
        } else if (kind === 1) {           // a gap
            const gap = 1.3 + 1.1 * hard;
            b.floor(x, s, s + 6, w, y);
            b.floor(x, s + 6 + gap, s + 12 + gap, w, y);
            b.crystal(x, s + 6 + gap / 2, y + 0.8);
            route.push({ x, s: s + 5.4, jump: true, r: 0.5, speed: 5 }, { x, s: s + 10 + gap });
            s += 12 + gap;
        } else if (kind === 2) {           // a slope
            const dy = rng() < 0.5 && y < 4 ? 1.5 : y > -2 ? -2 : 1.5;
            b.floor(x, s, s + 3, w, y);
            b.ramp(x, s + 3, y, s + 9, y + dy, w);
            b.floor(x, s + 9, s + 12, w, y + dy);
            b.crystal(x, s + 6, y + dy / 2);
            route.push({ x, s: s + 3, speed: 6 }, { x, s: s + 11, speed: 6 });
            y += dy; s += 12;
        } else if (kind === 3) {           // cracked tiles
            b.floor(x, s, s + 3, w, y);
            for (let i = 0; i < 4; i++) b.floor(x, s + 3.05 + i * 2, s + 4.95 + i * 2, 2.2, y, { breaks: true, mat: "crumble", th: 0.2 });
            b.floor(x, s + 11, s + 14, w, y);
            b.crystal(x, s + 7, y);
            route.push({ x, s: s + 3, speed: 5.5 }, { x, s: s + 12, speed: 5.5 });
            s += 14;
        } else if (kind === 4) {           // a spring up
            b.floor(x, s, s + 5, w, y);
            b.spring(x, s + 4, y);
            b.floor(x, s + 6.2, s + 14, Math.max(w, 3.4), y + 3);
            b.crystal(x, s + 5.4, y + 2.6);
            route.push({ x, s: s + 4, r: 0.7 }, { x, s: s + 10 });
            y += 3; s += 14;
        } else if (kind === 5) {           // ice
            b.floor(x, s, s + 3, w, y);
            b.floor(x, s + 3, s + 12, 3.6, y, { mat: "ice" });
            b.wall(x - 1.9, s + 3, s + 12, y); b.wall(x + 1.9, s + 3, s + 12, y);
            b.crystal(x, s + 8, y);
            route.push({ x, s: s + 3, speed: 4 }, { x, s: s + 12, speed: 4 });
            s += 12;
        } else {                           // a stone that slides across
            b.floor(x, s, s + 6, w, y);
            const st = b.floor(x - 2, s + 6.1, s + 9.4, 3.2, y, { move: { dx: 4, dy: 0, dz: 0, period: 7.5, phase: rng() } });
            b.floor(x, s + 9.5, s + 15, Math.max(w, 3), y);
            b.crystal(x, s + 7.8, y);
            route.push({ x, s: s + 5, wait: { solid: st, at: 0.5 } }, { x, s: s + 10.6, speed: 4.5, across: st }, { x, s: s + 12 });
            s += 15;
        }
        pieces++;
        if (pieces % 3 === 0) {
            b.floor(x, s, s + 4, 4.5, y);
            b.checkpoint(x, s + 2, y);
            b.world.checkpoints[b.world.checkpoints.length - 1].route = route.length;
            route.push({ x, s: s + 3 });
            s += 4;
        }
    };

    const world = b.world;
    world.theme = seed % 3;
    world.killY = -12;
    world.endless = {
        extend(to: number): boolean {
            let added = false;
            while (s < to) { piece(); added = true; }
            return added;
        },
        trim(behind: number): boolean {
            const keep = (o: { z: number; hz?: number }): boolean => o.z - (o.hz ?? 0) < -behind;
            if (world.solids.every(keep)) return false;
            world.solids = world.solids.filter(keep);
            world.dynamic = world.dynamic.filter(keep);
            world.crystals = world.crystals.filter(keep);
            world.checkpoints = world.checkpoints.filter(keep);
            let low = 1e9;
            for (const o of world.solids) low = Math.min(low, o.y);
            world.killY = low - 7;
            return true;
        }
    };
    world.endless.extend(60);
    return world;
}
