/* What happens in a level, whoever plays it : the fixed time step, crystals, checkpoints, falls and the end */

import { STEP, step, createMarble, place, restore, animate } from "./physics.ts";
import type { Checkpoint, Marble, PhysicsEvent, Portal, Solid, World, Crystal } from "./world.ts";

export interface SimEvents {
    physics(type: PhysicsEvent, value: number, at?: Solid | Portal): void;
    crystal(count: number, at: Crystal): void;
    checkpoint(at: Checkpoint): void;
    goal(time: number): void;
    fall(): void;
    respawn(): void;
}

export class Sim {
    readonly marble: Marble = createMarble();
    time = 0;
    collected = 0;
    falls = 0;
    teleported = 0;
    done = false;
    checkpoint: Checkpoint | null = null;
    private acc = 0;

    constructor(readonly world: World, private readonly events: Partial<SimEvents> = {}) {
        this.restart();
    }

    restart(): void {
        const w = this.world;
        w.t = 0;
        for (const c of w.crystals) c.got = false;
        for (const c of w.checkpoints) c.lit = false;
        for (const s of w.dynamic) restore(s);
        animate(w, 0);
        this.time = 0; this.acc = 0; this.collected = 0; this.falls = 0; this.teleported = 0;
        this.done = false;
        this.checkpoint = null;
        place(this.marble, ...w.start);
    }

    /* Back to the last checkpoint ; the time goes on */
    respawn(): void {
        const c = this.checkpoint;
        for (const s of this.world.dynamic) restore(s);
        if (c) place(this.marble, c.x, c.y + 0.6, c.z);
        else place(this.marble, ...this.world.start);
        this.events.respawn?.();
    }

    /* A jump asked a little before touching the ground still happens */
    jump(): void { this.marble.buffer = 0.13; }

    /* Runs the steps that dt seconds hold, so that nothing depends on the frame rate */
    advance(dt: number, tx: number, tz: number): void {
        this.acc += Math.min(dt, 0.1);
        while (this.acc >= STEP) {
            this.acc -= STEP;
            this.step(tx, tz);
        }
    }

    private readonly physics = (type: PhysicsEvent, value: number, at?: Solid | Portal): void => {
        if (type === "portal") this.teleported++;
        this.events.physics?.(type, value, at);
    };

    private step(tx: number, tz: number): void {
        const w = this.world, m = this.marble;
        step(w, m, this.done ? 0 : tx, this.done ? 0 : tz, this.physics);
        if (this.done) { m.vx *= 0.97; m.vz *= 0.97; return; }
        this.time += STEP;
        for (let i = 0; i < w.crystals.length; i++) {
            const c = w.crystals[i];
            if (c.got) continue;
            const dx = m.x - c.x, dy = m.y - c.y, dz = m.z - c.z;
            if (dx * dx + dy * dy + dz * dz < 0.8) { c.got = true; this.collected++; this.events.crystal?.(this.collected, c); }
        }
        for (let i = 0; i < w.checkpoints.length; i++) {
            const c = w.checkpoints[i];
            if (c.lit) continue;
            const dx = m.x - c.x, dz = m.z - c.z, dy = m.y - c.y;
            if (dx * dx + dz * dz < 2.6 && dy > -0.2 && dy < 2) { c.lit = true; this.checkpoint = c; this.events.checkpoint?.(c); }
        }
        const g = w.goal;
        if (g) {
            const dx = m.x - g.x, dz = m.z - g.z, dy = m.y - g.y;
            if (dx * dx + dz * dz < 1.3 && dy > -0.2 && dy < 2) { this.done = true; this.events.goal?.(this.time); }
        }
        if (m.y < w.killY) { this.falls++; this.events.fall?.(); this.respawn(); }
    }
}
