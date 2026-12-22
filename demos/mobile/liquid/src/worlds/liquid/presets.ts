/* The four liquids: how each one moves, what it's made of, what it lies in, its light. */
import type { Look } from "../../gpu/post.ts";
import type { PresetInfo, WorldInfo } from "../world.ts";
import { PARAMS } from "./shared.wgsl.ts";

type Color = readonly [number, number, number];

/** What the bottom of the tray is made of (pattern() in shade.wgsl.ts) */
export enum Floor { Sand, Tiles, Lacquer, Basalt }

export interface Preset extends PresetInfo {
    readonly look: Look;
    readonly gravity: number;
    /** How it moves: resists being compressed, sticks to itself, holds together, slides on the walls, calms down */
    readonly stiffness: number;
    readonly viscosity: number;
    readonly cohesion: number;
    readonly slip: number;
    readonly damping: number;
    /** What it takes of each color, how it bends the light, the color and the amount of what floats in it */
    readonly absorb: Color;
    readonly bend: number;
    readonly murk: Color;
    readonly murkiness: number;
    readonly metal: number;
    readonly mirror: number;
    readonly heat: number;
    readonly foam: number;
    readonly caustics: number;
    readonly floor: Floor;
    readonly floorColors: readonly [Color, Color];
    readonly light: Color;
}

/** Particles in a cell of liquid at rest */
export const PER_CELL = 4;

export const PRESETS: readonly Preset[] = [
    {
        name: "Water", colors: ["#7fd6d2", "#0e6f86"], bright: true,
        gravity: 0.14, stiffness: 12, viscosity: 0.03, cohesion: -0.12, slip: 0.985, damping: 0.004,
        absorb: [0.115, 0.022, 0.016], bend: 1.33, murk: [0.05, 0.44, 0.48], murkiness: 0.030,
        metal: 0, mirror: 0.85, heat: 0, foam: 0.9, caustics: 0.95,
        floor: Floor.Sand, floorColors: [[0.86, 0.70, 0.54], [0.56, 0.36, 0.24]], light: [1.0, 0.95, 0.86],
        look: { exposure: 1.0, glow: 0.35, saturation: 1.08, plain: 0, vignette: 0.35, grain: 0.018 }
    },
    {
        name: "Honey", colors: ["#ffc145", "#b4520a"], bright: true,
        gravity: 0.12, stiffness: 12, viscosity: 1.15, cohesion: -0.4, slip: 0.72, damping: 0.03,
        absorb: [0.008, 0.075, 0.42], bend: 1.48, murk: [0.92, 0.42, 0.04], murkiness: 0.045,
        metal: 0, mirror: 0.9, heat: 0, foam: 0, caustics: 0.75,
        floor: Floor.Tiles, floorColors: [[0.93, 0.88, 0.78], [0.62, 0.50, 0.36]], light: [0.98, 0.91, 0.78],
        look: { exposure: 1.0, glow: 0.4, saturation: 1.08, plain: 0, vignette: 0.35, grain: 0.018 }
    },
    {
        name: "Mercury", colors: ["#c9b6ff", "#59636f"],
        gravity: 0.20, stiffness: 14, viscosity: 0.02, cohesion: -0.9, slip: 0.995, damping: 0.004,
        absorb: [0, 0, 0], bend: 2.6, murk: [0.55, 0.35, 0.95], murkiness: 0,
        metal: 1, mirror: 1, heat: 0, foam: 0, caustics: 0,
        floor: Floor.Lacquer, floorColors: [[0.020, 0.016, 0.034], [0.40, 0.17, 0.52]], light: [1.0, 0.97, 0.98],
        look: { exposure: 0.95, glow: 0.4, saturation: 1.05, plain: 0, vignette: 0.5, grain: 0.022 }
    },
    {
        name: "Lava", colors: ["#ff7a1c", "#3a0d06"],
        gravity: 0.11, stiffness: 12, viscosity: 0.85, cohesion: -0.35, slip: 0.8, damping: 0.02,
        absorb: [0.3, 0.8, 1.6], bend: 1.4, murk: [0.9, 0.16, 0.02], murkiness: 0.4,
        metal: 0, mirror: 0.06, heat: 1, foam: 0, caustics: 0,
        floor: Floor.Basalt, floorColors: [[0.10, 0.092, 0.10], [0.018, 0.015, 0.018]], light: [0.86, 0.88, 1.0],
        look: { exposure: 1.0, glow: 0.8, saturation: 1.0, plain: 0, vignette: 0.5, grain: 0.022 }
    }
];

/** The part of the numbers of the shaders a preset gives, in their order: from |matter| to |look| */
export function pack(preset: Preset): Float32Array {
    const packed = new Float32Array(PARAMS.count - PARAMS.matter);
    packed.set([
        preset.stiffness, PER_CELL, preset.viscosity, preset.cohesion,
        preset.slip, preset.damping, 0, 0.9,
        ...preset.absorb, preset.bend,
        ...preset.murk, preset.murkiness,
        ...preset.floorColors[0], preset.floor,
        ...preset.floorColors[1], preset.floor == Floor.Sand ? 1 : 0,
        ...preset.light, preset.metal,
        preset.heat, preset.foam, preset.caustics, preset.mirror
    ]);
    return packed;
}

export const LIQUID: WorldInfo = {
    id: "liquid",
    title: "Liquid",
    hint: "Push it, stir it, turn the phone to pour it",
    presets: PRESETS,
    knobs: [
        { key: "thickness", label: "Thick", initial: 0.35 },
        { key: "finger", label: "Finger", initial: 0.45 },
        { key: "light", label: "Light", initial: 0.5 }
    ],
    pad: { label: "Gravity", x: { key: "roll", label: "Side", initial: 0.5 }, y: { key: "tilt", label: "Tilt", initial: 0.3 } },
    path(index, time, touch) {
        const a = time * (index ? 0.43 : 0.61) + index * 2.4;
        touch.tx = 0.5 + 0.34 * Math.sin(a * 1.31 + index);
        touch.ty = 0.66 + 0.20 * Math.sin(a * 0.87 + 1.1);
        return 0.75 * Math.max(0, Math.min(1, 1.4 * Math.sin(time * 0.41 + index * 2.6) + 0.2));
    }
};
