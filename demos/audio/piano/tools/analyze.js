/*
    Renders the piano offline (node, no window, no sound card) and measures what it does.

        node demos/audio/piano/tools/analyze.js                 every test
        node demos/audio/piano/tools/analyze.js tuning decay    some of them
        node demos/audio/piano/tools/analyze.js --wav <dir>     also writes what it renders as WAV files
        node demos/audio/piano/tools/analyze.js --rate 44100

    Each test prints what it measured and "ok" or "FAILED"; the exit code is the number of failures.
*/
"use strict";
const path = require("path"), fs = require("fs");
const PianoCore = require(path.join(__dirname, "..", "core.js"));

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf("--" + name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const SR = +opt("rate", 48000), wavDir = opt("wav", null), BLOCK = 256;
const only = args.filter((a) => !a.startsWith("--"));

/* {{{ Tools */
const render = (piano, seconds, events) => {
    const n = Math.ceil(seconds * SR / BLOCK) * BLOCK, L = new Float32Array(n), R = new Float32Array(n);
    const bl = new Float32Array(BLOCK), br = new Float32Array(BLOCK);
    for (const e of events || []) piano.cmd(Object.assign({}, e, { at: Math.round((e.t || 0) * SR) }));
    for (let p = 0; p < n; p += BLOCK) { piano.process(bl, br, BLOCK); L.set(bl, p); R.set(br, p); }
    return { L, R, n };
};
const mono = (a) => { const m = new Float32Array(a.n); for (let i = 0; i < a.n; i++) m[i] = 0.5 * (a.L[i] + a.R[i]); return m; };
const rms = (x, from, to) => { let s = 0; const a = Math.max(0, Math.round(from * SR)), b = Math.min(x.length, Math.round(to * SR)); for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };
const dB = (x) => 20 * Math.log10(Math.max(1e-12, x));
const peak = (a) => { let p = 0; for (let i = 0; i < a.n; i++) { p = Math.max(p, Math.abs(a.L[i]), Math.abs(a.R[i])); } return p; };
const finite = (a) => { for (let i = 0; i < a.n; i++) if (!(a.L[i] === a.L[i]) || !(a.R[i] === a.R[i]) || Math.abs(a.L[i]) > 4) return false; return true; };

// The spectrum of n samples (a power of two) from a sample on, with a Hann window: magnitudes
const spectrum = (x, from, n) => {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
            }
        }
    }
    const mag = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) mag[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
    return mag;
};
// The frequency of the highest peak between two frequencies (a parabola through the three bins around it)
const peakNear = (mag, n, lo, hi) => {
    const a = Math.max(2, Math.floor(lo * n / SR)), b = Math.min(mag.length - 2, Math.ceil(hi * n / SR));
    let best = a;
    for (let i = a; i <= b; i++) if (mag[i] > mag[best]) best = i;
    const l = Math.log(mag[best - 1] + 1e-30), c = Math.log(mag[best] + 1e-30), r = Math.log(mag[best + 1] + 1e-30);
    const d = 0.5 * (l - r) / (l - 2 * c + r);
    return { f: (best + d) * SR / n, level: mag[best] };
};
const centroid = (mag, n) => { let a = 0, b = 0; for (let i = 1; i < mag.length; i++) { const p = mag[i] * mag[i]; a += p * i; b += p; } return a / b * SR / n; };

const writeWav = (name, a) => {
    if (!wavDir) return;
    const buf = Buffer.alloc(44 + a.n * 4);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + a.n * 4, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
    buf.write("data", 36); buf.writeUInt32LE(a.n * 4, 40);
    for (let i = 0; i < a.n; i++) { buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, a.L[i])) * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, a.R[i])) * 32767), 46 + i * 4); }
    fs.mkdirSync(wavDir, { recursive: true });
    fs.writeFileSync(path.join(wavDir, name + ".wav"), buf);
};
const NAMES = ["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#"];
const keyName = (k) => NAMES[k % 12] + Math.floor((k + 9) / 12);
const fresh = (set) => { const p = PianoCore(SR); for (const k in set || {}) p.set(k, set[k]); return p; };

let failures = 0;
const check = (what, ok) => { console.log("    " + (ok ? "ok      " : "FAILED  ") + what); if (!ok) failures++; };
const tests = {};
/* }}} */

/* The partials of a string are where its stiffness puts them: f_n = n f0 sqrt(1 + B n^2) */
tests.tuning = () => {
    const N = 1 << 17;
    for (const k of [0, 9, 15, 27, 39, 48, 51, 63, 75, 84]) {
        const p = fresh({ unison: 0, noise: 0, sympathetic: 0 }), d = p.describe(k);
        const a = render(p, 0.3 + N / SR + 0.1, [{ op: "on", key: k, vel: 0.7, t: 0 }]);
        const mag = spectrum(mono(a), Math.round(0.3 * SR), N);
        const errs = [];
        let worst = 0;
        for (let n = 1; n <= 16; n++) {
            const want = n * d.f0 * Math.sqrt(1 + d.B * n * n);
            if (want > 8000) break;
            const got = peakNear(mag, N, want - 0.3 * d.f0, want + 0.3 * d.f0);
            const cents = 1200 * Math.log2(got.f / want);
            errs.push(cents.toFixed(1));
            if (n <= 10) worst = Math.max(worst, Math.abs(cents));
        }
        const first = Math.abs(+errs[0]);
        console.log("  " + keyName(k).padEnd(4) + d.f1.toFixed(2).padStart(8) + " Hz, B " + d.B.toExponential(1) + ", " + d.sections + " sections: cents off for partials 1.. " + errs.join(" "));
        check(keyName(k) + ": first partial within 1 cent (" + first.toFixed(2) + "), the first 10 under 8 kHz within " + (k < 69 ? 6 : 25) + " (" + worst.toFixed(1) + ")", first < 1 && worst < (k < 69 ? 6 : 25));
    }
};

/* A harder blow is a shorter contact and a brighter sound */
tests.hammer = () => {
    const N = 1 << 14;
    for (const k of [15, 39, 63]) {
        let last = null, ok = true, first = 0;
        for (const vel of [0.15, 0.4, 0.65, 0.9, 1]) {
            const p = fresh({ noise: 0 });
            const a = render(p, 0.6, [{ op: "on", key: k, vel, t: 0 }]), m = mono(a), h = p.describe(k).hammer;
            const c = centroid(spectrum(m, Math.round(0.02 * SR), N), N), lv = dB(rms(m, 0.02, 0.3));
            console.log("  " + keyName(k).padEnd(4) + "velocity " + vel.toFixed(2) + ": contact " + (h.contact * 1000).toFixed(2) + " ms, peak force " + h.peak.toFixed(1) + " N, level " + lv.toFixed(1) + " dB, centroid " + c.toFixed(0) + " Hz");
            if (last && !(h.contact <= last.contact + 1e-5 && c > last.c * 0.99 && lv > last.lv)) ok = false;
            if (!last) first = c;
            last = { contact: h.contact, c, lv };
        }
        check(keyName(k) + ": the contact shortens and the level rises at each step, the centroid never falls back and ends higher", ok && last.c > first * 1.03);
    }
};

/* Two slopes: the strings together at first, then what is left of them */
tests.decay = () => {
    const slope = (m, t0, t1) => (dB(rms(m, t1 - 0.25, t1 + 0.25)) - dB(rms(m, t0 - 0.1, t0 + 0.1))) / (t1 - t0);
    for (const k of [27, 39, 51]) {
        const a = render(fresh({ noise: 0 }), 14, [{ op: "on", key: k, vel: 0.7, t: 0 }]), m = mono(a);
        writeWav("decay-" + keyName(k), a);
        const l0 = k > 45 ? 4 : 7, l1 = k > 45 ? 8 : 13;
        const early = slope(m, 0.15, 1.2), late = slope(m, l0, l1);
        const b = render(fresh({ noise: 0, unison: 0 }), 14, [{ op: "on", key: k, vel: 0.7, t: 0 }]), mb = mono(b);
        const early0 = slope(mb, 0.15, 1.2), late0 = slope(mb, l0, l1);
        let line = "";
        for (const t of [0.1, 0.5, 1, 2, 4, 6, 8, 10, 12, 13.5]) line += dB(rms(m, t - 0.05, t + 0.05)).toFixed(1) + " ";
        console.log("  " + keyName(k).padEnd(4) + "level at 0.1 .. 13.5 s: " + line);
        console.log("      " + early.toFixed(2) + " dB/s at first, " + late.toFixed(2) + " dB/s after " + l0 + " s; with strings tuned exactly alike: " + early0.toFixed(2) + " and " + late0.toFixed(2));
        check(keyName(k) + ": two slopes, the late one at least 1.7 times slower than the first (" + (early / late).toFixed(1) + " times)", early / late > 1.7);
        check(keyName(k) + ": strings exactly alike keep one slope (" + (early0 / late0).toFixed(2) + " times, under 1.2)", early0 / late0 < 1.2);
    }
};

/* A key held without a sound rings when a key that shares a partial with it is struck */
tests.sympathetic = () => {
    const N = 1 << 15, tail = [0.9, 0.9 + N / SR];
    const run = (hold) => {
        const ev = [{ op: "on", key: 39, vel: 0.8, t: 0.1 }, { op: "off", key: 39, t: 0.3 }];
        if (hold) ev.unshift({ op: "hold", key: 27, t: 0 });
        return render(fresh({ noise: 0 }), 2, ev);
    };
    const a = run(true), b = run(false), ma = mono(a), mb = mono(b);
    writeWav("sympathetic", a);
    const p = fresh({}), f = p.describe(39).f1;
    const la = dB(rms(ma, tail[0], tail[1])), lb = dB(rms(mb, tail[0], tail[1])), struck = dB(rms(ma, 0.1, 0.3));
    const pk = peakNear(spectrum(ma, Math.round(tail[0] * SR), N), N, f * 0.97, f * 1.03);
    console.log("  C4 struck for 0.2 s: " + struck.toFixed(1) + " dB. 0.6 s after its release: " + la.toFixed(1) + " dB with C3 held silently, " + lb.toFixed(1) + " dB without; what rings is at " + pk.f.toFixed(1) + " Hz (C4: " + f.toFixed(1) + ")");
    check("the held C3 rings at least 20 dB over the silence, and 15 to 50 dB under the struck note", la - lb > 20 && struck - la > 15 && struck - la < 50);
    check("it rings at the pitch of C4, its second partial (within 15 cents)", Math.abs(1200 * Math.log2(pk.f / f)) < 15);
};

/* The right pedal: every string is free, and a staccato chord leaves them ringing. Half way down, the dampers brush the strings */
tests.pedal = () => {
    const chord = [27, 39, 43, 46];
    const run = (pedal) => {
        const ev = [{ op: "pedal", value: pedal, t: 0 }];
        for (const k of chord) { ev.push({ op: "on", key: k, vel: 0.8, t: 0.1 }); ev.push({ op: "off", key: k, t: 0.3 }); }
        return render(fresh({ noise: 0 }), 3, ev);
    };
    const out = {};
    for (const x of [0, 0.4, 0.5, 0.6, 1]) { const a = run(x), m = mono(a); out[x] = [dB(rms(m, 0.4, 0.6)), dB(rms(m, 0.9, 1.1)), dB(rms(m, 2.4, 2.6))]; if (x === 1) writeWav("pedal-down", a); }
    for (const x in out) console.log("  pedal at " + x + ": " + out[x].map((v) => v.toFixed(1)).join(" / ") + " dB, 0.2, 0.7 and 2.2 s after the release");
    check("pedal up: 40 dB gone 0.7 s after the release", out[0][1] < out[1][0] - 40 || out[0][1] < -85);
    check("pedal down: the chord still rings 2.2 s later (over -45 dB)", out[1][2] > -45);
    check("half pedal: each step further down rings longer", out[0.4][1] <= out[0.5][1] + 0.5 && out[0.5][1] <= out[0.6][1] + 0.5 && out[0.6][1] <= out[1][1] + 0.5 && out[0.5][1] < out[1][1] - 3 && out[0.5][1] > out[0][1] + 3);
    // The strings nobody played
    const ev = [{ op: "pedal", value: 1, t: 0 }, { op: "on", key: 39, vel: 0.8, t: 0.1 }, { op: "off", key: 39, t: 0.25 }, { op: "pedal", value: 0, t: 0.1001 }];
    const dry = fresh({ noise: 0 }), wet = fresh({ noise: 0 });
    const a = render(wet, 1.2, [{ op: "pedal", value: 1, t: 0 }, { op: "on", key: 39, vel: 0.8, t: 0.1 }]);
    const b = render(dry, 1.2, [{ op: "on", key: 39, vel: 0.8, t: 0.1 }]);
    const res = wet.meter().resonators, d = new Float32Array(a.n);
    for (let i = 0; i < a.n; i++) d[i] = 0.5 * (a.L[i] + a.R[i] - b.L[i] - b.R[i]);
    console.log("  one note with the pedal down: " + res + " other strings ring; what they add is " + (dB(rms(d, 0.3, 1.1)) - dB(rms(mono(b), 0.3, 1.1))).toFixed(1) + " dB under the note");
    check("the other strings ring, between 8 and 40 dB under the note", res > 60 && dB(rms(d, 0.3, 1.1)) - dB(rms(mono(b), 0.3, 1.1)) < -8 && dB(rms(d, 0.3, 1.1)) - dB(rms(mono(b), 0.3, 1.1)) > -40);
    void ev;
};

/* The two other pedals */
tests.pedals = () => {
    const N = 1 << 14;
    const one = (soft) => { const a = render(fresh({ noise: 0 }), 0.8, [{ op: "soft", value: soft, t: 0 }, { op: "on", key: 45, vel: 0.7, t: 0.05 }]), m = mono(a); return [dB(rms(m, 0.07, 0.5)), centroid(spectrum(m, Math.round(0.07 * SR), N), N)]; };
    const a = one(0), b = one(1);
    console.log("  una corda: " + a[0].toFixed(1) + " dB and a centroid of " + a[1].toFixed(0) + " Hz without, " + b[0].toFixed(1) + " dB and " + b[1].toFixed(0) + " Hz with");
    check("una corda is quieter and darker", b[0] < a[0] - 1 && b[1] < a[1]);
    // The middle pedal holds C3 (down when it is pressed), not E4 (played after)
    const ev = [{ op: "on", key: 27, vel: 0.7, t: 0 }, { op: "sost", value: 1, t: 0.2 }, { op: "off", key: 27, t: 0.4 }, { op: "on", key: 43, vel: 0.7, t: 0.5 }, { op: "off", key: 43, t: 0.7 }];
    const p = fresh({ noise: 0 }), levels = new Float32Array(88);
    render(p, 1.6, ev); p.meter(levels);
    console.log("  sostenuto: 0.9 s after the releases, C3 moves by " + levels[27].toExponential(1) + " and E4 by " + levels[43].toExponential(1));
    check("the middle pedal keeps C3 ringing and lets E4 stop", levels[27] > 1e-3 && levels[43] < levels[27] / 100);
};

/* The duplex scale: lengths of string behind the bridge that nothing damps, a shimmer left after a short note */
tests.duplex = () => {
    const N = 1 << 14;
    const run = (duplex) => render(fresh({ noise: 0, sympathetic: 0, duplex }), 1.2, [{ op: "on", key: 58, vel: 0.9, t: 0.05 }, { op: "off", key: 58, t: 0.2 }, { op: "on", key: 63, vel: 0.9, t: 0.05 }, { op: "off", key: 63, t: 0.2 }]);
    const a = run(1), b = run(0), ma = mono(a), mb = mono(b);
    writeWav("duplex", a);
    const held = dB(rms(ma, 0.06, 0.2)), la = dB(rms(ma, 0.35, 0.55)), lb = dB(rms(mb, 0.35, 0.55));
    const during = dB(rms(ma, 0.06, 0.2)) - dB(rms(mb, 0.06, 0.2));
    const mag = spectrum(ma, Math.round(0.35 * SR), N), top = peakNear(mag, N, 1500, 11000);
    console.log("  G5 and C6 for 0.15 s: " + held.toFixed(1) + " dB. 0.15 to 0.35 s after their release: " + la.toFixed(1) + " dB with the duplex scale, " + lb.toFixed(1) + " dB without; the strongest thing left is at " + top.f.toFixed(0) + " Hz. While the notes sound it adds " + during.toFixed(2) + " dB");
    check("the duplex lengths ring on after the dampers fall: 6 dB over what is left without them, 25 to 60 dB under the notes", la - lb > 6 && held - la > 25 && held - la < 60);
    check("they color the note itself by less than 1 dB", Math.abs(during) < 1);
};

/* Tunings: A4 where it is asked, octaves wider with the stretch, thirds pure in meantone */
tests.temperament = () => {
    const p = fresh({});
    const cents = (a, b) => 1200 * Math.log2(p.describe(b).f1 / p.describe(a).f1);
    console.log("  A4 " + p.describe(48).f1.toFixed(3) + " Hz; A0 is " + (p.describe(0).cents + 4800).toFixed(1) + " cents from the equal temperament, C8 " + (p.describe(87).cents - 3900).toFixed(1));
    check("A4 at 440 Hz, the bass flat and the treble sharp", Math.abs(p.describe(48).f1 - 440) < 1e-6 && p.describe(0).cents + 4800 < -5 && p.describe(87).cents - 3900 > 10);
    p.set("stretch", 0); p.set("a4", 442);
    check("without stretch every octave is 1200 cents, A4 follows the knob (442 Hz)", Math.abs(cents(0, 12) - 1200) < 1e-6 && Math.abs(cents(63, 87) - 2400) < 1e-6 && Math.abs(p.describe(48).f1 - 442) < 1e-6);
    p.set("temperament", 4);
    console.log("  meantone: C4 to E4 is " + cents(39, 43).toFixed(2) + " cents (pure: 386.31), the wolf G#3 to D#4 " + cents(35, 42).toFixed(1));
    check("quarter comma meantone: a pure major third, and its wolf fifth", Math.abs(cents(39, 43) - 386.31) < 0.2 && cents(35, 42) > 730);
    p.set("temperament", 5);
    check("Pythagorean: a pure fifth C4 to G4 (" + cents(39, 46).toFixed(2) + ")", Math.abs(cents(39, 46) - 701.955) < 0.05);
};

/* 64 keys at once, and all 88: what a block of 256 samples costs here (node; the audio thread is measured in nidium) */
tests.polyphony = () => {
    for (const set of [{ name: "64 keys (C1 to D#6)", from: 3, to: 67 }, { name: "the 64 lowest keys", from: 0, to: 64 }, { name: "all 88 keys", from: 0, to: 88 }]) {
        const p = fresh({});
        p.cmd({ op: "pedal", value: 1 });
        for (let k = set.from; k < set.to; k++) p.cmd({ op: "on", key: k, vel: 0.5 + 0.4 * ((k * 7) % 5) / 5, at: Math.round((0.02 + 0.004 * (k - set.from)) * SR) });
        const bl = new Float32Array(BLOCK), br = new Float32Array(BLOCK);
        for (let i = 0; i < 0.6 * SR / BLOCK; i++) p.process(bl, br, BLOCK);
        let sum = 0, worst = 0, n = 0, pk = 0;
        for (let i = 0; i < 2 * SR / BLOCK; i++) {
            const t0 = process.hrtime.bigint();
            p.process(bl, br, BLOCK);
            const ms = Number(process.hrtime.bigint() - t0) / 1e6;
            sum += ms; n++; if (ms > worst) worst = ms;
            for (let j = 0; j < BLOCK; j++) pk = Math.max(pk, Math.abs(bl[j]), Math.abs(br[j]));
        }
        const m = p.meter(), budget = BLOCK / SR * 1000;
        console.log("  " + set.name + ": " + m.voices + " keys sound, " + (sum / n).toFixed(2) + " ms a block on average, " + worst.toFixed(2) + " at worst (a block lasts " + budget.toFixed(2) + " ms), peak " + pk.toFixed(2));
        check(set.name + " cost under half a block on average", sum / n < budget * 0.5 && m.voices === set.to - set.from);
    }
};

/* Anything played, for a long time: never a number that is not one, never over the ceiling */
tests.stress = () => {
    const p = fresh({});
    let s = 12345;
    const r = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const ev = [];
    for (let t = 0; t < 20; t += 0.02 + 0.1 * r()) {
        const k = Math.floor(r() * 88);
        ev.push({ op: "on", key: k, vel: 0.2 + 0.8 * r(), t }); ev.push({ op: "off", key: k, t: t + 0.05 + r() });
        if (r() < 0.1) ev.push({ op: "pedal", value: r(), t });
        if (r() < 0.03) ev.push({ op: "soft", value: Math.round(r()), t });
        if (r() < 0.03) ev.push({ op: "sost", value: Math.round(r()), t });
    }
    ev.sort((a, b) => a.t - b.t);
    const a = render(p, 24, ev);
    writeWav("stress", a);
    // then everything up: it must come back to rest
    p.cmd({ op: "pedal", value: 0 }); p.cmd({ op: "sost", value: 0 });
    for (let k = 0; k < 88; k++) p.cmd({ op: "off", key: k });
    const b = render(p, 4, []), m = p.meter();
    console.log("  " + ev.length + " events in 20 s: peak " + peak(a).toFixed(3) + "; 4 s after everything is released: " + m.voices + " keys sound, level " + dB(rms(mono(b), 3.5, 4)).toFixed(0) + " dB");
    check("every sample is a number, under 0.99", finite(a) && peak(a) <= 0.99);
    check("it comes back to rest (the keys without damper, the top 20, may still ring)", m.voices <= 20 && dB(rms(mono(b), 3.5, 4)) < -60);
    // The same commands give the same samples
    const p2 = fresh({}), a2 = render(p2, 3, ev.filter((e) => e.t < 3)), a3 = render(fresh({}), 3, ev.filter((e) => e.t < 3));
    let same = true;
    for (let i = 0; i < a2.n; i++) if (a2.L[i] !== a3.L[i]) { same = false; break; }
    check("the same commands give the same samples", same);
    // and an instrument that was warmed up (warm(): everything played, then reset) is a new one
    const w = fresh({}), t0 = process.hrtime.bigint();
    w.warm();
    const ms = Number(process.hrtime.bigint() - t0) / 1e6, a4 = render(w, 3, ev.filter((e) => e.t < 3));
    let diff = 0;
    for (let i = 0; i < a2.n; i++) diff = Math.max(diff, Math.abs(a2.L[i] - a4.L[i]), Math.abs(a2.R[i] - a4.R[i]));
    console.log("  warm() took " + ms.toFixed(0) + " ms; the largest difference with an instrument never played: " + diff);
    check("after warm() the instrument gives the samples of a new one", diff === 0);
};

/* Every control at an end of its travel, 43 keys struck fortissimo with the pedal down: nothing may feed itself */
tests.extremes = () => {
    const sets = [
        ["everything up", { sympathetic: 2, unison: 3, decay: 2, duplex: 2, hardness: 1, noise: 2, mic: 0, width: 1.5, lid: 1 }],
        ["short, hard, detuned", { sympathetic: 2, unison: 3, decay: 0.5, duplex: 2, hardness: 1, stretch: 0, a4: 415, temperament: 2 }],
        ["soft, far, lid down", { sympathetic: 2, unison: 0, decay: 2, duplex: 2, hardness: 0, noise: 2, mic: 1, width: 0, lid: 0, stretch: 1.5, a4: 466 }]
    ];
    const ev = [{ op: "pedal", value: 1, t: 0 }];
    for (let k = 3; k < 88; k += 2) { ev.push({ op: "on", key: k, vel: 0.9, t: k * 0.006 }); ev.push({ op: "off", key: k, t: 1 }); }
    for (const [name, set] of sets) {
        const late = [];
        let ok = true, pk = 0;
        for (const sym of [0, set.sympathetic]) {
            const x = render(fresh(Object.assign({}, set, { sympathetic: sym })), 28, ev);
            ok = ok && finite(x); pk = Math.max(pk, peak(x));
            late.push(dB(rms(mono(x), 0, 4)), dB(rms(mono(x), 24, 28)));
        }
        console.log("  " + name + ": " + late[2].toFixed(1) + " dB in the first 4 s and " + late[3].toFixed(1) + " dB after 24 s; without the coupling " + late[0].toFixed(1) + " and " + late[1].toFixed(1) + "; peak " + pk.toFixed(2));
        check(name + ": every sample is a number under 0.99, and the sound dies as it does without the coupling (within 8 dB after 24 s, or under -80 dB)", ok && pk <= 0.99 && (Math.abs(late[3] - late[1]) < 8 || late[3] < -80) && late[3] < late[2] - 25);
    }
};

/* How loud each key is: one note at a time, the same velocity */
tests.balance = () => {
    let line = "", lo = 1e9, hi = -1e9, step = 0;
    const lv = [];
    for (let k = 0; k < 88; k++) {
        const a = render(fresh({ noise: 0 }), 0.6, [{ op: "on", key: k, vel: 0.6, t: 0 }]);
        // (what two ears get: the power of the two channels, in its loudest 50 ms)
        let best = -200;
        for (let t = 0.02; t < 0.5; t += 0.025) { const l = rms(a.L, t, t + 0.05), r = rms(a.R, t, t + 0.05); best = Math.max(best, dB(Math.sqrt((l * l + r * r) / 2))); }
        lv.push(best); lo = Math.min(lo, best); hi = Math.max(hi, best);
        if (k) step = Math.max(step, Math.abs(best - lv[k - 1]));
        if (k % 4 === 0 || k === 87) line += keyName(k) + " " + best.toFixed(1) + "  ";
    }
    console.log("  " + line);
    console.log("  from " + lo.toFixed(1) + " to " + hi.toFixed(1) + " dB over the 88 keys, " + step.toFixed(1) + " dB at most between two neighbours");
    check("the keyboard is even at mezzo forte: within 12 dB from end to end, 7 dB between neighbours", hi - lo < 12 && step < 7);
    // and a fortissimo chord with the pedal stays under the ceiling without the limiter working hard
    const p = fresh({}), ev = [{ op: "pedal", value: 1, t: 0 }];
    for (const k of [15, 27, 34, 39, 43, 46, 51, 55]) ev.push({ op: "on", key: k, vel: 1, t: 0.05 });
    const a = render(p, 1, ev), m = p.meter();
    console.log("  eight notes fortissimo: peak " + peak(a).toFixed(2) + ", the limiter at " + dB(m.limiter).toFixed(1) + " dB");
    check("a fortissimo chord peaks between 0.5 and 0.98", peak(a) > 0.5 && peak(a) <= 0.98);
};

/* The demo performance, from its first note to the end of its last chord */
tests.performance = () => {
    const perf = require(path.join(__dirname, "..", "performance.js"));
    const p = fresh({});
    p.warm();       // (as the engine does when it starts: the first use of each path costs several blocks otherwise)
    p.cmd({ op: "score", rows: perf.rows }); p.cmd({ op: "play" });
    const n = Math.ceil((perf.duration + 1) * SR / BLOCK) * BLOCK, L = new Float32Array(n), R = new Float32Array(n);
    const bl = new Float32Array(BLOCK), br = new Float32Array(BLOCK);
    let voices = 0, worst = 0, sum = 0, lim = 1;
    for (let q = 0; q < n; q += BLOCK) {
        const t0 = process.hrtime.bigint();
        p.process(bl, br, BLOCK);
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        sum += ms; if (ms > worst) worst = ms;
        L.set(bl, q); R.set(br, q);
        if ((q / BLOCK) % 8 === 0) { const m = p.meter(); voices = Math.max(voices, m.voices); lim = Math.min(lim, m.limiter); }
    }
    const a = { L, R, n }, m = mono(a);
    writeWav("performance", a);
    let line = "";
    for (let t = 0; t + 4 <= perf.duration; t += 4) line += dB(rms(m, t, t + 4)).toFixed(0) + " ";
    const quiet = dB(rms(m, 1, 13)), loud = Math.max(dB(rms(m, 28, 32)), dB(rms(m, 32, 36)), dB(rms(m, 36, 40))), c = perf.lastChord;
    const ring = [dB(rms(m, c + 5, c + 6)), dB(rms(m, c + 13, c + 14)), dB(rms(m, perf.duration, perf.duration + 1))];
    console.log("  \"" + perf.title + "\": " + perf.notes + " notes in " + perf.duration.toFixed(1) + " s; level of each 4 s: " + line);
    console.log("  the first bars at " + quiet.toFixed(1) + " dB, the loudest 4 s at " + loud.toFixed(1) + "; peak " + peak(a).toFixed(3) + ", the limiter down to " + dB(lim).toFixed(1) + " dB; " + voices + " keys at once at most");
    console.log("  the last chord: " + ring[0].toFixed(1) + " dB after 5 s, " + ring[1].toFixed(1) + " after 13 s, " + ring[2].toFixed(1) + " once the dampers are down");
    console.log("  " + (sum / (n / BLOCK)).toFixed(2) + " ms a block on average, " + worst.toFixed(2) + " at worst (a block lasts " + (BLOCK / SR * 1000).toFixed(2) + " ms)");
    check("every sample is a number, under 0.99", finite(a) && peak(a) <= 0.99);
    check("the dynamics: more than 15 dB between the first bars and the loudest", loud - quiet > 15);
    check("the last chord still rings after 13 s (over -75 dB) and is gone when the dampers are down (under -90 dB)", ring[1] > -75 && ring[2] < -90);
    check("it ends: the sequencer stopped, at most the undamped top strings left", !p.meter().playing && p.meter().voices <= 20);
};

const t0 = Date.now();
{
    const s = process.hrtime.bigint(), p = PianoCore(SR), ms = Number(process.hrtime.bigint() - s) / 1e6;
    let sections = 0, worst = 0;
    for (let k = 0; k < 88; k++) { const d = p.describe(k); sections += d.sections * d.loops; if (k < 69) worst = Math.max(worst, Math.abs(d.fit[0])); }
    console.log("piano at " + SR + " Hz: designed in " + ms.toFixed(0) + " ms, " + sections + " allpass sections in all; by design the first 10 partials of the keys under F6 are within " + worst.toFixed(1) + " cents");
}
for (const name in tests) {
    if (only.length && !only.includes(name)) continue;
    console.log(name);
    tests[name]();
}
console.log((failures ? failures + " FAILED" : "all ok") + " (" + ((Date.now() - t0) / 1000).toFixed(1) + " s)");
process.exit(failures);
