/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The session both versions play: the sounds, what each track is given, the impulse of the reverb.

        track    a loop of 4 seconds -> 4 bands of EQ -> flanger -> its spectrum -> its group
        group    16 tracks -> compressor -> convolution reverb of 2 seconds -> the master
        master   a limiter
*/

import { numberOption } from "../../shared/options.js";

export const RATE = 48000;
export const TRACKS = numberOption("tracks", 256);
export const PER_GROUP = 16;
export const GROUPS = Math.ceil(TRACKS / PER_GROUP);
/* The spectrum of a track: an FFT of 2048 samples */
export const BINS = 1024;
export const SMOOTHING = 0.75;

export const FLANGER = { rate: 0.25, depth: 0.7, delay: 3, feedback: 0.35, mix: 0.4 };
export const COMPRESSOR = { threshold: -24, ratio: 4, attack: 5, release: 120, knee: 6 };
export const REVERB = { mix: 0.22 };
export const EQ_BANDS = [120, 550, 2400, 8200];
export const EQ_Q = 1.1;

const LOOP = 4 * RATE;
const BEAT = RATE / 2;

/* {{{ The sounds: two bars at 120 beats per minute, in A minor, of [left, right] */
const note = (semitones) => 110 * 2 ** (semitones / 12);

/* The same noise in every version */
function noiseOf(seed) {
    let state = seed;
    return () => {
        state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
        return state / 0x40000000 - 1;
    };
}

function loopOf(write) {
    const left = new Float32Array(LOOP), right = new Float32Array(LOOP);

    /* A sound from |at| (beats), |beats| long, |pan| from -1 to 1. What goes over the end comes back at the start */
    write((at, beats, pan, sample) => {
        const from = Math.round(at * BEAT), count = Math.round(beats * BEAT);
        for (let i = 0; i < count; i++) {
            const value = sample(i / RATE, i / count), to = (from + i) % LOOP;
            left[to] += value * (1 - pan) * 0.5;
            right[to] += value * (1 + pan) * 0.5;
        }
    });

    return [left, right];
}

const TURN = 2 * Math.PI;
const saw = (phase, partials) => {
    let sum = 0;
    for (let k = 1; k <= partials; k++) sum += Math.sin(TURN * phase * k) / k;
    return sum * 0.6;
};

const CHORDS = [[0, 3, 7], [-4, 0, 3]];
const RIFF = [0, 12, 7, 3, 10, 7, 15, 12, 0, 12, 8, 3, 15, 8, 12, 7];

const SOUNDS = [
    (play) => { for (let b = 0; b < 8; b++) play(b, 0.8, 0, (t) => Math.sin(TURN * (48 * t + 9 * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 9)); },
    (play) => { const noise = noiseOf(7); for (let b = 0; b < 16; b++) play(b / 2 + 0.25, 0.2, 0.3, (t) => (noise() - noise()) * 0.4 * Math.exp(-t * 60)); },
    (play) => { const noise = noiseOf(11); for (let b = 1; b < 8; b += 2) play(b, 0.6, -0.2, (t) => noise() * 0.7 * Math.exp(-t * 18)); },
    (play) => { for (let b = 0; b < 8; b++) play(b + 0.5, 0.5, 0, (t, p) => saw(note(b < 4 ? -24 : -28) * t, 5) * (1 - p)); },
    (play) => CHORDS.forEach((chord, bar) => chord.forEach((n, i) => play(bar * 4, 4, i - 1, (t, p) => saw(note(n) * t, 4) * Math.sin(Math.PI * p) * 0.4))),
    (play) => RIFF.forEach((n, i) => play(i / 2, 0.45, i % 2 ? 0.6 : -0.6, (t) => saw(note(n + 12) * t, 6) * Math.exp(-t * 14))),
    (play) => RIFF.forEach((n, i) => { if (i % 3 === 0) play(i / 2, 2, 0.5 - (i % 4) / 3, (t) => Math.sin(TURN * note(n + 24) * t + 2 * Math.sin(TURN * note(n + 24) * 3.5 * t)) * Math.exp(-t * 4) * 0.6); }),
    (play) => [[0, 3], [3, 1], [4, 2], [6, 2]].forEach(([at, beats], i) => play(at, beats, 0.1, (t, p) => saw(note([12, 15, 8, 10][i]) * t + 0.004 * Math.sin(TURN * 5 * t), 7) * Math.min(1, t * 30) * (1 - p) * 0.6))
];

/* [left, right] of each sound */
export const makeSounds = () => SOUNDS.map(loopOf);

/* The room: two seconds of noise that fades, darker as it does */
export function makeImpulse() {
    return [3, 5].map((seed) => {
        const noise = noiseOf(seed), out = new Float32Array(2 * RATE);
        let last = 0;
        for (let i = 0; i < out.length; i++) {
            const t = i / RATE;
            last += (noise() - last) * (0.12 + 0.6 * Math.exp(-t * 3));
            out[i] = last * Math.exp(-t * 3.4) * 0.09;
        }
        return out;
    });
}
/* }}} */

/* {{{ The tracks */
export function trackOf(index) {
    return {
        /* Other neighbours in each group */
        sound: (index + 3 * Math.floor(index / PER_GROUP)) % SOUNDS.length,
        /* Each one comes in at its bar of the loop, so that they aren't all the same */
        offset: (index >> 4) % 2 ? 2 : 0,
        gain: -26 - (index * 7) % 10,
        rate: FLANGER.rate * (1 + (index % 5) * 0.3),
        eq: EQ_BANDS.map((freq, band) => ({ freq: freq * (1 + ((index * 13 + band * 5) % 9) / 12), gain: ((index * 5 + band * 7) % 13) - 6 }))
    };
}

/* What the hands do: at each frame the four bands of one group are moved */
export function moveOf(frame) {
    const group = frame % GROUPS;
    const gains = EQ_BANDS.map((_, band) => 7 * Math.sin(frame / 90 + group + band * 1.7));
    return { first: group * PER_GROUP, last: Math.min(TRACKS, (group + 1) * PER_GROUP), gains };
}
/* }}} */
