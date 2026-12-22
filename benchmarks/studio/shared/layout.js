/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Where everything is on the instrument, in points, and what is written on it */

export const WIDTH = 1920;
export const HEIGHT = 1080;

export const CASE = { x: 16, y: 12, width: 1888, height: 1056 };

/* The window of black glass, the picture behind it, the lines of numbers and the names of the soft keys */
export const SCREEN = { x: 52, y: 70, width: 1150, height: 530 };
export const PICTURE = { x: 16, y: 34, width: 936, height: 484 };
export const SOFT = { x: 1220, y: 104, width: 56, height: 38, pitch: 60, names: ["Format", "Tracks", "Bandwidth", "Average", "Peak hold", "Scope", "Particles", "Reference"] };

const DARK = "dark", LIGHT = "light", BLUE = "blue", GREEN = "green";

/* Plates of the case with their keys: [label, look, column, row, columns it takes] on a grid */
export const PLATES = [
    {
        title: "Control", x: 1296, y: 70, width: 112, height: 236, key: [88, 40], gap: [0, 8],
        keys: [["Frequency", DARK, 0, 0], ["Span", DARK, 0, 1], ["Amplitude", DARK, 0, 2], ["Auto Tune", BLUE, 0, 3]]
    },
    {
        title: "Setting", x: 1418, y: 70, width: 454, height: 122, key: [79, 34], gap: [8, 10],
        keys: [["BW", LIGHT, 0, 0], ["Sweep", LIGHT, 1, 0], ["Trigger", LIGHT, 2, 0], ["TG", BLUE, 3, 0], ["Preset", BLUE, 4, 0],
            ["Trace", LIGHT, 0, 1], ["Detect", LIGHT, 1, 1], ["Limit", LIGHT, 2, 1], ["Demod", LIGHT, 3, 1], ["Couple", LIGHT, 4, 1]]
    },
    {
        title: "Marker", x: 1418, y: 202, width: 222, height: 104, key: [60, 28], gap: [9, 9],
        keys: [["Marker", LIGHT, 0, 0], ["Delta", LIGHT, 1, 0], ["Peak", LIGHT, 2, 0], ["Next", LIGHT, 0, 1], ["Min", LIGHT, 1, 1], ["Center", LIGHT, 2, 1]]
    },
    {
        title: "System", x: 1650, y: 202, width: 222, height: 104, key: [60, 28], gap: [9, 9],
        keys: [["System", LIGHT, 0, 0], ["Display", LIGHT, 1, 0], ["Help", LIGHT, 2, 0], ["Mode", GREEN, 0, 1], ["File", LIGHT, 1, 1], ["Save", LIGHT, 2, 1]]
    },
    {
        title: "Effects", x: 1296, y: 316, width: 112, height: 284, key: [88, 50], gap: [0, 10],
        keys: [["Equalizer", DARK, 0, 0], ["Flanger", DARK, 0, 1], ["Compressor", DARK, 0, 2], ["Reverb", DARK, 0, 3]]
    },
    {
        title: "Edit", x: 1418, y: 316, width: 222, height: 284, key: [60, 38], gap: [9, 10],
        keys: [["1", LIGHT, 0, 0], ["2", LIGHT, 1, 0], ["3", LIGHT, 2, 0], ["4", LIGHT, 0, 1], ["5", LIGHT, 1, 1], ["6", LIGHT, 2, 1],
            ["7", LIGHT, 0, 2], ["8", LIGHT, 1, 2], ["9", LIGHT, 2, 2], [".", LIGHT, 0, 3], ["0", LIGHT, 1, 3], ["+/-", LIGHT, 2, 3],
            ["Back", DARK, 0, 4], ["Esc", DARK, 1, 4], ["Enter", DARK, 2, 4]]
    }
];
export const KEYS_LEFT = 12, KEYS_TOP = 34;

/* The big knob, the ring of lights around it, the two arrows under it */
export const DIAL = { x: 1761, y: 428, radius: 66, ring: 92, lights: 31 };
export const ARROWS = [{ x: 1698, y: 556 }, { x: 1772, y: 556 }];

/* The row of the lamp: where it is across the instrument and up, its warmth, and the key that gives everything back to the show */
export const LAMP = {
    x: 52, y: 612, width: 1820, height: 52,
    across: { x: 150, width: 1040 }, up: { x: 1330, width: 170 }, warmth: { x: 1600, width: 130 }, auto: { x: 1784, width: 88 }
};

/* The bank: a channel for each track, in two rows */
export const BANK = { x: 52, y: 674, width: 1816, height: 382, left: 12, top: 8, pitch: 14, perRow: 128, row: 184 };
export const CHANNEL = { fader: 116, faderTop: 52, cap: 16 };

/* The panels of glass that slide over the bank: six knobs, a touchpad, four keys. Open by hand, they are side by side */
export const PANEL = { width: 448, height: 330, y: 700, knob: { x: 14, y: 62, across: 86, down: 122, columns: 3 }, key: { x: 294, y: 212, across: 70, down: 38 } };
export const PAD = { x: 294, y: 62, size: 132, puck: 22 };

export const place = (index) => ({
    x: BANK.left + index % BANK.perRow * BANK.pitch,
    y: BANK.top + Math.floor(index / BANK.perRow) * BANK.row
});
