/*
 * What the game says to the audio thread.
 */
import type { Song } from "../score.ts";

export interface Levels { master: number; radio: number; engine: number; world: number }

/* What is heard all the time, given a few times a second */
export interface Ambience { driving: boolean; revs: number; load: number; slip: number; speed: number; siren: number; sea: number; wind: number; rain: number; horn: boolean; wet: number; rotor: number }

export type Command =
    | { type: "songs"; songs: readonly Song[] }
    | { type: "follow"; now: Ambience }
    | { type: "levels"; levels: Levels }
    | { type: "tune"; song: number }
    | { type: "pause"; paused: boolean; radio: boolean }
    | { type: "hit"; sound: string; gain: number; rate: number; space: number };
