/*
 * "Copper dreams": the module the tracker starts with, written by this file. No download, no sample from anybody:
 * seven waveforms computed here (two pulses, a bass, a pad, a kick, a snare, a hat) and nine positions of a four
 * channel tune in A minor, 125 bpm. The result is a plain ProTracker file (M.K.), read by the same loader as any
 * other module.
 *
 *     const bytes = TrackerChip();        // Uint8Array
 */
function TrackerChip() {
    "use strict";

    /* {{{ Samples: signed bytes */

    let seed = 0x2F6E2B1;
    const noise = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296) * 2 - 1; };
    const bytes = (n, f) => {
        const d = new Int8Array(n);
        for (let i = 0; i < n; i++) d[i] = Math.max(-127, Math.min(127, Math.round(f(i, i / n) * 127)));
        return d;
    };

    // a pulse whose edges take two samples: less harsh than a square of bytes
    const pulse = (n, duty) => bytes(n, (i) => {
        const p = i / n, e = 1.5 / n;
        if (p < e) return -1 + 2 * p / e;
        if (p < duty) return 1;
        if (p < duty + e) return 1 - 2 * (p - duty) / e;
        return -1;
    });
    const lead = pulse(32, 0.25);
    const chord = pulse(32, 0.5);
    // the bass: a triangle and a little of its octave
    const bass = bytes(64, (i, p) => 0.85 * (p < 0.5 ? 4 * p - 1 : 3 - 4 * p) + 0.22 * Math.sin(4 * Math.PI * p));
    // the pad: 32 cycles of a pulse whose width breathes, so the loop moves
    const pad = bytes(2048, (i, p) => {
        const c = (i % 64) / 64, w = 0.5 + 0.32 * Math.sin(2 * Math.PI * p);
        const a = c < w ? 1 : -1, b = Math.sin(2 * Math.PI * c);
        return 0.42 * a + 0.4 * b;
    });
    const kick = bytes(1800, (i) => {
        const t = i / 8287, f = 48 + 190 * Math.exp(-t * 38);
        return Math.sin(2 * Math.PI * (48 * t + 190 / 38 * (1 - Math.exp(-t * 38)))) * Math.exp(-t * 9) * (f > 0 ? 1 : 1);
    });
    let lp = 0;
    const snare = bytes(2200, (i) => {
        const t = i / 8287, n = noise();
        lp += (n - lp) * 0.55;
        return (0.75 * (n - lp * 0.5) * Math.exp(-t * 17) + 0.5 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 30));
    });
    let hp = 0;
    const hat = bytes(700, (i) => {
        const t = i / 8287, n = noise(), h = n - hp;
        hp = n;
        return 0.6 * h * Math.exp(-t * 55);
    });

    const samples = [
        { name: "copper dreams", data: lead, volume: 32, loop: [0, 32] },
        { name: "written by chip.js", data: bass, volume: 64, loop: [0, 64] },
        { name: "for the nidium tracker", data: chord, volume: 24, loop: [0, 32] },
        { name: "no sample was harmed:", data: kick, volume: 64 },
        { name: "every byte of these", data: snare, volume: 54 },
        { name: "seven waves is computed", data: hat, volume: 30 },
        { name: "when the demo starts", data: pad, volume: 26, loop: [0, 2048] }
    ];
    const LEAD = 1, BASS = 2, CHORD = 3, KICK = 4, SNARE = 5, HAT = 6, PAD = 7;

    /* }}} */

    /* {{{ Patterns */

    const NAMES = { "C-": 0, "C#": 1, "D-": 2, "D#": 3, "E-": 4, "F-": 5, "F#": 6, "G-": 7, "G#": 8, "A-": 9, "A#": 10, "B-": 11 };
    const PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113];
    const period = (n) => PERIODS[NAMES[n.slice(0, 2)] + (parseInt(n[2], 10) - 1) * 12];

    const patterns = [];
    const pattern = () => { const p = new Uint8Array(64 * 4 * 4); patterns.push(p); return p; };
    const put = (p, row, ch, note, sample, fx, param) => {
        const at = (row * 4 + ch) * 4, per = note ? period(note) : 0;
        p[at] = (sample & 0xF0) | (per >> 8);
        p[at + 1] = per & 0xFF;
        p[at + 2] = ((sample & 15) << 4) | (fx || 0);
        p[at + 3] = param || 0;
    };

    // Am, F, C, G: one bar of 16 rows each
    const BARS = [
        { root: "A-1", chord: "A-2", arp: 0x37, pad: "A-2" },
        { root: "F-1", chord: "F-2", arp: 0x47, pad: "A-2" },
        { root: "C-2", chord: "E-2", arp: 0x38, pad: "G-2" },
        { root: "G-1", chord: "G-2", arp: 0x47, pad: "G-2" }
    ];
    const up = (n) => n.slice(0, 2) + (parseInt(n[2], 10) + 1);

    function drums(p, bar, level) {
        const r = bar * 16;
        if (level >= 2) {
            put(p, r, 0, "C-2", KICK);
            put(p, r + 4, 0, "C-2", SNARE);
            put(p, r + 8, 0, "C-2", KICK);
            put(p, r + 10, 0, "C-2", KICK, 0xC, 40);
            put(p, r + 12, 0, "C-2", SNARE);
            put(p, r + 2, 0, "C-3", HAT);
            put(p, r + 6, 0, "C-3", HAT);
            put(p, r + 14, 0, "C-3", HAT);
            if (bar === 3) { put(p, r + 13, 0, "C-2", SNARE, 0xC, 30); put(p, r + 14, 0, "C-2", SNARE, 0xC, 42); put(p, r + 15, 0, "C-2", SNARE, 0xC, 56); }
        } else if (level === 1) {
            for (let i = 2; i < 16; i += 4) put(p, r + i, 0, "C-3", HAT, 0xC, i === 14 ? 30 : 18);
        }
    }

    function bassLine(p, bar) {
        const r = bar * 16, b = BARS[bar].root;
        put(p, r, 1, b, BASS);
        put(p, r + 3, 1, b, BASS, 0xC, 44);
        put(p, r + 6, 1, up(b), BASS, 0xC, 52);
        put(p, r + 8, 1, b, BASS);
        put(p, r + 11, 1, b, BASS, 0xC, 44);
        put(p, r + 14, 1, up(b), BASS, 0xC, 52);
    }

    // the chord of the bar, as an arpeggio that is struck again on a rhythm
    function chords(p, bar, hits) {
        const r = bar * 16, c = BARS[bar];
        for (let i = 0; i < 16; i++) put(p, r + i, 2, hits.includes(i) ? c.chord : null, hits.includes(i) ? CHORD : 0, 0, c.arp);
    }

    function pads(p, bar, ch) {
        const r = bar * 16, c = BARS[bar];
        put(p, r, ch, c.pad, PAD, 0xC, 22);
        for (let i = 4; i < 16; i += 4) put(p, r + i, ch, null, 0, 0xA, 0x01);
    }

    // [row, note, effect, parameter]. A note is held until the next one.
    function melody(p, bar, notes) {
        const r = bar * 16;
        for (let k = 0; k < notes.length; k++) {
            const [row, note, fx, param] = notes[k];
            put(p, r + row, 3, note, LEAD, fx || 0, param || 0);
            // a long note gets a vibrato from its third row
            const end = k + 1 < notes.length ? notes[k + 1][0] : 16;
            if (end - row >= 4) for (let i = row + 2; i < end; i++) put(p, r + i, 3, null, 0, 4, 0x53);
        }
    }

    const PHRASE_A = [
        [[0, "E-3"], [4, "D-3"], [6, "C-3"], [8, "A-2"], [12, "C-3"], [14, "E-3"]],
        [[0, "F-3"], [6, "E-3"], [8, "C-3"], [12, "A-2"]],
        [[0, "G-3"], [4, "E-3"], [8, "C-3"], [10, "D-3"], [12, "E-3"]],
        [[0, "D-3"], [6, "B-2"], [8, "G-2"], [12, "B-2"], [14, "D-3"]]
    ];
    const PHRASE_B = [
        [[0, "A-3"], [3, "G-3"], [6, "E-3"], [8, "A-3"], [11, "G-3"], [14, "E-3"]],
        [[0, "F-3"], [3, "E-3"], [6, "C-3"], [8, "F-3"], [12, "A-3"]],
        [[0, "G-3"], [3, "E-3"], [6, "C-3"], [8, "G-3"], [12, "E-3"]],
        [[0, "B-3"], [4, "A-3"], [6, "G-3"], [8, "D-3"]]
    ];
    const STEADY = [0, 3, 6, 8, 11, 14], SPARSE = [0, 6, 12];

    // 0: the chords alone, then the hats, then the bass
    let p = pattern();
    put(p, 0, 0, null, 0, 0xF, 6);
    put(p, 0, 1, null, 0, 0xF, 125);
    for (let bar = 0; bar < 4; bar++) {
        chords(p, bar, bar < 2 ? SPARSE : STEADY);
        pads(p, bar, 3);
        if (bar >= 1) drums(p, bar, 1);
        if (bar >= 2) bassLine(p, bar);
    }
    put(p, 60, 0, "C-2", SNARE, 0xC, 28); put(p, 61, 0, "C-2", SNARE, 0xC, 36); put(p, 62, 0, "C-2", SNARE, 0xC, 46); put(p, 63, 0, "C-2", SNARE, 0xC, 58);

    // 1: drums, bass and chords, the pad in place of the lead
    p = pattern();
    for (let bar = 0; bar < 4; bar++) { drums(p, bar, 2); bassLine(p, bar); chords(p, bar, STEADY); pads(p, bar, 3); }

    // 2 and 3: the two phrases of the lead
    for (const phrase of [PHRASE_A, PHRASE_B]) {
        p = pattern();
        for (let bar = 0; bar < 4; bar++) { drums(p, bar, 2); bassLine(p, bar); chords(p, bar, STEADY); melody(p, bar, phrase[bar]); }
    }
    // the last note of the second phrase falls slowly
    for (let i = 60; i < 64; i++) put(patterns[3], i, 3, null, 0, 0xA, 0x03);

    // 4: the break: the pad, a bass that holds, the lead an octave down with slides between its notes
    p = pattern();
    for (let bar = 0; bar < 4; bar++) {
        const r = bar * 16, c = BARS[bar];
        drums(p, bar, 1);
        put(p, r, 1, c.root, BASS, 0xC, 50);
        for (let i = 8; i < 16; i += 2) put(p, r + i, 1, null, 0, 0xA, 0x02);
        pads(p, bar, 2);
        const notes = PHRASE_A[bar];
        for (let k = 0; k < notes.length; k++) {
            const [row, note] = notes[k], low = note.slice(0, 2) + (parseInt(note[2], 10) - 1);
            // the first note of a bar is struck, the others are reached by a tone portamento
            put(p, r + row, 3, low, LEAD, k ? 3 : 0xC, k ? 0x18 : 38);
            const end = k + 1 < notes.length ? notes[k + 1][0] : 16;
            for (let i = row + 1; i < end; i++) put(p, r + i, 3, null, 0, 3, 0);
        }
    }
    put(p, 60, 0, "C-2", KICK); put(p, 62, 0, "C-2", SNARE, 0xC, 44); put(p, 63, 0, "C-2", SNARE);

    const orders = [0, 1, 2, 3, 2, 3, 4, 2, 3];

    /* }}} */

    /* {{{ The file */

    const size = samples.reduce((a, s) => a + s.data.length, 0);
    const out = new Uint8Array(1084 + patterns.length * 1024 + size);
    const text = (s, at, n) => { for (let i = 0; i < Math.min(n, s.length); i++) out[at + i] = s.charCodeAt(i); };
    text("copper dreams", 0, 20);
    samples.forEach((s, i) => {
        const h = 20 + i * 30;
        text(s.name, h, 22);
        out[h + 22] = (s.data.length >> 1) >> 8; out[h + 23] = (s.data.length >> 1) & 255;
        out[h + 25] = s.volume;
        const ls = s.loop ? s.loop[0] >> 1 : 0, ll = s.loop ? s.loop[1] >> 1 : 1;
        out[h + 26] = ls >> 8; out[h + 27] = ls & 255;
        out[h + 28] = ll >> 8; out[h + 29] = ll & 255;
    });
    for (let i = samples.length; i < 31; i++) out[20 + i * 30 + 29] = 1;
    out[950] = orders.length;
    out[951] = 1;                   // the song starts again after its introduction
    orders.forEach((o, i) => { out[952 + i] = o; });
    text("M.K.", 1080, 4);
    patterns.forEach((d, i) => out.set(d, 1084 + i * 1024));
    let at = 1084 + patterns.length * 1024;
    for (const s of samples) { out.set(new Uint8Array(s.data.buffer), at); at += s.data.length; }
    return out;

    /* }}} */
}

if (typeof module !== "undefined") module.exports = TrackerChip;
