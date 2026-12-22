/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What the instrument is made of. A material is a color and the shadows of ../../shared/relief.js: the ones
    the piece casts, near it and further, then inside it the edge that has the light, its slope, and the
    side that is in the shade.
*/

import { SHADE, WHITE, boxShadowRule as ruleOf, shadowList as listOf } from "../../shared/relief.js";

export const MATERIALS = {
    case: [[false, 6, 10, 0, SHADE(0.35)], [false, 22, 40, -4, SHADE(0.4)], [true, 2, 1.5, 0, WHITE(1)], [true, 9, 16, 0, WHITE(0.55)], [true, -2, 2, 0, SHADE(0.3)], [true, -12, 22, 0, SHADE(0.2)]],
    /* A plate that is a bit higher than the case, and one that is under it */
    plate: [[false, 0, 1, 0, SHADE(0.35)], [false, 2.5, 5, 0, SHADE(0.24)], [true, 1.2, 0.5, 0, WHITE(1)], [true, -1, 1.5, 0, SHADE(0.16)]],
    recess: [[true, 3, 5, 0, SHADE(0.42)], [true, 10, 22, 0, SHADE(0.14)], [true, -1.2, 1, 0, WHITE(0.75)], [false, -1, 0.5, 0, WHITE(0.95)], [false, 1, 1, 0, SHADE(0.12)]],
    glass: [[true, 4, 7, 0, SHADE(1)], [true, 1, 0, 0, WHITE(0.1)], [true, -1, 1, 0, WHITE(0.2)], [false, -1.5, 1, 0, WHITE(0.95)], [false, 1.5, 1.5, 0, SHADE(0.35)]],
    /* The keys: rubber, light or dark. Each one is in a hole a bit larger than it */
    key: [[false, 0, 1.5, 1, SHADE(0.5)], [false, 2.5, 3, 0, SHADE(0.36)], [false, 6, 9, -1, SHADE(0.26)], [true, 1.4, 0.8, 0, WHITE(1)], [true, 5, 7, 0, WHITE(0.6)], [true, -1.4, 1.5, 0, SHADE(0.2)], [true, -5, 8, 0, SHADE(0.16)]],
    slate: [[false, 0, 1.5, 1, SHADE(0.62)], [false, 2.5, 3, 0, SHADE(0.42)], [false, 6, 9, -1, SHADE(0.3)], [true, 1.4, 0.8, 0, WHITE(0.55)], [true, 5, 8, 0, WHITE(0.2)], [true, -1.4, 1.5, 0, SHADE(0.45)], [true, -5, 8, 0, SHADE(0.35)]],
    /* The big knob: the hollow it turns in, its skirt, its top, the place of the finger */
    well: [[true, 4, 7, 0, SHADE(0.4)], [true, -1.5, 1.5, 0, WHITE(0.9)], [false, -1, 1, 0, WHITE(0.9)]],
    skirt: [[false, 3, 4, 0, SHADE(0.5)], [false, 14, 16, -2, SHADE(0.36)], [false, 32, 40, -6, SHADE(0.3)], [true, 2, 1.5, 0, WHITE(1)], [true, 7, 9, 0, WHITE(0.7)], [true, -3, 4, 0, SHADE(0.3)], [true, -12, 18, 0, SHADE(0.2)]],
    top: [[false, 0, 2, 0, SHADE(0.18)], [true, 12, 22, 0, WHITE(0.95)], [true, -10, 22, 0, SHADE(0.2)], [true, 1, 1, 0, WHITE(0.9)]],
    dimple: [[true, 6, 9, 0, SHADE(0.34)], [true, 1.5, 2, 0, SHADE(0.22)], [true, -3, 4, 0, WHITE(1)], [false, -1, 1, 0, WHITE(0.8)]],
    /* The small ones: a knob of a channel, the cap of a fader, the slot it runs in */
    knob: [[false, 0, 1.5, 0.5, SHADE(0.5)], [false, 3, 3, 0, SHADE(0.45)], [true, 1, 0.8, 0, WHITE(1)], [true, 2.5, 3, 0, WHITE(0.7)], [true, -2.5, 3, 0, SHADE(0.32)]],
    button: [[false, 0, 1, 0.5, SHADE(0.5)], [false, 1.5, 1.5, 0, SHADE(0.35)], [true, 0.8, 0.4, 0, WHITE(0.9)], [true, -1, 1.5, 0, SHADE(0.22)]],
    slot: [[true, 1.5, 2, 0, SHADE(0.9)], [false, -0.8, 0.5, 0, WHITE(0.9)]],
    cap: [[false, 1, 1.5, 0, SHADE(0.55)], [false, 5, 6, -1, SHADE(0.45)], [true, 1, 0.5, 0, WHITE(0.75)], [true, 2.5, 3, 0, WHITE(0.3)], [true, -2.5, 3, 0, SHADE(0.5)]],
    puck: [[false, 2, 3, 0, SHADE(0.5)], [false, 10, 12, -1, SHADE(0.38)], [true, 1.5, 1, 0, WHITE(1)], [true, 5, 7, 0, WHITE(0.7)], [true, -4, 6, 0, SHADE(0.28)]],
    panel: [[false, 3, 5, 0, SHADE(0.35)], [false, 16, 26, 0, SHADE(0.38)], [false, 40, 60, -8, SHADE(0.36)], [true, 1.6, 0.8, 0, WHITE(0.95)], [true, -1.6, 1.5, 0, SHADE(0.25)]]
};

/* The classes that have a relief, and their material */
export const PIECES = {
    case: "case", screen: "glass", plate: "plate", lamprow: "plate", bank: "recess",
    "key-light": "key", "key-dark": "slate", "key-blue": "key", "key-green": "key", soft: "slate", arrow: "slate",
    well: "well", skirt: "skirt", top: "top", dimple: "dimple",
    "ch-knob": "knob", "ch-key": "button", "ch-slot": "slot", "ch-cap": "cap",
    groove: "slot", puck: "puck",
    panel: "panel", "p-well": "well", "p-body": "puck", "p-dimple": "slot", pad: "glass", "pad-puck": "puck", "p-key": "key"
};

export const shadowList = (material, direction) => listOf(MATERIALS[material], direction);
export const boxShadowRule = (material) => ruleOf(MATERIALS[material]);
