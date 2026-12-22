/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What the panels set, on the nodes of Web Audio: set(effect, knob, value, group). What a browser has no
    setting for does nothing there: the spread of the flanger, a make-up gain, how far a limiter looks ahead.
*/

import { PER_GROUP } from "../../audio/shared/session.js";
import { EFFECTS } from "../shared/effects.js";

const gainOf = (decibels) => 10 ** (decibels / 20);

export function createControls({ tracks, groups, master }) {
    /* A setting of Web Audio that depends on two knobs needs the value of the other one */
    const last = EFFECTS.map(({ knobs }) => knobs.map(([, , , , start]) => start));

    const onTracks = {
        eq: ({ bands }, knob, value) => { if (knob < 4) bands[knob].gain.value = value; else bands[knob - 3].Q.value = value; },
        flanger({ flanger }, knob, value, [, depth, delay]) {
            switch (knob) {
                case 0: flanger.slow.frequency.value = value; break;
                case 1: flanger.sweep.gain.value = delay / 1000 * value * 0.9; break;
                case 2: flanger.moved.delayTime.value = value / 1000; flanger.sweep.gain.value = value / 1000 * depth * 0.9; break;
                case 3: flanger.around.gain.value = value; break;
                case 4: flanger.wet.gain.value = value; flanger.dry.gain.value = 1 - value; break;
            }
        }
    };
    const onGroup = {
        compressor({ compressor }, knob, value) {
            const parameter = [compressor.threshold, compressor.ratio, compressor.attack, compressor.release, compressor.knee][knob];
            if (parameter) parameter.value = knob === 2 || knob === 3 ? value / 1000 : value;
        },
        reverb({ dry, wet }, knob, value, [mix, level]) {
            if (knob === 0) { wet.gain.value = value * gainOf(level); dry.gain.value = 1 - value; }
            if (knob === 1) wet.gain.value = mix * gainOf(value);
            if (knob === 2) master.threshold.value = value;
            if (knob === 3) master.release.value = value / 1000;
        }
    };

    return (effect, knob, value, group) => {
        const { id } = EFFECTS[effect], values = last[effect];
        values[knob] = value;
        if (onGroup[id]) {
            onGroup[id](groups[group], knob, value, values);
            return;
        }
        const end = Math.min(tracks.length, (group + 1) * PER_GROUP);
        for (let track = group * PER_GROUP; track < end; track++) onTracks[id](tracks[track], knob, value, values);
    };
}
