/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The materials of the console: ../../shared/relief.js says what a shadow of one is */

import { SHADE, WHITE, boxShadowRule as ruleOf, shadowList as listOf } from "../../shared/relief.js";

export { shadowAt } from "../../shared/relief.js";

export const MATERIALS = {
    /* A strip: a plate of light gray plastic, next to another one */
    plate: [[true, 1, 0, 0, WHITE(0.9)], [true, -1, 0, 0, SHADE(0.28)]],
    /* A knob: its skirt in a hollow of the plate, and its body, high over it */
    skirt: [[false, 0, 2, 0.5, SHADE(0.55)], [false, 2, 3, 0, SHADE(0.4)], [true, 1.5, 1.5, 0, WHITE(0.95)], [true, -2, 3, 0, SHADE(0.35)]],
    body: [[false, 1.5, 2, 0, SHADE(0.45)], [false, 6, 6, -1, SHADE(0.42)], [true, 1.2, 1, 0, WHITE(1)], [true, 4, 5, 0, WHITE(0.75)], [true, -3.5, 5, 0, SHADE(0.34)]],
    /* The hollow a finger turns it with: the light is on the other side of a hollow */
    dimple: [[true, -1, 1, 0, WHITE(0.9)], [true, 2, 2.5, 0, SHADE(0.5)]],
    key: [[false, 0, 1.5, 0.5, SHADE(0.7)], [false, 1.5, 2, 0, SHADE(0.5)], [false, 4, 5, -1, SHADE(0.3)], [true, 1, 0.5, 0, WHITE(0.6)], [true, 3, 4, 0, WHITE(0.22)], [true, -2, 3, 0, SHADE(0.45)]],
    slot: [[true, 2, 2.5, 0, SHADE(0.95)], [true, -1, 1, 0, WHITE(0.12)], [false, -1, 0.5, 0, WHITE(0.85)]],
    cap: [[false, 1.5, 2, 0, SHADE(0.6)], [false, 7, 8, -1, SHADE(0.5)], [true, 1.2, 0.5, 0, WHITE(0.9)], [true, 3, 4, 0, WHITE(0.45)], [true, -3, 4, 0, SHADE(0.5)]],
    /* The window of the meters: glass at the bottom of a hollow */
    glass: [[true, 3, 4, 0, SHADE(1)], [true, -1, 1, 0, WHITE(0.16)], [false, -1, 0.5, 0, WHITE(0.9)], [false, 1, 0.5, 0, SHADE(0.3)]],
    panel: [[false, 10, 18, 0, SHADE(0.5)], [false, 26, 44, -6, SHADE(0.4)], [true, 1.2, 0.5, 0, WHITE(0.9)], [true, -1.2, 1, 0, SHADE(0.3)]]
};

export const COLORS = {
    plate: "#dcdee1", skirt: "#c3c7cc", body: "#e9ebed", dimple: "#c9ccd1", key: "#4a5361", slot: "#15181d",
    cap: "#3b424e", glass: "#0b0d11", panel: "rgba(226, 229, 233, 0.62)"
};

export const shadowList = (material, direction) => listOf(MATERIALS[material], direction);
export const boxShadowRule = (material) => ruleOf(MATERIALS[material]);
