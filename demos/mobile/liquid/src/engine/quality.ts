/*
 * The quality follows the machine. What a frame costs the GPU is the time until it says the frame is done: under a
 * budget there is room for more, over it (or when frames are missed) there is too much.
 */
import type { Level } from "../worlds/world.ts";

/** Pixels per point of the picture of the worlds. It's stretched to the pixels of the display, a little sharpened */
export const SCALES = [0.85, 1.25, 1.5, 2] as const;

const GOOD = 6, BAD = 13;           // milliseconds
const SETTLED = 2;                  // seconds before a new level is judged

export class Quality {
    level: Level;
    /** Milliseconds: what the GPU takes, and between two frames */
    cost = 8;
    pace = 16;
    /** Frames the GPU was given and has not finished */
    waiting = 0;

    private best: Level;            // what was too much once isn't tried again
    private since = 0;
    private calm = 0;
    private strained = 0;

    constructor(private readonly fixed: Level | null, phone: boolean) {
        this.level = fixed ?? (phone ? 1 : 2);
        this.best = phone ? 2 : 3;
    }

    measure(queue: GPUQueue, interval: number): void {
        const asked = performance.now();
        this.waiting++;
        queue.onSubmittedWorkDone().then(() => {
            this.waiting--;
            this.cost += (Math.min(60, performance.now() - asked) - this.cost) * 0.08;
        }, () => { this.waiting = 0; });
        if (interval > 2 && interval < 200) {
            this.pace += (interval - this.pace) * 0.05;
        }
    }

    /** Another device: what the last one had to finish never will be */
    forget(): void {
        this.waiting = 0;
        this.since = 0;
    }

    /** The level to go to, or null. |busy|: something else than the matter takes time now */
    next(dt: number, busy: boolean): Level | null {
        if (this.fixed !== null) {
            return null;
        }
        this.since += dt;
        if (busy || this.since < SETTLED) {
            this.calm = this.strained = 0;
            return null;
        }
        this.strained = this.cost > BAD || this.pace > 21 ? this.strained + dt : 0;
        this.calm = this.cost < GOOD && this.pace < 18.5 ? this.calm + dt : 0;
        if (this.strained > 0.8 && this.level > 0) {
            this.best = this.level - 1 as Level;
            return this.change(this.best);
        }
        return this.calm > 3 && this.level < this.best ? this.change(this.level + 1 as Level) : null;
    }

    private change(level: Level): Level {
        this.since = this.calm = this.strained = 0;
        return level;
    }
}
