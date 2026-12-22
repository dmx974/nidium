/* One edit of one picture: plain data, what the history keeps and the GPU reads. */
import { HUES, SLIDERS } from "./catalog.ts";
import type { ScalarKey } from "./catalog.ts";
import type { Point, Rect } from "./geometry.ts";

export interface Crop {
    aspect: string;
    rect: Rect;
    angle: number;
    persV: number;
    persH: number;
    /* Quarter turns */
    turn: number;
    flip: boolean;
}

export interface Stroke {
    /* u, v of each dab, in the source picture */
    p: number[];
    size: number;
    erase: boolean;
}

export type MaskType = "brush" | "linear" | "radial";

export interface Mask {
    type: MaskType;
    exposure: number;
    contrast: number;
    saturation: number;
    temp: number;
    invert: boolean;
    /* linear */
    a: Point;
    b: Point;
    /* radial */
    c: Point;
    rx: number;
    ry: number;
    feather: number;
    /* brush */
    strokes: Stroke[];
    size: number;
    erase: boolean;
}

export interface Wheel { x: number; y: number; l: number }
export interface Mixed { h: number; s: number; l: number }
export interface Split { shadowHue: number; shadowAmount: number; highHue: number; highAmount: number; balance: number }
export type Zone = "shadows" | "mids" | "highs";
export type Curve = Point[];

export interface Settings extends Record<ScalarKey, number> {
    border: number;
    leak: number;
    blur: number;
    blurAmount: number;
    blurSize: number;
    blurX: number;
    blurY: number;
    blurAngle: number;
    /* All, red, green, blue */
    curves: Curve[];
    mix: Mixed[];
    grade: Record<Zone, Wheel>;
    split: Split;
    look: number;
    lookStrength: number;
    crop: Crop;
    masks: Mask[];
}

export const MASK_MAX = 4;

export const straightCurve = (): Curve => [[0, 0], [1, 1]];
export const fullCrop = (): Crop => ({ aspect: "original", rect: [0, 0, 1, 1], angle: 0, persV: 0, persH: 0, turn: 0, flip: false });

export function defaults(): Settings {
    const scalars = Object.fromEntries(Object.values(SLIDERS).map((s) => [s.id, s.def])) as Record<ScalarKey, number>;
    return {
        ...scalars,
        border: 0, leak: 0, blur: 0, blurAmount: 50, blurSize: 30, blurX: 0.5, blurY: 0.55, blurAngle: 0,
        curves: [straightCurve(), straightCurve(), straightCurve(), straightCurve()],
        mix: HUES.map(() => ({ h: 0, s: 0, l: 0 })),
        grade: { shadows: { x: 0, y: 0, l: 0 }, mids: { x: 0, y: 0, l: 0 }, highs: { x: 0, y: 0, l: 0 } },
        split: { shadowHue: 215, shadowAmount: 0, highHue: 40, highAmount: 0, balance: 0 },
        look: -1, lookStrength: 100,
        crop: fullCrop(),
        masks: []
    };
}

/* A deep copy of plain data. Also turns a reactive proxy into plain objects, which the GPU code reads */
export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function newMask(type: MaskType): Mask {
    return {
        type, exposure: type == "linear" ? -0.6 : 0.6, contrast: 0, saturation: 0, temp: 0, invert: false,
        a: [0.5, 0.15], b: [0.5, 0.55], c: [0.5, 0.5], rx: 0.28, ry: 0.28, feather: 0.55,
        strokes: [], size: 0.07, erase: false
    };
}

/* What copy/paste and presets carry: everything that does not belong to one picture */
export type Portable = Omit<Settings, "crop" | "masks" | "blurX" | "blurY">;

export function portable(settings: Settings): Portable {
    const { crop, masks, blurX, blurY, ...rest } = copy(settings);
    return rest;
}

export function applyPortable(settings: Settings, preset: Portable): Settings {
    return { ...settings, ...copy(preset) };
}
