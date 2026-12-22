/* How large the pictures are drawn: less on a GPU that is late while the feed moves */

import type { Quality } from "../store.ts";

const SCALES = [1, 0.7, 0.5] as const;
/* A frame over this time (seconds) is late, and how many of the last ones have to be */
const LATE = 1 / 48, LOOKED = 40, TOO_MANY = 16;

export class QualityMeter {
    private level = 0;
    private frames = 0;
    private late = 0;

    constructor(private readonly choice: () => Quality) {}

    /* A frame of a feed that moves. True when the scale changed */
    frame(seconds: number): boolean {
        if (this.choice() != "auto" || this.level == SCALES.length - 1) return false;
        if (seconds > LATE) this.late++;
        if (++this.frames < LOOKED) return false;

        const slow = this.late >= TOO_MANY;
        this.frames = this.late = 0;
        if (slow) this.level++;
        return slow;
    }

    get scale(): number {
        const choice = this.choice();
        return choice == "high" ? 1 : choice == "low" ? 0.5 : SCALES[this.level];
    }
}
