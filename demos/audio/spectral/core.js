/*
 * Spectral: the engine. One function, sent as text to a custom source node: it runs on the audio thread and
 * uses nothing outside itself (the selftest also runs it on the main thread, to render without a device).
 *
 * Additive synthesis by inverse FFT (Rodet and Depalle, 1992). A voice is a list of up to 2048 partials
 * (frequency, amplitude, place between the loudspeakers, phase). In a frame of N samples a partial is a sine
 * under a 4-term Blackman-Harris window, and the spectrum of that is 9 bins around its frequency: instead of
 * N samples per partial, 9 complex numbers are added to one spectrum shared by every voice, which one inverse
 * FFT turns into the frame. The frames overlap by three quarters: the windows then add up to a constant, and a
 * partial whose frequency or level changes is cross-faded from one frame to the next, its phase carried on.
 * Left and right are the real and the imaginary part of the same transform.
 *
 * What a partial is at a time comes from two sources, A and B, and the morph between them (the frequency on a
 * log scale, the level between a mix and dB), per partial index:
 *   0 voice   harmonics under the formants of a vowel
 *   1 bell    the modes of a bell, each one a pair that beats, each with its own decay
 *   2 drawn   harmonics under a curve drawn by the user (a level for each frequency)
 *   3 sound   the frames of an analysed sound (analysis.js): a partial per bin, read at any speed
 *
 *   const core = SpectralCore(sampleRate, { hop: 128, voices: 8, partials: 2048 });
 *   core.cmd({ op: "on", note: 57, vel: 0.8 });       // see cmd()
 *   core.process(left, right, n);                     // Float32Array, n samples
 */
function SpectralCore(sampleRate, options) {
    "use strict";
    options = options || {};
    const SR = sampleRate, H = options.hop || 128, N = H * 4, M = N - 1, BIN = SR / N;
    const VOICES = options.voices || 8, MAXP = options.partials || 2048;
    const LN2 = Math.LN2, TAU = 2 * Math.PI, FLOOR = Math.log(1e-7);
    const FMAX = SR * 0.47, HOPT = H / SR;

    /* ---------------------------------------------------------------------------------- The lobe, the tables */
    // The spectrum of the window (periodic, centered on N / 2), at a fractional bin: real, 4 kernels each way
    const BH = [0.35875, 0.48829, 0.14128, 0.01168];
    function lobeAt(x) {
        const d = (y) => (Math.abs(y) < 1e-9 ? 1 : Math.sin(Math.PI * y) / (N * Math.tan(Math.PI * y / N)));
        let s = BH[0] * d(x);
        for (let i = 1; i < 4; i++) s += 0.5 * BH[i] * (d(x - i) + d(x + i));
        return s;
    }
    const LH = 4, LW = 9, LR = 64;
    const LOBE = new Float32Array((LR + 2) * LW);
    for (let r = 0; r <= LR + 1; r++) for (let j = 0; j < LW; j++) LOBE[r * LW + j] = lobeAt(j - LH - r / LR);
    // What the overlapped windows add up to, and the half of a cosine
    const NORM = 0.5 / (BH[0] * N / H);
    const TRIG = 4096, COS = new Float32Array(TRIG + 1), SIN = new Float32Array(TRIG + 1);
    for (let i = 0; i <= TRIG; i++) { COS[i] = Math.cos(TAU * i / TRIG); SIN[i] = Math.sin(TAU * i / TRIG); }
    const LNH = new Float32Array(MAXP + 2);
    for (let i = 1; i < LNH.length; i++) LNH[i] = Math.log(i);

    // The inverse FFT (not scaled), in place
    const zr = new Float32Array(N), zi = new Float32Array(N);
    const fcos = new Float32Array(N / 2), fsin = new Float32Array(N / 2), rev = new Uint16Array(N);
    const bits = Math.round(Math.log2(N));
    for (let i = 0; i < N / 2; i++) { fcos[i] = Math.cos(TAU * i / N); fsin[i] = Math.sin(TAU * i / N); }
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
    function ifft() {
        for (let i = 0; i < N; i++) {
            const j = rev[i];
            if (j > i) { let t = zr[i]; zr[i] = zr[j]; zr[j] = t; t = zi[i]; zi[i] = zi[j]; zi[j] = t; }
        }
        for (let size = 2; size <= N; size <<= 1) {
            const half = size >> 1, step = N / size;
            for (let i = 0; i < N; i += size) {
                for (let j = 0, t = 0; j < half; j++, t += step) {
                    const c = fcos[t], s = fsin[t], a = i + j, b = a + half;
                    const xr = zr[b] * c - zi[b] * s, xi = zr[b] * s + zi[b] * c;
                    zr[b] = zr[a] - xr; zi[b] = zi[a] - xi; zr[a] += xr; zi[a] += xi;
                }
            }
        }
    }

    /* ---------------------------------------------------------------------------------- Parameters */
    // name: [default, smoothing in seconds (0: at once), changes the shape of the partials]
    const PARAMS = {
        morph: [0, 0.03, 1], srcA: [0, 0, 1], srcB: [1, 0, 1],
        vowel: [0, 0.05, 1], formant: [0, 0.05, 1], tilt: [0, 0.05, 1], drawn: [1, 0.03, 1],
        partials: [512, 0, 1], unison: [2, 0, 1], detune: [7, 0.05, 1], spread: [0.7, 0.05, 1], inharm: [0, 0.05, 1],
        decay: [1, 0.05, 1], blur: [0, 0.05, 1], smear: [0, 0.05, 0],
        speed: [1, 0.05, 0], position: [0, 0, 0], freeze: [0, 0, 0],
        attack: [0.03, 0, 0], release: [0.5, 0, 0], vibrato: [12, 0.1, 0], vibRate: [5.2, 0.1, 0],
        gain: [0.2, 0.03, 0], bend: [0, 0.02, 0], space: [0.25, 0.05, 0], size: [2.8, 0.1, 0]
    };
    const names = Object.keys(PARAMS), PN = names.length, index = {};
    const cur = new Float64Array(PN), target = new Float64Array(PN), step = new Float64Array(PN), left = new Int32Array(PN);
    names.forEach((n, i) => { index[n] = i; cur[i] = target[i] = PARAMS[n][0]; });
    const P = {};
    names.forEach((n, i) => Object.defineProperty(P, n, { get: () => cur[i] }));
    let shapeDirty = true;
    // A parameter goes to a value in a time (seconds; its own smoothing when it's not given)
    function setParam(name, value, time) {
        const i = index[name];
        if (i === undefined || !(value === value)) return;
        const t = time === undefined ? PARAMS[name][1] : time, frames = Math.max(0, Math.round(t / HOPT));
        target[i] = value;
        if (!frames) { cur[i] = value; left[i] = 0; if (PARAMS[name][2]) shapeDirty = true; } else { step[i] = (value - cur[i]) / frames; left[i] = frames; }
        if (name == "position") scrub = true;
    }
    function moveParams() {
        for (let i = 0; i < PN; i++) {
            if (!left[i]) continue;
            cur[i] = --left[i] ? cur[i] + step[i] : target[i];
            if (PARAMS[names[i]][2]) shapeDirty = true;
        }
    }

    /* ---------------------------------------------------------------------------------- The sources */
    // Voice: five formants per vowel (frequency, level in dB, width), a, e, i, o, u of a tenor
    const VOWELS = [
        [650, 0, 90, 1080, -6, 100, 2650, -7, 130, 2900, -8, 140, 3250, -22, 150],
        [400, 0, 80, 1700, -14, 90, 2600, -12, 110, 3200, -14, 130, 3580, -20, 130],
        [290, 0, 60, 1870, -15, 100, 2800, -18, 110, 3250, -20, 130, 3540, -30, 130],
        [400, 0, 60, 800, -10, 90, 2600, -12, 110, 2800, -12, 130, 3000, -26, 130],
        [350, 0, 60, 600, -20, 80, 2700, -17, 110, 2900, -14, 130, 3300, -26, 130]
    ];
    // The level under the formants for each frequency (ln), computed again when the vowel or the shift moves
    const ENV = 2048, ENVHZ = SR / 2 / ENV, vowelEnv = new Float32Array(ENV + 1), form = new Float32Array(15);
    let vowelKey = -1;
    function buildVowel() {
        const key = P.vowel * 1000 + P.formant;
        if (key == vowelKey) return;
        vowelKey = key;
        const v = Math.max(0, Math.min(3.9999, P.vowel)), a = VOWELS[v | 0], b = VOWELS[(v | 0) + 1], u = v - (v | 0), shift = Math.pow(2, P.formant / 12);
        for (let i = 0; i < 15; i++) form[i] = a[i] + (b[i] - a[i]) * u;
        for (let i = 0; i < 5; i++) { form[i * 3] *= shift; form[i * 3 + 1] = Math.pow(10, form[i * 3 + 1] / 20); form[i * 3 + 2] *= 0.5 * shift; }
        for (let n = 0; n <= ENV; n++) {
            const f = n * ENVHZ;
            let s = 0;
            for (let i = 0; i < 15; i += 3) { const d = (f - form[i]) / form[i + 2]; s += form[i + 1] / (1 + d * d); }
            // (the square of a resonance, so the valleys between the formants are deep)
            vowelEnv[n] = Math.log(s + 3e-4);
        }
    }
    // Bell: the first modes are the ones of a church bell (hum, prime, tierce, quint, nominal...), then they go on
    const MODES = MAXP, bellLnR = new Float32Array(MODES), bellLnA = new Float32Array(MODES), bellRate = new Float32Array(MODES), bellSplit = new Float32Array(MODES);
    (function() {
        const r0 = [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166, 5.433, 6.796, 8.215];
        const a0 = [0.55, 1, 0.8, 0.45, 0.9, 0.4, 0.35, 0.5, 0.32, 0.24, 0.18, 0.14];
        let seed = 7, r = 0, a = 0;
        const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
        for (let m = 0; m < MODES; m++) {
            if (m < 12) { r = r0[m]; a = a0[m]; } else { r *= 1 + (0.105 + 0.05 * rnd()) / Math.pow(1 + (m - 12) * 0.05, 0.75); a = 0.14 * Math.pow(0.95, m - 11) * (0.6 + 0.8 * rnd()); }
            bellLnR[m] = Math.log(r);
            bellLnA[m] = Math.log(a);
            // The high modes die first: the hum lasts 3 seconds, a mode 8 times higher a fifth of one
            bellRate[m] = 0.22 + 0.55 * Math.pow(r, 1.15);
            bellSplit[m] = 0.0011 * (0.3 + 1.4 * rnd());
        }
    })();
    // Drawn: a level (ln) for each frequency, on a log scale from 20 Hz to 20 kHz
    const CURVE = 256, curve = new Float32Array(CURVE).fill(FLOOR), LN20 = Math.log(20), CURVEK = (CURVE - 1) / Math.log(1000);
    // Sound: the frames of an analysed sound: { frames, bins, lnA, lnF, lnE, ph, peak, rate (frames per second), root }
    const sounds = [null, null];
    let incoming = null;
    // (a sound is played 12 dB above what it was: a key then gives about the level of the other sources)
    const SOUND = 4, SOUNDLN = Math.log(SOUND);

    // What a source gives for the partials of a voice: ln of the ratio to its note, ln of the level, decay per second
    const sLnR = [new Float32Array(MAXP), new Float32Array(MAXP)], sLnA = [new Float32Array(MAXP), new Float32Array(MAXP)], sRate = [new Float32Array(MAXP), new Float32Array(MAXP)];
    function fill(slot, type, v, count, U) {
        const lnr = sLnR[slot], lna = sLnA[slot], rate = sRate[slot], f0 = vF0[v], lnU = 0.5 * Math.log(U);
        const det = P.detune * LN2 / 1200, tilt = P.tilt, stretch = 1 + P.inharm * 0.02;
        if (type == 3 && sounds[0]) {
            // A partial per bin, between the two frames around the place of the voice in the sound
            const s = sounds[0], K = s.bins, pos = Math.max(0, Math.min(s.frames - 1.001, vPos[v])), fa = pos | 0, u = pos - fa, a = fa * K, b = a + K;
            // (the frequencies are the ones that lead to the frame after: see analysis.js)
            const fq = Math.min(s.frames - 1, Math.ceil(pos)) * K;
            // The level of a bin without its formants, and the formants found again where the bin now sounds
            const pitch = f0 / s.root, move = pitch / Math.pow(2, P.formant / 12), same = Math.abs(move - 1) < 1e-4;
            for (let k = 0; k < count; k++) {
                const kb = k + 1;
                if (kb >= K) { lnr[k] = LNH[kb]; lna[k] = FLOOR; rate[k] = 0; continue; }
                lnr[k] = s.lnF[fq + kb];
                let l = s.lnA[a + kb] + (s.lnA[b + kb] - s.lnA[a + kb]) * u;
                if (!same) {
                    const at = kb * move, i = at | 0, w = at - i;
                    l += (i + 1 < K ? s.lnE[a + i] + (s.lnE[a + i + 1] - s.lnE[a + i]) * w : FLOOR * 0.5) - s.lnE[a + kb];
                }
                lna[k] = l + tilt * (LNH[kb] - 3) + SOUNDLN;
                rate[k] = 0;
            }
            return;
        }
        for (let k = 0; k < count; k++) {
            const m = (k / U) | 0, c = U > 1 ? ((k % U) + 0.5) / U * 2 - 1 : 0;
            if (type == 1) {
                lnr[k] = bellLnR[m] * stretch + c * bellSplit[m] * (1 + P.detune * 0.15);
                lna[k] = bellLnA[m] - lnU + tilt * (bellLnR[m] - 0.7) * 0.5 - 0.35;
                rate[k] = bellRate[m] / Math.max(0.05, P.decay);
            } else {
                const h = m + 1, lnh = LNH[h] * stretch, f = f0 * Math.exp(lnh);
                lnr[k] = lnh + c * det;
                rate[k] = 0;
                if (f >= SR / 2) { lna[k] = FLOOR; continue; }
                if (type == 2) {
                    const x = Math.max(0, Math.min(CURVE - 1.001, (Math.log(f) - LN20) * CURVEK)), i = x | 0;
                    lna[k] = curve[i] + (curve[i + 1] - curve[i]) * (x - i) - lnU + tilt * lnh + Math.log(P.drawn + 1e-6);
                } else {
                    const x = f / ENVHZ, i = x | 0;
                    // The source of a voice loses 9 dB per octave; the formants do the rest
                    lna[k] = vowelEnv[i] + (vowelEnv[i + 1] - vowelEnv[i]) * (x - i) - 1.5 * LNH[h] - lnU + tilt * lnh + 1.3;
                }
            }
        }
    }

    /* ---------------------------------------------------------------------------------- The voices */
    const VP = VOICES * MAXP;
    const rCur = new Float32Array(VP), rTar = new Float32Array(VP), gCur = new Float32Array(VP), gTar = new Float32Array(VP);
    const env = new Float32Array(VP), dec = new Float32Array(VP).fill(1), panL = new Float32Array(VP), panR = new Float32Array(VP), phase = new Float64Array(VP);
    const vOn = new Uint8Array(VOICES), vNote = new Int16Array(VOICES).fill(-1), vHeld = new Uint8Array(VOICES), vCount = new Int32Array(VOICES);
    const vF0 = new Float64Array(VOICES), vVel = new Float64Array(VOICES), vLevel = new Float64Array(VOICES), vAge = new Int32Array(VOICES);
    const vPos = new Float64Array(VOICES), vLfo = new Float64Array(VOICES), vBorn = new Float64Array(VOICES), vId = new Int32Array(VOICES);
    // The edits of the user, per partial index: a gain (ln) and a detune (ln of a ratio)
    const editGain = new Float32Array(MAXP), editTune = new Float32Array(MAXP), editG = new Float32Array(MAXP).fill(1), editT = new Float32Array(MAXP).fill(1), tmp = new Float32Array(MAXP + 1);
    const vSpread = new Float64Array(VOICES), vDirty = new Uint8Array(VOICES);
    let edited = false;
    function editsChanged() {
        edited = false;
        for (let i = 0; i < MAXP; i++) { editG[i] = Math.exp(editGain[i]); editT[i] = Math.exp(editTune[i]); if (editGain[i] != 0 || editTune[i] != 0) edited = true; }
        shapeDirty = true;
    }
    let seed = 1, scrub = false, born = 0, focus = -1;
    const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;

    // The partials of a voice from the two sources and the morph. first: nothing to glide from
    function shape(v, first) {
        const o = v * MAXP, U = Math.max(1, Math.min(8, Math.round(P.unison))), count = Math.max(U, Math.min(MAXP, Math.round(P.partials)));
        const A = Math.round(P.srcA), B = Math.round(P.srcB), m = Math.max(0, Math.min(1, P.morph)), f0 = vF0[v];
        buildVowel();
        if (first) vCount[v] = 0;
        if (soundAlone()) { shapeSound(v); if (first) pans(v, vCount[v], 1, true); return; }
        if (m < 1) fill(0, A, v, count, U);
        if (m > 0) fill(1, B, v, count, U);
        const a = m < 1 ? 0 : 1, b = m > 0 ? 1 : 0, lnrA = sLnR[a], lnrB = sLnR[b], lnaA = sLnA[a], lnaB = sLnA[b], rA = sRate[a], rB = sRate[b];
        const spread = P.spread, blur = Math.round(P.blur);
        const between = m > 0 && m < 1;
        for (let k = 0; k < count; k++) {
            const r = Math.exp(lnrA[k] + (lnrB[k] - lnrA[k]) * m + editTune[k]);
            /*
             * The level between the two: the mean of their square roots, squared. In dB a partial that one of the
             * two doesn't have would vanish as soon as the morph starts (a sound has most of its bins empty), and
             * a plain mix isn't a morph: this is between the two
             */
            let g;
            if (between) { const a = Math.exp(0.5 * lnaA[k]), q = a + (Math.exp(0.5 * lnaB[k]) - a) * m; g = q * q * editG[k]; }
            else g = Math.exp(lnaA[k] + editGain[k]);
            // Nothing above half the sample rate (the bend and the vibrato can add a tone)
            rTar[o + k] = r;
            tmp[k] = r * f0 * 1.13 < FMAX && g > 1e-6 ? g : 0;
            const x = (rA[k] + (rB[k] - rA[k]) * m) * HOPT;
            // (exp(-x) for a small x, and never out of 0 to 1 for a mode far above what can be heard)
            dec[o + k] = 1 / (1 + x + 0.5 * x * x);
        }
        soften(o, count, blur);
        if (first || count != vCount[v] || spread != vSpread[v]) { pans(v, count, U, first); vCount[v] = count; vSpread[v] = spread; }
    }
    // tmp (the levels of count partials) to the targets of the voice at o, through the blur
    function soften(o, count, blur) {
        if (blur > 0) {
            // Each partial takes the mean power of its neighbours: the lines of the spectrum melt into a surface
            let sum = 0;
            for (let k = 0; k <= Math.min(blur, count - 1); k++) sum += tmp[k] * tmp[k];
            for (let k = 0, n = Math.min(blur, count - 1) + 1; k < count; k++) {
                gTar[o + k] = Math.sqrt(sum / n);
                const add = k + blur + 1, sub = k - blur;
                if (add < count) { sum += tmp[add] * tmp[add]; n++; }
                if (sub >= 0) { sum -= tmp[sub] * tmp[sub]; n--; }
                if (sum < 0) sum = 0;
            }
        } else for (let k = 0; k < count; k++) gTar[o + k] = tmp[k];
    }
    // Where each partial is between the loudspeakers, and what the new ones start from
    function pans(v, count, U, first) {
        const o = v * MAXP, spread = P.spread;
        for (let k = 0; k < count; k++) {
            const c = U > 1 ? ((k % U) + 0.5) / U * 2 - 1 : 0, p = Math.max(-1, Math.min(1, (c + (((k / U) | 0) & 1 ? 0.25 : -0.25) * (U > 1 ? 0.5 : 2)) * spread));
            panL[o + k] = Math.cos((p + 1) * Math.PI / 4) * Math.SQRT2;
            panR[o + k] = Math.sin((p + 1) * Math.PI / 4) * Math.SQRT2;
            if (first || k >= vCount[v]) { rCur[o + k] = rTar[o + k]; gCur[o + k] = first ? gTar[o + k] : 0; env[o + k] = 1; phase[o + k] = rnd(); }
        }
    }

    /*
     * The partials of a voice when the sound is all there is to hear: every frame, and without a logarithm when
     * nothing moves its formants. The frequencies are taken as they are: at the speed of the sound, the phases
     * then arrive where they were in the sound at each of its frames, and the wave itself is followed.
     */
    function shapeSound(v) {
        const s = sounds[0], K = s.bins, o = v * MAXP, count = Math.min(MAXP, K - 1, Math.max(1, Math.round(P.partials)));
        const pos = Math.max(0, Math.min(s.frames - 1.001, vPos[v])), fa = pos | 0, u = pos - fa, a = fa * K, b = a + K, fq = Math.min(s.frames - 1, Math.ceil(pos)) * K;
        const f0 = vF0[v], pitch = f0 / s.root, move = pitch / Math.pow(2, P.formant / 12), plain = Math.abs(move - 1) < 1e-4 && P.tilt == 0, tilt = P.tilt, blur = Math.round(P.blur);
        for (let k = 0; k < count; k++) {
            const kb = k + 1;
            let r = s.ratio[fq + kb], g = (s.amp[a + kb] + (s.amp[b + kb] - s.amp[a + kb]) * u) * SOUND;
            if (!plain) {
                const at = kb * move, i = at | 0, w = at - i;
                g *= Math.exp((i + 1 < K ? s.lnE[a + i] + (s.lnE[a + i + 1] - s.lnE[a + i]) * w : FLOOR * 0.5) - s.lnE[a + kb] + tilt * (LNH[kb] - 3));
            }
            if (edited) { r *= editT[k]; g *= editG[k]; }
            rCur[o + k] = rTar[o + k] = r;
            tmp[k] = r * f0 * 1.13 < FMAX ? g : 0;
            dec[o + k] = 1;
        }
        soften(o, count, blur);
        if (count != vCount[v]) { pans(v, count, 1, false); vCount[v] = count; }
    }
    // The sound is all there is to hear (no morph with something else)
    function soundAlone() {
        return sounds[0] !== null && ((Math.round(P.srcA) == 3 && P.morph <= 0) || (Math.round(P.srcB) == 3 && P.morph >= 1) || (Math.round(P.srcA) == 3 && Math.round(P.srcB) == 3));
    }
    /*
     * The attack. A partial that starts in a frame rises with the windows that overlap: 8 ms to be all there, half
     * of it after 4. So for its first three frames (the ones that windows from before the key would have reached) a
     * voice also gets its partials computed as plain sines, times what is missing: the level the attack asks for at
     * each sample, less what the frames give. A key then sounds at its sample, not at its frame, with an attack of
     * 0 as with a longer one. TRANS partials at most per frame get it, the first ones of each voice that starts.
     */
    const TRANS = options.transient === undefined ? 2048 : options.transient | 0, TL = 3 * H;
    const WIN = new Float32Array(N), vOff = new Int32Array(VOICES), vTr = new Int8Array(VOICES), miss = new Float32Array(VOICES * TL), tl = new Float64Array(H), tr = new Float64Array(H);
    for (let i = 0; i < N; i++) { const x = TAU * i / N; WIN[i] = (BH[0] - BH[1] * Math.cos(x) + BH[2] * Math.cos(2 * x) - BH[3] * Math.cos(3 * x)) / (BH[0] * N / H); }
    // The level of a voice a number of samples after its key: up in the attack time
    function attackAt(n, att) { return n < 0 ? 0 : att > 0 ? Math.min(1, n / att) : 1; }
    function attack(v, offset) {
        const att = P.attack * SR, o = v * TL;
        let most = 0;
        for (let n = 0; n < TL; n++) {
            // (the frame i of the voice is centered 2 + i hops after the start of the first one)
            let given = 0;
            for (let i = 0; i * H <= n; i++) given += attackAt((i + 2) * H - offset, att) * WIN[n - i * H];
            const d = attackAt(n - offset, att) - given;
            miss[o + n] = d;
            if (d > most) most = d; else if (-d > most) most = -d;
        }
        vOff[v] = offset;
        vTr[v] = TRANS > 0 && most > 0.01 ? 3 : 0;
    }
    // offset: the sample of the frame that comes where the key goes down
    function noteOn(note, vel, id, offset) {
        // A free voice, else the one released the longest ago, else the oldest
        let v = -1, best = Infinity;
        for (let i = 0; i < VOICES; i++) if (!vOn[i]) { v = i; break; }
        if (v < 0) for (let i = 0; i < VOICES; i++) { const s = vBorn[i] + (vHeld[i] ? 1e12 : 0); if (s < best) { best = s; v = i; } }
        vOn[v] = 1; vHeld[v] = 1; vNote[v] = note; vId[v] = id | 0;
        vF0[v] = 440 * Math.pow(2, (note - 69) / 12);
        vVel[v] = Math.pow(Math.max(0.01, Math.min(1, vel === undefined ? 0.8 : vel)), 1.5);
        vLevel[v] = 0; vAge[v] = 0; vLfo[v] = rnd(); vBorn[v] = ++born;
        attack(v, Math.max(0, Math.min(H - 1, offset | 0)));
        const s = sounds[0];
        vPos[v] = s ? Math.max(0, Math.min(1, P.position)) * (s.frames - 1) : 0;
        shape(v, true);
        // The partials of a sound start with the phases it had there: the bins around a peak are one sine only
        // if they stay in step
        const pure = soundAlone();
        if (s && (pure || Math.round(P.srcA) == 3 || Math.round(P.srcB) == 3)) {
            const at = Math.min(s.frames - 1, Math.floor(vPos[v])) * s.bins, o = v * MAXP;
            for (let k = 0, n = Math.min(vCount[v], s.bins - 1); k < n; k++) phase[o + k] = s.ph[at + k + 1];
        }
        focus = v;
        shaped += vCount[v];
        stats.notes++;
    }
    function noteOff(note, id) {
        for (let v = 0; v < VOICES; v++) if (vOn[v] && vHeld[v] && (note < 0 || vNote[v] == note) && (!id || vId[v] == id)) vHeld[v] = 0;
    }

    /* ---------------------------------------------------------------------------------- A frame */
    const DW = 1024, DLO = Math.log(20), DK = DW / Math.log(1000);
    const report = { row: new Float32Array(DW), parts: new Float32Array(MAXP * 2), count: 0, note: -1, pos: -1, reduction: 1, time: 0, peakL: 0, peakR: 0, voices: 0, partials: 0, cpu: 0, cpuMax: 0, frames: 0 };
    const stats = { notes: 0, frames: 0, partials: 0, voices: 0, reduction: 1, ms: 0, max: 0, blocks: 0, peakL: 0, peakR: 0 };
    const olaL = new Float32Array(N), olaR = new Float32Array(N);
    const QUIET = Math.round(5 / HOPT);
    let quiet = 0;
    let time = 0, frameNo = 0, avail = 0, rowEvery = options.rowEvery || Math.max(1, Math.round(512 / H)), onReport = null;
    const queue = [];
    /*
     * A key costs the shape of its partials (150 us for 2048 of them) and their attack: a frame takes keys until
     * SHAPED partials were shaped for it, the others go down in the next ones. Eight keys of 512 partials at once
     * are one frame, eight of 2048 are four (8 ms for the last two).
     */
    const SHAPED = 4096;
    let shaped = 0;

    function frame() {
        // What is due
        while (queue.length && queue[0].t < time + H) {
            // (enough keys for this frame: the rest, and what comes after them, wait for the next one)
            if (queue[0].c.op == "on" && shaped >= SHAPED) break;
            const q = queue.shift();
            exec(q.c, q.t - time);
        }
        moveParams();
        const dirty = shapeDirty, display = frameNo % rowEvery == 0 && onReport !== null && quiet <= QUIET;
        shapeDirty = false;
        zr.fill(0); zi.fill(0);
        const row = report.row, parts = report.parts;
        if (display) { row.fill(0); report.count = 0; report.note = -1; }
        const smear = Math.max(0, Math.min(0.999, P.smear)), sm = 0.5 * Math.pow(1 - smear, 3) + 0.0015, s0 = sounds[0];
        const attS = P.attack * SR, rel = Math.exp(-HOPT / Math.max(0.005, P.release)), bend = Math.pow(2, P.bend / 12);
        const usesSound = (Math.round(P.srcA) == 3 && P.morph < 1) || (Math.round(P.srcB) == 3 && P.morph > 0);
        const locked = usesSound && soundAlone();
        /*
         * How much of what is heard is held (a voice, a drawing, a sound) and not struck (the bell): the partials
         * of a bell die, each at its rate, and come back in a third of a second as the morph leaves the bell.
         * And how much of it is sung: only that has a vibrato
         */
        const tA = Math.round(P.srcA), tB = Math.round(P.srcB), mm = Math.max(0, Math.min(1, P.morph));
        const rise = ((1 - mm) * (tA != 1 ? 1 : 0) + mm * (tB != 1 ? 1 : 0)) * HOPT / 0.3;
        const sung = (1 - mm) * (tA == 0 || tA == 2 ? 1 : 0) + mm * (tB == 0 || tB == 2 ? 1 : 0);
        let active = 0, sounding = 0, starting = 0;
        for (let v = 0; v < VOICES; v++) if (vOn[v] && vTr[v]) starting++;
        const share = starting ? Math.max(64, (TRANS / starting) | 0) : 0;
        // The voice that is shown: the last key pressed that is still down, else the last one that sounds
        if (focus >= 0 && (!vOn[focus] || !vHeld[focus])) {
            let best = -1;
            for (let v = 0; v < VOICES; v++) if (vOn[v] && vHeld[v] && (best < 0 || vBorn[v] > vBorn[best])) best = v;
            if (best >= 0) focus = best; else if (!vOn[focus]) focus = -1;
        }
        for (let v = 0; v < VOICES; v++) {
            if (!vOn[v]) continue;
            if (focus < 0) focus = v;
            active++;
            // Its level: up in the attack time, then down after the key is released
            // (the level of a frame is the one its middle asks for)
            if (vHeld[v]) { const up = attackAt((vAge[v] + 2) * H - vOff[v], attS); if (up > vLevel[v]) vLevel[v] = up; } else { vLevel[v] *= rel; if (vLevel[v] < 1e-4) { vOn[v] = 0; vNote[v] = -1; continue; } }
            // Its place in the sound
            if (usesSound && s0) {
                if (scrub) vPos[v] = Math.max(0, Math.min(1, P.position)) * (s0.frames - 1);
                else if (P.freeze < 0.5 && P.speed != 0) {
                    vPos[v] += P.speed * s0.rate * HOPT;
                    const last = s0.frames - 1;
                    if (vPos[v] >= last) vPos[v] -= last; else if (vPos[v] < 0) vPos[v] += last;
                }
            }
            /*
             * A parameter that moves changes every partial: a voice is computed again every third frame (8 ms),
             * the voices in turn, and its partials glide to what was computed (a sound that is read is followed
             * every other frame, and every frame when it's alone)
             */
            if (dirty) vDirty[v] = 1;
            if (locked) shapeSound(v);
            else if ((vDirty[v] && (frameNo + v) % 3 == 0) || (usesSound && (frameNo + v) % 2 == 0)) { shape(v, false); vDirty[v] = 0; }
            if (locked) {
                // Each bin keeps the phase it had in the sound next to the peak it belongs to (in the frame it goes to)
                const at = Math.min(s0.frames - 1, Math.ceil(vPos[v])) * s0.bins, o = v * MAXP, ph = s0.ph, pk = s0.peak;
                for (let k = 0, n = Math.min(vCount[v], s0.bins - 1); k < n; k++) {
                    const p = pk[at + k + 1];
                    if (p != k + 1 && p > 0 && p <= n) { const x = phase[o + p - 1] + ph[at + k + 1] - ph[at + p] + 1; phase[o + k] = x - (x | 0); }
                }
            }
            vLfo[v] += P.vibRate * HOPT;
            vLfo[v] -= vLfo[v] | 0;
            // The vibrato comes in after a quarter of a second, and only as far as the sound is sung
            const vib = P.vibrato * sung * Math.min(1, vAge[v] * HOPT * 2.5) * SIN[(vLfo[v] * TRIG) | 0];
            const fcur = vF0[v] * bend * Math.pow(2, vib / 1200), lvl = vLevel[v] * vVel[v] * NORM;
            const o = v * MAXP, count = vCount[v], isFocus = v == focus && display;
            let loud = 0, plain = vTr[v] ? share : 0;
            if (plain) { tl.fill(0); tr.fill(0); }
            for (let k = o, end = o + count; k < end; k++) {
                const g = gCur[k] + (gTar[k] - gCur[k]) * sm, r = rCur[k] + (rTar[k] - rCur[k]) * 0.5, e = env[k];
                gCur[k] = g; rCur[k] = r; env[k] = e * dec[k] + (1 - e) * rise;
                const f = r * fcur, a = g * e;
                let ph = phase[k] + f * HOPT;
                ph -= ph | 0;
                phase[k] = ph;
                if (isFocus) { parts[(k - o) * 2] = f; parts[(k - o) * 2 + 1] = a * vLevel[v] * vVel[v]; }
                if (a < 1e-6 || f >= FMAX || f < 10) continue;
                loud++;
                const A = a * lvl, pos = f / BIN, b0 = pos | 0, t = (pos - b0) * LR, ri = t | 0, u = t - ri, base = ri * LW;
                const ti = ph * TRIG, i0 = ti | 0, tu = ti - i0, c = COS[i0] + (COS[i0 + 1] - COS[i0]) * tu, s = SIN[i0] + (SIN[i0 + 1] - SIN[i0]) * tu;
                const gl = panL[k] * A, gr = panR[k] * A;
                if (plain) {
                    // The hop of sines of this partial that starts the frame: its phase is the one of the middle of the frame
                    plain--;
                    const w = TAU * f / SR, th = TAU * ph - w * (N / 2), k2 = 2 * Math.cos(w), al = panL[k] * a * vVel[v], ar = panR[k] * a * vVel[v];
                    let y1 = Math.cos(th - w), y2 = Math.cos(th - 2 * w);
                    for (let j = 0; j < H; j++) { const y = k2 * y1 - y2; y2 = y1; y1 = y; tl[j] += al * y; tr[j] += ar * y; }
                }
                // Left is the real part of the transform and right its imaginary part: z for the bin, m for its mirror
                const z0 = gl * c - gr * s, z1 = gl * s + gr * c, m0 = gl * c + gr * s, m1 = gr * c - gl * s;
                let sg = ((b0 - LH) & 1) ? -1 : 1;
                for (let j = 0, kb = b0 - LH; j < LW; j++, kb++) {
                    const w = (LOBE[base + j] + (LOBE[base + LW + j] - LOBE[base + j]) * u) * sg, i1 = kb & M, i2 = (N - kb) & M;
                    sg = -sg;
                    zr[i1] += z0 * w; zi[i1] += z1 * w; zr[i2] += m0 * w; zi[i2] += m1 * w;
                }
                if (display) {
                    const x = (Math.log(f) - DLO) * DK, xi = x | 0;
                    if (xi >= 0 && xi < DW - 1) { const p = a * a * vLevel[v] * vLevel[v] * vVel[v] * vVel[v], w = x - xi; row[xi] += p * (1 - w); row[xi + 1] += p * w; }
                }
            }
            if (isFocus) { report.count = count; report.note = vNote[v]; report.pos = usesSound && s0 ? vPos[v] / (s0.frames - 1) : -1; }
            if (vTr[v]) {
                const d = v * TL + (3 - vTr[v]) * H;
                for (let j = 0; j < H; j++) { olaL[j] += tl[j] * miss[d + j]; olaR[j] += tr[j] * miss[d + j]; }
                vTr[v]--;
            }
            sounding += loud;
            vAge[v]++;
        }
        scrub = false;
        stats.partials = sounding; stats.voices = active;
        // Nothing is reported once nothing has sounded for 5 seconds: an instrument at rest costs nothing to who listens
        if (active) quiet = 0; else if (quiet <= QUIET) quiet++;
        if (active) {
            ifft();
            for (let i = 0; i < N; i++) { olaL[i] += zr[i]; olaR[i] += zi[i]; }
        }
        if (display) {
            report.time = time; report.voices = active; report.partials = sounding;
            report.peakL = stats.peakL; report.peakR = stats.peakR; stats.peakL = stats.peakR = 0;
            report.reduction = stats.reduction; stats.reduction = 1;
            report.cpu = stats.blocks ? stats.ms / stats.blocks : 0; report.cpuMax = stats.max; report.frames = frameNo;
            stats.ms = 0; stats.blocks = 0; stats.max = 0;
            onReport(report);
        }
        frameNo++;
        stats.frames++;
        shaped = 0;
    }

    /* ---------------------------------------------------------------------------------- Commands */
    /*
     * { op: "on", note, vel, id }            a key goes down (note: MIDI number)
     * { op: "off", note, id }                it goes up (note -1: all)
     * { op: "param", name, value, time }     see PARAMS; time: the seconds the change takes
     * { op: "curve", data }                  the drawn spectrum: Float32Array(256), levels 0 to 1, 20 Hz to 20 kHz (log)
     * { op: "sound", ... }                   an analysed sound (analysis.js), whole; or { begin, frames, bins, rate, root },
     *                                        then { from: <frame>, amp, ratio... } for some frames at a time, then { end }
     * { op: "edit", index, gain, tune }      one partial: gain in dB, tune in cents
     * { op: "edits", gain, tune }            all of them (arrays), or none (no array)
     * { op: "strike", note }                 the partials of a bell ring again (note: only that one)
     * { op: "panic" }                        silence
     * Any of them with at: <seconds on the clock of the engine> waits for that time, or with after: <samples> from
     * the next one process() gives. A key goes down at its sample, the rest at the start of the frame it falls in
     * (128 samples).
     */
    function exec(c, offset) {
        switch (c.op) {
            case "on": noteOn(c.note, c.vel, c.id, offset); break;
            case "off": noteOff(c.note === undefined ? -1 : c.note, c.id); break;
            case "param": setParam(c.name, c.value, c.time); break;
            case "curve":
                for (let i = 0; i < CURVE; i++) curve[i] = Math.log(Math.max(1e-7, c.data[Math.min(c.data.length - 1, i)]));
                shapeDirty = true;
                break;
            case "sound":
                // In pieces (a thread that plays can't take 20 MB at once): the place for it, its frames, then it's the sound
                if (c.begin) {
                    const n = c.frames * c.bins, f = () => new Float32Array(n);
                    incoming = { frames: c.frames, bins: c.bins, amp: f(), ratio: f(), lnA: f(), lnF: f(), lnE: f(), ph: f(), peak: new Uint16Array(n), rate: c.rate, root: c.root || 220 };
                } else if (c.from !== undefined) {
                    if (incoming && c.from * incoming.bins + c.amp.length <= incoming.amp.length) {
                        const o = c.from * incoming.bins;
                        incoming.amp.set(c.amp, o); incoming.ratio.set(c.ratio, o); incoming.lnA.set(c.lnA, o); incoming.lnF.set(c.lnF, o); incoming.lnE.set(c.lnE, o); incoming.ph.set(c.ph, o); incoming.peak.set(c.peak, o);
                    }
                } else if (c.end) {
                    if (incoming) { sounds[c.slot | 0] = incoming; incoming = null; shapeDirty = true; }
                } else sounds[c.slot | 0] = c.frames ? { frames: c.frames, bins: c.bins, amp: c.amp, ratio: c.ratio, lnA: c.lnA, lnF: c.lnF, lnE: c.lnE, ph: c.ph, peak: c.peak, rate: c.rate, root: c.root || 220 } : null;
                shapeDirty = true;
                break;
            case "edit":
                if (c.index >= 0 && c.index < MAXP) {
                    if (c.gain !== undefined) editGain[c.index] = c.gain * Math.LN10 / 20;
                    if (c.tune !== undefined) editTune[c.index] = c.tune * LN2 / 1200;
                    editsChanged();
                }
                break;
            case "edits":
                editGain.fill(0); editTune.fill(0);
                if (c.gain) for (let i = 0; i < Math.min(MAXP, c.gain.length); i++) editGain[i] = c.gain[i] * Math.LN10 / 20;
                if (c.tune) for (let i = 0; i < Math.min(MAXP, c.tune.length); i++) editTune[i] = c.tune[i] * LN2 / 1200;
                editsChanged();
                break;
            // Every partial of the voices that sound is struck again (what a bell needs to ring once more)
            case "strike": for (let v = 0; v < VOICES; v++) if (vOn[v] && (c.note === undefined || vNote[v] == c.note)) env.fill(1, v * MAXP, v * MAXP + vCount[v]); break;
            case "panic": vOn.fill(0); vNote.fill(-1); vTr.fill(0); olaL.fill(0); olaR.fill(0); queue.length = 0; for (let i = 0; i < 8; i++) lines[i].fill(0); break;
        }
    }
    function cmd(c) {
        // (what is due in the frame being played waits for the next one)
        const t = Math.max(time, c.after !== undefined ? time - avail + Math.max(0, c.after | 0) : c.at !== undefined ? Math.round(c.at * SR) : 0);
        // At once, unless something that was due waits, or it's one key too many for the frame
        if (t == time && (!queue.length || queue[0].t > time) && !(c.op == "on" && shaped >= SHAPED)) return exec(c, 0);
        let i = queue.length;
        while (i > 0 && queue[i - 1].t > t) i--;
        queue.splice(i, 0, { t, c });
    }

    /* ---------------------------------------------------------------------------------- The room */
    /*
     * Eight delay lines that feed each other (a Householder matrix: every line gets its own output less a
     * quarter of the sum of all, which loses nothing), each one damped so that the highs die first. Their gains
     * are set for the decay time: -60 dB after `size` seconds.
     */
    const lens = [1423, 1637, 1877, 2141, 2399, 2687, 2953, 3251].map((n) => Math.round(n * SR / 48000));
    const lines = lens.map((n) => new Float32Array(n)), at = new Int32Array(8), lpf = new Float64Array(8), fb = new Float64Array(8), outs = new Float64Array(8);
    let roomSize = -1, roomOn = 0;
    function room(l, r, n, wet) {
        if (P.size != roomSize) { roomSize = P.size; for (let i = 0; i < 8; i++) fb[i] = Math.pow(10, -3 * lens[i] / (SR * Math.max(0.1, roomSize))); }
        const damp = 0.28;
        let energy = 0;
        for (let j = 0; j < n; j++) {
            let sum = 0;
            for (let i = 0; i < 8; i++) { const o = lines[i][at[i]]; outs[i] = o; sum += o; }
            sum *= 0.25;
            const xl = l[j], xr = r[j];
            for (let i = 0; i < 8; i++) {
                const y = (outs[i] - sum) * fb[i];
                lpf[i] += (y - lpf[i]) * (1 - damp);
                lines[i][at[i]] = lpf[i] + (i & 1 ? xr : xl) * 0.5;
                if (++at[i] == lens[i]) at[i] = 0;
            }
            const wl = (outs[0] + outs[2] - outs[4] - outs[6]) * 0.5, wr = (outs[1] + outs[3] - outs[5] - outs[7]) * 0.5;
            energy += wl * wl + wr * wr;
            l[j] = xl + wl * wet; r[j] = xr + wr * wet;
        }
        return energy / n;
    }

    /* ---------------------------------------------------------------------------------- Samples */
    const LIMIT = 0.708, LREL = Math.exp(-1 / (0.15 * SR));
    let limit = 0;
    const core = { clock: null };
    // n samples in l and r. The frames are made as they are needed: a block of 256 is two of them
    function process(l, r, n) {
        const t0 = core.clock ? core.clock() : 0, gain = P.gain;
        let pl = 0, pr = 0;
        for (let i = 0; i < n; ) {
            if (!avail) {
                olaL.copyWithin(0, H); olaL.fill(0, N - H);
                olaR.copyWithin(0, H); olaR.fill(0, N - H);
                frame();
                avail = H;
                time += H;
            }
            const m = Math.min(avail, n - i), from = H - avail;
            for (let j = 0; j < m; j++) { l[i + j] = olaL[from + j] * gain; r[i + j] = olaR[from + j] * gain; }
            avail -= m;
            i += m;
        }
        // The room, as long as something sounds in it
        if (stats.voices) roomOn = 1;
        if (roomOn && P.space > 0 && room(l, r, n, P.space * 0.6) < 1e-12 && !stats.voices) roomOn = 0;
        /*
         * The limiter: nothing leaves above -3 dBFS. The level it follows rises at once and falls in 150 ms, and
         * both channels get the same gain. (No look-ahead, so no latency: the first peak of an attack that is too
         * loud is held at the limit, what follows is turned down.)
         */
        let held = limit;
        for (let j = 0; j < n; j++) {
            let a = l[j], b = r[j];
            const pa = a < 0 ? -a : a, pb = b < 0 ? -b : b, p = pa > pb ? pa : pb;
            held = p > held ? p : held * LREL;
            if (held > LIMIT) { const g = LIMIT / held; a *= g; b *= g; l[j] = a; r[j] = b; if (g < stats.reduction) stats.reduction = g; }
            if (a > pl) pl = a; else if (-a > pl) pl = -a;
            if (b > pr) pr = b; else if (-b > pr) pr = -b;
        }
        limit = held < 1e-9 ? 0 : held;
        if (pl > stats.peakL) stats.peakL = pl;
        if (pr > stats.peakR) stats.peakR = pr;
        if (core.clock) { const ms = core.clock() - t0; stats.ms += ms; stats.blocks++; if (ms > stats.max) stats.max = ms; }
    }

    return Object.assign(core, {
        cmd, process, params: PARAMS, sampleRate: SR, hop: H, size: N, maxPartials: MAXP, voices: VOICES, rowWidth: DW,
        // The delay of the engine itself: none with the attack as plain sines; else half a frame, where a partial
        // that starts is at half its level
        latency: TRANS > 0 ? 0 : N / 2,
        // The clock of the engine, in seconds (a function: Object.assign() would copy the value of a getter)
        now: () => time / SR,
        get: (name) => cur[index[name]],
        // fn(report) is called every few frames (see report above): the spectrum as it's heard, the partials of the last voice
        onReport(fn, every) { onReport = fn; if (every) rowEvery = every; },
        stats
    });
}
if (typeof module !== "undefined") module.exports = SpectralCore;
