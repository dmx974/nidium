/* A level being played : the simulation, what is recorded of it, the ghost of the best time, the endless way */

import { Sim, type SimEvents } from "./sim.ts";
import { buildLevel, ENDLESS } from "./levels/index.ts";
import { buildEndless } from "./endless.ts";
import type { World } from "./world.ts";

const GHOST_STEP = 0.05, GHOST_MAX = 9000;

export class Run {
    readonly world: World;
    readonly sim: Sim;
    readonly endless: boolean;
    /* Metres made on the endless way */
    distance = 0;
    /* Positions of this run, x y z for every GHOST_STEP */
    readonly record: number[] = [];

    constructor(readonly level: number, readonly seed: number, events: Partial<SimEvents>, private readonly ghost: number[] | null) {
        this.endless = level === ENDLESS;
        this.world = this.endless ? buildEndless(seed) : buildLevel(level);
        this.sim = new Sim(this.world, events);
    }

    get hasGhost(): boolean { return !!this.ghost; }

    /* The level as it was, the marble at the start */
    restart(): void {
        this.sim.restart();
        this.record.length = 0;
        this.distance = 0;
    }

    /* Returns true when the endless way grew or lost what is behind : it has to be drawn anew */
    advance(dt: number, tx: number, tz: number): boolean {
        const sim = this.sim, m = sim.marble;
        sim.advance(dt, tx, tz);
        if (this.world.endless) {
            this.distance = Math.max(this.distance, Math.floor(-m.z));
            const grown = this.world.endless.extend(-m.z + 55);
            const cut = -m.z > 60 && this.world.endless.trim(-m.z - 30);
            return grown || cut;
        }
        while (!sim.done && this.record.length / 3 * GHOST_STEP <= sim.time && this.record.length < GHOST_MAX) {
            this.record.push(Math.round(m.x * 100) / 100, Math.round(m.y * 100) / 100, Math.round(m.z * 100) / 100);
        }
        return false;
    }

    /* Where the ghost is now, written in |at| ; false once it has arrived */
    ghostAt(at: { x: number; y: number; z: number }): boolean {
        const run = this.ghost;
        if (!run) return false;
        const t = this.sim.time / GHOST_STEP, i = Math.floor(t), f = t - i, o = i * 3;
        if (o + 6 > run.length) return false;
        at.x = run[o] + (run[o + 3] - run[o]) * f;
        at.y = run[o + 1] + (run[o + 4] - run[o + 1]) * f;
        at.z = run[o + 2] + (run[o + 5] - run[o + 2]) * f;
        return true;
    }

    /* The stars of this run : finished, all the crystals, under the par */
    stars(par: number): number {
        const sim = this.sim;
        return 1 | (sim.collected === this.world.crystals.length ? 2 : 0) | (sim.time <= par ? 4 : 0);
    }
}
