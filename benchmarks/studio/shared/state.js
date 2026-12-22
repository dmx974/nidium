/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What the instrument is set to: the show moves everything by the number of the frame (the same picture for
    the same frame, in every version), but what a hand took, which stays where the hand left it until the
    Auto key is pressed. hands.js is what writes it.
*/

import { GROUPS, PER_GROUP, TRACKS } from "../../audio/shared/session.js";
import { EFFECTS, positionOf } from "./effects.js";
import { BANK, HEIGHT, PANEL, WIDTH } from "./layout.js";

const wave = (phase) => 0.5 + 0.5 * Math.sin(phase);
const clamp = (value) => Math.min(1, Math.max(0, value));
export const tenth = (value) => Math.round(value * 10) / 10;

export const KNOBS = 6;

export function createState() {
    const state = {
        frame: 0,
        /* The lamp, 0 to 1 */
        across: 0.3, up: 0.2, warmth: 0.5,
        /* The channels */
        faders: new Float32Array(TRACKS), pans: new Float32Array(TRACKS), sends: new Float32Array(TRACKS),
        mutes: new Uint8Array(TRACKS), solos: new Uint8Array(TRACKS),
        /* The panels: where each one is, whether it's open once a hand opened or closed one, its knobs */
        panels: EFFECTS.map(({ knobs }) => ({ x: WIDTH, y: PANEL.y, open: false, on: true, knobs: Float32Array.from(knobs, positionOf) })),
        /* The big knob chooses the track the soft keys show */
        dial: 0,
        /* What hands took */
        held: { lamp: false, warmth: false, panels: false, dial: false, faders: new Uint8Array(TRACKS), knobs: EFFECTS.map(() => new Uint8Array(KNOBS)) }
    };
    const { held } = state;

    state.release = () => {
        held.lamp = held.warmth = held.panels = held.dial = false;
        held.faders.fill(0);
        for (const knobs of held.knobs) knobs.fill(0);
    };

    state.isAuto = () => !(held.lamp || held.warmth || held.panels || held.dial || held.faders.includes(1) || held.knobs.some((knobs) => knobs.includes(1)));

    state.update = (frame) => {
        state.frame = frame;
        if (!held.lamp) {
            state.across = wave(frame * 0.0062 + 3.9);
            state.up = 0.06 + 0.7 * wave(frame * 0.0091 + 4.4);
        }
        if (!held.warmth) state.warmth = wave(frame * 0.0037 + 1);
        if (!held.dial) state.dial = frame * 0.0014 % 1;

        for (let track = 0; track < TRACKS; track++) {
            if (!held.faders[track]) state.faders[track] = 0.18 + 0.7 * wave(frame * 0.013 + track * 0.147) * (0.7 + 0.3 * wave(track * 0.61));
            state.pans[track] = wave(frame * (0.008 + (track % 5) * 0.002) + track * 0.37);
            state.sends[track] = wave(frame * (0.011 + (track % 7) * 0.002) + track * 0.23);
            state.mutes[track] = Math.sin(frame * 0.017 + track * 1.7) > 0.82 ? 1 : 0;
            state.solos[track] = Math.sin(frame * 0.013 + track * 2.9) > 0.86 ? 1 : 0;
        }

        state.panels.forEach((panel, index) => {
            const knobs = EFFECTS[index].knobs;
            for (let knob = 0; knob < KNOBS; knob++) {
                if (held.knobs[index][knob]) continue;
                panel.knobs[knob] = clamp(positionOf(knobs[knob]) + 0.16 * Math.sin(frame * (0.013 + knob * 0.003) + index * 2 + knob));
            }

            /* One after the other they come from the right and leave by the left, or each one has its place */
            if (held.panels) {
                const place = panel.open ? BANK.x + 6 + index * (PANEL.width + 4) : WIDTH + 80;
                panel.x += (place - panel.x) * 0.16;
                panel.y = PANEL.y;
            } else {
                const way = (frame * 0.0021 + index / EFFECTS.length) % 1;
                panel.x = WIDTH + 60 - way * (WIDTH + PANEL.width + 120);
                panel.y = PANEL.y + 8 * Math.sin(frame * 0.02 + index * 1.7);
            }
        });
    };

    /* The lamp in points: over the instrument, or a bit out of it */
    state.lamp = () => ({ x: Math.round(-80 + state.across * (WIDTH + 160)), y: Math.round(-160 + state.up * (HEIGHT + 220)) });
    /* The tracks the hands of the show are on, at this frame */
    state.group = () => {
        const group = state.frame % GROUPS;
        return { group, first: group * PER_GROUP, last: Math.min(TRACKS, (group + 1) * PER_GROUP) };
    };
    state.selected = () => Math.min(TRACKS - 1, Math.floor(state.dial * TRACKS));

    return state;
}

export { clamp };
