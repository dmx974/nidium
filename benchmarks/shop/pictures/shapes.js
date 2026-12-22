/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The products as distances: how far (x, y, z) is from the closest surface. The floor is at y = 0, a
    product is about 2 high. Each one writes in |material| what is there: 0 its color, 1 dark, 2 metal,
    3 light (a shade, a flame), 4 white.
*/

export const material = { id: 0 };

const { abs, atan2, cos, hypot, max, min, sin } = Math;

/* {{{ Solids */
const cylinder = (x, y, z, radius, half, round) => {
    const dx = hypot(x, z) - radius + round, dy = abs(y) - half + round;
    return min(max(dx, dy), 0) + hypot(max(dx, 0), max(dy, 0)) - round;
};
const block = (x, y, z, a, b, c, round) => {
    const dx = abs(x) - a + round, dy = abs(y) - b + round, dz = abs(z) - c + round;
    return min(max(dx, dy, dz), 0) + hypot(max(dx, 0), max(dy, 0), max(dz, 0)) - round;
};
/* Around z */
const ring = (x, y, z, radius, thick) => hypot(hypot(x, y) - radius, z) - thick;
const segment = (x, y, z, ax, ay, az, bx, by, bz, radius) => {
    const px = x - ax, py = y - ay, pz = z - az, qx = bx - ax, qy = by - ay, qz = bz - az;
    const t = max(0, min(1, (px * qx + py * qy + pz * qz) / (qx * qx + qy * qy + qz * qz)));
    return hypot(px - qx * t, py - qy * t, pz - qz * t) - radius;
};
const melt = (a, b, k) => {
    const h = max(k - abs(a - b), 0) / k;
    return min(a, b) - h * h * k / 4;
};
/* A turned shape: its radius at each height */
const turned = (x, y, z, radiusAt, half, slope) => max((hypot(x, z) - radiusAt(y)) * slope, abs(y) - half);
/* }}} */

let best = 0;
const put = (distance, id) => {
    if (distance < best) {
        best = distance;
        material.id = id;
    }
};

export const SHAPES = {
    mug(x, y, z) {
        const wall = max(cylinder(x, y - 0.72, z, 0.62, 0.72, 0.06), -cylinder(x, y - 0.86, z, 0.54, 0.74, 0.05));
        const handle = max(ring(x - 0.66, y - 0.74, z, 0.36, 0.085), -(hypot(x, z) - 0.58));
        put(melt(wall, handle, 0.08), 0);
        put(cylinder(x, y - 1.12, z, 0.54, 0.02, 0.01), 1);
    },
    bottle(x, y, z) {
        const body = cylinder(x, y - 0.8, z, 0.42, 0.8, 0.14);
        const neck = cylinder(x, y - 1.66, z, 0.2, 0.2, 0.04);
        put(melt(body, neck, 0.28), 0);
        put(cylinder(x, y - 1.98, z, 0.23, 0.15, 0.04), 2);
        put(cylinder(x, y - 0.32, z, 0.424, 0.015, 0.005), 2);
    },
    vase(x, y, z) {
        const at = (h) => 0.38 + 0.26 * sin((h + 0.62) * 2.15) + 0.05 * h;
        const outside = turned(x, y - 0.95, z, at, 0.95, 0.62);
        put(max(outside, -turned(x, y - 1.1, z, (h) => at(h + 0.15) - 0.06, 0.95, 0.62)) - 0.015, 0);
    },
    lamp(x, y, z) {
        put(cylinder(x, y - 0.06, z, 0.46, 0.06, 0.03), 2);
        put(cylinder(x, y - 0.62, z, 0.035, 0.6, 0.01), 2);
        put(turned(x, y - 1.5, z, (h) => 0.52 - 0.42 * h, 0.42, 0.9) - 0.02, 0);
        put(cylinder(x, y - 1.07, z, 0.6, 0.012, 0.005), 3);
    },
    speaker(x, y, z) {
        put(block(x, y - 0.92, z, 0.6, 0.92, 0.46, 0.14), 0);
        put(cylinder(x, z - 0.46, y - 0.66, 0.42, 0.03, 0.02), 1);
        put(ring(x, y - 0.66, z - 0.49, 0.42, 0.03), 2);
        put(hypot(x, y - 0.66, (z - 0.4) * 1.2) - 0.17, 2);
        put(cylinder(x, z - 0.46, y - 1.38, 0.19, 0.03, 0.02), 1);
        put(ring(x, y - 1.38, z - 0.49, 0.19, 0.02), 2);
    },
    headphones(x, y, z) {
        const band = max(ring(x, y - 1.02, z, 0.78, 0.07), 0.98 - y);
        put(max(band, abs(z) - 0.06), 0);
        for (const side of [-1, 1]) {
            const ax = x - side * 0.78;
            put(segment(ax, y, z, 0, 0.62, 0, 0, 1.05, 0, 0.04), 2);
            put(cylinder(y - 0.55, ax - side * 0.06, z, 0.42, 0.1, 0.06), 0);
            put(cylinder(y - 0.55, ax + side * 0.1, z, 0.4, 0.09, 0.08), 1);
        }
    },
    watch(x, y, z) {
        const u = y - 1;
        const strap = block(x, u, z + 0.06 + 0.16 * u * u, 0.3, 1, 0.05, 0.04);
        put(strap * 0.8, 0);
        put(cylinder(x, z, u, 0.56, 0.13, 0.05), 2);
        put(cylinder(x, z - 0.12, u, 0.48, 0.03, 0.01), 4);
        put(cylinder(x - 0.6, u, z, 0.06, 0.06, 0.02), 2);
        put(segment(x, u, z - 0.16, 0, 0, 0, 0.16, 0.24, 0, 0.018), 1);
        put(segment(x, u, z - 0.16, 0, 0, 0, -0.3, 0.14, 0, 0.012), 1);
        const turn = atan2(u, x), step = Math.PI / 6, near = Math.round(turn / step) * step;
        put(hypot(x - cos(near) * 0.41, u - sin(near) * 0.41, z - 0.15) - 0.022, 1);
    },
    stool(x, y, z) {
        put(cylinder(x, y - 1.42, z, 0.72, 0.09, 0.05), 0);
        for (let leg = 0; leg < 3; leg++) {
            const a = leg * 2.0944 + 0.5, c = cos(a), s = sin(a);
            put(segment(x, y, z, c * 0.42, 1.36, s * 0.42, c * 0.66, 0.05, s * 0.66, 0.055), 0);
        }
        put(max(abs(hypot(x, z) - 0.545) - 0.02, abs(y - 0.62) - 0.02), 2);
    },
    camera(x, y, z) {
        put(block(x, y - 0.62, z, 0.92, 0.56, 0.3, 0.1), 0);
        put(block(x, y - 1.12, z, 0.93, 0.13, 0.31, 0.07), 2);
        put(block(x + 0.05, y - 1.3, z, 0.26, 0.13, 0.22, 0.06), 2);
        put(cylinder(x - 0.05, z - 0.46, y - 0.62, 0.44, 0.26, 0.04), 1);
        put(ring(x - 0.05, y - 0.62, z - 0.7, 0.41, 0.035), 2);
        put(hypot(x - 0.05, y - 0.62, z - 0.48) - 0.29, 1);
        put(cylinder(x - 0.62, y - 1.3, z, 0.11, 0.06, 0.02), 2);
    },
    candle(x, y, z) {
        put(max(cylinder(x, y - 0.6, z, 0.56, 0.6, 0.08), -cylinder(x, y - 0.95, z, 0.49, 0.5, 0.04)), 0);
        put(cylinder(x, y - 0.5, z, 0.49, 0.42, 0.03), 4);
        put(cylinder(x, y - 1, z, 0.014, 0.12, 0.005), 1);
        put(hypot(x * 2.6, (y - 1.25) * 1.05, z * 2.6) / 2.6 - 0.055, 3);
    }
};

/* The distance to |shape| or to the floor (material -1) */
export function scene(shape, x, y, z) {
    best = y;
    material.id = -1;
    shape(x, y, z);
    return best;
}

