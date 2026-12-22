/* A computed player finishes every level, and goes far on the endless way, at 60 and at 20 frames a second */

import { Bot } from "./bot.ts";
import type { Report } from "./physics.ts";
import { Sim } from "../src/game/sim.ts";
import { LEVELS, buildLevel } from "../src/game/levels/index.ts";
import { buildEndless } from "../src/game/endless.ts";
import type { World } from "../src/game/world.ts";

/* Lets a frame be drawn : the levels are played one at a time */
const breathe = (): Promise<void> => new Promise((done) => setTimeout(done, 1));

function play(world: World, frame: number, limit: number, metres = 0): { ok: boolean; detail: string } {
    const sim = new Sim(world), bot = new Bot(sim);
    const far = (): boolean => metres > 0 && -sim.marble.z > metres;
    while (!sim.done && !far() && sim.time < limit && sim.falls < 4) {
        bot.think();
        world.endless?.extend(-sim.marble.z + 55);
        sim.advance(frame, bot.tx, bot.tz);
    }
    const got = `${sim.collected}/${world.crystals.length} crystals`;
    return {
        ok: sim.done || far(),
        detail: `${sim.time.toFixed(1)} s, ${sim.falls} falls, ${metres ? Math.floor(-sim.marble.z) + " m" : got}`
    };
}

export async function checkLevels(report: Report): Promise<void> {
    for (const frame of [1 / 60, 1 / 20]) {
        const fps = Math.round(1 / frame);
        for (let i = 0; i < LEVELS.length; i++) {
            const r = play(buildLevel(i), frame, 90);
            report(`level ${i + 1} "${LEVELS[i].name}" can be finished (${fps} fps)`, r.ok, r.detail);
            await breathe();
        }
        for (const seed of [7, 1, 42]) {
            const r = play(buildEndless(seed), frame, 200, 300);
            report(`endless seed ${seed} goes 300 m (${fps} fps)`, r.ok, r.detail);
            await breathe();
        }
    }
}
