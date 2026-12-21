/*
 * Spectral: --selftest. Sound is tested by numbers, never by ear.
 *
 * The first part renders with engines of its own, on the main thread, without a device: what a partial is (level,
 * frequency, a null test against sines), what the resynthesis of a sound gives back, the morph, the limiter, the
 * room, the whole performance, and what a block costs.
 * The second part plays the instrument that is on screen, on the audio thread, with simulated mouse events (the
 * window stays in the background and is silent): the keys, a knob, a partial grabbed in the view, a spectrum
 * drawn, the camera, the load of the audio thread, the frame rate, the rest.
 *
 * Each line is "[spectral] selftest <what> ok: <numbers>" or "... FAILED: ...", the last one "selftest done".
 */
"use strict";

SpectralApp.on("boot", () => {
    if (process.argv.indexOf("--selftest") == -1) return;
    const App = SpectralApp, A = SpectralAnalysis, V = SpectralView, SR = 48000, ui = App.ui, view = App.view;
    const quick = process.argv.indexOf("--quick") != -1;
    let failed = 0;
    const say = (what, ok, text) => { if (!ok) failed++; console.log("[spectral] selftest " + what + (ok ? " ok: " : " FAILED: ") + text); };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (fn()) return true; await sleep(20); } return !!fn(); };
    const dB = (x) => 20 * Math.log10(Math.max(1e-12, x));
    const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
    const peakOf = (...xs) => { let p = 0; for (const x of xs) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > p) p = v; } return p; };
    const nans = (x) => { let n = 0; for (let i = 0; i < x.length; i++) if (!(x[i] === x[i])) n++; return n; };

    /* ------------------------------------------------------------------------------------------- Without a device */
    function engine(params, options) {
        const core = SpectralCore(SR, options || {});
        for (const k in params) core.cmd({ op: "param", name: k, value: params[k], time: 0 });
        return core;
    }
    // seconds of an engine, in blocks of 256 as the audio thread asks for them. each(time) is called before each block
    function render(core, seconds, each) {
        const n = Math.round(seconds * SR), L = new Float32Array(n), R = new Float32Array(n), l = new Float32Array(256), r = new Float32Array(256);
        for (let i = 0; i < n; i += 256) {
            if (each) each(i / SR);
            const m = Math.min(256, n - i);
            core.process(l, r, m);
            L.set(l.subarray(0, m), i); R.set(r.subarray(0, m), i);
        }
        return [L, R];
    }
    // The sine of a frequency in x[a..b): its level and its phase (the span must hold whole periods)
    function sine(x, a, b, f) {
        let c = 0, s = 0;
        for (let i = a; i < b; i++) { const w = 2 * Math.PI * f * i / SR; c += x[i] * Math.cos(w); s += x[i] * Math.sin(w); }
        return [2 * Math.hypot(c, s) / (b - a), Math.atan2(-s, c)];
    }
    // The mean spectrum of a part of a sound, in 40 bands from 50 Hz to 20 kHz (dB)
    function bands(x, a, b) {
        const n = 4096, out = new Float64Array(40), re = new Float32Array(n), im = new Float32Array(n);
        let count = 0;
        for (let at = a; at + n <= b; at += 2048, count++) {
            for (let i = 0; i < n; i++) { re[i] = x[at + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)); im[i] = 0; }
            A.fft(re, im);
            for (let k = 4; k < n / 2; k++) { const band = Math.floor(Math.log(k * SR / n / 50) / Math.log(400) * 40); if (band >= 0 && band < 40) out[band] += re[k] * re[k] + im[k] * im[k]; }
        }
        return Array.from(out, (p) => 10 * Math.log10(p / Math.max(1, count) + 1e-12));
    }
    // How far two of them are, in dB, over the bands that matter (50 dB under the loudest)
    function distance(x, y) {
        const top = Math.max(...x);
        let s = 0, n = 0;
        for (let i = 0; i < 40; i++) if (x[i] > top - 50) { s += Math.abs(x[i] - y[i]); n++; }
        return s / n;
    }
    // The spectrum of 8192 samples of x from a: the level of each bin (Hann, a sine of 1 reads 1)
    function spectrum(x, a) {
        const n = 8192, re = new Float32Array(n), im = new Float32Array(n), out = new Float32Array(n / 2);
        for (let i = 0; i < n; i++) re[i] = x[a + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
        A.fft(re, im);
        for (let k = 0; k < n / 2; k++) out[k] = 4 * Math.hypot(re[k], im[k]) / n;
        return out;
    }
    const flat = (level) => ({ op: "curve", data: new Float32Array(256).fill(level) });

    async function offlineTests() {
        const a = 24000, b = 38400;
        // One partial: a flat drawing, one harmonic, in the middle
        let core = engine({ srcA: 2, morph: 0, partials: 1, unison: 1, vibrato: 0, gain: 1, attack: 0, spread: 0, drawn: 0.5, space: 0 });
        core.cmd(flat(1)); core.cmd({ op: "on", note: 69, vel: 1 });
        let [L] = render(core, 1);
        let [lv, ph] = sine(L, a, b, 440), err = 0, pw = 0;
        for (let i = a; i < b; i++) { const d = L[i] - lv * Math.cos(2 * Math.PI * 440 * i / SR + ph); err += d * d; pw += L[i] * L[i]; }
        say("one partial", Math.abs(lv - 0.5) < 5e-4 && dB(Math.sqrt(err / pw)) < -80, "440 Hz asked at 0.5: level " + lv.toFixed(5) + ", what is not that sine " + dB(Math.sqrt(err / pw)).toFixed(1) + " dB under it");

        // 180 harmonics of 110 Hz, all at 0.005: against the sum of 180 sines
        core = engine({ srcA: 2, morph: 0, partials: 180, unison: 1, vibrato: 0, gain: 1, attack: 0, spread: 0, drawn: 0.005, space: 0 });
        core.cmd(flat(1)); core.cmd({ op: "on", note: 45, vel: 1 });
        [L] = render(core, 1);
        const ref = new Float64Array(b - a);
        let worst = 0;
        for (let h = 1; h <= 180; h++) {
            const [ah, p] = sine(L, a, b, 110 * h);
            worst = Math.max(worst, Math.abs(ah - 0.005));
            for (let i = a; i < b; i++) ref[i - a] += ah * Math.cos(2 * Math.PI * 110 * h * i / SR + p);
        }
        err = 0; pw = 0;
        for (let i = a; i < b; i++) { const d = L[i] - ref[i - a]; err += d * d; pw += L[i] * L[i]; }
        say("null test", worst < 1e-5 && dB(Math.sqrt(err / pw)) < -55, "180 harmonics of 110 Hz at 0.005 each, less 180 sines: the rest is " + dB(Math.sqrt(err / pw)).toFixed(1) + " dB under the sound (worst level error " + worst.toExponential(1) + ")");
        await sleep(30);

        /*
         * The attack: a key that goes down at a sample (1061, in the middle of a frame) against the same sines cut
         * at that sample, over the first 2048 samples. With the attack as plain sines, and with the frames alone.
         */
        {
            const KEY = 1061, SPAN = 2048, lines = [];
            const run = (harmonics, level, note, attack, transient) => {
                const c = engine({ srcA: 2, morph: 0, partials: harmonics, unison: 1, vibrato: 0, gain: 1, attack, spread: 0, drawn: level, space: 0 }, transient ? {} : { transient: 0 });
                c.cmd(flat(1)); c.cmd({ op: "on", note, vel: 1, after: KEY });
                const [x] = render(c, 1), f0 = 440 * Math.pow(2, (note - 69) / 12), ideal = new Float32Array(SPAN), att = attack * SR;
                for (let h = 1; h <= harmonics; h++) {
                    const [lv, p] = sine(x, a, b, f0 * h);
                    for (let i = KEY; i < SPAN; i++) ideal[i] += lv * Math.cos(2 * Math.PI * f0 * h * i / SR + p) * (att > 0 ? Math.min(1, (i - KEY) / att) : 1);
                }
                let e = 0, p = 0, before = 0, half = -1, top = 0;
                for (let i = 0; i < SPAN; i++) { const d = x[i] - ideal[i]; e += d * d; p += ideal[i] * ideal[i]; if (i < KEY && Math.abs(x[i]) > before) before = Math.abs(x[i]); if (Math.abs(ideal[i]) > top) top = Math.abs(ideal[i]); }
                // When the sound first reaches half of what the ideal one peaks at
                for (let i = 0; i < SPAN && half < 0; i++) if (Math.abs(x[i]) >= top * 0.5) half = i;
                let ihalf = -1;
                for (let i = 0; i < SPAN && ihalf < 0; i++) if (Math.abs(ideal[i]) >= top * 0.5) ihalf = i;
                return { rest: dB(Math.sqrt(e / p)), before: dB(before / top), late: (half - ihalf) / SR * 1000 };
            };
            const one = run(1, 0.5, 69, 0, true), one0 = run(1, 0.5, 69, 0, false), many = run(180, 0.005, 45, 0, true), many0 = run(180, 0.005, 45, 0, false), soft = run(180, 0.005, 45, 0.02, true), soft0 = run(180, 0.005, 45, 0.02, false);
            say("attack", one.rest < -50 && many.rest < -40 && soft.rest < -35 && one.before < -60 && many.before < -60 && Math.abs(many.late) < 0.05 && one0.rest > -20,
                "a key at sample 1061 against the same sines cut there, over 43 ms. One partial: " + one.rest.toFixed(1) + " dB away, " + one.before.toFixed(0) + " dB before the key (the frames alone: " + one0.rest.toFixed(1) + " dB away, " +
                one0.before.toFixed(0) + " dB before it). 180 harmonics: " + many.rest.toFixed(1) + " dB away, half the peak " + many.late.toFixed(2) + " ms late (alone: " + many0.rest.toFixed(1) + " dB, " + many0.late.toFixed(2) +
                " ms late). With an attack of 20 ms: " + soft.rest.toFixed(1) + " dB away (alone: " + soft0.rest.toFixed(1) + " dB)");
        }
        await sleep(30);

        // The resynthesis of each sound: the same spectrum, and for what is made of partials the wave itself
        for (const name of A.names) {
            const pcm = A.sound(name, SR), t0 = performance.now(), an = A.analyze(pcm, SR, { hop: 256 }), ms = performance.now() - t0, dur = pcm.length / SR;
            const make = (o) => {
                // (the engine plays a sound 12 dB above what it was: a volume of 0.25 gives it back as it was)
                const c = engine(Object.assign({ srcA: 3, morph: 0, partials: 1023, unison: 1, vibrato: 0, gain: 0.25, attack: 0, spread: 0, speed: 1, space: 0 }, o));
                c.cmd(an); c.cmd({ op: "on", note: 60, vel: 1 });
                return c;
            };
            let [y] = render(make({}), dur);
            // (a frame of the analysis is heard half a frame of the engine after its middle)
            const lag = 1024 - 128, from = 20000, to = Math.min(pcm.length - 2048, 120000);
            let e = 0, p = 0;
            for (let i = from; i < to; i++) { const d = pcm[i + lag] - y[i]; e += d * d; p += pcm[i + lag] * pcm[i + lag]; }
            const b0 = bands(pcm, 0, pcm.length - 2048), d1 = distance(b0, bands(y, 0, y.length - 2048)), wave = dB(Math.sqrt(e / p));
            [y] = render(make({ speed: 0.5 }), dur * 2);
            const d2 = distance(b0, bands(y, 0, y.length - 2048));
            const core = make({ position: 0.3, freeze: 1 });
            [y] = render(core, 2.5);
            const lv = [];
            for (let t = 0.5; t < 2.4; t += 0.5) lv.push(dB(rms(y, Math.round((t - 0.25) * SR), Math.round((t + 0.25) * SR))));
            const still = Math.max(...lv) - Math.min(...lv);
            const tonal = name != "drums";
            say("resynthesis of " + name, d1 < (tonal ? 2 : 2.5) && d2 < (tonal ? 2.5 : 3) && still < 0.5 && (!tonal || wave < -18),
                dur.toFixed(1) + " s analysed in " + ms.toFixed(0) + " ms (" + an.frames + " frames of " + an.bins + " partials). At its speed: spectrum " + d1.toFixed(2) + " dB away, wave " + wave.toFixed(1) +
                " dB away" + (tonal ? "" : " (noise and attacks: the spectrum is kept, not the wave)") + ". At half speed: spectrum " + d2.toFixed(2) + " dB away. Frozen: the level moves by " + still.toFixed(2) + " dB in 2 s");
            await sleep(30);
        }

        // The clock of the engine, and a key that is due a quarter of a second later
        {
            core = engine({ srcA: 0, morph: 0, partials: 16, unison: 1, vibrato: 0, attack: 0, space: 0, gain: 0.25 });
            render(core, 0.5);
            const t = core.now();
            core.cmd({ op: "on", note: 69, vel: 1, at: t + 0.25 });
            const [x] = render(core, 0.5), top = peakOf(x);
            // Half its level is reached half a frame after it starts
            let first = 0;
            while (first < x.length && Math.abs(x[first]) < top * 0.5) first++;
            const ms = first / SR * 1000;
            // (the clock is the one of the frames: up to one of them ahead of what was asked for)
            const frame = core.hop / SR;
            say("clock", top > 0.01 && t >= 0.5 && t < 0.5 + frame && core.now() >= 1 && core.now() < 1 + frame && Math.abs(ms - 250) < 4,
                "after half a second of blocks the engine is at " + t.toFixed(4) + " s; a key due 250 ms later sounds " + ms.toFixed(1) + " ms later (a frame is every " + (frame * 1000).toFixed(1) + " ms)");
        }
        // A WAV file: 16 bits, two channels, 44.1 kHz, written here and read back
        {
            const n = 44100, buf = new ArrayBuffer(44 + n * 4), d = new DataView(buf);
            [[0, 0x46464952], [4, 36 + n * 4], [8, 0x45564157], [12, 0x20746d66], [16, 16], [24, 44100], [28, 44100 * 4], [36, 0x61746164], [40, n * 4]].forEach(([o, v]) => d.setUint32(o, v, true));
            d.setUint16(20, 1, true); d.setUint16(22, 2, true); d.setUint16(32, 4, true); d.setUint16(34, 16, true);
            for (let i = 0; i < n; i++) { const s = Math.round(16000 * Math.sin(2 * Math.PI * 1000 * i / 44100)); d.setInt16(44 + i * 4, s, true); d.setInt16(46 + i * 4, s, true); }
            const w = A.wav(buf), an = w ? A.analyze(w.pcm, w.rate, { hop: 256 }) : null;
            // Its loudest bin in the middle: 1 kHz at 16000 / 32768
            let best = 0, at = 0;
            if (an) for (let k = 0; k < an.bins; k++) if (an.amp[40 * an.bins + k] > best) { best = an.amp[40 * an.bins + k]; at = k; }
            const f = an ? an.ratio[40 * an.bins + at] * an.root : 0;
            say("WAV file", w && w.rate == 44100 && w.pcm.length == n && Math.abs(f - 1000) < 0.05 && Math.abs(peakOf(w.pcm) - 16000 / 32768) < 1e-4,
                "a second of 1 kHz, 16 bits, stereo, 44.1 kHz: read as " + (w ? w.pcm.length + " samples at " + w.rate + " Hz, peak " + peakOf(w.pcm).toFixed(4) : "nothing") + ", its loudest partial analysed at " + f.toFixed(3) + " Hz");
        }
        // The morph: the partials of a voice are harmonics, the ones of a bell its modes, and between the two they are between the two
        {
            const got = {}, bell = [0.5, 1, 1.183, 1.506, 2, 2.514];
            let texts = [];
            for (const m of [0, 0.5, 1]) {
                core = engine({ srcA: 0, srcB: 1, morph: m, partials: 64, unison: 1, vibrato: 0, attack: 0, space: 0 });
                core.onReport((r) => { got[m] = Array.from(r.parts.subarray(0, 12)); }, 4);
                core.cmd({ op: "on", note: 57, vel: 1 });
                render(core, 0.3);
            }
            let ok = true;
            for (let k = 0; k < 6; k++) {
                const r0 = got[0][k * 2] / 220, r1 = got[1][k * 2] / 220, rh = got[0.5][k * 2] / 220;
                if (Math.abs(r0 - (k + 1)) > 0.002 || Math.abs(r1 - bell[k]) > 0.002 || Math.abs(rh - Math.sqrt((k + 1) * bell[k])) > 0.003) ok = false;
                texts.push((k + 1) + " > " + rh.toFixed(3) + " > " + r1.toFixed(3));
            }
            say("morph", ok, "the ratios of the first partials to the note, voice > half way > bell: " + texts.join(", "));
        }
        // The formants of a voice follow the formant shift, not the key
        {
            const centre = (formant, note) => {
                core = engine({ srcA: 0, morph: 0, partials: 256, unison: 1, vibrato: 0, attack: 0, space: 0, vowel: 0, formant, gain: 1 });
                core.cmd({ op: "on", note, vel: 1 });
                const [x] = render(core, 0.6), s = spectrum(x, 14000);
                // The loudest harmonic between 300 Hz and 3 kHz: the first formant of A (650 Hz)
                let best = 0, at = 0;
                for (let k = Math.round(300 * 8192 / SR); k < 3000 * 8192 / SR; k++) if (s[k] > best) { best = s[k]; at = k; }
                return at * SR / 8192;
            };
            const f0 = centre(0, 45), f1 = centre(0, 57), f2 = centre(12, 45), f3 = centre(-12, 45);
            say("formants", Math.abs(f0 - 650) < 60 && Math.abs(f1 - 650) < 120 && Math.abs(f2 - 1300) < 120 && Math.abs(f3 - 325) < 60,
                "the loudest harmonic of an A: " + f0.toFixed(0) + " Hz on A2, " + f1.toFixed(0) + " Hz an octave higher; with the formants an octave up " + f2.toFixed(0) + " Hz, an octave down " + f3.toFixed(0) + " Hz");
        }
        // ... and the ones of a sound too: the keys move its pitch, the formant shift its formants
        {
            const an = App.sound(0), loudest = (note, formant) => {
                core = engine({ srcA: 3, morph: 0, partials: 1023, unison: 1, vibrato: 0, attack: 0, space: 0, position: 0.1, freeze: 1, formant, gain: 0.25 });
                core.cmd(an); core.cmd({ op: "on", note, vel: 1 });
                const [x] = render(core, 0.7), bnd = bands(x, 8000, 33000);
                // The loudest band between 350 Hz and 3 kHz, and the pitch: the lowest partial within 26 dB of the loudest
                let best = 13;
                for (let i = 13; i < 28; i++) if (bnd[i] > bnd[best]) best = i;
                const s = spectrum(x, 14000);
                let top = 0, at = 0;
                for (let k = 8; k < 700; k++) if (s[k] > top) top = s[k];
                for (let k = 8; k < 700 && !at; k++) if (s[k] > top * 0.05 && s[k] > s[k - 1] && s[k] >= s[k + 1]) at = k;
                return [50 * Math.pow(400, (best + 0.5) / 40), at * SR / 8192];
            };
            const [f0, p0] = loudest(60, 0), [f1, p1] = loudest(48, 0), [f2, p2] = loudest(48, 12);
            say("formants of a sound", Math.abs(Math.log2(f1 / f0)) < 0.45 && Math.log2(f2 / f1) > 0.6 && Math.log2(f2 / f1) < 1.4 && Math.abs(p0 / p1 - 2) < 0.1 && Math.abs(p2 / p1 - 1) < 0.05,
                "the phrase frozen on its first vowel: its loudest band is around " + f0.toFixed(0) + " Hz on the key it was sung at, " + f1.toFixed(0) + " Hz an octave lower (its first partial goes from " + p0.toFixed(0) + " to " + p1.toFixed(0) +
                " Hz), and " + f2.toFixed(0) + " Hz there with the formants an octave up (the first partial stays at " + p2.toFixed(0) + " Hz)");
        }
        // The blur: the harmonics of a frozen voice melt (the valleys between them fill up)
        {
            const contrast = (blur) => {
                core = engine({ srcA: 0, morph: 0, partials: 256, unison: 1, vibrato: 0, attack: 0, space: 0, blur, gain: 1 });
                core.onReport((r) => { contrast.parts = Array.from(r.parts.subarray(0, 80)); }, 4);
                core.cmd({ op: "on", note: 45, vel: 1 });
                render(core, 0.5);
                // The level of 40 partials: how far each is from the mean of its two neighbours
                let s = 0;
                for (let k = 1; k < 39; k++) s += Math.abs(dB(contrast.parts[k * 2 + 1]) - 0.5 * (dB(contrast.parts[k * 2 - 1]) + dB(contrast.parts[k * 2 + 3])));
                return s / 38;
            };
            const c0 = contrast(0), c1 = contrast(12);
            say("blur", c1 < c0 * 0.35, "a partial is " + c0.toFixed(2) + " dB from the mean of its neighbours, " + c1.toFixed(2) + " dB with a blur of 12");
        }
        await sleep(30);
        // The limiter and the room
        {
            core = engine({ srcA: 1, morph: 0, gain: 0.6 });
            [36, 43, 48, 52, 55, 60, 64, 67].forEach((n) => core.cmd({ op: "on", note: n, vel: 1 }));
            const [l, r] = render(core, 2), pk = peakOf(l, r);
            core = engine({ srcA: 0, morph: 0 });
            [45, 52, 57, 60].forEach((n) => core.cmd({ op: "on", note: n, vel: 0.8 }));
            const [l2, r2] = render(core, 2), pk2 = peakOf(l2, r2);
            say("limiter", dB(pk) <= -2.99 && nans(l) == 0 && dB(pk2) < -6, "8 bells at full velocity and full volume: peak " + dB(pk).toFixed(2) + " dBFS (limit -3). A chord of 4 keys as the panel starts: peak " +
                dB(pk2).toFixed(1) + " dBFS, " + dB(rms(l2, SR, 2 * SR)).toFixed(1) + " dB RMS");
            const times = [];
            for (const size of [1, 2.8, 6]) {
                core = engine({ srcA: 2, partials: 64, unison: 1, vibrato: 0, attack: 0, release: 0.01, space: 1, size, gain: 0.3 });
                core.cmd(flat(1)); core.cmd({ op: "on", note: 60, vel: 1 }); core.cmd({ op: "off", note: 60, at: 0.1 });
                const [x] = render(core, size * 1.4 + 0.5), from = dB(rms(x, 0.2 * SR, 0.25 * SR));
                let t60 = -1;
                for (let t = 0.2; t < size * 1.4 + 0.4; t += 0.05) if (dB(rms(x, t * SR | 0, (t + 0.05) * SR | 0)) < from - 60) { t60 = t - 0.2; break; }
                times.push(t60);
            }
            say("room", times.every((t, i) => t > [1, 2.8, 6][i] * 0.7 && t < [1, 2.8, 6][i] * 1.25), "60 dB lost in " + times.map((t) => t.toFixed(2)).join(", ") + " s for a size of 1, 2.8 and 6 s");
        }
        await sleep(30);
        // The whole performance, as the audio thread would play it
        {
            const ev = SpectralPerformance.events(), parts = {}, want = [3.5, 9.0, 12.0, 22.0, 34.0];
            core = engine({});
            let i = 0, t0 = performance.now(), now = 0, maxPartials = 0, maxVoices = 0, reduction = 1;
            core.onReport((r) => {
                maxPartials = Math.max(maxPartials, r.partials); maxVoices = Math.max(maxVoices, r.voices); reduction = Math.min(reduction, r.reduction);
                for (const w of want) if (!parts[w] && now >= w && r.count) parts[w] = { f: Array.from(r.parts.subarray(0, 16)), note: r.note, pos: r.pos };
            }, 4);
            const total = quick ? 14 : SpectralPerformance.length + 2;
            const [l, r] = render(core, total, (t) => {
                now = t;
                for (; i < ev.length && ev[i][0] <= t + 0.2; i++) {
                    const c = ev[i][1];
                    core.cmd(c.sound ? App.sound(A.names.indexOf(c.sound)) : Object.assign({ at: ev[i][0] }, c));
                }
            });
            const ms = performance.now() - t0, lv = [];
            for (let t = 0; t + 2 <= total; t += 2) lv.push(dB(rms(l, t * SR, (t + 2) * SR)).toFixed(0));
            // Sung (3.5 s): harmonics. A bell (9 s): its modes, which don't vibrate
            const note = (p) => 440 * Math.pow(2, (p.note - 69) / 12);
            const sung = parts[3.5] ? [0, 2, 4].map((k) => parts[3.5].f[k * 2] / note(parts[3.5])) : [], bell = parts[9.0] ? [0, 2, 4].map((k) => parts[9.0].f[k * 2] / note(parts[9.0])) : [];
            const okSung = sung.length == 3 && Math.abs(sung[0] - 1) < 0.02 && Math.abs(sung[1] - 2) < 0.04 && Math.abs(sung[2] - 3) < 0.06;
            const okBell = bell.length == 3 && Math.abs(bell[0] - 0.5) < 0.004 && Math.abs(bell[1] - 1) < 0.008 && Math.abs(bell[2] - 1.183) < 0.01;
            say("performance", nans(l) + nans(r) == 0 && dB(peakOf(l, r)) <= -2.99 && dB(reduction) > -1.5 && okSung && okBell && (quick || (parts[34.0] && parts[34.0].pos >= 0)),
                total + " s rendered in " + (ms / 1000).toFixed(2) + " s (" + (total * 1000 / ms).toFixed(0) + " times faster than it plays), up to " + maxVoices + " voices and " + maxPartials + " partials at once. Peak " +
                dB(peakOf(l, r)).toFixed(1) + " dBFS (the limiter took " + (-dB(reduction)).toFixed(1) + " dB at most), RMS of each 2 s " + lv.join(" ") + " dB. Partials 1 to 3 of the last key, sung at 3.5 s: " + sung.map((x) => x.toFixed(3)).join(" ") + " times the note; as a bell at 9 s: " +
                bell.map((x) => x.toFixed(3)).join(" ") + (parts[34.0] ? "; at 34 s it reads the phrase at " + (parts[34.0].pos * 100).toFixed(0) + " % of it, frozen" : ""));
        }
        await sleep(30);
        // What a block costs here (the main thread has a clock of microseconds, the audio thread has not)
        {
            const texts = [];
            let worstShare = 0;
            for (const [voices, partials, src, label] of [[1, 512, 0, "1 sung voice of 512"], [8, 512, 0, "8 sung voices of 512"], [1, 2048, 2, "1 voice of 2048, all of them loud enough to be computed"], [8, 2048, 2, "8 of them"]]) {
                core = engine({ srcA: src, morph: 0, partials, unison: src ? 8 : 2, gain: 0.02, drawn: 0.1 });
                core.cmd(flat(1));
                for (let v = 0; v < voices; v++) core.cmd({ op: "on", note: 28 + v, vel: 1 });
                const l = new Float32Array(128), r = new Float32Array(128);
                for (let i = 0; i < 120; i++) core.process(l, r, 128);
                const t0 = performance.now();
                for (let i = 0; i < 600; i++) core.process(l, r, 128);
                const us = (performance.now() - t0) / 600 * 1000, sounding = core.stats.partials;
                // The keys again, all at once: the blocks they go down in (the partials are shaped, their attack is plain sines)
                // The longest of the six blocks that follow, the median of 7 tries (the main thread has other things to do)
                const tries = [];
                for (let n = 0; n < 7; n++) {
                    let longest = 0;
                    for (let i = 0; i < 6; i++) {
                        const t = performance.now();
                        if (i == 0) for (let v = 0; v < voices; v++) core.cmd({ op: "on", note: 28 + v, vel: 1 });
                        core.process(l, r, 128);
                        longest = Math.max(longest, (performance.now() - t) * 1000);
                    }
                    tries.push(longest);
                    for (let i = 0; i < 40; i++) core.process(l, r, 128);
                }
                const key = tries.sort((a, b) => a - b)[3];
                worstShare = Math.max(worstShare, us / 2667, key / 2667);
                texts.push(label + ": " + us.toFixed(0) + " us (" + (us / 26.67).toFixed(1) + " %), " + sounding + " sounding; the longest block when its keys go down again together: " + key.toFixed(0) + " us");
            }
            say("cost of a block", worstShare < 0.9, "128 frames at 48 kHz are 2667 us. " + texts.join(". "));
        }
    }

    // The first half of the analysis (the transforms) on the GPU, against the JS one: what it gives, what it takes
    async function gpuTest() {
        const run = (seconds, whole) => {
            const one = A.sound("phrase", SR), pcm = new Float32Array(Math.round(seconds * SR));
            for (let i = 0; i < pcm.length; i++) pcm[i] = one[i % one.length];
            let t = performance.now();
            const js = A.stft(pcm, SR, 2048, 256), tj = performance.now() - t;
            t = performance.now();
            const gp = SpectralGPU.stft(view.gl, pcm, SR, 2048, 256), tg = performance.now() - t, ms = SpectralGPU.ms;
            if (!gp) return null;
            let tf = 0;
            if (whole) { t = performance.now(); A.finish(js, A.ROOT); tf = performance.now() - t; }
            // How far the two are: the levels (of the full scale), and where there is something, phases and frequencies
            let dAmp = 0, dPh = 0, dFq = 0;
            for (let i = 0; i < js.amp.length; i++) {
                const d = Math.abs(js.amp[i] - gp.amp[i]);
                if (d > dAmp) dAmp = d;
                if (js.amp[i] > 1e-4) {
                    let p = Math.abs(js.ph[i] - gp.ph[i]);
                    if (p > 0.5) p = 1 - p;
                    if (p > dPh) dPh = p;
                    const f = Math.abs(js.fq[i] - gp.fq[i]);
                    if (f > dFq) dFq = f;
                }
            }
            return { frames: js.frames, tj, tg, tf, ms, dAmp, dPh, dFq };
        };
        const first = run(4.5, true);
        if (!first) { say("analysis on the GPU", true, "not tried: no float render targets"); return; }
        await sleep(30);
        const again = run(4.5, true);
        await sleep(30);
        const long = quick ? again : run(30, false);
        const part = (r) => r.tg.toFixed(0) + " ms on the GPU (" + r.ms.setup.toFixed(0) + " to upload it, " + (r.ms.passes - r.ms.read).toFixed(0) + " to send the 13 passes, " + r.ms.read.toFixed(0) + " waiting for the pixels, " +
            r.ms.split.toFixed(0) + " to split them)";
        say("analysis on the GPU", again.dAmp < 1e-5 && again.dPh < 2e-3 && again.dFq < 0.5 && long.dAmp < 1e-5,
            "the " + again.frames + " transforms of 4.5 s: " + again.tj.toFixed(0) + " ms in JS, " + part(again) + ", " + first.tg.toFixed(0) + " ms the first time (" + first.ms.compile.toFixed(0) + " to compile). The rest of the analysis, in JS either way: " +
            again.tf.toFixed(0) + " ms. " + (quick ? "" : "The " + long.frames + " of 30 s: " + long.tj.toFixed(0) + " ms in JS, " + part(long) + ". ") + "The two differ by " + again.dAmp.toExponential(1) + " of the full scale at most, " +
            (again.dPh * 360).toFixed(3) + " degrees and " + again.dFq.toFixed(3) + " Hz where there is something");
    }

    /* ------------------------------------------------------------------------------------------- On screen */
    const mouse = (...a) => window.simulateMouse(...a);
    const center = (el) => { const d = el.getDimensions(); return [d.aleft + d.width / 2, d.atop + d.height / 2, d]; };
    // A key of the keyboard, where it's pressed at 3/4 of its length
    function keyAt(note) {
        const d = ui.keys.getDimensions(), k = ui.keys.keyLayout.keys.find((k) => k.note == note);
        return [d.aleft + k.x + k.w / 2, d.atop + k.h * 0.75];
    }
    async function dragTo(x0, y0, x1, y1, steps) {
        mouse("down", x0, y0, 1);
        await sleep(40);
        for (let i = 1; i <= steps; i++) { mouse("move", x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await sleep(16); }
        await sleep(40);
        mouse("up", x1, y1, 1);
        await sleep(60);
    }
    // The pixel of the window where the head of a partial is
    function headOf(k) {
        const d = App.stage.getDimensions(), s = view.project(V.xOf(view.parts[k * 2]), V.yOfAmp(view.parts[k * 2 + 1]), V.ZP);
        return [d.aleft + s[0], d.atop + s[1]];
    }

    async function liveTests() {
        const fpsSeen = [];
        App.on("second", (e) => fpsSeen.push(e.fps));
        SpectralPerformance.stop();
        Spectral.allOff();
        App.preset(0);
        Spectral.param("space", 0, 0);
        // The audio thread answers
        const n0 = Spectral.reports;
        Spectral.noteOn(57, 0.8);
        await sleep(1000);
        const perSecond = Spectral.reports - n0, lat = Spectral.latency();
        say("audio thread", Spectral.live ? perSecond > 85 && perSecond < 103 && !Spectral.error : perSecond > 60,
            (Spectral.live ? "a custom source node, " + Spectral.block + " frames at " + Spectral.sampleRate + " Hz" : "no device: the engine runs on the main thread") + ". " + perSecond + " reports in a second (93.75 expected), clock of the thread: " +
            (Spectral.perf ? "performance.now()" : "Date.now(), in milliseconds") + ". Latency: " + lat.output.toFixed(1) + " ms for the output of nidium and the system (dsp.latency" +
            (Spectral.output ? "; the output: " + Spectral.output.mode + ", period " + Spectral.output.period + ", measured " + (Spectral.output.measuredLatency * 1000).toFixed(1) + " ms" : "") + "), none for the engine; a key of the screen also waits for the next block (" +
            lat.block.toFixed(1) + " ms at most)");
        Spectral.noteOff(57);
        await until(() => Spectral.report.voices == 0, 6000);

        // A sound given to the audio thread while it plays: 25 MB in one message
        {
            Spectral.noteOn(57, 0.8);
            await sleep(300);
            const u0 = Spectral.dsp ? Spectral.dsp.underruns : 0, t0 = performance.now(), an = App.sound(2), ms = performance.now() - t0;
            await until(() => Spectral.sound.ready, 3000);
            const sent = Spectral.sound.sent;
            await sleep(300);
            const under = Spectral.dsp ? Spectral.dsp.underruns - u0 : 0, bytes = an.frames * an.bins * 26;
            say("sound to the audio thread", under == 0 && Spectral.sound.name == "drums" && Spectral.sound.ready && Spectral.report.voices == 1, "the drums, analysed in " + an.ms.toFixed(0) + " ms (" + ms.toFixed(0) +
                " ms with their synthesis), " + (bytes / 1e6).toFixed(0) + " MB given to the audio thread in pieces of 400 kB while a key sounds: there in " + sent.toFixed(0) + " ms, " + under + " underruns");
            App.sound(0);
            await until(() => Spectral.sound.ready, 3000);
            Spectral.noteOff(57);
            await until(() => Spectral.report.voices == 0, 6000);
        }

        // The keyboard, with the mouse
        let [x, y] = keyAt(60);
        mouse("down", x, y, 1);
        await until(() => Spectral.report && Spectral.report.voices >= 1 && Spectral.report.note == 60 && Spectral.report.peakL > 0.01, 1500);
        const r1 = Spectral.report, f1 = r1.parts[0], peak = Math.max(r1.peakL, r1.peakR);
        mouse("up", x, y, 1);
        const gone = await until(() => Spectral.report.voices == 0, 6000);
        say("keyboard", r1.voices == 1 && Math.abs(f1 - 261.63) < 4 && peak > 0.01 && gone, "a click on C4: " + r1.voices + " voice, first partial at " + f1.toFixed(1) + " Hz, " + r1.partials + " partials, peak " + dB(peak).toFixed(1) +
            " dBFS; released: silent " + (gone ? "again" : "NOT again"));

        // A MIDI input (one without a device, which is given the bytes a keyboard would send): the audio thread plays it
        if (Spectral.midi && Spectral.midi.inject) {
            const t0 = performance.now();
            Spectral.midi.inject([0x90, 62, 100]);
            const on = await until(() => Spectral.report.voices == 1 && Spectral.report.note == 62 && Spectral.report.peakL > 0.005, 1500), ms = performance.now() - t0;
            const f = Spectral.report.parts[0], lit = Spectral.held.has(62);
            Spectral.midi.inject([0xb0, 1, 64]);
            await sleep(150);
            const wheel = Spectral.values.morph;
            Spectral.midi.inject([0xb0, 1, 0]);
            Spectral.midi.inject([0x80, 62, 0]);
            const off = await until(() => Spectral.report.voices == 0, 6000);
            say("MIDI", on && off && lit && Math.abs(f - 293.66) < 4 && Math.abs(wheel - 64 / 127) < 0.01, "a D4 given to a virtual input: a voice at " + f.toFixed(1) + " Hz, reported " + ms.toFixed(0) +
                " ms later (a report every 11 ms), its key lit; the modulation wheel at half: morph " + wheel.toFixed(2) + "; released: silent " + (off ? "again" : "NOT again"));
        } else say("MIDI", true, "not tried: this nidium has no MIDI input");

        // A knob: the morph, pulled up by 110 pixels (half its travel)
        [x, y] = center(ui.morph);
        const m0 = Spectral.values.morph;
        await dragTo(x, y - 8, x, y - 118, 12);
        const m1 = Spectral.values.morph;
        say("knob", Math.abs(m1 - m0 - 0.5) < 0.03 && Math.abs(ui.morph.value - m1) < 1e-6, "the morph knob pulled up by 110 pixels: " + m0.toFixed(2) + " to " + m1.toFixed(2));
        Spectral.param("morph", 0, 0);
        await sleep(100);

        // A partial grabbed in the view: the third harmonic of a held A2, pulled down
        Spectral.param("unison", 1, 0); Spectral.param("vibrato", 0, 0);
        Spectral.noteOn(45, 0.8);
        await until(() => view.count > 8 && view.parts[5] > 1e-4, 1500);
        await sleep(600);
        const before = view.parts[5], fBefore = view.parts[4];
        [x, y] = headOf(2);
        mouse("move", x, y);
        await sleep(120);
        const hovered = view.hover;
        await dragTo(x, y, x, y + 60, 10);
        await sleep(500);
        const after = view.parts[5], asked = App.editGain[2];
        say("partial, its level", hovered == 2 && asked < -3 && Math.abs(dB(after / before) - asked) < 0.6 && view.edited[2] == 1,
            "partial 3 (" + fBefore.toFixed(1) + " Hz) is under the mouse (" + (hovered == 2 ? "lit" : "NOT lit: " + hovered) + "), pulled down by 60 pixels: an edit of " + asked.toFixed(1) + " dB, and the audio thread reports it " +
            dB(after / before).toFixed(1) + " dB lower");
        // ... and sideways: its pitch
        [x, y] = headOf(2);
        await dragTo(x, y, x + 30, y, 10);
        await sleep(500);
        const cents = 1200 * Math.log2(view.parts[4] / fBefore), tune = App.editTune[2];
        say("partial, its pitch", tune > 20 && Math.abs(cents - tune) < 3, "pulled 30 pixels to the right: an edit of " + tune.toFixed(0) + " cents, reported at " + view.parts[4].toFixed(1) + " Hz (" + cents.toFixed(0) + " cents)");
        // A double click undoes it
        [x, y] = headOf(2);
        mouse("dblclick", x, y, 1);
        await sleep(500);
        say("partial, undone", view.edited[2] == 0 && Math.abs(dB(view.parts[5] / before)) < 0.3 && Math.abs(view.parts[4] - fBefore) < 0.3, "a double click: " + view.parts[4].toFixed(1) + " Hz, " + dB(view.parts[5] / before).toFixed(2) + " dB from what it was");

        // A spectrum drawn on the plane: a line at -30 dB from 200 Hz to 5 kHz
        mouse("click", ...center(ui.draw).slice(0, 2), 1);
        await sleep(250);
        const d = App.stage.getDimensions(), p0 = view.project(V.xOf(200), V.yOfDb(-30), V.ZP), p1 = view.project(V.xOf(5000), V.yOfDb(-30), V.ZP);
        await dragTo(d.aleft + p0[0], d.atop + p0[1], d.aleft + p1[0], d.atop + p1[1], 24);
        await sleep(700);
        // Its harmonics between the two are at -30 dB (less the 2 dB of the velocity), the ones before are not
        const drawn = [];
        for (let k = 0; k < view.count; k++) { const f = view.parts[k * 2]; if (f > 260 && f < 4000) drawn.push(dB(view.parts[k * 2 + 1])); }
        const mean = drawn.reduce((s, v) => s + v, 0) / drawn.length, spreadDb = Math.max(...drawn) - Math.min(...drawn);
        say("drawing", ui.draw.checked && Math.round(Spectral.values.srcA) == 2 && drawn.length > 10 && spreadDb < 1.5 && Math.abs(mean + 32.9) < 1.5,
            "a line drawn at -30 dB from 200 Hz to 5 kHz: source A is the drawing, and the " + drawn.length + " harmonics of A2 in between are reported at " + mean.toFixed(1) + " dB (" + spreadDb.toFixed(2) +
            " dB apart; the velocity of the key takes 2.9 dB)");
        mouse("click", ...center(ui.draw).slice(0, 2), 1);
        await sleep(150);

        // The camera: a drag on the scene turns it, the wheel zooms
        const yaw0 = view.goal.yaw, pitch0 = view.goal.pitch, dist0 = view.goal.dist, cx = d.aleft + d.width * 0.5, cy = d.atop + 30;
        await dragTo(cx, cy, cx - 100, cy + 40, 10);
        mouse("wheel", cx, cy, 0, -128);
        await sleep(300);
        say("camera", Math.abs(view.goal.yaw - yaw0 - 0.6) < 0.02 && Math.abs(view.goal.pitch - pitch0 - 0.2) < 0.02 && view.goal.dist < dist0 * 0.8,
            "a drag of 100 by 40 pixels: " + (view.goal.yaw - yaw0).toFixed(2) + " and " + (view.goal.pitch - pitch0).toFixed(2) + " rad; two notches of the wheel: from " + dist0.toFixed(2) + " to " + view.goal.dist.toFixed(2));
        Object.assign(view.goal, { yaw: yaw0, pitch: pitch0, dist: dist0 });
        Spectral.allOff();
        await sleep(300);

        // What this display gives, counted while nothing sounds: the two checks below ask the view for nearly every frame
        // of it (they asked for 150 and 155 frames a second, which a display of 120 Hz never shows)
        let shown = 0, counting = true;
        const count = () => { if (counting) { shown++; requestAnimationFrame(count); } };
        const counted = performance.now();
        requestAnimationFrame(count);
        await sleep(700);
        counting = false;
        const displayFps = shown * 1000 / (performance.now() - counted);

        // The load: 8 low keys of the heaviest preset, 16 384 partials on the audio thread while the view draws them
        App.preset(7);
        Spectral.param("gain", 0.05, 0);
        [28, 29, 30, 31, 32, 33, 34, 35].forEach((n) => Spectral.noteOn(n, 1));
        await sleep(1500);
        fpsSeen.length = 0;
        const under0 = Spectral.dsp ? Spectral.dsp.underruns : 0;
        const loads = [];
        const onSecond = () => loads.push(Spectral.cpu);
        App.on("second", onSecond);
        await sleep(quick ? 2300 : 4300);
        const heavy = Spectral.report, load = loads.length ? loads.reduce((s, v) => s + v, 0) / loads.length : 0, under = Spectral.dsp ? Spectral.dsp.underruns - under0 : 0, budget = Spectral.block / Spectral.sampleRate * 1e6;
        const fpsHeavy = fpsSeen.slice();
        say("load", heavy.voices == 8 && heavy.partials > 12000 && load < budget * 0.8 && under == 0 && Math.min(...fpsHeavy) > Math.min(150, displayFps * 0.9),
            heavy.voices + " voices, " + heavy.partials + " partials sounding: the audio thread takes " + load.toFixed(0) + " us of the " + budget.toFixed(0) + " of a block (" + (load / budget * 100).toFixed(0) + " %" +
            (Spectral.perf ? "" : ", a mean: its clock counts milliseconds") + "), " + under + " underruns; the view: " + fpsHeavy.map((f) => f.toFixed(0)).join(", ") + " fps (the display: " + displayFps.toFixed(0) + ")");
        Spectral.allOff();
        Spectral.param("gain", 0.2, 0);
        App.preset(0);
        await sleep(300);

        // The performance, live: the knobs follow what the audio thread is told to do
        fpsSeen.length = 0;
        mouse("click", ...center(ui.perform).slice(0, 2), 1);
        await sleep(quick ? 3000 : 8000);
        const live = Spectral.report, morphShown = ui.morph.value, vowelShown = ui.vowel.value;
        say("performance, live", SpectralPerformance.playing && live.voices >= 5 && vowelShown > 2.5 && (quick || (morphShown > 0.4 && morphShown < 0.95 && Math.abs(Spectral.values.morph - 1) < 1e-9)) && Math.min(...fpsSeen) > Math.min(155, displayFps * 0.93),
            (quick ? 3 : 8) + " s in: " + live.voices + " voices, " + live.partials + " partials, the vowel knob at " + vowelShown.toFixed(2) + ", the morph knob at " + morphShown.toFixed(2) + " on its way to " + Spectral.values.morph +
            "; " + fpsSeen.map((f) => f.toFixed(0)).join(", ") + " fps");
        mouse("click", ...center(ui.perform).slice(0, 2), 1);
        await sleep(200);
        say("performance, stopped", !SpectralPerformance.playing && !ui.perform.checked && Spectral.held.size == 0, "the button again: it stops, no key is left down");

        // The window resized: the view follows
        const size0 = App.size().slice();
        window.setSize(1100, 760);
        await sleep(500);
        const size1 = App.size().slice();
        window.setSize(1400, 900);
        await sleep(500);
        say("resize", size1[0] == 1100 && size1[1] < size0[1] && App.size()[0] == 1400 && App.canvas.width == 1400, "the view is " + size0.join("x") + ", " + size1.join("x") + " in a window of 1100x760, " + App.size().join("x") + " back at 1400x900");

        // At rest: 5 seconds after the last sound the audio thread stops reporting, and the frames stop
        if (!quick) {
            App.preset(0);
            Spectral.param("release", 0.05, 0); Spectral.param("space", 0, 0);
            await sleep(300);
            const t0 = performance.now(), rest = await until(() => !App.running(), 9000), took = (performance.now() - t0) / 1000, n1 = Spectral.reports;
            await sleep(500);
            const silent = Spectral.reports - n1, frames0 = document.getFrameStats ? document.getFrameStats().drawn : 0;
            await sleep(500);
            const drawn = document.getFrameStats ? document.getFrameStats().drawn - frames0 : 0;
            [x, y] = keyAt(64);
            mouse("down", x, y, 1);
            const again = await until(() => App.running() && Spectral.report.voices == 1, 1000);
            mouse("up", x, y, 1);
            say("rest", rest && silent == 0 && again && drawn <= 1, "at rest " + took.toFixed(1) + " s after the last key: " + silent + " reports and " + drawn + " frames drawn in half a second; a key wakes it up: " + again);
        }
    }

    (async () => {
        await sleep(700);
        const t0 = performance.now();
        SpectralPerformance.stop();
        await offlineTests();
        await gpuTest();
        await liveTests();
        console.log("[spectral] selftest done: " + (failed ? failed + " FAILED" : "all ok") + ", " + ((performance.now() - t0) / 1000).toFixed(0) + " s");
    })().catch((e) => { console.log("[spectral] selftest FAILED: " + e + "\n" + e.stack); console.log("[spectral] selftest done: FAILED"); });
});
