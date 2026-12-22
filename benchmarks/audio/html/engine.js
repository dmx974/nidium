/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The session on Web Audio, with the nodes of the browser: nothing of the sound is computed by JavaScript */

import {
    BINS, COMPRESSOR, EQ_Q, FLANGER, PER_GROUP, RATE, REVERB, SMOOTHING, TRACKS, makeImpulse, makeSounds, trackOf
} from "../shared/session.js";
import { leaveOut } from "../../shared/meter.js";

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
    const sweep = new GainNode(context, { gain: seconds * depth * 0.9 });
    const around = new GainNode(context, { gain: feedback }), wet = new GainNode(context, { gain: mix }), dry = new GainNode(context, { gain: 1 - mix });

    slow.connect(sweep).connect(moved.delayTime);
    slow.start();
    input.connect(moved);
    moved.connect(around).connect(moved);
    moved.connect(wet).connect(output);
    input.connect(dry).connect(output);

    return { output, moved, slow, sweep, around, wet, dry };
}

/* The whole graph on |context|, its tracks played from |startAt|. Returns the nodes of each track */
function build(context, sounds, impulse, startAt = 0) {
    const master = new DynamicsCompressorNode(context, { threshold: -1, ratio: 20, attack: 0.001, release: 0.05, knee: 0 });
    master.connect(context.destination);
    const groups = [];
    let group;

    const tracks = Array.from({ length: TRACKS }, (_, index) => {
        if (index % PER_GROUP === 0) {
            group = new DynamicsCompressorNode(context, {
                threshold: COMPRESSOR.threshold, ratio: COMPRESSOR.ratio, knee: COMPRESSOR.knee,
                attack: COMPRESSOR.attack / 1000, release: COMPRESSOR.release / 1000
            });
            const reverb = new ConvolverNode(context, { buffer: impulse, disableNormalization: true });
            const dry = new GainNode(context, { gain: 1 - REVERB.mix }), wet = new GainNode(context, { gain: REVERB.mix });
            group.connect(dry).connect(master);
            group.connect(reverb).connect(wet).connect(master);
            groups.push({ compressor: group, dry, wet });
        }

        const track = trackOf(index);
        const clip = new AudioBufferSourceNode(context, { buffer: sounds[track.sound], loop: true });
        const bands = track.eq.map(({ freq, gain }) => new BiquadFilterNode(context, { type: "peaking", frequency: freq, gain, Q: EQ_Q }));
        const analyser = new AnalyserNode(context, { fftSize: BINS * 2, smoothingTimeConstant: SMOOTHING });

        const fader = new GainNode(context, { gain: gainOf(track.gain) });
        const flanged = flanger(context, bands.reduce((from, band) => from.connect(band), clip.connect(fader)), { ...FLANGER, rate: track.rate });
        flanged.output.connect(analyser).connect(group);
        clip.start(startAt, track.offset);

        return { clip, fader, bands, flanger: flanged, analyser };
    });

    return { tracks, groups, master };
}

/* How long two seconds of the session take to compute, as fast as the browser can */
async function measureLoad(sounds, impulse) {
    const begun = performance.now();
    const context = new OfflineAudioContext({ length: 2 * RATE, numberOfChannels: 2, sampleRate: RATE });
    build(context, sounds, impulse);
    const start = performance.now();
    await context.startRendering();
    const end = performance.now();
    leaveOut(end - begun);
    return (end - start) / 2000;
}

export async function createEngine() {
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const sounds = makeSounds().map((channels) => bufferOf(context, channels));
    const impulse = bufferOf(context, makeImpulse());

    const load = await measureLoad(sounds, impulse);
    const nodes = build(context, sounds, impulse, context.currentTime + 0.25);
    const { tracks } = nodes;
    await context.resume();

    return {
        nodes,
        move(track, gains) {
            const { bands } = tracks[track];
            for (let band = 0; band < bands.length; band++) bands[band].gain.value = gains[band];
        },
        gain(track, decibels) {
            tracks[track].fader.gain.value = gainOf(decibels);
        },
        spectrum(track, bins) {
            tracks[track].analyser.getFloatFrequencyData(bins);
        },
        stats: () => ({ load, gaps: context.playbackStats?.underrunEvents ?? NaN, made: context.currentTime, threads: 1 })
    };
}
