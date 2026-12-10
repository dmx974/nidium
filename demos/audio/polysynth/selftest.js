/*
    The numbers behind the polysynth : no ear, no window.

        node demos/audio/polysynth/selftest.js            (or bin/nidium-server demos/audio/polysynth/selftest.js)

    Every preset renders a chord (no NaN, a sane level), a high saw is measured for aliasing, the ladder is made to
    self oscillate and its pitch is compared with the cutoff, the arpeggiator clock is checked against the tempo,
    and the time per block is measured with 8 voices.
*/

const PolySynth = require("./synth-core.js");
const SR = 48000;
const clock = () => performance.now();

let failures = 0;
function check(name, ok, detail) {
    if (!ok) failures++;
    console.log((ok ? "ok    " : "FAIL  ") + name + (detail ? "  " + detail : ""));
}

function render(synth, seconds, block, onBlock) {
    const n = Math.round(seconds * SR), L = new Float32Array(n), R = new Float32Array(n);
    const bl = new Float32Array(block), br = new Float32Array(block);
    let t0 = 0, worst = 0, total = 0, blocks = 0;
    for (let i = 0; i < n; i += block) {
        const m = Math.min(block, n - i);
        if (onBlock) onBlock(i / SR);
        const a = clock();
        synth.process(bl, br, m);
        const d = clock() - a; total += d; blocks++; if (d > worst) worst = d;
        L.set(bl.subarray(0, m), i); R.set(br.subarray(0, m), i);
    }
    return { L, R, avg: total / blocks, worst };
}
function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k, b = i + k + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
            }
        }
    }
}
// the magnitude spectrum of the middle of a signal (Hann window), n a power of two
function spectrum(x, start, n) {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    fft(re, im);
    const mag = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    return mag;
}
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

/* 1. every preset, a chord held for a second and released */
{
    const proto = PolySynth(SR);
    let bad = 0, quiet = 0, hot = 0, worstPeak = 0;
    const rows = [];
    for (let p = 0; p < proto.presets.length; p++) {
        const s = PolySynth(SR);
        s.cmd({ op: "preset", n: p, instant: true });
        for (const n of [48, 55, 60, 64]) s.cmd({ op: "on", note: n, vel: 0.8 });
        const r = render(s, 1.5, 256, (t) => { if (t > 1.1 && t < 1.12) for (const n of [48, 55, 60, 64]) s.cmd({ op: "off", note: n }); });
        let peak = 0, nan = false, sum = 0;
        for (let i = 0; i < r.L.length; i++) { const a = Math.abs(r.L[i]); if (a !== a || !isFinite(a)) nan = true; if (a > peak) peak = a; sum += r.L[i] * r.L[i]; }
        const rms = Math.sqrt(sum / r.L.length);
        if (nan) bad++;
        if (peak < 0.02) quiet++;
        if (peak > 1.0) hot++;
        worstPeak = Math.max(worstPeak, peak);
        rows.push(proto.presets[p].name + " peak " + peak.toFixed(2) + " rms " + rms.toFixed(3));
    }
    check("16 presets: no NaN", bad === 0);
    check("16 presets: none silent", quiet === 0, quiet ? quiet + " quiet" : "");
    check("16 presets: none over 1.0", hot === 0, "worst peak " + worstPeak.toFixed(2));
    console.log("      " + rows.join("\n      "));
}

/* 2. aliasing : a saw at 2.6 kHz, the filter open, measured against the harmonics */
{
    const s = PolySynth(SR);
    s.cmd({ op: "set", p: { waveA: 0, levA: 0.15, levB: 0, cutoff: 18000, res: 0, drive: 0, envAmt: 0, keytrack: 0, drift: 0, chorus: 0, fS: 1, aS: 1, aA: 0.001, vol: 1, uniDetune: 0 } });
    s.cmd({ op: "set", p: { unison: 1 } });
    const note = 100;                                                  // 2637 Hz
    s.cmd({ op: "on", note, vel: 1 });
    const r = render(s, 1.0, 256);
    const N = 16384, mag = spectrum(r.L, 16384, N);
    const f0 = mtof(note), bin = (f) => f * N / SR;
    let harm = 0, alias = 0, fund = 0;
    for (let k = 0; k < N / 2; k++) {
        const f = k * SR / N;
        if (f < 200 || f > 20000) continue;
        const h = Math.round(f / f0), d = Math.abs(f - h * f0);
        if (h >= 1 && d < f0 * 0.04) { harm += mag[k] * mag[k]; if (h === 1) fund += mag[k] * mag[k]; }
        else alias += mag[k] * mag[k];
    }
    const db = 10 * Math.log10(alias / harm);
    check("saw 2.6 kHz: alias floor under -75 dB (2x oversampled, 4 point polyBLEP)", db < -75, db.toFixed(1) + " dB (all non harmonic energy vs the harmonics)");
}


/* 2b. aliasing in the top octaves : saw, pulse with a moving PWM, and a sync sweep (the slave swept over the master) */
{
    function aliasDb(params, note, secs, onBlock) {
        const s = PolySynth(SR);
        s.cmd({ op: "set", p: Object.assign({ levA: 0.15, levB: 0, cutoff: 18000, res: 0, drive: 0, envAmt: 0, keytrack: 0, drift: 0, chorus: 0, fS: 1, aS: 1, aA: 0.001, vol: 1, unison: 1 }, params) });
        s.cmd({ op: "on", note, vel: 1 });
        const r = render(s, secs, 256, onBlock && ((t) => onBlock(s, t)));
        const N = 16384, mag = spectrum(r.L, r.L.length - N - 64, N), f0 = mtof(note);
        let harm = 0, alias = 0;
        for (let k = 0; k < N / 2; k++) {
            const f = k * SR / N; if (f < 200 || f > 20000) continue;
            const h = Math.round(f / f0), d = Math.abs(f - h * f0);
            if (h >= 1 && d < f0 * 0.04) harm += mag[k] * mag[k]; else alias += mag[k] * mag[k];
        }
        return 10 * Math.log10(alias / harm);
    }
    // the floor of a 2 point polyBLEP rises with the pitch : the bar is a band, not one number
    for (const note of [88, 94, 100, 106, 112]) {
        const a = aliasDb({ waveA: 0 }, note, 0.8), b = aliasDb({ waveA: 1, pwA: 0.3 }, note, 0.8);
        console.log("      note " + note + " (" + mtof(note).toFixed(0) + " Hz): saw " + a.toFixed(1) + " dB, pulse 30 % " + b.toFixed(1) + " dB");
        check("top octave alias, note " + note, a < -75 && b < -75);
    }
    const pw = aliasDb({ waveA: 1 }, 96, 1.5, (s, t) => s.cmd({ op: "set", p: { pwA: 0.1 + 0.8 * (t % 1) } }));
    check("pulse with a sweeping PWM at 2.1 kHz", pw < -55, pw.toFixed(1) + " dB");
    // a sync sweep, measured as a series of still frames : a swept slave is not periodic, so no FFT can call it a harmonic
    let worst = -Infinity, line = [];
    for (const semi of [3, 5.5, 8, 10.5, 11.5, 12]) {
        const d = aliasDb({ waveA: 0, levA: 0, levB: 0.15, waveB: 0, sync: 1, fineB: 0, semiB: semi }, 96, 0.8);
        line.push(semi + " st " + d.toFixed(1)); worst = Math.max(worst, d);
    }
    // the same with a pulse slave (the rising edge, the falling edge and PWM all meet the reset), and the 12 st case again
    let worstP = -Infinity, lineP = [];
    for (const semi of [3, 7, 11.5, 12]) for (const pwB of [0.3, 0.5]) {
        const d = aliasDb({ waveA: 0, levA: 0, levB: 0.15, waveB: 1, pwB, sync: 1, fineB: 0, semiB: semi }, 96, 0.8);
        lineP.push(semi + " st pw " + pwB + " " + d.toFixed(1)); worstP = Math.max(worstP, d);
    }
    console.log("      hard sync, pulse slave: " + lineP.join(", ") + " dB");
    check("hard sync with a pulse slave under -70 dB", worstP < -70, "worst " + worstP.toFixed(1) + " dB");
    console.log("      hard sync, slave " + line.join(", ") + " dB (master 2.1 kHz)");
    check("hard sync keeps the alias floor under -75 dB (slave up to one octave over the master, 12 st included)", worst < -75, "worst " + worst.toFixed(1) + " dB");
}

/* 3. the ladder self oscillates at its cutoff */
{
    for (const cut of [110, 220, 440, 880, 1760, 3520, 7040]) {
        const s = PolySynth(SR);
        s.cmd({ op: "set", p: { levA: 0, levB: 0, levNoise: 0.002, cutoff: cut, res: 1, drive: 0, envAmt: 0, keytrack: 0, drift: 0, chorus: 0, aS: 1, aA: 0.001, fS: 1, vol: 1, tune: 0 } });
        s.cmd({ op: "on", note: 60, vel: 1 });
        const r = render(s, 1.2, 256);
        const N = 32768, mag = spectrum(r.L, 24000, N);
        let kb = 1; for (let k = 2; k < N / 2; k++) if (mag[k] > mag[kb]) kb = k;
        // a parabolic interpolation of the peak
        const a = Math.log(mag[kb - 1]), b = Math.log(mag[kb]), c = Math.log(mag[kb + 1]);
        const p = 0.5 * (a - c) / (a - 2 * b + c), f = (kb + p) * SR / N;
        let peak = 0; for (let i = 24000; i < r.L.length; i++) peak = Math.max(peak, Math.abs(r.L[i]));
        check("self oscillation at " + cut + " Hz", Math.abs(f / cut - 1) < 0.04 && peak > 0.05, f.toFixed(0) + " Hz (" + (100 * (f / cut - 1)).toFixed(1) + " %), level " + peak.toFixed(2));
    }
}

/* 4. the arpeggiator clock : 1/16 notes at 120 bpm are 6000 samples apart */
{
    const s = PolySynth(SR);
    s.cmd({ op: "set", p: { arpOn: 1, arpRate: 2, bpm: 120, arpMode: 0, arpGate: 0.5, aA: 0.001, aD: 0.05, aS: 0, aR: 0.02, levA: 1, levB: 0, cutoff: 12000, chorus: 0, drift: 0 } });
    s.cmd({ op: "on", note: 60, vel: 1 }); s.cmd({ op: "on", note: 64, vel: 1 }); s.cmd({ op: "on", note: 67, vel: 1 });
    const stepsSeen = [];
    let lastArp = -2;
    const bl = new Float32Array(32), br = new Float32Array(32);
    for (let i = 0; i < SR * 4; i += 32) {
        s.process(bl, br, 32);
        const a = s.meter().arp;
        if (a !== lastArp && a >= 0) { stepsSeen.push(i); lastArp = a; }
    }
    // the same note twice in a row doesn't show : look at the notes of one cycle
    const diffs = []; for (let i = 1; i < stepsSeen.length; i++) diffs.push(stepsSeen[i] - stepsSeen[i - 1]);
    const mean = diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length);
    check("arpeggiator: 1/16 at 120 bpm", Math.abs(mean - 6000) < 40 && diffs.length > 20, "mean " + mean.toFixed(1) + " samples between notes (6000 expected), " + diffs.length + " notes");
}

/* 5. the sequencer plays its steps */
{
    const s = PolySynth(SR);
    s.cmd({ op: "preset", n: 15, instant: true });
    const bl = new Float32Array(64), br = new Float32Array(64);
    const seen = new Set();
    for (let i = 0; i < SR * 3; i += 64) { s.process(bl, br, 64); const m = s.meter(); if (m.step >= 0) seen.add(m.step); }
    check("sequencer: 16 steps run", seen.size === 16, seen.size + " steps seen");
}

/* 5b. MIDI : velocity, pitch bend (+2 semitones at full scale), the mod wheel, all notes off */
{
    const mk = () => { const s = PolySynth(SR); s.cmd({ op: "set", p: { levA: 0.5, levB: 0, cutoff: 12000, res: 0, drive: 0, envAmt: 0, keytrack: 0, drift: 0, chorus: 0, aA: 0.001, aS: 1, fS: 1, vol: 1, waveA: 2 } }); return s; };
    const peakOf = (x) => { let p = 0; for (let i = x.length >> 1; i < x.length; i++) p = Math.max(p, Math.abs(x[i])); return p; };
    const lo = mk(); lo.cmd({ op: "midi", d: [0x90, 60, 30] }); const hi = mk(); hi.cmd({ op: "midi", d: [0x90, 60, 127] });
    const pl = peakOf(render(lo, 0.5, 256).L), ph = peakOf(render(hi, 0.5, 256).L);
    check("MIDI velocity 30 against 127", ph > pl * 1.5, "peak " + pl.toFixed(3) + " -> " + ph.toFixed(3));
    const freqOf = (x) => { const N = 32768, m = spectrum(x, x.length - N - 64, N); let kb = 2; for (let k = 2; k < N / 2; k++) if (m[k] > m[kb]) kb = k; const a = Math.log(m[kb - 1]), b = Math.log(m[kb]), c = Math.log(m[kb + 1]); return (kb + 0.5 * (a - c) / (a - 2 * b + c)) * SR / N; };
    const bs = mk(); bs.cmd({ op: "midi", d: [0x90, 60, 100] });
    const f0 = freqOf(render(bs, 1.2, 256).L);
    bs.cmd({ op: "midi", d: [0xE0, 0x7F, 0x7F] });                    // the top of the wheel : 16383
    const f1 = freqOf(render(bs, 1.2, 256).L);
    check("MIDI pitch bend +2 semitones", Math.abs(12 * Math.log2(f1 / f0) - 2) < 0.03, f0.toFixed(1) + " Hz -> " + f1.toFixed(1) + " Hz = " + (12 * Math.log2(f1 / f0)).toFixed(3) + " semitones");
    const mw = mk(); mw.cmd({ op: "set", p: { lfoShape: 0, lfoRate: 5 } }); mw.cmd({ op: "midi", d: [0x90, 60, 100] });
    const still = render(mw, 1.0, 256).L;
    // the mod wheel opens the vibrato : the pitch moves, so the spectral line widens
    const width = (x) => { const N = 16384, m = spectrum(x, x.length - N - 64, N); let kb = 2; for (let k = 2; k < N / 2; k++) if (m[k] > m[kb]) kb = k; let e = 0, tot = 0; for (let k = 2; k < N / 2; k++) { tot += m[k] * m[k]; if (Math.abs(k - kb) <= 3) e += m[k] * m[k]; } return 1 - e / tot; };
    const w0 = width(still);
    mw.cmd({ op: "midi", d: [0xB0, 1, 127] });
    const w1 = width(render(mw, 1.5, 256).L);
    check("MIDI mod wheel opens the vibrato", w1 > w0 * 3, "energy outside the line " + w0.toFixed(4) + " -> " + w1.toFixed(4));
    const an = mk(); an.cmd({ op: "midi", d: [0x90, 60, 100] }); an.cmd({ op: "midi", d: [0x90, 64, 100] }); render(an, 0.3, 256);
    an.cmd({ op: "midi", d: [0xB0, 123, 0] }); const tail = render(an, 1.5, 256).L;
    check("MIDI all notes off", peakOf(tail) < 0.005, "level after the release " + peakOf(tail).toExponential(1));
}

/* 6. the cost of 8 voices, per block of 256 samples (5.3 ms at 48 kHz) */
{
    const s = PolySynth(SR);
    s.cmd({ op: "preset", n: 9, instant: true });                       // the unison preset : four voices stacked per key
    s.cmd({ op: "set", p: { unison: 1, sync: 1, pmBCut: 0.5, lfoCut: 0.5, lfoPitch: 0.2 } });
    for (const n of [36, 43, 48, 52, 55, 60, 64, 67]) s.cmd({ op: "on", note: n, vel: 0.8 });
    render(s, 0.5, 256);                                                // warm up
    const r = render(s, 4, 256);
    const budget = 256 / SR * 1000;
    console.log("      8 voices, sync + poly-mod on the filter + LFO : " + r.avg.toFixed(3) + " ms per block of 256 (" + (100 * r.avg / budget).toFixed(1) + " % of " + budget.toFixed(2) + " ms), worst " + r.worst.toFixed(3) + " ms");
    const s2 = PolySynth(SR);
    s2.cmd({ op: "preset", n: 1, instant: true });
    for (const n of [36, 43, 48, 52, 55, 60, 64, 67]) s2.cmd({ op: "on", note: n, vel: 0.8 });
    render(s2, 0.5, 256);
    const r2 = render(s2, 4, 256);
    console.log("      8 voices, a plain preset : " + r2.avg.toFixed(3) + " ms per block of 256 (" + (100 * r2.avg / budget).toFixed(1) + " %), worst " + r2.worst.toFixed(3) + " ms");
    check("8 voices under 25 % of a block", r.avg / budget < 0.25 && r2.avg / budget < 0.25);
}

console.log(failures === 0 ? "\nselftest: all passed" : "\nselftest: " + failures + " failed");
if (typeof process !== "undefined" && process.exit) process.exit(failures === 0 ? 0 : 1);
