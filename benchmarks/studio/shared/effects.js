/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The effects the panels set. A knob is [name, its parameter on nidium, from, to, where it starts, how its
    value is written]; the touchpad moves two of them at once, and off is what they are when the effect is
    off (nothing: where it starts). nidium/controls.js and html/controls.js set the nodes of the engine.
*/

const dB = (value) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
const ms = (value) => `${value < 10 ? value.toFixed(1) : value.toFixed(0)} ms`;
const Hz = (value) => `${value.toFixed(2)} Hz`;
const part = (value) => `${(value * 100).toFixed(0)} %`;
const plain = (value) => value.toFixed(2);
const ratio = (value) => `${value.toFixed(1)} : 1`;

export const EFFECTS = [
    {
        id: "eq", title: "Equalizer", note: "4 bands on each of the 256 tracks", pad: [1, 2], off: [0, 0, 0, 0],
        knobs: [["Low", "b0.gain", -12, 12, 0, dB], ["Low mid", "b1.gain", -12, 12, -2, dB], ["High mid", "b2.gain", -12, 12, 2, dB],
            ["High", "b3.gain", -12, 12, 1, dB], ["Q, mids", "b1.q", 0.4, 6, 1.1, plain], ["Q, high", "b2.q", 0.4, 6, 1.1, plain]]
    },
    {
        id: "flanger", title: "Flanger", note: "on each of the 256 tracks", pad: [0, 1], off: [, , , 0, 0],
        knobs: [["Rate", "rate", 0.05, 2, 0.35, Hz], ["Depth", "depth", 0, 1, 0.7, part], ["Delay", "delay", 0.5, 10, 3, ms],
            ["Feedback", "feedback", 0, 0.85, 0.35, part], ["Mix", "mix", 0, 1, 0.4, part], ["Spread", "spread", 0, 1, 0.5, part]]
    },
    {
        id: "compressor", title: "Compressor", note: "on each group of 16 tracks", pad: [0, 1], off: [0, 1],
        knobs: [["Threshold", "threshold", -48, 0, -24, dB], ["Ratio", "ratio", 1, 20, 4, ratio], ["Attack", "attack", 0.5, 60, 5, ms],
            ["Release", "release", 20, 600, 120, ms], ["Knee", "knee", 0, 24, 6, dB], ["Make-up", "makeup", -6, 12, 0, dB]]
    },
    {
        id: "reverb", title: "Reverb and master", note: "a room for each group, one limiter", pad: [0, 1], off: [0],
        knobs: [["Room", "mix", 0, 1, 0.22, part], ["Level", "gain", -18, 6, 0, dB], ["Ceiling", "threshold", -12, 0, -1, dB],
            ["Release", "release", 10, 400, 60, ms], ["Look ahead", "lookahead", 0, 10, 2, ms], ["Make-up", "makeup", -6, 12, 0, dB]]
    }
];

/* The last four of the reverb are the ones of the limiter of the master */
export const FIRST_OF_MASTER = 2;

export const valueOf = ([, , from, to], position) => from + (to - from) * position;
export const positionOf = ([, , from, to, start]) => (start - from) / (to - from);
