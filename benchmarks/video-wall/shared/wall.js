/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Where the videos are, and what they do, at each moment: the same for every version */

import { CLIPS } from "./clip.js";

export const WIDTH = 1920, HEIGHT = 1000;
/* A tile has this size, and is scaled: its frame included */
export const TILE = { width: 640, height: 360, frame: 8 };

/*
    The journey of 9 seconds: 3 seconds of playing, 3 of scrubbing (every video goes where the hand is, back
    and forth), 3 of playing again from the first second.
*/
export const JOURNEY = 9;
const SCRUB_FROM = 3, SCRUB_TO = 6;

export function actionAt(seconds) {
    const at = seconds % JOURNEY;
    if (at < SCRUB_FROM) return { name: "play", from: 0 };
    if (at < SCRUB_TO) {
        const hand = (at - SCRUB_FROM) / (SCRUB_TO - SCRUB_FROM);
        return { name: "scrub", to: 3.2 + 2.6 * Math.sin(hand * 2 * Math.PI * 1.5) };
    }
    return { name: "again", from: 1 };
}

/* {{{ The four ways the tiles are laid out: [x, y, scale] of the center of each one */
const RATIO = TILE.height / TILE.width;
const COLUMNS = 6, ROWS = Math.ceil(CLIPS / COLUMNS);

const grid = (index) => [
    WIDTH * (index % COLUMNS + 0.5) / COLUMNS, HEIGHT * (Math.floor(index / COLUMNS) + 0.5) / ROWS, WIDTH / COLUMNS / TILE.width * 0.94
];
const wave = (index, seconds) => {
    const [x, y] = grid(index);
    const lift = Math.sin(seconds * 2.4 + index % COLUMNS * 0.9 + Math.floor(index / COLUMNS) * 0.6);
    return [x, y + 26 * lift, (0.32 + 0.12 * lift) * WIDTH / 1920];
};
const spiral = (index, seconds) => {
    const turn = index * 0.62 + seconds * 0.7, far = 0.12 + 0.88 * index / CLIPS;
    return [WIDTH / 2 + Math.cos(turn) * far * 800, HEIGHT / 2 + Math.sin(turn) * far * 410, 0.12 + 0.36 * far];
};
/* One in the middle, another one every 1.5 second, the others around it */
const focus = (index, seconds) => {
    const chosen = Math.floor(seconds / 1.5) * 7 % CLIPS;
    if (index === chosen) return [WIDTH / 2, HEIGHT / 2, 1.5];
    const place = (index - chosen + CLIPS) % CLIPS - 1, turn = place / (CLIPS - 1) * 2 * Math.PI + seconds * 0.25;
    /* On a rounded rectangle */
    const x = Math.cos(turn), y = Math.sin(turn), out = 1 / Math.max(Math.abs(x), Math.abs(y)) ** 0.75;
    return [WIDTH / 2 + x * out * 815, HEIGHT / 2 + y * out * 425, 0.29];
};
const LAYOUTS = [grid, wave, focus, spiral];
const EACH = JOURNEY / LAYOUTS.length;
/* }}} */

const smooth = (value) => { const v = Math.min(1, Math.max(0, value)); return v * v * (3 - 2 * v); };

/* The corner of the tile |index| and its scale, in |out| */
export function placeOf(index, seconds, out) {
    const at = seconds % JOURNEY, which = Math.floor(at / EACH);
    /* The tiles leave one after the other for the next layout */
    const part = smooth((at / EACH - which - 0.62 - index / CLIPS * 0.12) / 0.26);
    const [x1, y1, s1] = LAYOUTS[which](index, at), [x2, y2, s2] = LAYOUTS[(which + 1) % LAYOUTS.length](index, at);
    const scale = s1 + (s2 - s1) * part;

    out.scale = scale;
    out.x = x1 + (x2 - x1) * part - scale * TILE.width / 2;
    out.y = y1 + (y2 - y1) * part - scale * TILE.width * RATIO / 2;
}
