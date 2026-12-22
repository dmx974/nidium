/*
    The test chart of the self test: flat patches of known colors, a grey ramp, an edge and a noisy patch,
    drawn by numbers so that each adjustment has something to move.
*/
import { createSource, mipmaps } from "../src/gpu/textures.ts";
import type { Pixels, Source } from "../src/gpu/textures.ts";
import type { Pipelines } from "../src/gpu/pipelines.ts";

export const W = 256, H = 192;

/* Patches: name, x, y, width, height, color */
export const PATCHES = {
    red: [0, 0, 64, 48, [200, 40, 40]],
    blue: [64, 0, 64, 48, [40, 70, 200]],
    dull: [128, 0, 64, 48, [140, 120, 105]],
    grey: [192, 0, 64, 48, [118, 118, 118]],
    dark: [0, 48, 64, 48, [30, 30, 32]],
    bright: [64, 48, 64, 48, [225, 223, 220]],
    haze: [128, 48, 64, 48, [160, 165, 175]],
    noisy: [192, 48, 64, 48, [110, 110, 110]],
    center: [96, 96, 64, 48, [100, 100, 100]]
} as const;

export type Patch = keyof typeof PATCHES;

export function chart(): Uint8Array {
    const data = new Uint8Array(W * H * 4);
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const put = (x: number, y: number, r: number, g: number, b: number) => data.set([r, g, b, 255], (y * W + x) * 4);
    /* A grey ramp everywhere, then the patches over it, then stripes at the bottom */
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, x, x, x);
    for (const [px, py, w, h, color] of Object.values(PATCHES)) {
        for (let y = py; y < py + h; y++) for (let x = px; x < px + w; x++) {
            const n = color === PATCHES.noisy[4] ? Math.round((random() - 0.5) * 40) : 0;
            put(x, y, color[0] + n, color[1] + n, color[2] + n);
        }
    }
    for (let y = 160; y < H; y++) for (let x = 0; x < W; x++) {
        const v = (x >> 3) & 1 ? 180 : 70;
        put(x, y, v, v, v);
    }
    return data;
}

export function chartSource(pipelines: Pipelines): Source {
    const source = createSource(pipelines.gpu, "chart", W, H);
    pipelines.gpu.queue.writeTexture({ texture: source.texture }, chart(), { bytesPerRow: W * 4, rowsPerImage: H }, [W, H]);
    mipmaps(pipelines, source);
    return source;
}

export interface Measure { r: number; g: number; b: number; luma: number; spread: number; chroma: number }

/* The middle of a rectangle: means, the spread of the luminance, the chroma */
export function measure(p: Pixels, x: number, y: number, w: number, h: number): Measure {
    const x0 = Math.round((x + w * 0.2) * p.width / W), x1 = Math.round((x + w * 0.8) * p.width / W);
    const y0 = Math.round((y + h * 0.2) * p.height / H), y1 = Math.round((y + h * 0.8) * p.height / H);
    let r = 0, g = 0, b = 0, square = 0, n = 0;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++, n++) {
        const o = (j * p.width + i) * 4;
        r += p.data[o];
        g += p.data[o + 1];
        b += p.data[o + 2];
        square += (0.2126 * p.data[o] + 0.7152 * p.data[o + 1] + 0.0722 * p.data[o + 2]) ** 2;
    }
    r /= n;
    g /= n;
    b /= n;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return { r, g, b, luma, spread: Math.sqrt(Math.max(0, square / n - luma * luma)), chroma: Math.max(r, g, b) - Math.min(r, g, b) };
}

export function patch(p: Pixels, name: Patch): Measure {
    const [x, y, w, h] = PATCHES[name];
    return measure(p, x, y, w, h);
}
