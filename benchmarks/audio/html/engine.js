/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The session on Web Audio, with the nodes of the browser: nothing of the sound is computed by JavaScript */

import {
    BINS, COMPRESSOR, EQ_Q, FLANGER, PER_GROUP, RATE, REVERB, SMOOTHING, TRACKS, makeImpulse, makeSounds, trackOf
} from "../shared/session.js";

const gainOf = (decibels) => 10 ** (decibels / 20);

function bufferOf(context, channels) {
    const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: 2, sampleRate: RATE });
    channels.forEach((samples, channel) => buffer.copyToChannel(samples, channel));
    return buffer;
}

/* The delay a slow sine moves, mixed with the sound, and a part of it that goes around */
function flanger(context, input, { rate, depth, delay, feedback, mix }) {
    const seconds = delay / 1000;
    const moved = new DelayNode(context, { delayTime: seconds, maxDelayTime: 0.05 });
    const slow = new OscillatorNode(context, { frequency: rate });
    const output = new GainNode(context);

    slow.connect(new GainNode(context, { gain: seconds * depth * 0.9 })).connect(moved.delayTime);
    slow.start();
    input.connect(moved);
    moved.connect(new GainNode(context, { gain: feedback })).connect(moved);
    moved.connect(new GainNode(context, { gain: mix })).connect(output);
    input.connect(new GainNode(context, { gain: 1 - mix })).connect(output);

    return output;
}

/* The whole graph on |context|, its tracks played from |startAt|. Returns the nodes of each track */
function build(context, sounds, impulse, startAt = 0) {
    const master = new DynamicsCompressorNode(context, { threshold: -1, ratio: 20, attack: 0.001, release: 0.05, knee: 0 });
    master.connect(context.destination);
    let group;

    return Array.from({ length: TRACKS }, (_, index) => {
        if (index % PER_GROUP === 0) {
            group = new DynamicsCompressorNode(context, {
                threshold: COMPRESSOR.threshold, ratio: COMPRESSOR.ratio, knee: COMPRESSOR.knee,
                attack: COMPRESSOR.attack / 1000, release: COMPRESSOR.release / 1000
            });
            const reverb = new ConvolverNode(context, { buffer: impulse, disableNormalization: true });
            group.connect(new GainNode(context, { gain: 1 - REVERB.mix })).connect(master);
            group.connect(reverb).connect(new GainNode(context, { gain: REVERB.mix })).connect(master);
        }

        const track = trackOf(index);
        const clip = new AudioBufferSourceNode(context, { buffer: sounds[track.sound], loop: true });
        const bands = track.eq.map(({ freq, gain }) => new BiquadFilterNode(context, { type: "peaking", frequency: freq, gain, Q: EQ_Q }));
        const analyser = new AnalyserNode(context, { fftSize: BINS * 2, smoothingTimeConstant: SMOOTHING });

        const equalized = bands.reduce((from, band) => from.connect(band), clip.connect(new GainNode(context, { gain: gainOf(track.gain) })));
        flanger(context, equalized, { ...FLANGER, rate: track.rate }).connect(analyser).connect(group);
        clip.start(startAt, track.offset);

        return { clip, bands, analyser };
    });
}

/* How long two seconds of the session take to compute, as fast as the browser can */
async function measureLoad(sounds, impulse) {
    const context = new OfflineAudioContext({ length: 2 * RATE, numberOfChannels: 2, sampleRate: RATE });
    build(context, sounds, impulse);
    const start = performance.now();
    await context.startRendering();
    return (performance.now() - start) / 2000;
}

export async function createEngine() {
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const sounds = makeSounds().map((channels) => bufferOf(context, channels));
    const impulse = bufferOf(context, makeImpulse());

    const load = await measureLoad(sounds, impulse);
    const tracks = build(context, sounds, impulse, context.currentTime + 0.25);
    await context.resume();

    return {
        move(track, gains) {
            const { bands } = tracks[track];
            for (let band = 0; band < bands.length; band++) bands[band].gain.value = gains[band];
        },
        spectrum(track, bins) {
            tracks[track].analyser.getFloatFrequencyData(bins);
        },
        stats: () => ({ load, gaps: context.playbackStats?.underrunEvents ?? NaN, made: context.currentTime, threads: 1 })
    };
}
