/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The session on the audio graph of nidium */

import {
    BINS, COMPRESSOR, EQ_Q, FLANGER, PER_GROUP, RATE, REVERB, SMOOTHING, TRACKS, makeImpulse, makeSounds, trackOf
} from "../shared/session.js";

const BLOCK = 512;

export function createEngine() {
    const dsp = Audio.getContext(BLOCK, 2, RATE);

    const node = (type, inputs, settings) => {
        const made = dsp.createNode(type, inputs, type === "target" ? 0 : 2);
        if (settings) made.set(settings);
        return made;
    };
    const wire = (from, to) => {
        dsp.connect(from.output[0], to.input[0]);
        dsp.connect(from.output[1], to.input[1]);
        return to;
    };

    const master = node("limiter", 2, { threshold: -1 });
    wire(master, node("target", 2));

    /* The tracks that have the same sound share its samples */
    const sounds = makeSounds().map((channels) => {
        const clip = node("clip", 0);
        clip.setSamples(channels, RATE);
        return clip;
    });
    const impulse = makeImpulse();
    const groups = [];
    let group;

    const tracks = Array.from({ length: TRACKS }, (_, index) => {
        if (index % PER_GROUP === 0) {
            group = node("compressor", 2, COMPRESSOR);
            const reverb = node("convolver", 2, REVERB);
            reverb.setImpulse(impulse);
            wire(wire(group, reverb), master);
            groups.push({ compressor: group, reverb });
        }

        const track = trackOf(index);
        const clip = node("clip", 0, { gain: track.gain, position: track.offset, loop: 1 });
        clip.setSamples(sounds[track.sound]);
        const eq = node("eq", 2);
        track.eq.forEach(({ freq, gain }, band) => {
            eq.set({ [`b${band}.on`]: 1, [`b${band}.type`]: "bell", [`b${band}.freq`]: freq, [`b${band}.gain`]: gain, [`b${band}.q`]: EQ_Q });
        });
        const flanger = node("flanger", 2, { ...FLANGER, rate: track.rate });
        const analyser = node("analyser", 2);
        analyser.keepSpectrum(BINS, -1, SMOOTHING);
        wire(wire(wire(wire(clip, eq), flanger), analyser), group);

        return { clip, eq, flanger, analyser };
    });

    /* All of them from the same sample */
    const at = dsp.currentTime + 0.05;
    for (const { clip } of tracks) clip.setAt("play", 1, at);

    return {
        nodes: { tracks, groups, master },
        move(track, gains) {
            const { eq } = tracks[track];
            eq.set("b0.gain", gains[0]);
            eq.set("b1.gain", gains[1]);
            eq.set("b2.gain", gains[2]);
            eq.set("b3.gain", gains[3]);
        },
        gain(track, decibels) {
            tracks[track].clip.set("gain", decibels);
        },
        spectrum(track, bins) {
            tracks[track].analyser.getSpectrum(bins);
        },
        stats: () => ({ load: dsp.cpuLoad, gaps: dsp.underruns, made: dsp.currentTime, threads: dsp.threads })
    };
}
