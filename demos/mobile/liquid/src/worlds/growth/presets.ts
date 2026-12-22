/* The four growths: how their agents walk, what they are made of. */
import type { Look } from "../../gpu/post.ts";
import type { PresetInfo, WorldInfo } from "../world.ts";
import { PARAMS } from "./growth.wgsl.ts";

type Color = readonly [number, number, number];

export enum Ground { Stone, Lacquer, Earth, Smooth }

export interface Preset extends PresetInfo {
    readonly look: Look;
    /** How far an agent smells (cells of a field 400 wide), the angle of its noses, how it turns and moves */
    readonly nose: number;
    readonly angle: number;
    readonly turn: number;
    readonly pace: number;
    /** Of the trail: how it spreads, what stays of it at each step, how a family avoids the other */
    readonly spread: number;
    readonly stays: number;
    readonly avoid: number;
    readonly rise: number;
    readonly ground: Color;
    readonly rough: number;
    readonly pattern: Ground;
    readonly first: Color;
    readonly metal: number;
    readonly second: Color;
    readonly through: number;
    readonly tip: Color;
    readonly glow: number;
    readonly relief: number;
    readonly threads: number;
}

export const PRESETS: readonly Preset[] = [
    {
        name: "Coral", colors: ["#ff8a70", "#0e4f5c"],
        nose: 6.5, angle: 0.62, turn: 0.52, pace: 0.85, spread: 0.55, stays: 0.90, avoid: 0.9, rise: 0.05,
        ground: [0.012, 0.105, 0.135], rough: 0.75, pattern: Ground.Stone,
        first: [0.92, 0.23, 0.15], metal: 0, second: [0.93, 0.50, 0.30], through: 0.55,
        tip: [1.0, 0.50, 0.30], glow: 0.35, relief: 5.5, threads: 0.55,
        look: { exposure: 1.0, glow: 0.4, saturation: 1.1, plain: 0, vignette: 0.45, grain: 0.018 }
    },
    {
        name: "Gold", colors: ["#f2c05e", "#4a0f1a"],
        nose: 9, angle: 0.46, turn: 0.42, pace: 0.95, spread: 0.45, stays: 0.90, avoid: 1.4, rise: 0.06,
        ground: [0.050, 0.006, 0.012], rough: 0.10, pattern: Ground.Lacquer,
        first: [1.0, 0.66, 0.24], metal: 1, second: [0.32, 0.018, 0.035], through: 0.25,
        tip: [1.0, 0.55, 0.18], glow: 0.9, relief: 6.5, threads: 0.4,
        look: { exposure: 1.0, glow: 0.55, saturation: 1.05, plain: 0, vignette: 0.5, grain: 0.020 }
    },
    {
        name: "Moss", colors: ["#a8d65c", "#23421d"],
        nose: 4.5, angle: 0.8, turn: 0.70, pace: 0.65, spread: 0.75, stays: 0.915, avoid: 0.5, rise: 0.035,
        ground: [0.085, 0.050, 0.034], rough: 1, pattern: Ground.Earth,
        first: [0.13, 0.34, 0.055], metal: 0, second: [0.34, 0.42, 0.06], through: 0.7,
        tip: [0.75, 1.0, 0.30], glow: 0.35, relief: 4.5, threads: 0.9,
        look: { exposure: 1.05, glow: 0.35, saturation: 1.05, plain: 0, vignette: 0.45, grain: 0.022 }
    },
    {
        name: "Nerve", colors: ["#7ea2ff", "#2a0f4d"],
        nose: 13, angle: 0.36, turn: 0.33, pace: 1.2, spread: 0.35, stays: 0.88, avoid: 1.1, rise: 0.05,
        ground: [0.010, 0.007, 0.024], rough: 0.25, pattern: Ground.Smooth,
        first: [0.10, 0.13, 0.42], metal: 0, second: [0.36, 0.04, 0.34], through: 0.6,
        tip: [0.30, 0.62, 1.0], glow: 1.5, relief: 4.5, threads: 0.7,
        look: { exposure: 1.0, glow: 0.95, saturation: 1.05, plain: 0, vignette: 0.45, grain: 0.022 }
    }
];

/** The numbers of the shaders a preset gives */
export function pack(p: Preset): Float32Array {
    const packed = new Float32Array(PARAMS.count);
    packed.set([p.nose, p.angle, p.turn, p.pace, p.spread, p.stays, p.avoid, p.rise], PARAMS.sense);
    packed.set([...p.ground, p.rough, ...p.first, p.metal, ...p.second, p.through, ...p.tip, p.glow, p.relief, p.threads, p.pattern, 0], PARAMS.ground);
    return packed;
}

export const GROWTH: WorldInfo = {
    id: "growth",
    title: "Growth",
    hint: "Sow with a finger, and let it find its way",
    presets: PRESETS,
    knobs: [
        { key: "reach", label: "Reach", initial: 0.4 },
        { key: "seeds", label: "Seeds", initial: 0.45 },
        { key: "light", label: "Light", initial: 0.5 }
    ],
    pad: { label: "Sun", x: { key: "sunX", label: "Side", initial: 0.28 }, y: { key: "sunY", label: "Height", initial: 0.8 } },
    path(index, time, touch) {
        const a = time * (index ? 0.21 : 0.29) + index * 3.1;
        touch.tx = 0.5 + 0.36 * Math.sin(a * 1.7 + index * 1.3);
        touch.ty = 0.46 + 0.34 * Math.sin(a * 1.13 + 0.6);
        return 0.55 * Math.max(0, Math.min(1, 1.6 * Math.sin(time * 0.5 + index * 3) + 0.3));
    }
};
