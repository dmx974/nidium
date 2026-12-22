/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What the panels set, on the audio graph of nidium: set(effect, knob, value, group) */

import { PER_GROUP } from "../../audio/shared/session.js";
import { EFFECTS, FIRST_OF_MASTER } from "../shared/effects.js";

const PARAMETERS = EFFECTS.map(({ knobs }) => knobs.map(([, parameter]) => parameter));

export function createControls({ tracks, groups, master }) {
    const each = (group, name, parameter, value) => {
        const last = Math.min(tracks.length, (group + 1) * PER_GROUP);
        for (let track = group * PER_GROUP; track < last; track++) tracks[track][name].set(parameter, value);
    };

    return (effect, knob, value, group) => {
        const parameter = PARAMETERS[effect][knob];

        switch (EFFECTS[effect].id) {
            case "eq": each(group, "eq", parameter, value); break;
            case "flanger": each(group, "flanger", parameter, value); break;
            case "compressor": groups[group].compressor.set(parameter, value); break;
            case "reverb": (knob < FIRST_OF_MASTER ? groups[group].reverb : master).set(parameter, value); break;
        }
    };
}
