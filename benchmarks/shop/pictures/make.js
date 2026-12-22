/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The pictures of the products: node shop/pictures/make.js writes jpg/<number>.jpg next to it (two or
    three minutes, once, on every core but four), the ones that are missing. Some again: make.js 12,40. Each one is a scene lit by a window and a lamp, one ray at a time.
*/

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import jpeg from "jpeg-js";

import { COLORS, KINDS, PICTURES, VIEWS } from "../shared/catalog.js";
import { SHAPES, material, scene } from "./shapes.js";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "jpg");
const SIZE = 256;
/* The rays of a pixel */
const RAYS = [[0.125, 0.375], [0.625, 0.125], [0.375, 0.875], [0.875, 0.625]];
const FAR = 14;

const { abs, cos, exp, hypot, max, min, sin } = Math;
const clamp = (value) => max(0, min(1, value));
const linear = (value) => (value / 255) ** 2.2;
const unit = (x, y, z) => { const n = hypot(x, y, z); return [x / n, y / n, z / n]; };

const KEY = unit(-0.62, 0.85, 0.55);
const RIM = unit(0.9, 0.35, -0.5);

function march(shape, ox, oy, oz, dx, dy, dz, from, to) {
    for (let t = from, step = 0; step < 90 && t < to; step++) {
        const d = scene(shape, ox + dx * t, oy + dy * t, oz + dz * t);
        if (d < 0.0012) return t;
        t += d * 0.9;
    }
    return Infinity;
}

function shadow(shape, x, y, z) {
    let light = 1;
    for (let t = 0.03, step = 0; step < 26 && t < 4; step++) {
        const d = scene(shape, x + KEY[0] * t, y + KEY[1] * t, z + KEY[2] * t);
        light = min(light, 7 * d / t);
        if (light < 0.01) return 0;
        t += max(0.03, d);
    }
    return light;
}

function hidden(shape, x, y, z, nx, ny, nz) {
    let sum = 0;
    for (let i = 1; i <= 4; i++) {
        const t = 0.09 * i;
        sum += (t - scene(shape, x + nx * t, y + ny * t, z + nz * t)) / 2 ** i;
    }
    return clamp(1 - 2.4 * sum);
}

/* What is around: a soft box above, a wall */
function around(y, x) {
    const box = clamp((y - 0.45) * 5) * clamp(1.4 - abs(x + 0.35) * 1.7);
    return 0.34 + 0.3 * y + 1.5 * box;
}

function render(kind, color, view) {
    const shape = SHAPES[kind.id];
    const base = color.rgb.map(linear);
    /* The backdrop: a pale tint of the color */
    const wall = base.map((part) => 0.62 + 0.2 * part);
    const turn = -0.62 + view * 0.17, height = 1.75 + 0.35 * (view % 3);
    const eye = [sin(turn) * 4.7, height, cos(turn) * 4.7];
    const f = unit(-eye[0], 0.86 - eye[1], -eye[2]);
    const r = unit(-f[2], 0, f[0]);
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const data = new Uint8Array(SIZE * SIZE * 4);

    for (let py = 0; py < SIZE; py++) {
        for (let px = 0; px < SIZE; px++) {
            let red = 0, green = 0, blue = 0;

            for (const [ax, ay] of RAYS) {
                const sx = ((px + ax) / SIZE * 2 - 1) * 0.29, sy = (1 - (py + ay) / SIZE * 2) * 0.29;
                const [dx, dy, dz] = unit(f[0] + r[0] * sx + u[0] * sy, f[1] + r[1] * sx + u[1] * sy, f[2] + r[2] * sx + u[2] * sy);
                const t = march(shape, ...eye, dx, dy, dz, 2, FAR);
                const back = 1.02 - 0.16 * hypot(sx, sy) / 0.29;
                let c = wall.map((part) => part * back);

                if (t < Infinity) {
                    const x = eye[0] + dx * t, y = eye[1] + dy * t, z = eye[2] + dz * t;
                    scene(shape, x, y, z);
                    const id = material.id, e = 0.002;
                    const [nx, ny, nz] = unit(
                        scene(shape, x + e, y, z) - scene(shape, x - e, y, z),
                        scene(shape, x, y + e, z) - scene(shape, x, y - e, z),
                        scene(shape, x, y, z + e) - scene(shape, x, y, z - e));
                    const lit = clamp(nx * KEY[0] + ny * KEY[1] + nz * KEY[2]) * shadow(shape, x + nx * 0.01, y + ny * 0.01, z + nz * 0.01);
                    const open = hidden(shape, x, y, z, nx, ny, nz);

                    if (id === -1) {
                        /* The floor goes into the wall */
                        const seen = exp(-0.09 * max(0, hypot(x, z) - 0.6) ** 2);
                        const floor = 0.36 + 0.42 * open + 0.34 * lit;
                        c = wall.map((part, i) => c[i] * (1 - seen) + part * floor * seen);
                    } else {
                        const own = [base, [0.02, 0.02, 0.023], [0.6, 0.58, 0.55], [1, 0.82, 0.52], [0.82, 0.8, 0.76]][id];
                        const metal = id === 2 ? 0.85 : 0;
                        const facing = -(dx * nx + dy * ny + dz * nz);
                        const [mx, my] = [dx + 2 * facing * nx, dy + 2 * facing * ny];
                        const mz = dz + 2 * facing * nz;
                        const sky = around(my, mx) * (0.35 + 0.65 * open);
                        const shine = clamp(mx * KEY[0] + my * KEY[1] + mz * KEY[2]) ** (id === 1 ? 60 : 34);
                        const edge = 0.045 + 0.6 * (1 - clamp(facing)) ** 5;
                        const rim = clamp(nx * RIM[0] + ny * RIM[1] + nz * RIM[2]) * 0.22;
                        const soft = (0.4 + 0.22 * ny) * open + 1.0 * lit + rim;
                        c = own.map((part) => id === 3 ? part * 1.35
                            : part * (soft * (1 - metal) + sky * metal) + (sky * edge + shine * (lit > 0 ? 0.55 : 0)) * (metal ? part : 1));
                    }
                }

                red += c[0]; green += c[1]; blue += c[2];
            }

            const at = (py * SIZE + px) * 4;
            [red, green, blue].forEach((sum, i) => {
                const v = sum / RAYS.length;
                /* A curve that keeps the lights from burning */
                data[at + i] = 255 * clamp(v * (1 + v / 3.2) / (1 + v) * 1.42) ** (1 / 2.2) + 0.5;
            });
            data[at + 3] = 255;
        }
    }

    return jpeg.encode({ data, width: SIZE, height: SIZE }, 86).data;
}

if (isMainThread) {
    const only = process.argv[2]?.split(",").map(Number);
    const numbers = only ?? Array.from({ length: PICTURES }, (_, number) => number).filter((number) => !existsSync(join(OUT, `${number}.jpg`)));
    const threads = min(numbers.length, max(1, min(16, availableParallelism() - 4)));
    let done = 0;

    mkdirSync(OUT, { recursive: true });
    for (let thread = 0; thread < threads; thread++) {
        new Worker(fileURLToPath(import.meta.url), { workerData: numbers.filter((_, i) => i % threads === thread) })
            .on("message", () => { if (++done % 100 === 0 || done === numbers.length) console.log(`${done} of ${numbers.length}`); });
    }
} else {
    for (const number of workerData) {
        const kind = KINDS[Math.floor(number / VIEWS / COLORS.length)];
        const color = COLORS[Math.floor(number / VIEWS) % COLORS.length];
        writeFileSync(join(OUT, `${number}.jpg`), render(kind, color, number % VIEWS));
        parentPort.postMessage(number);
    }
}
