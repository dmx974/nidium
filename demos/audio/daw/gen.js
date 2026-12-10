/*
    The demo project, made from nothing: 24 sounds synthesized here (drums, basses, pads, arps,
    effects, voices), then a 160 bar song of 64 tracks in 6 folders and exactly 2000 clips, at 128 BPM.
    The same seed gives the same project, so the measures of the self test can be compared.
*/
(function() {

const DAW = window.DAW = window.DAW || {};
const SR = 48000, TEMPO = 128;
const BEAT = SR * 60 / TEMPO, BAR = BEAT * 4, STEP = BEAT / 4;
const TAU = Math.PI * 2;

function prng(seed) {
    let a = seed >>> 0;
    return function() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const midiHz = (n) => 440 * Math.pow(2, (n - 69) / 12);

// {{{ Synthesis
// A state variable filter, run in place: mode 0 low pass, 1 band pass, 2 high pass
function svf(data, start, end, mode, cutoffAt, q) {
    let low = 0, band = 0;
    const damp = 1 / q;
    for (let i = start; i < end; i++) {
        const f = 2 * Math.sin(Math.PI * Math.min(cutoffAt(i - start), SR * 0.22) / SR);
        // Two passes per sample keep it stable with high cutoffs
        for (let k = 0; k < 2; k++) {
            low += f * 0.5 * band;
            const high = data[i] - low - damp * band;
            band += f * 0.5 * high;
            if (k == 1) data[i] = mode == 0 ? low : mode == 1 ? band : high;
        }
    }
}

function normalize(data, peak) {
    let max = 0;
    for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]));
    if (max > 0) {
        const g = peak / max;
        for (let i = 0; i < data.length; i++) data[i] *= g;
    }
    return data;
}

// Mixes a hit (a function of the sample index and of the time in seconds) at |at|
function hit(out, at, length, fn, gain) {
    const start = Math.round(at), end = Math.min(out.length, start + Math.round(length));
    for (let i = Math.max(0, start); i < end; i++) {
        out[i] += fn((i - start) / SR, i - start) * gain;
    }
}

function kickHit(t) {
    const pitch = 46 + 110 * Math.exp(-t * 38);
    return Math.sin(TAU * (46 * t + 110 / 38 * (1 - Math.exp(-t * 38)))) * Math.exp(-t * 7.5)
         + Math.exp(-t * 900) * 0.4 * Math.sin(TAU * pitch * 9 * t);
}

function drumLoop(bars, rnd, parts) {
    const out = new Float32Array(Math.round(BAR * bars));
    const noise = new Float32Array(out.length);
    for (let i = 0; i < noise.length; i++) noise[i] = rnd() * 2 - 1;

    for (let step = 0; step < bars * 16; step++) {
        const at = step * STEP, s = step % 16;
        if (parts.kick && parts.kick[s]) hit(out, at, SR * 0.4, kickHit, parts.kick[s]);
        if (parts.snare && parts.snare[s]) {
            hit(out, at, SR * 0.25, (t, i) => (noise[(i * 7 + step * 131) % noise.length] * 0.8
                + Math.sin(TAU * 190 * t) * 0.6 * Math.exp(-t * 20)) * Math.exp(-t * 17), parts.snare[s]);
        }
        if (parts.clap && parts.clap[s]) {
            hit(out, at, SR * 0.3, (t, i) => {
                const burst = Math.exp(-((t * 1000) % 11) * 0.5) * (t < 0.033 ? 1 : 0) + Math.exp(-(t - 0.033) * 16) * (t >= 0.033 ? 1 : 0);
                return noise[(i * 3 + step * 517) % noise.length] * burst;
            }, parts.clap[s]);
        }
        if (parts.hat && parts.hat[s]) {
            const decay = parts.open ? 9 : 55;
            hit(out, at, SR * (parts.open ? 0.3 : 0.06), (t, i) => {
                const n = noise[(i * 5 + step * 977) % noise.length];
                // The square waves of a metallic hat
                let m = 0;
                for (const f of [3240, 4160, 5430, 6790, 8120]) m += Math.sin(TAU * f * t) > 0 ? 1 : -1;
                return (n * 0.6 + m * 0.08) * Math.exp(-t * decay);
            }, parts.hat[s]);
        }
        if (parts.tom && parts.tom[s]) {
            const f = 90 + parts.tom[s] * 60;
            hit(out, at, SR * 0.3, (t) => Math.sin(TAU * (f * t + f * 0.5 / 14 * (1 - Math.exp(-t * 14)))) * Math.exp(-t * 9), 0.8);
        }
    }

    if (parts.hat || parts.clap) {
        // Hats and claps have no low end
        const dry = out.slice();
        svf(out, 0, out.length, 2, () => parts.kick ? 30 : 1800, 0.8);
        if (parts.kick) out.set(dry);
    }

    return normalize(out, 0.85);
}

// Notes are [step, steps, midi note]; |shape| is the oscillator, |cut| the filter envelope
function melodic(bars, notes, voice) {
    const out = new Float32Array(Math.round(BAR * bars));

    for (const [step, steps, note] of notes) {
        const start = Math.round(step * STEP), length = Math.round(steps * STEP);
        const end = Math.min(out.length, start + length + Math.round(SR * voice.release));
        const hz = midiHz(note), tmp = new Float32Array(end - start);
        const detune = voice.detune || [0];

        for (const cents of detune) {
            const inc = hz * Math.pow(2, cents / 1200) / SR;
            let phase = (cents * 0.37) % 1;
            if (phase < 0) phase += 1;
            for (let i = 0; i < tmp.length; i++) {
                phase += inc * (1 + (voice.vibrato || 0) * Math.sin(TAU * 5.2 * i / SR));
                if (phase >= 1) phase -= 1;
                const saw = 2 * phase - 1;
                tmp[i] += voice.wave == "square" ? (phase < 0.5 ? 0.7 : -0.7) + saw * 0.3
                        : voice.wave == "sine" ? Math.sin(TAU * phase)
                        : saw;
            }
        }

        if (voice.cut) {
            svf(tmp, 0, tmp.length, 0, (i) => voice.cut(i / SR, hz), voice.q || 1.2);
        }

        const attack = Math.max(1, Math.round(SR * voice.attack)), rel = Math.round(SR * voice.release);
        for (let i = 0; i < tmp.length; i++) {
            let env = i < attack ? i / attack : 1;
            if (voice.decay) env *= Math.exp(-(i / SR) * voice.decay);
            if (i > length) env *= Math.max(0, 1 - (i - length) / rel);
            out[start + i] += tmp[i] * env / detune.length;
        }
    }

    return normalize(out, voice.peak || 0.8);
}

// A voice made of a pulse train through three formants
function vox(bars, rnd, syllables) {
    const out = new Float32Array(Math.round(BAR * bars));
    const formants = { a: [800, 1150, 2900], e: [400, 1700, 2600], i: [280, 2250, 2900], o: [450, 800, 2830], u: [325, 700, 2700] };

    for (const [step, steps, note, vowel] of syllables) {
        const start = Math.round(step * STEP), length = Math.round(steps * STEP), hz = midiHz(note);
        const tmp = new Float32Array(length);
        let phase = 0;
        for (let i = 0; i < length; i++) {
            phase += hz * (1 + 0.012 * Math.sin(TAU * 5.5 * i / SR)) / SR;
            if (phase >= 1) phase -= 1;
            tmp[i] = (phase < 0.12 ? 1 : -0.15) + (rnd() - 0.5) * 0.08;
        }
        const sum = new Float32Array(length);
        formants[vowel].forEach((f, k) => {
            const band = tmp.slice();
            svf(band, 0, length, 1, () => f, 9);
            for (let i = 0; i < length; i++) sum[i] += band[i] * [1, 0.6, 0.3][k];
        });
        const fade = Math.round(SR * 0.02);
        for (let i = 0; i < length && start + i < out.length; i++) {
            out[start + i] += sum[i] * Math.min(1, i / fade, (length - i) / fade);
        }
    }

    return normalize(out, 0.75);
}

function noiseFx(bars, rnd, kind) {
    const out = new Float32Array(Math.round(BAR * bars)), n = out.length;
    for (let i = 0; i < n; i++) out[i] = rnd() * 2 - 1;

    if (kind == "riser") {
        svf(out, 0, n, 1, (i) => 200 * Math.pow(60, i / n), 2.5);
        for (let i = 0; i < n; i++) out[i] *= Math.pow(i / n, 2);
    } else if (kind == "downer") {
        svf(out, 0, n, 1, (i) => 9000 * Math.pow(0.02, i / n), 2);
        for (let i = 0; i < n; i++) out[i] *= Math.pow(1 - i / n, 1.5);
    } else if (kind == "impact") {
        svf(out, 0, n, 0, (i) => 6000 * Math.exp(-i / SR * 3) + 90, 0.9);
        for (let i = 0; i < n; i++) {
            const t = i / SR;
            out[i] = out[i] * Math.exp(-t * 2.2) * 0.7 + Math.sin(TAU * (38 * t + 3 * (1 - Math.exp(-t * 20)))) * Math.exp(-t * 3);
        }
    } else {
        // A texture: crackles over a quiet bed
        svf(out, 0, n, 1, (i) => 1800 + 1200 * Math.sin(TAU * i / n * 3), 1.5);
        let gate = 0;
        for (let i = 0; i < n; i++) {
            if (rnd() < 0.0006) gate = 1;
            gate *= 0.9993;
            out[i] *= 0.15 + gate;
        }
    }

    return normalize(out, 0.7);
}

function makeSources(rnd) {
    const S = (name, kind, data) => new DAW.Source(name, data, kind);
    const x = (s) => s.split("").map((c) => c == "." ? 0 : c == "x" ? 1 : c == "o" ? 0.55 : parseInt(c, 10) / 9);
    const sources = [];

    // Drums
    sources.push(S("Kick 4x4", "drums", drumLoop(1, rnd, { kick: x("x...x...x...x...") })));
    sources.push(S("Kick Sync", "drums", drumLoop(1, rnd, { kick: x("x..o..x...o.x...") })));
    sources.push(S("Snare", "drums", drumLoop(1, rnd, { snare: x("....x.......x..o") })));
    sources.push(S("Clap", "drums", drumLoop(1, rnd, { clap: x("....x.......x...") })));
    sources.push(S("Hat 8", "drums", drumLoop(1, rnd, { hat: x("x.o.x.o.x.o.x.o.") })));
    sources.push(S("Hat 16", "drums", drumLoop(1, rnd, { hat: x("xoxoxoxoxoxoxoxo") })));
    sources.push(S("Hat Open", "drums", drumLoop(1, rnd, { hat: x("..x...x...x...x."), open: true })));
    sources.push(S("Break", "drums", drumLoop(2, rnd, {
        kick: x("x.....x...x....."), snare: x("....x..o....x.o."), hat: x("x.xox.xox.xox.xo"), tom: x("..............35"),
    })));

    // Basses, in A minor
    const bassCut = (t, hz) => hz * 2 + 1800 * Math.exp(-t * 9);
    const bass = { wave: "saw", attack: 0.004, release: 0.03, decay: 2, cut: bassCut, q: 2.2, detune: [0, 7] };
    sources.push(S("Bass A", "bass", melodic(2, [[0, 3, 33], [3, 1, 33], [6, 2, 45], [8, 3, 33], [12, 2, 36], [14, 2, 31],
        [16, 3, 33], [19, 1, 33], [22, 2, 45], [24, 3, 29], [28, 4, 31]], bass)));
    sources.push(S("Bass B", "bass", melodic(2, [[0, 2, 33], [2, 2, 33], [4, 2, 45], [6, 2, 33], [8, 2, 36], [10, 2, 36], [12, 2, 48], [14, 2, 36],
        [16, 2, 29], [18, 2, 29], [20, 2, 41], [22, 2, 29], [24, 2, 31], [26, 2, 31], [28, 2, 43], [30, 2, 31]], bass)));
    sources.push(S("Bass Acid", "bass", melodic(2, [[0, 1, 33], [1, 1, 45], [2, 1, 33], [4, 1, 36], [5, 1, 33], [7, 1, 45], [8, 1, 33], [10, 1, 40],
        [11, 1, 33], [13, 1, 36], [14, 2, 31], [16, 1, 33], [17, 1, 45], [19, 1, 33], [20, 1, 36], [22, 1, 45], [24, 1, 29], [26, 1, 41], [28, 2, 31], [30, 2, 43]],
        { wave: "square", attack: 0.002, release: 0.02, decay: 6, cut: (t, hz) => hz + 3200 * Math.exp(-t * 14), q: 5, detune: [0] })));
    sources.push(S("Sub", "bass", melodic(2, [[0, 8, 33], [8, 8, 36], [16, 8, 29], [24, 8, 31]],
        { wave: "sine", attack: 0.01, release: 0.05, detune: [0], peak: 0.7 })));

    // Pads: four bars, a chord per bar
    const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const padNotes = (shift) => chords.flatMap((c, bar) => c.map((n) => [bar * 16, 16, n + shift]));
    sources.push(S("Pad Warm", "pad", melodic(4, padNotes(0),
        { wave: "saw", attack: 0.35, release: 0.5, cut: (t) => 700 + 500 * Math.sin(t * 0.9), q: 0.9, detune: [-9, 0, 8] })));
    sources.push(S("Pad Air", "pad", melodic(4, padNotes(12),
        { wave: "saw", attack: 0.6, release: 0.7, cut: (t) => 2400 + 1500 * Math.sin(t * 0.5), q: 0.8, detune: [-14, -4, 5, 13] })));
    sources.push(S("Pad Glass", "pad", melodic(4, padNotes(24),
        { wave: "sine", attack: 0.2, release: 0.8, detune: [-6, 0, 7], vibrato: 0.004 })));

    // Arps and a lead
    const arp = (octave, pattern) => {
        const notes = [];
        for (let step = 0; step < 32; step++) {
            const c = chords[Math.floor(step / 8) % 4];
            if (pattern[step % pattern.length]) notes.push([step, 1, c[step % 3] + octave + (step % 4 == 3 ? 12 : 0)]);
        }
        return notes;
    };
    const pluck = { wave: "square", attack: 0.002, release: 0.08, decay: 9, cut: (t, hz) => hz * 2 + 4000 * Math.exp(-t * 18), q: 1.6, detune: [-5, 5] };
    sources.push(S("Arp Up", "synth", melodic(2, arp(12, [1]), pluck)));
    sources.push(S("Arp Gate", "synth", melodic(2, arp(24, [1, 0, 1, 1, 0, 1, 1, 0]), pluck)));
    sources.push(S("Lead", "synth", melodic(4, [[0, 6, 76], [6, 2, 74], [8, 8, 72], [16, 4, 69], [20, 4, 72], [24, 6, 74], [30, 2, 76],
        [32, 8, 79], [40, 4, 76], [44, 4, 74], [48, 12, 72], [60, 4, 71]],
        { wave: "saw", attack: 0.02, release: 0.12, cut: (t, hz) => hz * 3 + 900, q: 1.4, detune: [-7, 7], vibrato: 0.006 })));

    // Effects
    sources.push(S("Riser", "fx", noiseFx(4, rnd, "riser")));
    sources.push(S("Downer", "fx", noiseFx(2, rnd, "downer")));
    sources.push(S("Impact", "fx", noiseFx(2, rnd, "impact")));
    sources.push(S("Texture", "fx", noiseFx(4, rnd, "texture")));

    // Voices
    sources.push(S("Vox Ah", "vox", vox(2, rnd, [[0, 6, 57, "a"], [8, 3, 60, "o"], [12, 4, 64, "e"], [16, 6, 62, "a"], [24, 8, 60, "u"]])));
    sources.push(S("Vox Chop", "vox", vox(2, rnd, [[0, 1, 69, "e"], [2, 1, 69, "i"], [3, 1, 72, "a"], [6, 2, 67, "o"], [10, 1, 69, "e"],
        [11, 1, 64, "a"], [14, 2, 72, "i"], [16, 1, 69, "e"], [18, 1, 69, "i"], [19, 1, 76, "a"], [22, 2, 74, "o"], [26, 1, 72, "e"], [28, 4, 69, "a"]])));

    return sources;
}
// }}}

// {{{ The song
// [name, first bar, last bar (excluded), energy 0..1]
const SECTIONS = [
    ["Intro", 0, 16, 0.25], ["Verse", 16, 48, 0.55], ["Build", 48, 64, 0.7], ["Drop", 64, 96, 1],
    ["Break", 96, 112, 0.3], ["Build 2", 112, 128, 0.75], ["Drop 2", 128, 152, 1], ["Outro", 152, 160, 0.2],
];

// A folder, then its tracks: [name, source name or "midi", lowest energy it plays at, chance of a clip per slot]
const GROUPS = [
    ["DRUMS", 0, [
        ["Kick", "Kick 4x4", 0.2, 0.97], ["Kick Layer", "Kick Sync", 0.7, 0.9], ["Snare", "Snare", 0.5, 0.95], ["Clap", "Clap", 0.55, 0.9],
        ["Hat Closed", "Hat 8", 0.25, 0.95], ["Hat 16", "Hat 16", 0.7, 0.9], ["Hat Open", "Hat Open", 0.55, 0.85], ["Perc", "Break", 0.5, 0.6],
        ["Toms", "Break", 0.7, 0.35], ["Break", "Break", 0.3, 0.7], ["Break Hi", "Hat 16", 0.75, 0.6], ["Room", "Snare", 0.75, 0.5],
    ]],
    ["BASS", 1, [
        ["Bass A", "Bass A", 0.5, 0.95], ["Bass B", "Bass B", 0.7, 0.9], ["Bass Acid", "Bass Acid", 0.75, 0.7], ["Sub", "Sub", 0.5, 0.97],
        ["Bass Dist", "Bass B", 1, 0.85], ["Bass FX", "Bass Acid", 0.3, 0.3],
    ]],
    ["SYNTHS", 6, [
        ["Arp 1", "Arp Up", 0.5, 0.9], ["Arp 2", "Arp Gate", 0.7, 0.85], ["Lead", "Lead", 1, 0.95], ["Lead Dbl", "Lead", 1, 0.8],
        ["Pluck L", "Arp Gate", 0.55, 0.6], ["Pluck R", "Arp Up", 0.55, 0.6], ["Keys", "midi", 0.25, 0.9], ["Stab", "midi", 0.7, 0.8],
        ["Chords", "midi", 0.5, 0.9], ["Seq 1", "midi", 0.55, 0.85], ["Seq 2", "midi", 0.75, 0.8], ["Bell", "midi", 0.2, 0.6],
        ["Acid", "Bass Acid", 0.75, 0.5], ["Organ", "Pad Glass", 0.5, 0.5],
    ]],
    ["PADS", 7, [
        ["Pad Warm", "Pad Warm", 0.2, 0.97], ["Pad Air", "Pad Air", 0.3, 0.9], ["Pad Glass", "Pad Glass", 0.25, 0.8], ["Pad Low", "Pad Warm", 0.5, 0.7],
        ["Strings Hi", "Pad Air", 0.7, 0.8], ["Strings Lo", "Pad Warm", 0.7, 0.8], ["Choir", "Vox Ah", 0.3, 0.6], ["Drone", "Sub", 0.2, 0.7],
        ["Texture", "Texture", 0.2, 0.9],
    ]],
    ["FX", 4, [
        ["Riser", "Riser", -1, 1], ["Downer", "Downer", -2, 1], ["Impact", "Impact", -2, 1], ["Noise", "Texture", 0.3, 0.4],
        ["Sweep L", "Riser", -1, 0.8], ["Sweep R", "Riser", -1, 0.8], ["Reverse", "Downer", 0.5, 0.3], ["Glitch", "Vox Chop", 0.7, 0.35],
    ]],
    ["VOX", 8, [
        ["Vox Lead", "Vox Ah", 0.5, 0.9], ["Vox Dbl L", "Vox Ah", 0.7, 0.8], ["Vox Dbl R", "Vox Ah", 0.7, 0.8], ["Vox Chop 1", "Vox Chop", 0.55, 0.85],
        ["Vox Chop 2", "Vox Chop", 0.75, 0.8], ["Vox FX", "Vox Chop", 0.3, 0.4], ["Adlib 1", "Vox Ah", 0.7, 0.3], ["Adlib 2", "Vox Chop", 0.7, 0.3],
        ["Whisper", "Texture", 0.25, 0.4],
    ]],
];

function midiNotes(rnd, bars, kind) {
    const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]];
    const notes = [];
    for (let step = 0; step < bars * 16; step++) {
        const chord = chords[Math.floor(step / 16) % 4];
        if (kind == 0) {
            // Chords held for a bar
            if (step % 16 == 0) chord.forEach((n) => notes.push(step * STEP, 15 * STEP, n, 70 + Math.floor(rnd() * 30)));
        } else if (kind == 1) {
            // Stabs on the off beats
            if (step % 4 == 2) chord.slice(0, 3).forEach((n) => notes.push(step * STEP, STEP, n + 12, 90 + Math.floor(rnd() * 30)));
        } else if (rnd() < 0.72) {
            // A sequence
            notes.push(step * STEP, STEP * (rnd() < 0.2 ? 2 : 1), chord[Math.floor(rnd() * 4)] + (rnd() < 0.3 ? 24 : 12), 60 + Math.floor(rnd() * 60));
        }
    }
    return new Float32Array(notes);
}

function makeProject(seed) {
    const rnd = prng(seed || 20261210), theme = DAW.theme;
    const project = new DAW.Project(SR);

    project.tempo = TEMPO;
    project.sources = makeSources(rnd);

    const byName = {};
    project.sources.forEach((s) => byName[s.name] = s);

    for (const [folderName, hue, tracks] of GROUPS) {
        const base = theme.trackColors[hue];
        const folder = project.addTrack(new DAW.Track(folderName, "folder", base));

        tracks.forEach(([name, sourceName, energy, chance], index) => {
            // Shades of the hue of the folder
            const shade = theme.mix(base, index % 2 ? [1, 1, 1] : [0, 0, 0], 0.08 + 0.05 * (index % 5));
            const midi = sourceName == "midi";
            const track = project.addTrack(new DAW.Track(name, midi ? "midi" : "audio", shade), folder);
            const source = midi ? null : byName[sourceName];
            const slot = midi ? BAR * 2 : source.length;

            track.pan = Math.round((rnd() * 2 - 1) * 10) / 10 * (index % 3 == 0 ? 0 : 0.6);
            track.gain = 0.5 + rnd() * 0.4;

            for (const [, first, last, level] of SECTIONS) {
                for (let at = first * BAR; at + slot <= last * BAR; at += slot) {
                    let play;
                    if (energy == -1) {
                        // Risers end where a louder section starts
                        const next = SECTIONS.find((s) => s[1] * BAR == at + slot);
                        play = next && next[3] > level;
                    } else if (energy == -2) {
                        // Impacts and downers start a section
                        play = at == first * BAR;
                    } else {
                        play = level >= energy && rnd() < chance;
                    }
                    if (!play) continue;

                    const clip = new DAW.Clip(track, at, slot);
                    clip.name = midi ? name : source.name;
                    clip.gain = 0.7 + rnd() * 0.3;
                    if (midi) {
                        clip.notes = midiNotes(rnd, 2, index % 3);
                        clip.noteLo = 127;
                        clip.noteHi = 0;
                        for (let n = 2; n < clip.notes.length; n += 4) {
                            clip.noteLo = Math.min(clip.noteLo, clip.notes[n]);
                            clip.noteHi = Math.max(clip.noteHi, clip.notes[n]);
                        }
                    } else {
                        clip.source = source;
                    }
                    project.addClip(clip);
                }
            }
        });
    }

    // Exactly 2000 clips: cut the longest audio clips in two, as an editor would, or drop some
    const audio = () => project.tracks.flatMap((t) => t.clips.filter((c) => c.source));
    for (let guard = 0; project.clipCount < 2000 && guard < 20; guard++) {
        const clips = audio().sort((a, b) => b.length - a.length || a.id - b.id);
        for (const clip of clips) {
            if (project.clipCount >= 2000 || clip.length < BEAT * 2) break;
            if (rnd() < 0.5) continue;
            const half = Math.round(clip.length / 2 / STEP) * STEP;
            const right = new DAW.Clip(clip.track, clip.start + half, clip.length - half);
            right.source = clip.source;
            right.offset = clip.offset + half;
            right.name = clip.name;
            right.gain = clip.gain;
            clip.length = half;
            project.addClip(right);
        }
    }
    while (project.clipCount > 2000) {
        const track = project.tracks.reduce((a, b) => b.clips.length > a.clips.length ? b : a);
        track.clips.splice(Math.floor(rnd() * track.clips.length), 1);
        project.clipCount--;
    }

    project.tracks.forEach((t) => t.sortClips());
    project.length = SECTIONS[SECTIONS.length - 1][2] * BAR;

    // Volume automation on every fifth track: it follows the energy of the sections, with ramps of two bars and a dip before each drop
    project.tracks.filter((t) => t.kind != "folder").forEach((track, index) => {
        if (index % 5 != 2) return;
        const points = [];
        SECTIONS.forEach(([name, first, last, energy], s) => {
            const value = Math.round((0.5 + 0.25 * energy + 0.04 * ((index + s) % 3 - 1)) * 100) / 100;
            points.push([(first + (s ? 2 : 0)) * BAR, value], [(last - 1) * BAR, value]);
            if (name.startsWith("Build")) points.push([(last - 0.25) * BAR, 0.3], [last * BAR, 0.3]);
        });
        track.automation = { points, shown: index == 2 || index == 17 };
    });
    project.markers = SECTIONS.map(([name, first]) => ({ name, pos: first * BAR }));
    project.loop = { start: 64 * BAR, end: 72 * BAR, on: false };

    return project;
}
// }}}

DAW.makeProject = makeProject;

})();
