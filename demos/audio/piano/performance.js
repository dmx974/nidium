/*
    The demo performance: a short piece written for this instrument, played by the sequencer of the core
    (on the audio thread, each note on its sample). It is here to show what the model does:

      A  (bars 1-4)    pianissimo with the left pedal: one string less under each hammer, a soft felt
      B  (bars 5-8)    a crescendo to forte, the right pedal changed at each bar
      C  (bars 9-11)   fortissimo: bass octaves, a run over seven octaves into the pedal, then the
                       dampers fall on everything at once
      D  (bars 12-13)  staccato without pedal, then a bass chord kept by the middle pedal while dry
                       chords are played above it: the bass strings answer
      E  (bars 14-16)  the left pedal again, a half pedal change, and a last chord left to ring for
                       twelve seconds until the dampers come down slowly

    PianoPerformance.rows is what the core takes ({ op: "score", rows }): seconds, operation, a, b
    (operations: 1 key down (key, velocity), 2 key up, 3 right pedal, 4 middle pedal, 5 left pedal).
*/
(function(root) {
    "use strict";
    const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    // "C#4", "Bb1": the key, 0 (A0) to 87 (C8)
    const key = (name) => {
        const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
        return NAMES[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12 * (+m[3] + 1) - 21;
    };
    let seed = 20261210;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

    const rows = [];
    let notes = 0;
    const note = (t, name, dur, vel) => {
        const k = key(name), at = Math.max(0, t + (rnd() - 0.5) * 0.012), v = Math.max(0.05, Math.min(1, vel + (rnd() - 0.5) * 0.05));
        rows.push([at, 1, k, v], [at + Math.max(0.04, dur), 2, k, 0]);
        notes++;
    };
    const pedal = (t, value) => rows.push([Math.max(0, t), 3, value, 0]);
    const sost = (t, value) => rows.push([Math.max(0, t), 4, value, 0]);
    const soft = (t, value) => rows.push([Math.max(0, t), 5, value, 0]);
    // Notes struck together, the lowest a little before the others (|roll| seconds between two)
    const chord = (t, names, dur, vel, roll) => names.forEach((n, i) => note(t + i * (roll || 0.008), n, dur, vel * (i === names.length - 1 ? 1.06 : 0.94)));
    // The right pedal changed on a beat: up as the new notes sound, down again just after
    const change = (t, depth) => { pedal(t + 0.02, 0); pedal(t + 0.16, depth === undefined ? 1 : depth); };

    let t = 0.4, beat = 60 / 66;
    const at = (b) => t + b * beat;                  // the time of a beat of the current bar (0 to 4)
    const bar = () => { t += 4 * beat; };
    const eighths = (names, vel, shape) => names.forEach((n, i) => note(at(i * 0.5), n, beat * 0.55, vel * (shape ? shape[i] : i % 2 ? 0.9 : 1)));

    /* A: pianissimo, the left pedal down */
    soft(0, 1); pedal(0.2, 1);
    eighths(["D2", "A2", "F3", "A3", "E4", "A3", "F3", "A2"], 0.27);
    note(at(2), "A5", beat * 2, 0.36);
    bar(); change(t);
    eighths(["Bb1", "F2", "D3", "F3", "A3", "F3", "D3", "F2"], 0.27);
    note(at(0), "F5", beat * 1.5, 0.38); note(at(1.5), "G5", beat * 0.5, 0.33); note(at(2), "A5", beat, 0.4); note(at(3), "D6", beat, 0.45);
    bar(); change(t);
    eighths(["F2", "C3", "A3", "C4", "E4", "C4", "A3", "C3"], 0.29);
    note(at(0), "C6", beat * 2, 0.43); note(at(2), "A5", beat, 0.38); note(at(3), "G5", beat, 0.36);
    bar(); change(t);
    eighths(["A1", "E2", "A2", "D3", "G3", "D3", "C#3", "A2"], 0.3);
    note(at(0), "E5", beat * 3, 0.4); note(at(3), "A4", beat, 0.34);
    bar();

    /* B: the left pedal comes up, a crescendo in octaves */
    beat = 60 / 72;
    soft(t - 0.1, 0); change(t);
    eighths(["D2", "A2", "D3", "F3", "A3", "D4", "A3", "F3"], 0.42);
    chord(at(0), ["F5", "F6"], beat * 1.5, 0.55); chord(at(1.5), ["E5", "E6"], beat * 0.5, 0.5); chord(at(2), ["D5", "D6"], beat * 2, 0.56);
    bar(); change(t);
    eighths(["G1", "D2", "G2", "Bb2", "D3", "F3", "D3", "Bb2"], 0.5);
    chord(at(0), ["Bb4", "Bb5"], beat * 1.5, 0.62); chord(at(1.5), ["A4", "A5"], beat * 0.5, 0.56); chord(at(2), ["G4", "G5"], beat, 0.6); chord(at(3), ["D5", "D6"], beat, 0.68);
    bar(); change(t);
    eighths(["C2", "G2", "E3", "Bb3", "F2", "C3", "A3", "C4"], 0.58);
    chord(at(0), ["E5", "E6"], beat * 2, 0.72);
    pedal(at(2) + 0.02, 0.45); pedal(at(2) + 0.2, 1);                     // (a half change: the bass stays)
    chord(at(2), ["F5", "F6"], beat * 2, 0.76);
    bar(); change(t);
    eighths(["Bb1", "F2", "Bb2", "D3", "A1", "E2", "A2", "C#3"], 0.68, [1, 0.9, 0.95, 0.9, 1.08, 0.98, 1.04, 1.1]);
    chord(at(0), ["D5", "D6"], beat, 0.78); chord(at(1), ["Bb4", "Bb5"], beat, 0.76);
    change(at(2));
    chord(at(2), ["A4", "A5"], beat, 0.82); chord(at(3), ["C#5", "E5", "C#6"], beat * 0.9, 0.9);
    bar();

    /* C: fortissimo */
    beat = 1;
    change(t);
    chord(at(0), ["D1", "D2"], beat * 1.9, 0.97, 0.004);
    chord(at(0) + 0.02, ["D3", "A3", "D4", "F4", "A4", "D5", "F5", "A5", "D6"], beat * 1.9, 0.9, 0.011);
    change(at(2));
    chord(at(2), ["Bb0", "Bb1"], beat * 1.9, 0.97, 0.004);
    chord(at(2) + 0.02, ["Bb2", "F3", "Bb3", "D4", "F4", "Bb4", "D5", "F5", "Bb5"], beat * 1.9, 0.92, 0.011);
    bar(); change(t);
    chord(at(0), ["A0", "A1"], beat * 3.9, 1, 0.004);
    chord(at(0) + 0.02, ["A2", "E3", "A3", "C#4", "E4", "G4", "A4", "C#5", "E5", "A5"], beat * 1.4, 0.95, 0.011);
    {
        // The run: the dominant over seven octaves, faster and louder as it climbs, all of it in the pedal
        const steps = ["A", "C#", "E", "G"], run = [];
        for (let o = 1; o <= 6; o++) for (const s of steps) run.push(s + (s === "A" ? o : o + 1));
        run.push("A7");
        let x = at(1.5);
        run.forEach((n, i) => { const f = i / (run.length - 1); note(x, n, 0.3, 0.55 + 0.45 * f); x += 0.115 - 0.055 * f; });
        t = x + 0.06;
    }
    // (where it lands: the whole keyboard, then the dampers on everything)
    chord(t, ["D1", "D2"], 1.7, 1, 0.004);
    chord(t + 0.015, ["D3", "F3", "A3", "D4", "F4", "A4", "D5", "A5", "D6", "D7"], 1.7, 0.96, 0.006);
    pedal(t + 1.75, 0);
    t += 2.6;

    /* D: dry. Staccato chords, then a bass chord kept by the middle pedal under more of them */
    beat = 60 / 84;
    {
        const hands = [
            [["D2", "D3"], ["D4", "F4", "A4"]], [null, ["D4", "F4", "A4"]], [["Bb1", "Bb2"], ["D4", "F4", "Bb4"]], [["C2", "C3"], ["E4", "G4", "C5"]],
            [["F2", "F3"], ["F4", "A4", "C5"]], [null, ["E4", "G4", "Bb4"]], [["A1", "A2"], ["E4", "A4", "C#5"]], [null, ["E4", "A4", "C#5"]]
        ];
        hands.forEach((h, i) => { if (h[0]) chord(at(i * 0.5), h[0], 0.09, 0.66, 0.003); chord(at(i * 0.5), h[1], 0.09, 0.6 + 0.02 * i, 0.004); });
    }
    bar();
    chord(at(0), ["D1", "D2", "A2"], beat * 1.1, 0.62, 0.006);
    sost(at(0.6), 1);
    [["D5", "F5", "A5"], ["E5", "G5", "Bb5"], ["F5", "A5", "D6"], ["A5", "D6", "F6"]].forEach((c, i) => chord(at(1.6 + i * 0.6), c, 0.08, 0.84 + 0.04 * i, 0.004));
    t = at(4.6);
    sost(t + 1.2, 0);
    t += 1.6;

    /* E: the left pedal, a half pedal change, and the last chord */
    beat = 60 / 54;
    soft(t - 0.2, 1); pedal(t - 0.1, 1);
    ["D2", "A2", "F3", "A3"].forEach((n, i) => note(at(i), n, beat, 0.27));
    note(at(1), "E5", beat, 0.33); note(at(2), "F5", beat, 0.35); note(at(3), "A5", beat, 0.38);
    bar();
    pedal(t + 0.02, 0.48); pedal(t + 0.3, 1);
    ["Bb1", "F2", "D3", "F3"].forEach((n, i) => note(at(i), n, beat, 0.26));
    note(at(0), "D6", beat * 2, 0.4); note(at(2), "C6", beat, 0.33); note(at(3), "A5", beat, 0.3);
    bar(); change(t);
    note(t, "D1", 3, 0.42);
    ["A1", "D2", "A2", "D3", "F#3", "A3", "D4", "E4", "F#4", "A4", "D5"].forEach((n, i) => note(t + 0.35 + i * 0.13, n, 2.5, 0.3 + 0.008 * i));
    note(t + 2.6, "A6", 1.5, 0.3); note(t + 3.7, "D7", 1.5, 0.24);
    // (it rings; then the dampers come down a little at a time)
    pedal(t + 14.5, 0.62); pedal(t + 15.1, 0.5); pedal(t + 15.8, 0.38); pedal(t + 16.6, 0);
    soft(t + 17, 0);
    const duration = t + 17.5;

    rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const flat = new Float64Array(rows.length * 4);
    rows.forEach((r, i) => flat.set(r, i * 4));

    const P = { title: "Study for 88 strings", rows: flat, count: rows.length, notes, duration, lastChord: t };
    if (typeof module === "object" && module.exports) module.exports = P;
    else root.PianoPerformance = P;
})(typeof globalThis === "object" ? globalThis : this);
