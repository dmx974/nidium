/* The four skies: their shape, their colors, how one looks at them. */
import type { Look } from "../../gpu/post.ts";
import type { PresetInfo, WorldInfo } from "../world.ts";
import { PARAMS } from "./stars.wgsl.ts";

type Color = readonly [number, number, number];

export enum Shape { Spiral, Nebula, Ring, Collision }

export interface Preset extends PresetInfo {
    readonly look: Look;
    readonly shape: Shape;
    /** How far the eye is, and how it's held (radians): the shape goes along the height of a phone */
    readonly far: number;
    readonly roll: number;
    readonly pitch: number;
    readonly light: number;
    readonly gas: number;
    readonly dust: number;
    readonly lights: readonly [core: Color, warm: Color, cool: Color, spark: Color];
    readonly gasColor: Color;
    readonly sky: Color;
}

export const PRESETS: readonly Preset[] = [
    {
        name: "Spiral", colors: ["#8fb8ff", "#c77b3c"], shape: Shape.Spiral,
        far: 2.25, roll: 0.95, pitch: 0.95, light: 0.85, gas: 0.8, dust: 0.75,
        lights: [[1.0, 0.80, 0.52], [1.0, 0.56, 0.30], [0.30, 0.50, 1.0], [1.0, 0.30, 0.45]],
        gasColor: [0.16, 0.20, 0.50], sky: [0.006, 0.008, 0.020],
        look: { exposure: 1.0, glow: 0.65, saturation: 1.12, plain: 0, vignette: 0.35, grain: 0.022 }
    },
    {
        name: "Nebula", colors: ["#ff6fa8", "#0f6f7c"], shape: Shape.Nebula,
        far: 2.6, roll: 0.5, pitch: 0.4, light: 0.62, gas: 1.3, dust: 0.35,
        lights: [[1.0, 0.55, 0.22], [1.0, 0.18, 0.42], [0.06, 0.72, 0.78], [1.0, 0.88, 0.70]],
        gasColor: [0.42, 0.10, 0.30], sky: [0.008, 0.006, 0.018],
        look: { exposure: 1.0, glow: 0.7, saturation: 1.1, plain: 0, vignette: 0.35, grain: 0.022 }
    },
    {
        name: "Ring", colors: ["#ffd9a0", "#6a86a8"], shape: Shape.Ring,
        far: 2.35, roll: 1.02, pitch: 1.22, light: 0.62, gas: 0.12, dust: 0,
        lights: [[0.95, 0.60, 0.34], [1.0, 0.76, 0.50], [0.58, 0.70, 0.92], [0.95, 0.97, 1.0]],
        gasColor: [0.20, 0.16, 0.14], sky: [0.004, 0.006, 0.014],
        look: { exposure: 1.0, glow: 0.5, saturation: 1.05, plain: 0, vignette: 0.4, grain: 0.022 }
    },
    {
        name: "Collision", colors: ["#c48bff", "#ff8a4c"], shape: Shape.Collision,
        far: 2.3, roll: 0.8, pitch: 0.75, light: 0.85, gas: 0.8, dust: 0.45,
        lights: [[1.0, 0.86, 0.66], [1.0, 0.42, 0.24], [0.48, 0.32, 1.0], [0.40, 0.90, 1.0]],
        gasColor: [0.34, 0.12, 0.42], sky: [0.009, 0.005, 0.018],
        look: { exposure: 1.0, glow: 0.65, saturation: 1.12, plain: 0, vignette: 0.35, grain: 0.022 }
    }
];

/** The numbers a preset eases to: its light and its colors, then the eye */
export const EYE = PARAMS.count - PARAMS.look;

export function pack(p: Preset): Float32Array {
    const four = (color: Color): number[] => [...color, 0];
    return new Float32Array([p.gas, p.dust, p.light, 1, ...p.lights.flatMap(four), ...p.gasColor, p.shape == Shape.Ring ? 1 : 0, ...four(p.sky), p.far, p.roll, p.pitch]);
}

export const GALAXY: WorldInfo = {
    id: "galaxy",
    title: "Galaxy",
    hint: "Hold a finger to make a black hole",
    presets: PRESETS,
    knobs: [
        { key: "pull", label: "Pull", initial: 0.45 },
        { key: "blur", label: "Lens", initial: 0.3 },
        { key: "light", label: "Light", initial: 0.5 }
    ],
    pad: { label: "Orbit", x: { key: "yaw", label: "Around", initial: 0.5 }, y: { key: "pitch", label: "Above", initial: 0.5 } },
    path(index, time, touch) {
        const a = time * (index ? -0.35 : 0.42) + index * 3;
        touch.tx = 0.5 + 0.26 * Math.cos(a);
        touch.ty = 0.44 + 0.20 * Math.sin(a * 1.21);
        return 0.55 * Math.max(0, Math.min(1, 2.2 * Math.sin(time * 0.33 + index * 3.1) - 0.9));
    }
};
