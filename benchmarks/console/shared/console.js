/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What every version of the console shows: STRIPS channel strips (knobs, buttons, a fader, two meters),
    PANELS sliding panels over them, and the lamp that lights all of it.

    Everything depends on the number of the frame and not on the time: the frame 300 is the same picture in
    every version, and a slow one does as much work per frame as a fast one.
*/

import { numberOption } from "../../shared/options.js";

export const STRIPS = numberOption("strips", 120);
export const PANELS = numberOption("panels", 0);

export const WIDTH = 1920;
export const HEIGHT = 1000;
export const HEADER = 80;

/* {{{ Where things are, in a strip and in a panel */
export const PITCH = 32;
export const ROW = 500;
export const PER_ROW = WIDTH / PITCH;

export const KNOBS = 7;
export const BUTTONS = 6;
export const LEDS = 9;
export const SEGMENTS = 14;

export const PANEL_WIDTH = 460;
export const PANEL_HEIGHT = 250;
export const PANEL_KNOBS = 40;
export const PANEL_SLIDERS = 10;

const ACCENTS = ["#ff9d2e", "#38a8ff", "#2fd07f", "#ff5a5f", "#b08cff", "#ffd23e", "#22d3ee", "#ff7ac6"];
export const LED_OFF = "#2a2e35";
export const BUTTON_OFF = "#4a5361";
export const SEGMENT_OFF = "#1b1f26";
/* The side of the picture of the light */
export const LIGHT = 4000;
const LABELS = ["M", "S", "R", "E", "A", "W"];

export const accentOf = (strip) => ACCENTS[(strip >> 3) % ACCENTS.length];
export const panelAccentOf = (panel) => ACCENTS[(panel + 1) % ACCENTS.length];
export const stripPlace = (id) => ({ x: (id % PER_ROW) * PITCH, y: Math.floor(id / PER_ROW) * ROW });
export const knobPlace = (index) => ({ x: 2, y: 18 + index * 30 });
export const buttonPlace = (index) => ({ x: 2 + (index % 2) * 14.5, y: 232 + (index >> 1) * 15, label: LABELS[index] });
export const segmentPlace = (index) => ({ y: 187 - index * 14 });
export const panelKnobPlace = (index) => ({ x: 18 + (index % 10) * 43, y: 42 + Math.floor(index / 10) * 38 });
export const panelSliderPlace = (index) => ({ x: 18 + (index % 5) * 86, y: 202 + Math.floor(index / 5) * 20 });

/* The lights around a knob, from the bottom left to the bottom right */
export const LED_PLACES = Array.from({ length: LEDS }, (_, i) => {
    const angle = (0.75 + 1.5 * i / (LEDS - 1)) * Math.PI;
    return { x: tenth(14 + 13 * Math.cos(angle) - 1.5), y: tenth(14 + 13 * Math.sin(angle) - 1.5) };
});
/* }}} */

/* {{{ The values of a frame, from 0 to 1 */
function tenth(value) {
    return Math.round(value * 10) / 10;
}

const wave = (phase) => 0.5 + 0.5 * Math.sin(phase);

const knobValue = (id, frame) => wave(frame * (0.013 + (id % 7) * 0.003) + id * 0.41);
const buttonOn = (id, frame) => Math.sin(frame * 0.02 + id * 1.7) > 0.55;
const faderValue = (id, frame) => 0.12 + 0.76 * wave(frame * 0.017 + id * 0.22);
const levelValue = (id, side, frame) =>
    faderValue(id, frame) * (0.55 + 0.45 * Math.sin(frame * 0.21 + id * 0.9 + side * 0.6) * Math.sin(frame * 0.077 + id * 2.3));

/* What the parts of a control are at a value */
export const dimplePlace = (value) => {
    const angle = (0.75 + 1.5 * value) * Math.PI;
    return { x: tenth(6 + 5 * Math.cos(angle)), y: tenth(6 + 5 * Math.sin(angle)) };
};
export const litLeds = (value) => Math.round(value * LEDS);
export const capTop = (value) => tenth(172 * (1 - value));
export const segmentColor = (index) => index < 9 ? "#35e07a" : index < 12 ? "#ffd23e" : "#ff4b3a";
export const sliderLeft = (value) => tenth(54 * value);
export const decibels = (value) => (value * 72 - 60).toFixed(1);

/* A strip at a frame. The arrays are the ones given, filled again: who needs new objects gives none */
export function stripAt(id, frame, into = { knobs: [], buttons: [] }) {
    for (let i = 0; i < KNOBS; i++) into.knobs[i] = knobValue(id * KNOBS + i, frame);
    for (let i = 0; i < BUTTONS; i++) into.buttons[i] = buttonOn(id * BUTTONS + i, frame);
    into.id = id;
    into.fader = faderValue(id, frame);
    into.left = Math.round(levelValue(id, 0, frame) * SEGMENTS);
    into.right = Math.round(levelValue(id, 1, frame) * SEGMENTS);
    return into;
}

/* A panel at a frame: it slides in from a side, stays, and goes out by the other one */
export function panelAt(id, frame, into = { knobs: [], sliders: [] }) {
    const phase = frame * 0.011 + id * 0.63;
    for (let i = 0; i < PANEL_KNOBS; i++) into.knobs[i] = knobValue(5000 + id * PANEL_KNOBS + i, frame);
    for (let i = 0; i < PANEL_SLIDERS; i++) into.sliders[i] = faderValue(9000 + id * PANEL_SLIDERS + i, frame);
    into.id = id;
    into.x = Math.round((WIDTH - PANEL_WIDTH) / 2 + 1060 * Math.sin(phase));
    into.y = Math.round((HEIGHT - PANEL_HEIGHT) / 2 + 350 * Math.cos(phase * 0.8 + id * 1.1));
    return into;
}

/* The lamp at a frame: it goes around over the console */
export function lampAt(frame) {
    return { x: Math.round(WIDTH / 2 + 900 * Math.cos(frame * 0.012 + 3.6)), y: Math.round(HEIGHT / 2 + 520 * Math.sin(frame * 0.017 + 3.9)) };
}
/* }}} */
