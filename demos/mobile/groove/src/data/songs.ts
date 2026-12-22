/*
    The eight factory patterns, written here by hand for this demo. The notation is explained in
    notation.ts.
*/
import { song } from "./notation.ts";
import type { Song } from "./types.ts";

export const FACTORY: readonly Song[] = [
    song({
        name: "Neon Room", style: "House", bpm: 124, swing: 0.1, root: 33, scale: "minor", prog: [0, 0, -2, -1], duck: 0.65, hue: 0.92,
        kit: { kick: "punch", snare: "crisp", perc: "shaker" }, kind: "stab",
        drums: { kick: "X...X...X...X...", clap: "....X.......X...", chat: "oo.ooo.ooo.ooo.o", ohat: "..x...x...x...x.",
            perc: "..o..?o...o..?oo", rim: ".......o.......o" },
        bass: ". . 0:2 . . . 0:2 . . . 0 . 7 . 4:1 .",
        chords: ". . . 07:2 . . 07:1 . . . . 0s:2 . . 07:1 .",
        texture: ". . . . . . . . . . . . 0:2 . 3:2 .",
        sound: { bass: { wave: "saw", cut: 0.4, res: 0.3, envmod: 0.5 }, synth: { wave: "organ", cut: 0.7, attack: 0.02, decay: 0.25, sustain: 0.25, release: 0.2, detune: 0.6, level: 0.68 },
            tex: { level: 0.42, dly: 0.35 } }
    }),
    song({
        name: "Glass Rain", style: "Drum & bass", bpm: 174, root: 29, scale: "minor", prog: [0, -2, -4, -1], duck: 0.45, hue: 0.55,
        kit: { kick: "punch", snare: "crisp", perc: "shaker" }, kind: "rain",
        drums: { kick: "X.........X.....", snare: "....X..o.o..X..o", chat: "x.x.x.xox.x.x.x.", ohat: "......x.......x.",
            perc: "o.?.o.?.o.?.o.?.", rim: "..............o." },
        bass: "0^:6 . . . . . 0:2 . . . -1~:2 . 0~:4 . . .",
        chords: "09:16",
        texture: "0:16",
        sound: { drums: { 1: { level: 0.82 } }, bass: { wave: "square", cut: 0.34, res: 0.45, envmod: 0.3, decay: 0.95, drive: 0.5 },
            synth: { wave: "pad", attack: 0.3, sustain: 0.8, release: 0.7, cut: 0.62, rev: 0.45, level: 0.62 }, tex: { level: 0.34, cut: 0.9 } }
    }),
    song({
        name: "Paper Lantern", style: "Lo-fi", bpm: 82, swing: 0.45, root: 38, scale: "dorian", prog: [0, 3, -1, -3], duck: 0.35, hue: 0.09,
        kit: { kick: "soft", snare: "soft", perc: "shaker" }, kind: "vinyl", echo: 3, reverb: 1.4,
        drums: { kick: "X......x.x......", snare: "....X.......X...", chat: "x.o.x.o.x.o.x.o?", rim: "...........o....", ohat: "..............o." },
        bass: "0:5 . . . . . . 0:2 . . 4:2 . . . 6:1 .",
        chords: "09:6 . . . . . . 07:3 . . 37:4 . . . . .",
        texture: "0:16",
        sound: { drums: { 0: { level: 0.82, tone: 0.05 }, 1: { level: 0.62, tone: 0.2 }, 3: { level: 0.46 } },
            bass: { wave: "sine", cut: 0.55, res: 0.1, envmod: 0.1, decay: 0.95, drive: 0.15, level: 0.82 },
            synth: { wave: "keys", attack: 0.02, decay: 0.7, sustain: 0.3, release: 0.45, cut: 0.52, detune: 0.3, level: 0.82, dly: 0.2 },
            tex: { level: 0.55, cut: 0.7, rev: 0 } }
    }),
    song({
        name: "Iron Pulse", style: "Techno", bpm: 132, root: 28, scale: "phrygian", prog: [0, 0, 0, 1], duck: 0.7, hue: 0.0,
        kit: { kick: "deep", snare: "crisp", perc: "cowbell" }, kind: "ping", echo: 3, reverb: 2.2,
        drums: { kick: "X...X...X...X...", clap: "....x.......x...", chat: "o.Xoo.Xoo.Xoo.Xo", ohat: "..x...x...x...x.",
            rim: "...o..o....o..?.", tom: "..............o." },
        bass: "0 0^ . 0 7~ . 0 1 0 . 0^ 0 7 1~ . 0",
        chords: ". . . . . . 01:1 . . . . . . . 71:1 .",
        texture: ". . . . . . . . . . . . . . 0:2 .",
        sound: { drums: { 0: { level: 0.95, tone: 0.55, decay: 0.55 }, 3: { level: 0.5 } },
            bass: { wave: "saw", cut: 0.3, res: 0.75, envmod: 0.65, decay: 0.25, drive: 0.55, level: 0.66, dly: 0.1 },
            synth: { wave: "square", attack: 0.0, decay: 0.15, sustain: 0.1, release: 0.25, cut: 0.55, dly: 0.45, rev: 0.4, level: 0.52 },
            tex: { level: 0.3, dly: 0.45, rev: 0.45 } }
    }),
    song({
        name: "Tidewater", style: "Ambient", bpm: 90, root: 36, scale: "major", prog: [0, 5, 3, 4], duck: 0.25, hue: 0.46,
        kit: { kick: "soft", snare: "soft", perc: "shaker" }, kind: "choir", echo: 6, reverb: 4.5,
        drums: { kick: "X...............", rim: "......o.......o.", chat: "..?...?...?...?.", perc: "....o.......o...", tom: "..........?....." },
        bass: "0:16",
        chords: "09:16 . . . . . 41:2 . . 61:2 . . 81:4",
        texture: "0:16",
        sound: { drums: { 0: { level: 0.66, tone: 0.0 }, 6: { dly: 0.4, rev: 0.45 }, 7: { rev: 0.5 } },
            bass: { wave: "sine", cut: 0.6, res: 0.1, envmod: 0.0, decay: 1, level: 0.7, octave: 0, rev: 0.1 },
            synth: { wave: "choir", attack: 0.55, sustain: 0.85, release: 0.85, decay: 0.8, cut: 0.55, detune: 0.8, rev: 0.7, dly: 0.35, level: 0.6 },
            tex: { level: 0.46, attack: 0.6, release: 0.8, rev: 0.6 } }
    }),
    song({
        name: "Obsidian", style: "Trap", bpm: 140, root: 25, scale: "harmonic", prog: [0, 0, -2, -3], duck: 0.5, hue: 0.76,
        kit: { kick: "808", snare: "crisp", perc: "shaker" }, kind: "stab",
        drums: { kick: "X......x..X.....", clap: "........X.......", snare: "........x......o", chat: "x.x.x.x3x.x.x.44",
            ohat: "......x.........", rim: "...o.......o....", perc: "..............?." },
        bass: "0^:6 . . . . . . 0:2 . . 0:4 . . . -2~:2 .",
        chords: "41:2 . . 21:2 . . 01:3 . . . 21:2 . . 41:2 . .",
        texture: ". . . . . . . . . . . . . . . 7:1",
        sound: { drums: { 0: { level: 0.9, decay: 0.7 }, 3: { level: 0.52, decay: 0.2 } },
            bass: { wave: "sine", cut: 0.7, res: 0.1, envmod: 0.3, decay: 0.92, drive: 0.9, glide: 0.7, level: 0.82 },
            synth: { wave: "keys", octave: 3, attack: 0.0, decay: 0.3, sustain: 0.05, release: 0.55, cut: 0.75, dly: 0.45, rev: 0.45, level: 0.66 },
            tex: { level: 0.4, dly: 0.4 } }
    }),
    song({
        name: "Night Drive", style: "Synthwave", bpm: 104, root: 30, scale: "minor", prog: [0, -2, 2, -1], duck: 0.55, hue: 0.83,
        kit: { kick: "punch", snare: "gated", perc: "shaker" }, kind: "riser", reverb: 2.6,
        drums: { kick: "X...X...X...X...", snare: "....X.......X...", chat: "x.x.x.x.x.x.x.x.", ohat: "..............x.",
            tom: ".............xx?", perc: ".o.o.o.o.o.o.o.o" },
        bass: "0^ 0 7 0 0 0 7 0 0^ 0 7 0 0 7 4 7",
        chords: "0t:8 . . . . . . . 0s:4 . . . 07:4 . . .",
        texture: ". . . . . . . . 0:8",
        sound: { drums: { 1: { level: 0.82, rev: 0.3 } }, bass: { wave: "saw", cut: 0.38, res: 0.3, envmod: 0.55, decay: 0.3, drive: 0.3, level: 0.68 },
            synth: { wave: "saw", attack: 0.12, decay: 0.6, sustain: 0.7, release: 0.5, cut: 0.62, detune: 0.85, rev: 0.45, level: 0.62 },
            tex: { level: 0.28, rev: 0.4 } }
    }),
    song({
        name: "Copper Strut", style: "Funk", bpm: 108, swing: 0.2, root: 28, scale: "dorian", prog: [0, 0, 3, 0], duck: 0.3, hue: 0.13,
        kit: { kick: "punch", snare: "crisp", perc: "cowbell" }, kind: "stab",
        drums: { kick: "X.o...o.X.o.x...", snare: "....X..o.o..X..o", chat: "XoxoXoxoXoxoXoxo", ohat: ".......x.......x",
            perc: "x...x...x...x...", clap: "............x..." },
        bass: "0^ . 7 . . 0 . 2 3^ . 0 . . 4~ 6 7",
        chords: ". . 09:1 . . 09:1 . . . . 37:1 . . . 37:1 .",
        texture: ". . . . . . . . . . . . . . 0:1 5:1",
        sound: { drums: { 7: { level: 0.42, dly: 0.08 }, 3: { level: 0.55 } },
            bass: { wave: "square", cut: 0.45, res: 0.45, envmod: 0.7, decay: 0.22, drive: 0.35, level: 0.7 },
            synth: { wave: "keys", attack: 0.0, decay: 0.2, sustain: 0.3, release: 0.15, cut: 0.8, detune: 0.5, level: 0.74, rev: 0.18, dly: 0.05 },
            tex: { level: 0.5 } }
    })
];

