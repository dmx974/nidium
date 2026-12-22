/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What is shown of a spectrum: 48 bands from 40 Hz to 18 kHz, 0 at -80 dB and 1 at -32 */

import { BINS, RATE } from "./session.js";

export const BANDS = 48;
const LOWEST = -80, HIGHEST = -32;

/* The bins of each band: at least one */
const EDGES = Array.from({ length: BANDS + 1 }, (_, band) => 40 * (18000 / 40) ** (band / BANDS) / (RATE / 2) * BINS);
const FROM = Int32Array.from({ length: BANDS }, (_, band) => Math.floor(EDGES[band]));
const TO = Int32Array.from({ length: BANDS }, (_, band) => Math.min(BINS, Math.max(FROM[band] + 1, Math.floor(EDGES[band + 1]))));

/* The bands of |spectrum| (dB) are written in |levels| from |at|. Returns the highest one */
export function levelsOf(spectrum, levels, at) {
    let highest = 0;

    for (let band = 0; band < BANDS; band++) {
        let most = LOWEST;
        for (let bin = FROM[band]; bin < TO[band]; bin++) if (spectrum[bin] > most) most = spectrum[bin];
        const level = Math.min(1, (most - LOWEST) / (HIGHEST - LOWEST));
        levels[at + band] = level;
        if (level > highest) highest = level;
    }

    return highest;
}
