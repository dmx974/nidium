/*
 * The wave that takes a world away and brings the next one: a number from 0 to 1 that follows a finger, then goes to
 * one end by itself. Post draws it.
 */
export type WaveEnd = "arrived" | "returned" | null;

export class Wave {
    at = 0;
    /** The next world is there, computed, and the one that leaves is a still picture */
    ready = false;
    private goal: number;

    /** |side|: 1 when the next world comes from the right */
    constructor(readonly from: number, readonly to: number, readonly side: 1 | -1, private held: boolean) {
        this.goal = held ? 0 : 1;
    }

    /** The finger is that far, 0 to 1 */
    follow(at: number): void {
        this.goal = Math.max(0, Math.min(1, at));
    }

    release(go: boolean): void {
        this.held = false;
        this.goal = go ? 1 : 0;
    }

    step(dt: number): WaveEnd {
        this.at += (this.goal - this.at) * (1 - Math.exp(-dt * (this.held ? 18 : 3.4)));
        if (this.held) {
            return null;
        }
        /* An exponential never arrives: a constant speed ends it */
        this.at += Math.sign(this.goal - this.at) * dt * 0.12;
        if (this.goal == 1) {
            return this.at > 0.995 ? "arrived" : null;
        }
        return this.at < 0.005 ? "returned" : null;
    }
}
