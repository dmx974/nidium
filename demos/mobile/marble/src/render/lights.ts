/* What glows in a level and on the map, written at each frame : crystals, gates, checkpoints, magnets */

import { Effects, Halo } from "./effects.ts";
import { nodePosition } from "./map-scene.ts";
import { THEMES } from "./themes.ts";
import { magnetStrength, windStrength } from "../game/physics.ts";
import { ENDLESS, worldOf } from "../game/levels/index.ts";
import type { LevelRecord } from "../game/progress.ts";
import type { Vec3, World } from "../game/world.ts";

const WHITE: Vec3 = [1, 1, 1], CYAN: Vec3 = [0.2, 0.8, 1], ORANGE: Vec3 = [1, 0.45, 0.12], MAGENTA: Vec3 = [1, 0.18, 0.6];
const NEAR = 45;

/* The map : a crystal for each star, a ring around the island chosen */
export function mapLights(fx: Effects, records: Array<LevelRecord | null>, selected: number, open: (level: number) => boolean,
    around: number): void {
    fx.begin();
    for (let i = 0; i <= ENDLESS; i++) {
        const [x, y, z] = nodePosition(i);
        if (Math.abs(z - around) > NEAR) continue;
        const color = THEMES[worldOf(i)].tint, stars = records[i]?.stars ?? 0, chosen = i === selected;
        for (let k = 0; k < 3; k++) {
            if (stars & (1 << k)) fx.crystal(x + (k - 1) * 0.55, y + 1.55 + (k === 1 ? 0.2 : 0), z - 0.6, 0.65, color);
        }
        fx.ring({ x, y: y + 0.04, z, spin: 0.4, radius: 1.05, tube: chosen ? 0.06 : 0.025, color, bright: chosen ? 1.6 : open(i) ? 0.35 : 0 });
        if (chosen) fx.halo(x, y + 1.4, z, 1.1, 1.6, Halo.Beam, color, 0.5);
        if (i === ENDLESS) fx.crystal(x, y + 2.4, z, 1.6, color);
    }
}

export function levelLights(fx: Effects, w: World, tint: Vec3, time: number, around: number): void {
    fx.begin();
    for (const c of w.crystals) {
        if (c.got || Math.abs(c.z - around) > NEAR) continue;
        fx.crystal(c.x, c.y, c.z, 1, tint);
        fx.halo(c.x, c.y + Math.sin(time * 2.4 + c.z) * 0.08, c.z, 0.75, 0.75, Halo.Glow, tint, 0.35);
    }
    for (const c of w.checkpoints) {
        if (Math.abs(c.z - around) > NEAR) continue;
        fx.ring({ x: c.x, y: c.y + 0.05, z: c.z, spin: 0.5, radius: 0.9, tube: 0.05, color: c.lit ? tint : WHITE, bright: c.lit ? 1.4 : 0.15 });
        if (c.lit) fx.halo(c.x, c.y + 1.2, c.z, 0.95, 1.2, Halo.Beam, tint, 0.28);
    }
    goalLights(fx, w, tint);
    portalLights(fx, w, around);
    magnetLights(fx, w, time);
    for (const s of w.dynamic) {
        if (s.move && Math.abs(s.z - around) < 40) fx.halo(s.x, s.y - s.hy - 0.5, s.z, Math.min(1.6, s.hx), 0.5, Halo.Glow, tint, 0.55);
    }
}

function goalLights(fx: Effects, w: World, tint: Vec3): void {
    const g = w.goal;
    if (!g) return;
    const { x, y, z } = g;
    fx.ring({ x, y: y + 1.25, z, spin: 0.7, radius: 1.2, tube: 0.09, upright: true, color: tint, bright: 1.8 });
    fx.ring({ x, y: y + 1.25, z, spin: -1.1, radius: 0.95, tube: 0.035, upright: true, color: WHITE, bright: 0.8 });
    fx.ring({ x, y: y + 0.05, z, spin: 0.3, radius: 1.2, tube: 0.04, color: tint, bright: 1 });
    fx.halo(x, y + 2.8, z, 0.9, 2.8, Halo.Beam, tint, 0.75);
    fx.halo(x, y + 1.25, z, 0.95, 0.95, Halo.Veil, tint, 0.5);
}

function portalLights(fx: Effects, w: World, around: number): void {
    for (const p of w.portals) {
        if (Math.abs(p.z - around) < NEAR) {
            fx.ring({ x: p.x, y: p.y + 0.3, z: p.z, spin: 1.2, radius: 0.95, tube: 0.08, upright: true, color: CYAN, bright: 1.7 });
            fx.halo(p.x, p.y + 0.3, p.z, 0.88, 0.88, Halo.Veil, CYAN, 1.1);
        }
        if (Math.abs(p.tz - around) < NEAR) {
            fx.ring({ x: p.tx, y: p.ty + 0.3, z: p.tz, spin: -0.8, radius: 0.95, tube: 0.05, upright: true, color: ORANGE, bright: 1.3 });
            fx.halo(p.tx, p.ty + 0.3, p.tz, 0.88, 0.88, Halo.Veil, ORANGE, 0.55);
        }
    }
}

function magnetLights(fx: Effects, w: World, time: number): void {
    for (const m of w.magnets) {
        const on = magnetStrength(m, w.t), bright = 0.15 + on * 1.6;
        const ring = { x: m.x, y: m.y, z: m.z, radius: 0.62, tube: 0.05, upright: true, color: MAGENTA, bright };
        fx.ring({ ...ring, spin: 2.2 * on + 0.2, yaw: time * 1.3 });
        fx.ring({ ...ring, spin: -1.7 * on - 0.2, yaw: time * 1.3 + Math.PI / 2 });
        fx.crystal(m.x, m.y, m.z, 0.9, MAGENTA);
        // The reach of the pull, as waves that close in
        if (on > 0) {
            const k = 1 - (time * 0.7 % 1);
            fx.ring({ ...ring, spin: 0.2, radius: 0.7 + k * 1.6, tube: 0.018, bright: (1 - k) * 1.2 });
            fx.halo(m.x, m.y, m.z, 2.2, 2.2, Halo.Glow, MAGENTA, 0.45);
        }
    }
}

/* Streaks where the wind blows, at the height of the marble */
export function windSparks(fx: Effects, w: World, y: number, z: number, dt: number, now: number): void {
    for (const wind of w.winds) {
        const s = windStrength(wind, w.t);
        if (s <= 0 || Math.abs(wind.z - z) > 25 || Math.random() > s * dt * 60) continue;
        const way = Math.sign(wind.fx);
        fx.spark(wind.x - way * wind.hx * Math.random(), y - 0.3 + Math.random() * 1.6, wind.z + (Math.random() - 0.5) * wind.hz * 2,
            wind.fx * 2.6, 3, 0, now, 0.9, [0.55, 0.75, 1], 0.055);
    }
}
