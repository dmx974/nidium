/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What the shop is made of, under its lamp: ../../shared/relief.js says what a shadow of a material is */

import { SHADE, WHITE } from "../../shared/relief.js";

export const MATERIALS = {
    /* A thick card on the table */
    card: [[false, 1, 1.5, 0, SHADE(0.3)], [false, 5, 7, -1, SHADE(0.2)], [false, 16, 22, -4, SHADE(0.2)], [true, 1.4, 0.5, 0, WHITE(1)], [true, -1.4, 1, 0, SHADE(0.16)]],
    /* The hollow of the picture */
    frame: [[false, 1, 0.5, 0, WHITE(1)], [false, -1.2, 1.5, 0.5, SHADE(0.32)]],
    /* A label pressed in the card */
    chip: [[true, 1.2, 1.5, 0, SHADE(0.3)], [true, -1, 0.5, 0, WHITE(0.8)], [false, 1, 0.5, 0, WHITE(0.95)]],
    /* A button, high enough to be pressed */
    key: [[false, 1, 1.5, 0, SHADE(0.45)], [false, 3.5, 4, -1, SHADE(0.32)], [true, 1.2, 0.5, 0, WHITE(0.9)], [true, 3, 4, 0, WHITE(0.3)], [true, -1.8, 2.5, 0, SHADE(0.24)]],
    /* A bead of paint */
    bead: [[false, 1.2, 1.5, 0, SHADE(0.5)], [true, 1.5, 1.5, 0, WHITE(0.6)], [true, -1.8, 2, 0, SHADE(0.4)]]
};

/* A card far from the lamp gets less light: its color for each step, from the closest */
const STEPS = 24;
export const CARD_COLORS = Array.from({ length: STEPS + 1 }, (_, step) => {
    const less = step / STEPS;
    return `rgb(${[252, 252, 250].map((part, i) => Math.round(part - less * [38, 37, 36][i])).join(", ")})`;
});

/* Which one, where the shadows go to (sx, sy) */
export const cardStep = ({ sx, sy }) => Math.min(STEPS, Math.round(STEPS * Math.max(0, Math.hypot(sx, sy) - 0.35) / 0.65));

/* Where the lamp is, |light| going from the left (0) to the right (1) of a window of this width */
export const lampOf = (light, width) => ({ x: Math.round(light * width), y: -140 });

/* The measure moves it by itself */
export const swing = (seconds) => 0.5 + 0.45 * Math.sin(seconds * 1.7);
