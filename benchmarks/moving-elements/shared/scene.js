/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What every version of the application shows: COUNT dots, each on its own curve.

    A place depends on the number of the frame and not on the time: the frame 300 is the same picture
    in every version, and a slow one does as much work per frame as a fast one.
*/

import { begin } from "../../shared/meter.js";
import { numberOption } from "../../shared/options.js";

export const COUNT = numberOption("count", 10000);
export const STAGE_WIDTH = 1280;
export const STAGE_HEIGHT = 720;
export const DOT_SIZE = 8;
export const COLORS = 8;

const HALF_WIDTH = (STAGE_WIDTH - DOT_SIZE) / 2;
const HALF_HEIGHT = (STAGE_HEIGHT - DOT_SIZE) / 2;

export function xOf(id, frame) {
    return Math.round(HALF_WIDTH * (1 + Math.sin(frame * 0.0217 + id * 0.01)));
}

export function yOf(id, frame) {
    return Math.round(HALF_HEIGHT * (1 + Math.cos(frame * 0.015 + id * 0.013)));
}

/* The dots of the first frame. The first thing every version calls */
export function createDots() {
    begin();
    return Array.from({ length: COUNT }, (_, id) => ({ id, color: id % COLORS, x: xOf(id, 0), y: yOf(id, 0) }));
}

/* The dots of another frame, as new objects: the state of the versions that have a framework */
export function moveDots(dots, frame) {
    return dots.map((dot) => ({ id: dot.id, color: dot.color, x: xOf(dot.id, frame), y: yOf(dot.id, frame) }));
}
