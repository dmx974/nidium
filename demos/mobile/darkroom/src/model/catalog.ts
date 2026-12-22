/* The fixed lists of the editor: tools and their sliders, hues, looks, borders, aspects. */

export type ToolId = "light" | "color" | "effects" | "detail" | "curves" | "mix" | "grade" | "looks" | "crop" | "blur" | "masks" | "history";

export type ScalarKey = "exposure" | "contrast" | "highlights" | "shadows" | "whites" | "blacks" | "temp" | "tint" | "vibrance"
    | "saturation" | "clarity" | "dehaze" | "vignette" | "grain" | "leakAmount" | "sharpen" | "noise";

export interface Slider {
    readonly id: ScalarKey;
    readonly label: string;
    readonly min: number;
    readonly max: number;
    readonly def: number;
    readonly step: number;
    readonly unit?: string;
}

export interface Tool {
    readonly id: ToolId;
    readonly label: string;
    /* An icon of the fonts of the UI kit */
    readonly icon: string;
    readonly sliders: readonly Slider[];
}

export const TOOLS: readonly Tool[] = [
    { id: "light", icon: "ion-ios-sunny", label: "Light", sliders: [
        { id: "exposure", label: "Exposure", min: -5, max: 5, def: 0, step: 0.05, unit: "EV" },
        { id: "contrast", label: "Contrast", min: -100, max: 100, def: 0, step: 1 },
        { id: "highlights", label: "Highlights", min: -100, max: 100, def: 0, step: 1 },
        { id: "shadows", label: "Shadows", min: -100, max: 100, def: 0, step: 1 },
        { id: "whites", label: "Whites", min: -100, max: 100, def: 0, step: 1 },
        { id: "blacks", label: "Blacks", min: -100, max: 100, def: 0, step: 1 }
    ] },
    { id: "color", icon: "ion-waterdrop", label: "Color", sliders: [
        { id: "temp", label: "Warmth", min: -100, max: 100, def: 0, step: 1 },
        { id: "tint", label: "Tint", min: -100, max: 100, def: 0, step: 1 },
        { id: "vibrance", label: "Vibrance", min: -100, max: 100, def: 0, step: 1 },
        { id: "saturation", label: "Saturation", min: -100, max: 100, def: 0, step: 1 }
    ] },
    { id: "effects", icon: "ion-wand", label: "Effects", sliders: [
        { id: "clarity", label: "Clarity", min: -100, max: 100, def: 0, step: 1 },
        { id: "dehaze", label: "Dehaze", min: -100, max: 100, def: 0, step: 1 },
        { id: "vignette", label: "Vignette", min: -100, max: 100, def: 0, step: 1 },
        { id: "grain", label: "Grain", min: 0, max: 100, def: 0, step: 1 },
        { id: "leakAmount", label: "Leak strength", min: 0, max: 100, def: 70, step: 1 }
    ] },
    { id: "detail", icon: "ion-ios-glasses", label: "Detail", sliders: [
        { id: "sharpen", label: "Sharpening", min: 0, max: 100, def: 0, step: 1 },
        { id: "noise", label: "Noise reduction", min: 0, max: 100, def: 0, step: 1 }
    ] },
    { id: "curves", icon: "ion-stats-bars", label: "Curve", sliders: [] },
    { id: "mix", icon: "ion-ios-color-filter", label: "Mixer", sliders: [] },
    { id: "grade", icon: "ion-aperture", label: "Grading", sliders: [] },
    { id: "looks", icon: "ion-film-marker", label: "Looks", sliders: [] },
    { id: "crop", icon: "ion-crop", label: "Crop", sliders: [] },
    { id: "blur", icon: "ion-ios-circle-filled", label: "Focus", sliders: [] },
    { id: "masks", icon: "ion-paintbrush", label: "Local", sliders: [] },
    { id: "history", icon: "ion-clock", label: "History", sliders: [] }
];

export const SLIDERS = Object.fromEntries(TOOLS.flatMap((t) => t.sliders).map((s) => [s.id, s])) as Record<ScalarKey, Slider>;

export const HUES = [
    { name: "Red", color: "#ff5a52", at: 0 }, { name: "Orange", color: "#ff9a3d", at: 30 },
    { name: "Yellow", color: "#f4d23c", at: 58 }, { name: "Green", color: "#4fc46a", at: 120 },
    { name: "Aqua", color: "#3ccfc4", at: 180 }, { name: "Blue", color: "#4b8cff", at: 225 },
    { name: "Purple", color: "#9a6bff", at: 275 }, { name: "Magenta", color: "#ee5fc0", at: 320 }
];

export const BORDERS = ["None", "Print", "Film", "Card"];
export const LEAKS = ["None", "Ember", "Corner", "Halation", "Prism"];
export const BLURS = ["Off", "Tilt shift", "Lens"];
export interface Aspect { readonly id: string; readonly label: string; readonly ratio: number }
export const ASPECTS: readonly Aspect[] = [
    { id: "original", label: "Original", ratio: 0 }, { id: "free", label: "Free", ratio: -1 },
    { id: "1:1", label: "1:1", ratio: 1 }, { id: "4:5", label: "4:5", ratio: 4 / 5 },
    { id: "3:2", label: "3:2", ratio: 3 / 2 }, { id: "2:3", label: "2:3", ratio: 2 / 3 },
    { id: "16:9", label: "16:9", ratio: 16 / 9 }, { id: "9:16", label: "9:16", ratio: 9 / 16 }
];

/*
    The looks. Each is a recipe the develop shader applies on top of the user's settings, mixed by the strength:
    lift/gamma/gain per channel, saturation, contrast, fade (lifted black), split tint and a black and white mix.
*/
export interface Look {
    readonly name: string;
    readonly lift: readonly number[];
    readonly gamma: readonly number[];
    readonly gain: readonly number[];
    readonly sat: number;
    readonly contrast: number;
    readonly fade: number;
    readonly shadow: readonly number[];
    readonly high: readonly number[];
    readonly mono: number;
    readonly mix: readonly number[];
}

const L = (name: string, o: Partial<Look>): Look => Object.assign({
    name, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], sat: 1, contrast: 0, fade: 0,
    shadow: [0, 0, 0], high: [0, 0, 0], mono: 0, mix: [0.3, 0.59, 0.11]
}, o);

export const LOOKS: readonly Look[] = [
    L("Salt Flat", { lift: [0.03, 0.02, 0.01], gain: [1.06, 1.02, 0.95], sat: 0.82, contrast: 0.12, high: [0.03, 0.015, -0.02] }),
    L("Tinderbox", { gain: [1.12, 0.99, 0.86], gamma: [1.02, 0.99, 0.96], sat: 1.12, contrast: 0.3, shadow: [-0.01, 0.01, 0.05], high: [0.05, 0.01, -0.03] }),
    L("Nocturne", { gain: [0.9, 0.98, 1.12], gamma: [0.95, 0.98, 1.05], sat: 0.85, contrast: 0.25, shadow: [-0.02, 0.01, 0.07] }),
    L("Paper Moon", { mono: 1, mix: [0.35, 0.5, 0.15], contrast: 0.05, fade: 0.07, high: [0.02, 0.012, -0.01], shadow: [0.0, 0.0, 0.015] }),
    L("Harbor Fog", { fade: 0.11, sat: 0.62, contrast: -0.15, shadow: [-0.01, 0.015, 0.03], gain: [0.97, 1.0, 1.02] }),
    L("Amber Hour", { gain: [1.14, 1.02, 0.84], sat: 1.05, fade: 0.04, shadow: [0.04, 0.01, -0.01], high: [0.04, 0.02, -0.03] }),
    L("Slate", { sat: 0.45, contrast: 0.22, gain: [0.96, 1.0, 1.05], fade: 0.03 }),
    L("Verdigris", { shadow: [-0.04, 0.045, 0.045], high: [0.05, 0.015, -0.035], sat: 1.06, contrast: 0.18 }),
    L("Rosewater", { gain: [1.08, 0.98, 1.0], fade: 0.08, sat: 0.9, contrast: -0.08, high: [0.035, -0.005, 0.02] }),
    L("Cinder", { mono: 1, mix: [0.5, 0.4, 0.1], contrast: 0.55, lift: [-0.02, -0.02, -0.02] }),
    L("Meadowlark", { gain: [1.02, 1.05, 0.92], sat: 1.18, contrast: 0.1, shadow: [0.0, 0.02, -0.01] }),
    L("Ultramarine", { gain: [0.86, 0.98, 1.2], sat: 1.1, contrast: 0.2, high: [-0.02, 0.01, 0.04] }),
    L("Silverline", { mono: 1, mix: [0.2, 0.65, 0.15], contrast: 0.25, high: [0.0, 0.006, 0.015], fade: 0.02 }),
    L("Soot", { mono: 0.8, mix: [0.3, 0.55, 0.15], contrast: 0.35, fade: 0.09, shadow: [0.015, 0.0, -0.01] }),
    L("Driftwood", { sat: 0.7, fade: 0.09, gain: [1.05, 1.0, 0.93], gamma: [1.02, 1.0, 0.97], contrast: 0.04 }),
    L("Signal", { sat: 1.4, contrast: 0.35, lift: [-0.015, -0.015, -0.015], gain: [1.03, 1.0, 1.02] })
];
