/*
 * Paper City: the score. Nothing is recorded: every sound is computed by the procedural engine of nidium
 * (require("Sound")), and everything is written here from the cues of the piece (Paper.cues: what happens and
 * when), so the music lands on the picture: the first house, each tier of the tower, the spire, the book that
 * shuts.
 *
 * The score is a list of commands with their time, given once to the engine (Sound.timeline); each frame tells
 * the time of the piece (Sound.sync), so the cues play at their sample, whatever the frame rate, and the piece can
 * be paused, scrubbed and looped. The same list gives the same sound each time: the random choices come from a
 * generator seeded here.
 *
 * The key is F. The first house is one note of a thumb piano, the C above (84): the tune of the tower starts on
 * it, and the title ends on it. The beat is the tower: a tier every 0.55 s, and the avenue runs at that pace
 * toward it.
 *
 * Key: M mutes. Arguments: the ones of Sound, --volume=<0 to 1> and --mute.
 */
"use strict";

Paper.score = function(cues, timeline) {
    const out = [];
    // the random numbers of the score (mulberry32)
    let seed = 0x9a9e5c;
    const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

    /* A note of a patch: vel 0 to 1, dur in seconds (0: what the patch lasts), o: pan, rev, gain, ov (overrides) */
    const N = (t, patch, note, vel, dur, o) => {
        o = o || {};
        const p = { bus: o.bus || "music" };
        for (const k of ["pan", "rev", "del", "cho", "gain"]) if (o[k] !== undefined) p[k] = o[k];
        out.push({ t: Math.max(0, t), c: { op: "note", patch, note, vel, dur: dur || 0, ov: o.ov, p } });
    };
    const H = (t, name, p) => out.push({ t: Math.max(0, t), c: { op: "hit", name, p: p || {} } });
    const chord = (t, patch, notes, vel, dur, o) => { for (const n of notes) N(t, patch, n, vel, dur, o); };
    const strum = (t, patch, notes, vel, dur, gap, o) => notes.forEach((n, i) => N(t + i * gap, patch, n, vel, dur, o));
    const loop = (t, id, name, p) => out.push({ t, c: { op: "loop", id, name, p } });
    const set = (t, id, p) => out.push({ t, c: { op: "set", id, p } });
    const stop = (t, id, fade) => out.push({ t, c: { op: "stop", id, fade } });
    // paper that moves, for a moment: a tick, a snap, a puff
    const paper = (t, vel, d, o) => N(t, "paper", 60, vel, 0, Object.assign({ ov: { a: 0.002, d: d } }, o));

    /* Where the piece is: its cues by type, its chapters */
    const cue = (type, t, dur) => cues.find((c) => c.type == type) || { t: t, dur: dur, intensity: 0.6 };
    const chapter = (i, t) => (timeline[i] ? timeline[i].t : t);
    const tII = chapter(1, 5.5), tIV = chapter(3, 26.5), tV = chapter(4, 36.5);
    const end = timeline.length ? timeline[timeline.length - 1].t + timeline[timeline.length - 1].dur : 45;

    /* The harmony: [bass, the chord] */
    const F = [41, [53, 60, 65, 69]], Dm = [38, [50, 57, 62, 65]], Bb = [34, [46, 53, 58, 62]], C = [36, [48, 55, 60, 64]];
    const Csus = [36, [48, 55, 60, 65]], Dm9 = [38, [50, 57, 60, 64, 65]], Bbmaj = [34, [46, 53, 57, 62]], FA = [45, [53, 57, 60, 65]];
    const PENTA = [65, 67, 69, 72, 74, 77, 79, 81, 84, 86, 89];

    out.push({ t: 0, c: { op: "duck", amount: 0.2 } });         // the blows are part of the music
    out.push({ t: 0, c: { op: "amb", name: "room", p: { level: 0.6, fade: 1 } } });

    /* {{{ I. FOLD: before dawn, a blank page. One small house, then its garden */

    const pop = cue("pop", 1.35), ripple = cue("ripple", 2.5, 2.6);
    N(0.2, "pad", 41, 0.12, tII - 0.6, { rev: 0.6 });
    N(0.2, "pad", 53, 0.09, tII - 0.6, { rev: 0.6, pan: -0.2 });
    // the house swings up, and wobbles: its note, twice more, lower each time
    paper(pop.t - 0.05, 0.55, 0.12);
    H(pop.t, "impact", { material: "wood", size: 0.3, intensity: 0.35, rev: 0.3 });
    N(pop.t, "kalimba", 84, 0.62, 0, { rev: 0.5 });
    N(pop.t + 0.19, "kalimba", 84, 0.3, 0, { rev: 0.5, pan: 0.15 });
    N(pop.t + 0.36, "kalimba", 84, 0.16, 0, { rev: 0.5, pan: -0.15 });
    // the trees and the houses around, one after the other: up the scale, a little faster each time
    N(ripple.t, "sub", 41, 0.2, ripple.dur + 0.6);
    for (let i = 0; i < 12; i++) {
        const t = ripple.t + ripple.dur * Math.pow(i / 12, 0.85), side = i & 1 ? 1 : -1;
        N(t, "kalimba", PENTA[[0, 2, 1, 3, 2, 4, 3, 5, 4, 6, 5, 7][i]], 0.3 + 0.014 * i, 0, { pan: side * (0.15 + 0.05 * i), rev: 0.45 });
        paper(t, 0.16 + 0.01 * i, 0.06, { pan: side * (0.2 + 0.05 * i) });
    }

    /* }}} */

    /* {{{ II. AVENUE: sunrise and speed. The beat is the tower: its first tier is the first beat of the fourth bar */

    const start = cue("start", tII, 1.5), wave = cue("wave", tII, 9.3), tower = cue("tower", 12.4, 3.1), ring = cue("ring", 12.9, 8.4);
    const spire = cue("spire", 15.5);
    const BEAT = 0.55, g0 = tower.t - 12 * BEAT, beat = (n) => g0 + n * BEAT;

    H(start.t, "whoosh", { dur: start.dur, intensity: 0.45, rev: 0.3 });
    // three notes that run to the first beat
    [72, 74, 77].forEach((n, i) => N(g0 - (3 - i) * 0.1, "kalimba", n, 0.35 + 0.08 * i, 0, { rev: 0.4 }));

    // the city stands up on both sides, just ahead: a rattle of paper, fastest when the cue says so
    const peak = wave.t + (wave.peak || 4.6);
    loop(wave.t, "rattle", "grains", { table: "paper", density: 8, size: 0.05, pitch: 1.1, jitter: 0.5, spread: 1, level: 0.1, gain: 0.6, bus: "music", fade: 0.6 });
    for (let t = wave.t; t < wave.t + wave.dur; t += 0.25) {
        const k = Math.exp(-Math.pow((t - peak) / 2.6, 2));
        set(t, "rattle", { density: 8 + 34 * k, level: 0.12 + 0.5 * k, pitch: 1 + 0.35 * k });
    }
    stop(wave.t + wave.dur, "rattle", 0.9);

    [F, Dm, Bb].forEach((h, bar) => {
        for (let b = 0; b < 4; b++) {
            const n = bar * 4 + b, t = beat(n), grow = 0.7 + 0.3 * (n / 12);
            N(t, "bass", h[0], 0.62 * grow, BEAT * 0.45);
            N(t + BEAT / 2, "bass", h[0] + 12, 0.44 * grow, BEAT * 0.3);
            if (bar > 0 && !(b & 1)) N(t, "kick", 36, 0.62 * grow);
            if (bar > 1 && (b & 1)) N(t, "clap", 60, 0.22, 0, { rev: 0.25 });
            if (bar > 0) { N(t, "hat", 60, 0.14 * grow, 0, { pan: 0.25 }); N(t + BEAT / 2, "hat", 60, 0.2 * grow, 0, { pan: 0.25 }); }
            // the chord, a note per half beat, up and down
            const up = [0, 1, 2, 3, 2, 1, 2, 3];
            N(t, "pluck", h[1][up[b * 2]] + 12, 0.44 * grow, 0, { pan: -0.3, rev: 0.3 });
            N(t + BEAT / 2, "pluck", h[1][up[b * 2 + 1]] + 12, 0.36 * grow, 0, { pan: 0.3, rev: 0.3 });
        }
        chord(beat(bar * 4), "pad", h[1], 0.24 + 0.04 * bar, BEAT * 4, { rev: 0.5 });
    });

    // the tower stacks itself: a tier per beat, each one a blow of wood and a chord a step higher, over the C
    const TIERS = [[60, 64, 67], [62, 65, 69], [64, 67, 72], [65, 69, 72], [67, 72, 77]];
    N(tower.t, "sub", 36, 0.4, 4 * BEAT + (spire.t - beat(16)));
    TIERS.forEach((notes, i) => {
        const t = beat(12 + i), k = i / 4;
        H(t, "impact", { material: "wood", size: 0.5 + 0.1 * i, intensity: 0.45 + 0.4 * k, rev: 0.3 });
        N(t, "tom", 43 + i * 2, 0.4 + 0.3 * k);
        N(t, "bass", 36, 0.5 + 0.2 * k, BEAT * 0.5);
        chord(t, "stab", notes, 0.34 + 0.22 * k, 0, { rev: 0.35 });
        N(t, "kalimba", notes[2] + 12, 0.4 + 0.2 * k, 0, { rev: 0.45 });
        N(t + BEAT / 2, "hat", 60, 0.2, 0, { pan: 0.25 });
    });
    // the last tier holds its breath: the hats run to the spire
    const hold = spire.t - beat(16);
    H(beat(16), "riser", { dur: hold, note: 60, intensity: 0.5, rev: 0.4 });
    chord(beat(16), "strings", [60, 65, 67, 72], 0.3, hold, { rev: 0.5 });
    for (let i = 1; i <= 8; i++) N(beat(16) + hold * Math.sqrt(i / 9), "hat", 60, 0.1 + 0.03 * i, 0, { pan: 0.25 });

    /* }}} */

    /* {{{ III. TOWER: the reveal. Five bars from the spire to the dusk, the tune of the first house on top */

    const cranes = cue("cranes", 17.6, 6), wide = cue("wide", 22, 4.5);
    const BAR = (tIV - spire.t) / 5, B3 = BAR / 4, at = (bar, b) => spire.t + bar * BAR + b * B3;

    // the spire snaps up: everything at once
    paper(spire.t - 0.03, 0.8, 0.1);
    H(spire.t, "impact", { material: "wood", size: 0.7, intensity: 0.8, rev: 0.4 });
    N(spire.t, "kick", 36, 0.8);
    N(spire.t, "sub", 29, 0.55, 1.8);
    N(spire.t, "burst", 60, 0.3, 0, { ov: { ft: "hp", cut: 6000, a: 0.002, d: 1.8 }, rev: 0.5 });
    chord(spire.t, "choir", [65, 72], 0.32, BAR, { rev: 0.6 });
    strum(spire.t, "bell", [77, 81, 84, 89], 0.34, 0, 0.05, { rev: 0.6 });

    // the second wave leaves the plaza for the corners of the pages: the rattle again, further
    loop(ring.t, "ring", "grains", { table: "paper", density: 22, size: 0.05, pitch: 0.9, jitter: 0.5, spread: 1, level: 0.16, gain: 0.5, bus: "music", fade: 1.5 });
    set(ring.t + ring.dur * 0.6, "ring", { level: 0.1, density: 14 });
    stop(ring.t + ring.dur, "ring", 1.5);

    const TUNE = [
        [F, [[0, 84, 1.5], [1.5, 81, 0.5], [2, 77, 1], [3, 79, 1]]],
        [Bb, [[0, 86, 1.5], [1.5, 84, 0.5], [2, 82, 1], [3, 81, 1]]],
        [Dm, [[0, 89, 1.5], [1.5, 86, 0.5], [2, 81, 1], [3, 84, 1]]],
        [C, [[0, 88, 2], [2, 84, 1], [3, 86, 1]]],
        [Bb, [[0, 86, 1], [1, 82, 1], [2, 84, 2]]]
    ];
    TUNE.forEach(([h, tune], bar) => {
        const last = bar == 4, soft = last ? 0.7 : 1;
        chord(at(bar, 0), "strings", h[1].map((n) => n + 12), 0.4 * soft, BAR, { rev: 0.5 });
        if (bar > 0) chord(at(bar, 0), "choir", [h[1][2] + 12, h[1][3] + 12], 0.22 * soft, BAR, { rev: 0.6 });
        for (let b = 0; b < 4; b++) {
            const t = at(bar, b);
            N(t, "bass", h[0], 0.5 * soft, B3 * 0.5);
            if (!last) N(t + B3 / 2, "bass", h[0] + 12, 0.34, B3 * 0.3);
            if (!(b & 1) && !(bar == 0 && b == 0) && !(last && b == 2)) N(t, "kick", 36, 0.55 * soft);
            if ((b & 1) && !last) N(t, "clap", 60, 0.22, 0, { rev: 0.25 });
            N(t, "hat", 60, 0.12 * soft, 0, { pan: 0.25 });
            if (!last) N(t + B3 / 2, "hat", 60, 0.18, 0, { pan: 0.25 });
            N(t, "pluck", h[1][[0, 2, 1, 3][b]] + 12, 0.24 * soft, 0, { pan: -0.35, rev: 0.3 });
            if (!last) N(t + B3 / 2, "pluck", h[1][[2, 3, 2, 1][b]] + 12, 0.2, 0, { pan: 0.35, rev: 0.3 });
        }
        for (const [b, note, len] of tune) {
            N(at(bar, b), "bell", note, 0.36 * soft, 0, { ov: { d: 0.5 + len * B3 * 1.4 }, rev: 0.55 });
            N(at(bar, b), "epiano", note - 12, 0.3 * soft, len * B3, { rev: 0.4, pan: 0.15 });
        }
    });

    // thousands of paper cranes take off and turn around the tower: wings, and a few that catch the light
    loop(cranes.t, "cranes", "grains", { table: "paper", density: 30, size: 0.03, pitch: 1.7, jitter: 0.7, spread: 1, level: 0.14, gain: 0.5, bus: "music", fade: 1.2 });
    stop(cranes.t + cranes.dur - 1, "cranes", 2);
    for (let i = 0; i < 46; i++) {
        const u = (i + rnd()) / 46, t = cranes.t + cranes.dur * u, k = Math.sin(Math.PI * u);
        N(t, "wing", 60, 0.12 + 0.3 * k * rnd(), 0, { pan: Math.sin(u * 9 + i) * 0.85, rev: 0.4, ov: { cut: 1800 + 2600 * rnd(), l1r: 16 + 14 * rnd() } });
        if (i % 5 == 2) N(t, "glass", PENTA[5 + (rnd() * 6 | 0)] + 12, 0.12 + 0.12 * k, 0, { pan: Math.cos(u * 7) * 0.7, rev: 0.7 });
    }

    // high up: the whole city, and the air
    H(wide.t, "whoosh", { dur: 2.2, intensity: 0.3, rev: 0.5 });
    N(wide.t, "sub", 36, 0.35, wide.dur * 0.8);
    loop(wide.t, "high", "wind", { speed: 0.3, gain: 0.35, bus: "amb", fade: 1.5 });
    stop(tIV + 1, "high", 3);

    /* }}} */

    /* {{{ IV. LANTERNS: dusk, then night. No beat anymore: four slow chords, and a bell for each lantern */

    const lanterns = cue("lanterns", 29.2, 11), windows = cue("windows", 29.6, 5), sunset = cue("sunset", 30, 2.5);
    const SLOW = (tV - tIV) / 4;
    H(tIV, "fall", { dur: 1.4, note: 72, intensity: 0.2, rev: 0.6 });
    [Dm9, Bbmaj, FA, Csus].forEach((h, i) => {
        const t = tIV + i * SLOW;
        strum(t, "epiano", h[1].map((n) => n + 12), 0.26, SLOW * 0.9, 0.07, { rev: 0.5, pan: i & 1 ? 0.15 : -0.15 });
        chord(t, "pad", h[1], 0.14, SLOW, { rev: 0.6 });
        N(t, "sub", h[0] + (h[0] < 40 ? 0 : -12), 0.34, SLOW * 0.9);
    });
    // the sun goes down, the moon comes after it
    H(sunset.t, "fall", { dur: sunset.dur, note: 57, intensity: 0.22, rev: 0.7 });
    N(sunset.t + sunset.dur + 0.4, "glass", 93, 0.28, 0, { rev: 0.8, pan: 0.3 });
    // the windows light up, from the tower outwards
    for (let i = 0; i < 24; i++) {
        N(windows.t + windows.dur * (i / 24), "blip", 96 + [0, 2, 4, 7, 9][i % 5], 0.07 + 0.05 * rnd(), 0, { pan: (i & 1 ? 1 : -1) * (i / 24) * 0.9, rev: 0.5, ov: { d: 0.05 } });
    }
    // a few lanterns first, thousands by the middle of the night, and they stay in the sky to the end
    {
        const full = lanterns.t + 5.8, shutAt = cue("shut", 43.4).t;
        let t = lanterns.t, count = 0;
        while (t < shutAt - 0.4 && count < 90) {
            const rate = t < full ? 0.7 + 5 * smooth((t - lanterns.t) / 5.8) : Math.max(0.6, 5.7 - 2.2 * (t - full));
            const high = smooth((t - lanterns.t) / 6);
            N(t, count % 3 == 2 ? "glass" : "bell", PENTA[Math.min(10, (rnd() * 6 + high * 5) | 0)] + (rnd() < 0.3 ? 12 : 0), 0.1 + 0.16 * rnd(), 0,
                { pan: rnd() * 1.8 - 0.9, rev: 0.7, ov: { d: 0.8 + rnd() * 0.8 } });
            t += (0.5 + rnd()) / rate;
            count++;
        }
    }

    /* }}} */

    /* {{{ V. CLOSE: the city folds back, the book closes on it. A last breath */

    const fold = cue("fold", 37, 3.6), close = cue("close", 39.8, 3.6), shut = cue("shut", 43.4), title = cue("title", 43.7, 1.3);
    strum(tV, "epiano", Bb[1].map((n) => n + 12), 0.26, 2.4, 0.08, { rev: 0.55 });
    chord(tV, "pad", Bb[1], 0.14, close.t - tV, { rev: 0.6 });
    N(tV, "sub", 34, 0.3, close.t - tV - 0.2);
    // the same rattle, backwards, and the scale of the garden on its way down
    loop(fold.t, "fold", "grains", { table: "paper", density: 30, size: 0.05, pitch: 1.2, jitter: 0.5, spread: 1, level: 0.1, gain: 0.6, bus: "music", fade: 0.5 });
    for (let t = fold.t; t < fold.t + fold.dur; t += 0.25) {
        const u = (t - fold.t) / fold.dur, k = Math.sin(Math.PI * Math.min(1, u * 1.15));
        set(t, "fold", { density: 10 + 30 * k, level: 0.1 + 0.4 * k, pitch: 1.25 - 0.5 * u });
    }
    stop(fold.t + fold.dur, "fold", 0.6);
    for (let i = 0; i < 12; i++) {
        const t = fold.t + fold.dur * (1 - Math.pow(1 - i / 12, 0.85)), side = i & 1 ? 1 : -1;
        N(t, "kalimba", PENTA[[10, 8, 9, 7, 8, 6, 7, 5, 6, 4, 5, 3][i]], 0.34 - 0.012 * i, 0, { pan: side * (0.7 - 0.05 * i), rev: 0.5 });
    }
    // the two pages rise: air, and a chord that waits for the covers
    H(close.t, "whoosh", { dur: close.dur * 0.95, intensity: 0.4, rev: 0.4 });
    H(close.t, "riser", { dur: close.dur, note: 41, intensity: 0.3, rev: 0.4 });
    chord(close.t, "strings", [48, 55, 60, 65, 67], 0.3, close.dur - 0.15, { rev: 0.5 });
    N(close.t, "sub", 36, 0.34, close.dur - 0.15);
    // the covers meet
    H(shut.t, "impact", { material: "wood", size: 1, intensity: 0.9, rev: 0.45 });
    N(shut.t, "thump", 36, 0.8, 0, { rev: 0.3, bus: "sfx" });
    N(shut.t, "sub", 29, 0.5, 0.5);
    paper(shut.t + 0.02, 0.6, 0.28, { bus: "sfx" });
    // its name: the note of the first house, and home
    [84, 81, 77].forEach((n, i) => N(title.t + i * 0.25, "kalimba", n, 0.3 - 0.04 * i, 0, { rev: 0.6 }));
    strum(title.t + 0.5, "epiano", [53, 60, 65, 69], 0.22, Math.max(0.5, end - title.t - 0.6), 0.06, { rev: 0.6 });
    N(title.t + 0.8, "bell", 89, 0.14, 0, { rev: 0.8, pan: 0.4 });

    /* }}} */

    out.sort((a, b) => a.t - b.t);
    return out;
};

/* The voices the piece adds to the ones of the engine */
Paper.patches = {
    // a thumb piano: a tine, short and round
    kalimba: { kind: "fm", ratio1: 3, index1: 1.5, idxEnv: 1, fa: 0.001, fd: 0.07, fs: 0, a: 0.001, d: 0.9, s: 0, r: 0.4, gain: 0.3, rev: 0.35, del: 0.12 },
    // paper that moves: a dry noise, grainy
    paper: { level: 0, noise: 1, a: 0.3, d: 0.4, s: 0, r: 0.1, ft: "bp", cut: 3200, res: 0.6, gain: 0.5, mod: [["lfo1", "amp", 0.6], ["lfo2", "cut", 0.5]], l1w: "sh", l1r: 70, l2w: "sh", l2r: 23 },
    // the wings of a paper crane: a flutter that passes
    wing: { level: 0, noise: 1, color: "pink", a: 0.02, d: 0.16, s: 0, r: 0.05, ft: "bp", cut: 2400, res: 0.5, gain: 0.34, rev: 0.3, mod: [["lfo1", "amp", 0.9]], l1w: "sq", l1r: 22 }
};

(function() {
    const Sound = require("Sound");
    // the spire and the night of the lanterns are more than 40 notes at once
    if (!Sound.start({ voices: 64, muteKey: "M" })) return;         // false: a build without audio, or no device
    for (const name in Paper.patches) Sound.patch(name, Paper.patches[name]);
    Sound.fx("reverb", { time: 2.6, mix: 1 });

    let sent = false;
    Paper.on("frame", (t, dt, playing) => {
        // the cues are complete once every scene is declared: the first frame is after that
        if (!sent) { sent = true; Sound.timeline(Paper.score(Paper.cues, Paper.timeline)); }
        Sound.sync(t, playing && !Paper.hold);
    });
})();
