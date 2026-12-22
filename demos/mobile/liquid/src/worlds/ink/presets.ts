/* The four inks: how the water moves, the colors, what they are seen on. */
import type { Look } from "../../gpu/post.ts";
import type { PresetInfo, WorldInfo } from "../world.ts";
import { PARAMS } from "./shared.wgsl.ts";

type Color = readonly [number, number, number];
type Mix = readonly [number, number, number, number];

export interface Preset extends PresetInfo {
    readonly look: Look;
    /** What the speed loses per second, how eddies are kept, how the ink rises, how the water wanders */
    readonly drag: number;
    readonly eddies: number;
    readonly rise: number;
    readonly wander: number;
    /** What the ink loses per second, what a finger leaves per second */
    readonly fade: number;
    readonly flow: number;
    readonly under: Color;
    /** Paper, light, oil, smoke */
    readonly seen: Mix;
    readonly inks: readonly [Color, Color, Color, Color];
}

/** What a color takes from white: on paper inks take light, they don't give it */
const taken = (r: number, g: number, b: number): Color => [-Math.log(r), -Math.log(g), -Math.log(b)];

export const PRESETS: readonly Preset[] = [
    {
        name: "Paper", colors: ["#e8543a", "#1c2c5e"], bright: true,
        drag: 0.55, eddies: 5, rise: 0, wander: 0.16, fade: 0.05, flow: 7,
        under: [0.93, 0.895, 0.825], seen: [1, 0, 0, 0],
        inks: [taken(0.06, 0.11, 0.34), taken(0.88, 0.13, 0.07), taken(0.05, 0.055, 0.08), taken(0.95, 0.52, 0.08)],
        look: { exposure: 1.0, glow: 0.0, saturation: 1.1, plain: 1, vignette: 0.22, grain: 0.014 }
    },
    {
        name: "Neon", colors: ["#ff3d9a", "#2433ff"],
        drag: 0.35, eddies: 9, rise: 0, wander: 0.24, fade: 0.09, flow: 7,
        under: [0.005, 0.004, 0.014], seen: [0, 1, 0, 0],
        inks: [[1.0, 0.07, 0.42], [0.14, 0.26, 1.0], [0.0, 0.85, 0.80], [1.0, 0.36, 0.05]],
        look: { exposure: 0.95, glow: 0.9, saturation: 1.08, plain: 0, vignette: 0.4, grain: 0.022 }
    },
    {
        name: "Oil", colors: ["#6fe0c4", "#7a2a8c"],
        drag: 0.45, eddies: 3, rise: 0, wander: 0.14, fade: 0.05, flow: 5,
        under: [0.010, 0.011, 0.016], seen: [0, 0, 1, 0],
        inks: [[0.95, 0.75, 0.85], [0.65, 0.95, 0.95], [1.0, 0.85, 0.60], [0.75, 0.75, 1.0]],
        look: { exposure: 1.0, glow: 0.5, saturation: 1.15, plain: 0, vignette: 0.45, grain: 0.020 }
    },
    {
        name: "Smoke", colors: ["#ffc58a", "#3b4a63"],
        drag: 0.25, eddies: 10, rise: 0.22, wander: 0.22, fade: 0.07, flow: 7,
        under: [0.030, 0.042, 0.070], seen: [0, 0, 0, 1],
        inks: [[1.0, 0.80, 0.60], [0.70, 0.82, 1.0], [0.95, 0.92, 0.88], [1.0, 0.62, 0.42]],
        look: { exposure: 1.0, glow: 0.5, saturation: 1.05, plain: 0, vignette: 0.45, grain: 0.024 }
    }
];

/** The numbers of the shaders a preset gives */
export function pack(p: Preset): Float32Array {
    const packed = new Float32Array(PARAMS.count);
    packed.set([0, p.drag, p.eddies, p.rise], PARAMS.flow);
    packed.set([0, 1, p.flow, 0, p.fade, 0, 0, p.wander, ...p.under, 0], PARAMS.touch);
    packed.set([...p.seen, ...p.inks.flatMap((color) => [...color, 0])], PARAMS.look);
    return packed;
}

export const INK_INFO: WorldInfo = {
    id: "ink",
    title: "Ink",
    hint: "Draw slowly, then stir what you drew",
    presets: PRESETS,
    knobs: [
        { key: "brush", label: "Brush", initial: 0.4 },
        { key: "swirl", label: "Swirl", initial: 0.45 },
        { key: "light", label: "Light", initial: 0.5 }
    ],
    pad: { label: "Current", x: { key: "sideways", label: "Side", initial: 0.5 }, y: { key: "upward", label: "Up", initial: 0.5 } },
    path(index, time, touch) {
        const a = time * (index ? 0.62 : 0.47) + index * 2.2;
        const wide = 0.24 + 0.14 * Math.sin(time * 0.19 + index);
        touch.tx = 0.5 + wide * 1.3 * Math.sin(a * 1.9 + index);
        touch.ty = 0.44 + wide * 0.95 * Math.sin(a * 1.27 + 0.4 + 0.6 * Math.sin(a * 0.6));
        return 0.7 * Math.max(0, Math.min(1, 1.6 * Math.sin(time * 0.55 + index * 2.6) + 0.5));
    }
};
