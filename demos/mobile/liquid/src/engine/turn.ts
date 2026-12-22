/*
 * Tells a phone that was turned from a window that is resized: the sides are exchanged. What the phone holds stays
 * where it is in the hand, then falls. The size can change little by little (the system animates it): what counts
 * is the one it had before it began to change.
 */
import type { Turn } from "../worlds/world.ts";

const SAME = 3;                     // points
const STILL = 700;                  // milliseconds

export class TurnWatch {
    private steady: readonly [number, number] | null = null;
    private size: readonly [number, number] = [0, 0];
    private changed = -STILL;

    follow(width: number, height: number, now = performance.now()): Turn {
        if (width == this.size[0] && height == this.size[1]) {
            return 0;
        }
        if (!this.steady || now - this.changed > STILL) {
            this.steady = this.size[0] ? this.size : [width, height];
        }
        this.changed = now;
        this.size = [width, height];
        const [w, h] = this.steady;
        if (Math.abs(w - height) >= SAME || Math.abs(h - width) >= SAME || Math.abs(width - height) < SAME) {
            return 0;
        }
        this.steady = [width, height];
        return width > height ? 1 : 2;
    }
}
