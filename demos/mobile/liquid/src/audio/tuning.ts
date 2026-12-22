/* The scale of each world, and how its notes sound. */
import type { WorldId } from "../worlds/world.ts";

export interface Tuning {
    /** The lowest note, in Hz */
    readonly root: number;
    /** Semitones over it. No two of them hurt together: any finger plays well */
    readonly scale: readonly number[];
    /** Which instrument of synth.wgsl.ts */
    readonly voice: 0 | 1 | 2 | 3;
    /** Seconds until the room is silent, and between two echoes */
    readonly room: number;
    readonly echo: number;
    /** How open the sound is when nothing moves, and at the most (Hz) */
    readonly calm: number;
    readonly bright: number;
}

const BEAT = 60 / 96;               // seconds

/** Between two notes of a finger that goes on */
export const STEP = BEAT / 4;

export const TUNINGS: Readonly<Record<WorldId, Tuning>> = {
    liquid: { root: 146.83, scale: [0, 2, 4, 7, 9], voice: 0, room: 2.6, echo: BEAT * 0.75, calm: 700, bright: 7000 },
    ink: { root: 110, scale: [0, 2, 3, 7, 8], voice: 1, room: 3.2, echo: BEAT * 1.5, calm: 900, bright: 6000 },
    galaxy: { root: 164.81, scale: [0, 2, 4, 7, 11], voice: 2, room: 6, echo: BEAT * 1.5, calm: 500, bright: 8000 },
    growth: { root: 130.81, scale: [0, 3, 5, 7, 10], voice: 3, room: 2, echo: BEAT * 0.75, calm: 600, bright: 5500 }
};

/** Notes a finger can play, from the bottom of the window to its top */
export const NOTES = 15;

export function frequency(tuning: Tuning, note: number): number {
    const { root, scale } = tuning;
    return root * 2 ** (Math.floor(note / scale.length) + scale[note % scale.length] / 12);
}
