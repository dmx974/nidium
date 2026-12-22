/*
    The geometry of an edit: quarter turns, mirror, straighten, perspective and crop, as one 3x3 homography
    from the output (0..1) to the source (0..1). Nothing is resampled but by the shader that reads it.
*/

import type { Crop } from "./settings.ts";

export type Matrix = number[];
export type Point = [number, number];
export type Rect = [number, number, number, number];

export function multiply(a: Matrix, b: Matrix): Matrix {
    const r = new Array(9);
    for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
}

export function invert(m: Matrix): Matrix {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
    const k = 1 / (a * A + b * B + c * C);
    return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
}

export function apply(m: Matrix, x: number, y: number): Point {
    const w = m[6] * x + m[7] * y + m[8];
    return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/* The size of the picture once turned by quarters */
export function oriented(crop: Crop, w: number, h: number): Point {
    return crop.turn & 1 ? [h, w] : [w, h];
}

/* Frame (oriented picture, 0..1) to source (0..1), for a zoom that keeps the corners of the crop inside */
function frameMatrix(crop: Crop, w: number, h: number, zoom: number): Matrix {
    const [W, H] = oriented(crop, w, h);
    const rad = crop.angle * Math.PI / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const [rx, ry, rw, rh] = crop.rect;
    const cx = (rx + rw / 2 - 0.5) * W, cy = (ry + rh / 2 - 0.5) * H;
    /* Centered pixels: zoom about the center of the crop, rotate, then lean */
    const toPixels = [W, 0, -W / 2, 0, H, -H / 2, 0, 0, 1];
    const zoomAt = [1 / zoom, 0, cx * (1 - 1 / zoom), 0, 1 / zoom, cy * (1 - 1 / zoom), 0, 0, 1];
    const rotate = [c, s, 0, -s, c, 0, 0, 0, 1];
    const lean = [1, 0, 0, 0, 1, 0, crop.persH * 0.0035 / W, crop.persV * 0.0035 / H, 1];
    const toUv = [1 / W, 0, 0.5, 0, 1 / H, 0.5, 0, 0, 1];
    let m = multiply(toUv, multiply(lean, multiply(rotate, multiply(zoomAt, toPixels))));
    /* Oriented to source: mirror, then the quarter turns */
    const flip = crop.flip ? [-1, 0, 1, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const turns = [
        [1, 0, 0, 0, 1, 0, 0, 0, 1],
        [0, 1, 0, -1, 0, 1, 0, 0, 1],
        [-1, 0, 1, 0, -1, 1, 0, 0, 1],
        [0, -1, 1, 1, 0, 0, 0, 0, 1]
    ][crop.turn & 3];
    return multiply(turns, multiply(flip, m));
}

/* The least zoom (>= 1) with which the whole crop rectangle shows picture */
function coverZoom(crop: Crop, w: number, h: number): number {
    if (crop.angle == 0 && crop.persV == 0 && crop.persH == 0) return 1;
    const [rx, ry, rw, rh] = crop.rect;
    const inside = (zoom: number): boolean => {
        const m = frameMatrix(crop, w, h, zoom);
        for (const [x, y] of [[rx, ry], [rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]] as Point[]) {
            const [u, v] = apply(m, x, y);
            if (u < -1e-5 || v < -1e-5 || u > 1.00001 || v > 1.00001) return false;
        }
        return true;
    };
    let lo = 1, hi = 1;
    while (!inside(hi) && hi < 16) hi *= 1.5;
    for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (inside(mid)) hi = mid; else lo = mid;
    }
    return hi;
}

/*
    What the edit of a source of w x h shows: the size of the output in pixels, the matrix from output to
    source, the one back (for what is stored in the source), and the matrix of the whole frame (crop tool).
*/
export interface Layout {
    width: number;
    height: number;
    frameWidth: number;
    frameHeight: number;
    /* Output (0..1) to source (0..1), and back */
    matrix: Matrix;
    inverse: Matrix;
    /* The whole turned frame to source, for the crop tool */
    frame: Matrix;
}

export function layoutOf(crop: Crop, w: number, h: number): Layout {
    const [W, H] = oriented(crop, w, h);
    const zoom = coverZoom(crop, w, h);
    const frame = frameMatrix(crop, w, h, zoom);
    const [rx, ry, rw, rh] = crop.rect;
    const matrix = multiply(frame, [rw, 0, rx, 0, rh, ry, 0, 0, 1]);
    return {
        width: Math.max(1, Math.round(W * rw)), height: Math.max(1, Math.round(H * rh)),
        frameWidth: W, frameHeight: H, matrix, inverse: invert(matrix), frame
    };
}

/* A crop rectangle of this ratio (width / height in pixels), centered, as large as fits */
export function fitAspect(ratio: number, W: number, H: number): Rect {
    if (ratio <= 0) return [0, 0, 1, 1];
    let w = 1, h = W / (ratio * H);
    if (h > 1) { h = 1; w = ratio * H / W; }
    return [(1 - w) / 2, (1 - h) / 2, w, h];
}
