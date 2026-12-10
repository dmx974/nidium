/*
 * Studio: the patches it comes with. Several are built around a feedback loop: a cable that goes back to an earlier
 * node. The audio graph of nidium runs it with a delay of one block (256 samples here), so a loop is also an
 * instrument: its length gives a pitch (Block strings), with a pitch shifter in it each pass climbs an octave
 * (Shimmer cathedral), with a filter and a drive in it the echoes darken and grit (Dub station).
 */
"use strict";

const P = (id, kind, x, y, params = {}, bypass = false) => ({ id, kind, x, y, params, bypass });

const StudioPresets = globalThis.StudioPresets = [
    {
        name: "Dub station",
        patch: {
            bpm: 92,
            nodes: [
                P("n1", "drums", 1440, 1420, { pattern: 2, level: -5, decay: 1.2, swing: 0.15 }),
                P("n2", "synth", 1440, 1700, { wave: 1, cutoff: 700, reso: 0.45, env: 0.6, decay: 180, sustain: 0.1, release: 160,
                                               pattern: 3, root: 45, sub: 0.2, level: -9 }),
                P("n3", "delay", 1920, 1700, { delay: 489, feedback: 0, wet: 1 }),
                P("n4", "filter", 1920, 1990, { freq: 1500, resonance: 0.35, drive: 2.2, mix: 1 }),
                P("n5", "drive", 1440, 2000, { mode: 0, drive: 9, tone: 4200, mix: 1, output: -2 }),
                P("n6", "loop", 1920, 2270, { gain: -2.6, tone: 3600, low: 140, cross: 1 }),
                P("n7", "reverb", 2400, 1420, { decay: 2.6, size: 0.7, mix: 1, predelay: 30 }),
                P("n8", "mixer", 2400, 1760, { in0: -2, in1: -4, in2: -7, in3: -12 }),
                P("m", "master", 2880, 1640, { ceiling: -1, volume: 0 })
            ],
            wires: [["n1", "n8", 0], ["n2", "n8", 1], ["n2", "n3", 0], ["n3", "n4", 0], ["n4", "n5", 0], ["n5", "n6", 0],
                    ["n6", "n3", 0], ["n3", "n8", 2], ["n3", "n7", 0], ["n7", "n8", 3], ["n8", "m", 0]]
        }
    },
    {
        name: "Shimmer cathedral",
        patch: {
            bpm: 70,
            nodes: [
                P("n1", "sampler", 1440, 1600, { sample: 1, pattern: 1, attack: 400, release: 2400, loop: 1, level: -10 }),
                P("n2", "reverb", 1920, 1600, { decay: 9, size: 0.95, damping: 9000, predelay: 40, modulation: 0.7, mix: 1 }),
                P("n3", "pitch", 1920, 1900, { shift: 12, window: 80, mix: 1 }),
                P("n4", "loop", 1440, 1940, { gain: -7.5, tone: 7000, low: 250, cross: 0.35 }),
                P("n5", "mixer", 2400, 1650, { in0: -4, in1: -2, in2: -60, in3: -60 }),
                P("m", "master", 2880, 1640, { ceiling: -1, volume: 0 })
            ],
            wires: [["n1", "n2", 0], ["n2", "n3", 0], ["n3", "n4", 0], ["n4", "n2", 0], ["n1", "n5", 0], ["n2", "n5", 1], ["n5", "m", 0]]
        }
    },
    {
        name: "Acid line",
        patch: {
            bpm: 126,
            nodes: [
                P("n1", "synth", 1440, 1500, { wave: 1, cutoff: 240, reso: 0.82, env: 0.9, decay: 170, sustain: 0, release: 110,
                                               pattern: 1, root: 36, sub: 0, detune: 0.1, level: -6 }),
                P("n2", "drive", 1920, 1500, { mode: 1, drive: 16, tone: 9000, mix: 1, output: -3 }),
                P("n3", "phaser", 1920, 1800, { rate: 0.15, depth: 0.8, freq: 600, stages: 6, feedback: 0.6, mix: 0.4 }),
                P("n4", "delay", 2400, 1820, { delay: 357, feedback: 0.35, wet: 0.3 }),
                P("n5", "drums", 1440, 1830, { pattern: 0, level: -4, tune: -2 }),
                P("n6", "compressor", 1440, 2100, { threshold: -22, ratio: 4, attack: 5, release: 120, makeup: 5, mix: 1 }),
                P("n7", "mixer", 2400, 1500, { in0: -3, in1: -1, in2: -60, in3: -60 }),
                P("m", "master", 2880, 1640, { ceiling: -1, volume: -1 })
            ],
            wires: [["n1", "n2", 0], ["n2", "n3", 0], ["n3", "n4", 0], ["n4", "n7", 1], ["n5", "n6", 0], ["n6", "n7", 0], ["n7", "m", 0]]
        }
    },
    {
        name: "Block strings",
        patch: {
            bpm: 100,
            nodes: [
                P("n1", "drums", 1440, 1600, { pattern: 3, level: -6, decay: 0.8 }),
                P("n2", "delay", 1920, 1600, { delay: 5, feedback: 0, wet: 1 }),
                P("n3", "filter", 1920, 1880, { freq: 2600, resonance: 0.1, drive: 1, mix: 1 }),
                P("n4", "loop", 1440, 1900, { gain: -0.7, tone: 5200, low: 70, cross: 0.1 }),
                P("n5", "reverb", 2400, 1450, { decay: 3.5, size: 0.8, mix: 1 }),
                P("n6", "mixer", 2400, 1780, { in0: -8, in1: -2, in2: -10, in3: -60 }),
                P("m", "master", 2880, 1640, { ceiling: -1, volume: 0 })
            ],
            wires: [["n1", "n2", 0], ["n2", "n3", 0], ["n3", "n4", 0], ["n4", "n2", 0], ["n1", "n6", 0], ["n3", "n6", 1],
                    ["n3", "n5", 0], ["n5", "n6", 2], ["n6", "m", 0]]
        }
    },
    {
        name: "Tape player",
        patch: {
            bpm: 120,
            nodes: [
                P("n1", "player", 1440, 1660, { level: -6 }),
                P("n2", "eq", 1920, 1660, { "b0.gain": 3, "b0.freq": 90, "b3.gain": -2, "b3.freq": 400, "b3.q": 0.8, "b7.gain": -3, "b7.freq": 9000 }),
                P("n3", "chorus", 1920, 1980, { rate: 0.4, depth: 3, voices: 2, mix: 0.25 }),
                P("n4", "compressor", 2400, 1660, { threshold: -24, ratio: 3, attack: 15, release: 200, makeup: 4 }),
                P("m", "master", 2880, 1640, { ceiling: -1, volume: 0 })
            ],
            wires: [["n1", "n2", 0], ["n2", "n3", 0], ["n3", "n4", 0], ["n4", "m", 0]]
        }
    },
    {
        name: "Calibration",
        patch: {
            bpm: 120,
            nodes: [
                P("n1", "osc", 1920, 1700, { wave: 0, freq: 1000, detune: 0, trem: 0, level: -6 }),
                P("m", "master", 2400, 1700, { ceiling: -1, volume: 0 })
            ],
            wires: [["n1", "m", 0]]
        }
    }
];
