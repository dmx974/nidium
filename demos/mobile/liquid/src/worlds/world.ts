/*
 * What a world is, for the engine that runs it and for the interface that shows it. |WorldInfo| is only data: the
 * names, the controls, the light. |World| lives on a GPU device, and goes with it.
 */
import type { Counter } from "../gpu/counter.ts";
import type { Gpu } from "../gpu/device.ts";
import type { Look } from "../gpu/post.ts";
import type { Touch } from "../input/touches.ts";

/** From what a phone does to what a desktop does */
export type Level = 0 | 1 | 2 | 3;

/** The phone was turned a quarter: 1 to the left, 2 back */
export type Turn = 0 | 1 | 2;

export type WorldId = "liquid" | "ink" | "galaxy" | "growth";

/** The picture a world draws, |scale| pixels per point */
export interface View {
    readonly width: number;
    readonly height: number;
    readonly scale: number;
    readonly scene: GPUTexture;
}

/** A frame, for a world */
export interface FrameContext {
    time: number;
    dt: number;
    /** 1 while it plays by itself, 0 while someone does */
    attract: number;
    /** Where the fingers are from the middle: the eye follows them a little */
    leanX: number;
    leanY: number;
    /** The level of the sound and its attacks, 0 to 1 */
    level: number;
    beat: number;
}

export interface PresetInfo {
    readonly name: string;
    /** The two colors of its button. The first one is the accent of the controls */
    readonly colors: readonly [string, string];
    /** Its picture is as light as paper: what is written on it is dark */
    readonly bright?: boolean;
}

/** Something a control changes, from 0 to 1 */
export interface Parameter {
    readonly key: string;
    readonly label: string;
    readonly initial: number;
}

export interface WorldInfo {
    readonly id: WorldId;
    readonly title: string;
    /** What fingers do there */
    readonly hint: string;
    readonly presets: readonly PresetInfo[];
    readonly knobs: readonly Parameter[];
    /** The two parameters of the pad: across, and up */
    readonly pad: { readonly label: string; readonly x: Parameter; readonly y: Parameter };
    /** Where the invisible finger |index| goes at |time|: it writes in |touch|, and returns its force */
    path(index: number, time: number, touch: Touch): number;
}

export interface World {
    /** The light the picture tends to */
    readonly look: Look;
    /** What it counts, to a word */
    readonly detail: string;
    /** The speed of the matter, 0 to 1: the sound listens to it */
    readonly speed: number;
    /** Particles that had to be caught because they weren't numbers anymore. 0, or something is wrong */
    readonly lost: number;
    readonly counter: Counter;
    /** The view has another size. Called at each frame while the window is dragged */
    resize(view: View, turn: Turn): void;
    setPreset(index: number, now: boolean): void;
    set(key: string, value: number): void;
    setLevel(level: Level): void;
    reset(): void;
    /** Moves the matter and draws it in the scene */
    frame(encoder: GPUCommandEncoder, frame: FrameContext): void;
}

export interface WorldKind {
    readonly info: WorldInfo;
    create(gpu: Gpu, level: Level): Promise<World>;
}

/** The parameters of a world as they are when it's first seen */
export function initialValues(info: WorldInfo): Record<string, number> {
    return Object.fromEntries([...info.knobs, info.pad.x, info.pad.y].map((p) => [p.key, p.initial]));
}
