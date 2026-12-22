/* What goes between the interface and the engine on the audio thread */
import type { ChordType, Song, WaveName } from "../../data/types.ts";

export type Waves = Record<WaveName, Float32Array[]>;

export interface Mix {
    level: number;
    pan: number;
    dly: number;
    rev: number;
    mute: boolean;
    solo: boolean;
}

/* The part of a song the engine reads */
export type EngineSong = Pick<Song, "bpm" | "swing" | "root" | "scale" | "prog" | "duck" | "sound" | "scenes">;

export interface SongMessage {
    t: "song";
    song: EngineSong;
    samples?: Float32Array[];
    texture?: Float32Array | null;
    scene?: number;
    wait?: boolean;
}

export type Command =
    | { t: "waves"; waves: Waves }
    | SongMessage
    | { t: "data"; song: EngineSong }
    | { t: "sample"; index: number; sample: Float32Array }
    | { t: "tracks"; tracks: Mix[] }
    | { t: "scene"; scene: number }
    | { t: "play"; delay?: number; arrange?: number[] }
    | { t: "stop" }
    | { t: "record"; on: boolean; latency: number }
    | { t: "hit"; track: number; vel: number; roll?: number }
    | { t: "roll"; on: true; track: number; vel: number; rate: number; id: number }
    | { t: "roll"; on: false; id: number }
    | { t: "noteOn"; track: number; degree: number; chord?: ChordType; vel: number; slide?: boolean; id: number }
    | { t: "noteOff"; id: number }
    | { t: "fx"; echo: number; space: number }
    | { t: "stutter"; on: boolean };

export interface StepEvent {
    t: "step";
    step: number;
    bar: number;
    scene: number;
    queued: number;
    frame: number;
    time: number;
}

export interface RecordedStep {
    t: "rec";
    track: number;
    step: number;
    scene: number;
    data: Partial<Record<"v" | "p" | "r" | "n" | "l" | "s", number>> & { c?: ChordType };
}

export type EngineEvent =
    | StepEvent
    | RecordedStep
    | { t: "meter"; peaks: number[]; master: [number, number]; playing: boolean }
    | { t: "end" }
    | { t: "error"; error: string };
