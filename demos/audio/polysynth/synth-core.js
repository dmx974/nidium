/*
    PolySynth : the DSP of the polysynth demo. One function with no dependency and no free variable: its source is
    what is given to the audio thread (a function crosses threads as its text), and the same code renders offline
    with node or nidium-server, which is how it is tested (selftest.js).

        const synth = PolySynth(48000);
        synth.cmd({ op: "on", note: 60, vel: 0.8 });
        synth.process(left, right, frames);          // two Float32Array

    Eight voices. Each one: two polyBLEP oscillators (saw, pulse with PWM, triangle) with hard sync corrected by a
    BLEP at the instant of the sync, a sub oscillator, noise, a mixer, a 4 pole ladder filter (zero delay feedback,
    a tanh in the loop and between the poles, it self oscillates), two ADSR (filter and amplifier), poly-mod
    (filter envelope and oscillator B to the oscillator A and the filter), unison with detune, glide, and a slow
    random drift of the pitch and of the cutoff of each voice. One LFO. An arpeggiator and a 16 step sequencer run
    on the audio thread with their own clock, so the tempo is sample accurate. A chorus and a soft output stage.

    process() allocates nothing. The work is done in chunks of at most CTL samples (envelopes, LFO and the
    coefficients are computed once per chunk), and a chunk ends where the next clock event starts.
*/

function PolySynth(sampleRate, options) {
    "use strict";

    const opt = options || {};
    const SR = sampleRate > 0 ? sampleRate : 48000;
    const ISR = 1 / SR;
    const TAU = 6.283185307179586;
    const PI = 3.141592653589793;
    const NV = 8;
    const CTL = 16;
    const NYQ = SR * 0.45;
    const clamp = (x, a, b) => x < a ? a : (x > b ? b : x);

    /* {{{ Parameters : name -> [default, min, max, "kind"]. Everything the panel turns is one of these. */

    const PARAMS = {
        // oscillator A and B : wave 0 saw, 1 pulse, 2 triangle
        waveA: [0, 0, 2], pwA: [0.5, 0.05, 0.95], rangeA: [0, -2, 2], levA: [0.8, 0, 1],
        waveB: [0, 0, 2], pwB: [0.5, 0.05, 0.95], rangeB: [0, -2, 2], semiB: [0, -12, 12], fineB: [6, -50, 50], levB: [0.6, 0, 1], sync: [0, 0, 1],
        levSub: [0, 0, 1], levNoise: [0, 0, 1],
        // filter
        cutoff: [1800, 20, 18000], res: [0.2, 0, 1], drive: [0.25, 0, 1], keytrack: [0.5, 0, 1], envAmt: [2.5, -6, 6],
        // envelopes : times in seconds
        fA: [0.005, 0.001, 8], fD: [0.4, 0.005, 8], fS: [0.3, 0, 1], fR: [0.3, 0.005, 8],
        aA: [0.005, 0.001, 8], aD: [0.3, 0.005, 8], aS: [0.8, 0, 1], aR: [0.25, 0.005, 8],
        // LFO : shape 0 sine, 1 triangle, 2 saw, 3 square, 4 sample and hold
        lfoShape: [0, 0, 4], lfoRate: [4, 0.05, 40], lfoDelay: [0, 0, 4], lfoPitch: [0, 0, 12], lfoCut: [0, 0, 4], lfoPwm: [0, 0, 0.45], lfoAmp: [0, 0, 1],
        // poly-mod : the filter envelope and oscillator B to oscillator A (frequency, pulse width) and to the filter
        pmEnvFreq: [0, 0, 24], pmEnvPwm: [0, 0, 0.45], pmBFreq: [0, 0, 1], pmBCut: [0, 0, 4],
        // voices
        glide: [0, 0, 2], unison: [1, 1, 4], uniDetune: [12, 0, 60], uniSpread: [0.7, 0, 1], drift: [0.35, 0, 1], velSens: [0.6, 0, 1], tune: [0, -100, 100], bendRange: [2, 0, 12],
        // arpeggiator and sequencer : arpMode 0 up, 1 down, 2 up and down, 3 random, 4 as played
        arpOn: [0, 0, 1], arpMode: [0, 0, 4], arpRate: [2, 0, 3], arpOct: [1, 1, 4], arpGate: [0.55, 0.1, 1], arpLatch: [0, 0, 1], swing: [0, 0, 1], seqOn: [0, 0, 1], bpm: [118, 40, 240],
        // output
        chorus: [0.3, 0, 1], chorusRate: [0.6, 0.1, 3], vol: [0.7, 0, 1]
    };
    const NAMES = Object.keys(PARAMS);
    const INDEX = {};
    NAMES.forEach((n, i) => INDEX[n] = i);
    const NP = NAMES.length;
    const DEF = new Float64Array(NP), MIN = new Float64Array(NP), MAX = new Float64Array(NP);
    NAMES.forEach((n, i) => { DEF[i] = PARAMS[n][0]; MIN[i] = PARAMS[n][1]; MAX[i] = PARAMS[n][2]; });
    const TGT = new Float64Array(NP), CUR = new Float64Array(NP);
    TGT.set(DEF); CUR.set(DEF);
    // those that don't glide to their value : switches and shapes
    const STEPPED = {};
    for (const n of ["waveA", "waveB", "sync", "lfoShape", "unison", "arpOn", "arpMode", "arpRate", "arpOct", "arpLatch", "seqOn", "bpm"]) STEPPED[INDEX[n]] = true;
    const I = INDEX;

    /* }}} */
    /* {{{ Random */

    let rs = 0x9E3779B9 | 0;
    const rnd = () => { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return (rs >>> 0) * 2.3283064365386963e-10; };
    const srnd = () => rnd() * 2 - 1;

    /* }}} */
    /* {{{ Presets : only what differs from the defaults. seq : 16 steps [semitones, gate, tie, accent] */

    const P = (o) => o;
    const SEQ_BASS = [[0, 1, 0, 1], [0, 1, 0, 0], [12, 1, 0, 0], [0, 1, 0, 0], [3, 1, 0, 1], [0, 1, 0, 0], [7, 1, 1, 0], [7, 1, 0, 0], [0, 1, 0, 1], [0, 1, 0, 0], [12, 1, 0, 0], [10, 1, 0, 0], [5, 1, 0, 1], [3, 1, 0, 0], [0, 1, 0, 0], [-5, 1, 0, 0]];
    const SEQ_ACID = [[0, 1, 0, 1], [0, 0, 0, 0], [12, 1, 0, 0], [0, 1, 1, 0], [0, 1, 0, 1], [3, 1, 0, 0], [0, 0, 0, 0], [10, 1, 0, 1], [0, 1, 0, 0], [0, 1, 1, 0], [7, 1, 0, 1], [0, 1, 0, 0], [12, 0, 0, 0], [5, 1, 0, 1], [3, 1, 0, 0], [0, 1, 0, 0]];
    const SEQ_PULSE = [[0, 1, 0, 1], [7, 1, 0, 0], [12, 1, 0, 0], [7, 1, 0, 0], [0, 1, 0, 1], [7, 1, 0, 0], [15, 1, 0, 0], [7, 1, 0, 0], [-2, 1, 0, 1], [5, 1, 0, 0], [10, 1, 0, 0], [5, 1, 0, 0], [-2, 1, 0, 1], [5, 1, 0, 0], [14, 1, 0, 0], [5, 1, 0, 0]];
    const SEQ_DEFAULT = [[0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]];

    const PRESETS = [
        { name: "INIT", p: {} },
        { name: "BRASS ROAD", p: P({ waveA: 0, waveB: 0, fineB: 9, levA: 0.8, levB: 0.8, cutoff: 700, res: 0.15, envAmt: 3.2, fA: 0.09, fD: 0.35, fS: 0.45, fR: 0.2, aA: 0.04, aD: 0.2, aS: 0.9, aR: 0.18, keytrack: 0.7, chorus: 0.25 }) },
        { name: "WARM PAD", p: P({ waveA: 0, waveB: 1, pwB: 0.35, fineB: 8, levA: 0.7, levB: 0.6, cutoff: 900, res: 0.1, envAmt: 1.2, fA: 1.2, fD: 1.5, fS: 0.6, fR: 1.6, aA: 1.1, aD: 1.2, aS: 0.85, aR: 1.8, lfoRate: 0.3, lfoPwm: 0.2, lfoShape: 1, uniDetune: 18, unison: 2, chorus: 0.6, drift: 0.5 }) },
        { name: "SQUARE LEAD", p: P({ waveA: 1, pwA: 0.5, waveB: 1, pwB: 0.5, semiB: 7, fineB: 4, levA: 0.8, levB: 0.4, cutoff: 3200, res: 0.25, envAmt: 1.2, fD: 0.3, fS: 0.5, aS: 0.9, glide: 0.08, lfoRate: 5.5, lfoDelay: 0.5, lfoPitch: 0.25, chorus: 0.2 }) },
        { name: "SYNC SWEEP", p: P({ waveA: 0, waveB: 0, sync: 1, levA: 0.2, levB: 0.9, cutoff: 5000, res: 0.15, envAmt: 0, pmEnvFreq: 17, fD: 0.8, fS: 0, aD: 0.9, aS: 0.7, glide: 0.04, keytrack: 0.4 }) },
        { name: "ACID LINE", p: P({ waveA: 0, levA: 0.9, levB: 0, cutoff: 380, res: 0.82, drive: 0.55, envAmt: 3.8, fA: 0.002, fD: 0.17, fS: 0, fR: 0.1, aA: 0.002, aD: 0.4, aS: 0.7, aR: 0.08, glide: 0.05, keytrack: 0.6, bpm: 128, seqOn: 0, chorus: 0, seq: SEQ_ACID }) },
        { name: "SUB BASS", p: P({ waveA: 2, waveB: 1, rangeA: -1, rangeB: -1, pwB: 0.4, levA: 0.8, levB: 0.3, levSub: 0.7, cutoff: 260, res: 0.1, envAmt: 2, fD: 0.18, fS: 0.1, aD: 0.4, aS: 0.9, aR: 0.12, glide: 0.03, keytrack: 0.3, chorus: 0, seq: SEQ_BASS }) },
        { name: "POLY MOD BELL", p: P({ waveA: 2, waveB: 2, semiB: 7, fineB: 0, levA: 0.8, levB: 0.2, cutoff: 3500, res: 0.2, envAmt: 1, fD: 0.7, fS: 0, aA: 0.002, aD: 1.8, aS: 0, aR: 1.2, pmBFreq: 0.35, pmEnvFreq: 0, pmBCut: 0, keytrack: 0.8, chorus: 0.35, drift: 0.2 }) },
        { name: "GLASS KEYS", p: P({ waveA: 1, pwA: 0.3, waveB: 2, rangeB: 1, levA: 0.6, levB: 0.5, cutoff: 2800, res: 0.2, envAmt: 2.4, fD: 0.35, fS: 0.15, aA: 0.003, aD: 0.9, aS: 0.2, aR: 0.5, pmEnvPwm: 0.3, keytrack: 0.8, chorus: 0.45 }) },
        { name: "SUPER SAW", p: P({ waveA: 0, waveB: 0, fineB: 0, levA: 0.7, levB: 0.7, cutoff: 3800, res: 0.1, envAmt: 0.6, fD: 0.5, fS: 0.7, aA: 0.01, aS: 0.9, aR: 0.4, unison: 4, uniDetune: 22, uniSpread: 1, chorus: 0.55, drift: 0.6 }) },
        { name: "PWM STRINGS", p: P({ waveA: 1, pwA: 0.5, waveB: 1, pwB: 0.5, fineB: 10, levA: 0.7, levB: 0.7, cutoff: 2400, res: 0.08, envAmt: 0.5, fA: 0.4, fS: 0.7, aA: 0.5, aD: 0.6, aS: 0.9, aR: 0.9, lfoShape: 1, lfoRate: 0.7, lfoPwm: 0.4, unison: 2, uniDetune: 10, chorus: 0.7 }) },
        { name: "NOISE WIND", p: P({ waveA: 0, levA: 0, levB: 0, levNoise: 0.7, cutoff: 900, res: 0.7, drive: 0.4, envAmt: 2.5, fA: 1.5, fD: 2, fS: 0.3, fR: 2, aA: 1.2, aD: 1.5, aS: 0.8, aR: 2.5, lfoShape: 4, lfoRate: 0.8, lfoCut: 1.2, keytrack: 0.6, chorus: 0.5 }) },
        { name: "PLUCK ARP", p: P({ waveA: 1, pwA: 0.4, waveB: 0, fineB: 7, levA: 0.7, levB: 0.5, cutoff: 1400, res: 0.35, envAmt: 3, fA: 0.002, fD: 0.16, fS: 0, aA: 0.002, aD: 0.22, aS: 0, aR: 0.2, arpOn: 1, arpMode: 2, arpRate: 2, arpOct: 2, arpGate: 0.45, bpm: 122, chorus: 0.4, keytrack: 0.7 }) },
        { name: "SELF OSC", p: P({ waveA: 2, levA: 0.05, levB: 0, cutoff: 900, res: 1, drive: 0.1, envAmt: 0, keytrack: 1, fA: 0.002, fD: 0.3, fS: 0.2, aA: 0.002, aD: 0.4, aS: 1, aR: 0.3, chorus: 0.2, drift: 0.1 }) },
        { name: "FM DRONE", p: P({ waveA: 2, waveB: 2, rangeB: 1, semiB: 7, fineB: 2, levA: 0.7, levB: 0.4, levSub: 0.4, cutoff: 1600, res: 0.3, envAmt: 0.4, fA: 1.5, fS: 0.9, aA: 1.8, aS: 1, aR: 2.5, pmBFreq: 0.5, lfoShape: 1, lfoRate: 0.15, lfoCut: 0.8, lfoPitch: 0.15, unison: 2, uniDetune: 14, chorus: 0.6, drift: 0.8 }) },
        { name: "STEP MACHINE", p: P({ waveA: 0, waveB: 1, pwB: 0.5, rangeB: -1, fineB: 3, levA: 0.7, levB: 0.6, cutoff: 600, res: 0.45, drive: 0.4, envAmt: 3, fA: 0.002, fD: 0.2, fS: 0, aA: 0.002, aD: 0.25, aS: 0.4, aR: 0.12, seqOn: 1, bpm: 110, keytrack: 0.6, chorus: 0.2, seq: SEQ_PULSE }) }
    ];
    // a preset without its own sequence gets a plain one
    for (const p of PRESETS) if (!p.p.seq) p.p.seq = null;

    /* }}} */
    /* {{{ State */

    const f64 = (n) => new Float64Array(n);
    // voices
    const vOn = new Int32Array(NV);            // 0 idle, 1 attack, 2 decay / sustain, 3 release
    const vNote = f64(NV), vTgt = f64(NV), vPitch = f64(NV), vVel = f64(NV), vAge = new Float64Array(NV), vTag = new Int32Array(NV);
    const vPa = f64(NV), vPb = f64(NV), vPs = f64(NV), vBprev = f64(NV), vObp = f64(NV), vP1 = f64(NV), vP2 = f64(NV), vSkip = new Int32Array(NV);
    const vS1 = f64(NV), vS2 = f64(NV), vS3 = f64(NV), vS4 = f64(NV);
    const vEa = f64(NV), vEf = f64(NV);
    const vSa = new Int32Array(NV), vSf = new Int32Array(NV);     // stage of the envelopes : 1 attack, 2 decay and sustain, 3 release
    const vDr1 = f64(NV), vDr2 = f64(NV), vDt1 = f64(NV), vDt2 = f64(NV), vTolP = f64(NV), vTolC = f64(NV), vTolT = f64(NV);
    const vDet = f64(NV), vPan = f64(NV), vPhase0 = f64(NV);
    let seqNo = 0, lastNote = -1, lastPitch = 60;
    const held = [];                           // notes held on the keyboard, in the order they came
    let physical = 0;
    for (let v = 0; v < NV; v++) { vTolP[v] = srnd(); vTolC[v] = srnd(); vTolT[v] = srnd(); vDt1[v] = srnd(); vDt2[v] = srnd(); vPa[v] = rnd(); vPb[v] = rnd(); }

    // wheels : the pitch bend (-1..1) and the mod wheel (0..1), smoothed
    let bendT = 0, bendC = 0, modT = 0, modC = 0;
    // LFO
    let lfoPh = 0, lfoVal = 0, lfoSH = 0, lfoFade = 1, lfoSince = 0;
    // noise
    let nz = 0x1234567 | 0;
    // clock
    const steps = SEQ_DEFAULT.map((s) => s.slice());
    let clockOn = false, clockCount = 0, stepIdx = 0, arpIdx = 0, arpDir = 1, tickOdd = 0, noteOffAt = -1, arpNote = -1, seqNote = -1;
    let seqPos = -1, seqStepShown = -1, arpShown = -1;
    let lastKey = 48;
    const arpList = [];
    let sinceOff = 0;
    // chorus
    const CH = 2048;
    const chL = f64(CH), chR = f64(CH);
    let chW = 0, chPh = 0;
    // meters
    let peak = 0, voicesShown = 0, accentLevel = 0;

    /* }}} */
    /* {{{ Oscillator helpers */

    // 4 point polyBLEP : the residual of a step smoothed by a cubic B-spline (support of 4 samples). corr4 is the
    // correction for a unit step at x samples after it (negative before), blep is the one of a step of 2, as the 2 point one was
    function tail4(a) { if (a >= 2) return 0; if (a >= 1) { const u = 2 - a; return u * u * u * u / 24; } return 0.5 - (2 * a / 3 - a * a * a / 3 + a * a * a * a / 8); }
    function corr4(x) { return x >= 0 ? -tail4(x) : tail4(-x); }
    function blep(t, dt) {
        if (t < 2 * dt) return 2 * corr4(t / dt);
        if (t > 1 - 2 * dt) return 2 * corr4((t - 1) / dt);
        return 0;
    }
    // the naive waveform at a phase, for the size of a jump at a sync
    function naive(w, p, pw) {
        if (w === 0) return 2 * p - 1;
        if (w === 1) return p < pw ? 1 : -1;
        return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    }
    // a saturation : close to tanh, exact at 0, clamped
    function sat(x) {
        if (x > 3) return 1;
        if (x < -3) return -1;
        const x2 = x * x;
        return x * (27 + x2) / (27 + 9 * x2);
    }
    // the voices run at twice the sample rate (the oscillators, and above all the nonlinear ladder, make harmonics that would
    // fold back), and a half band FIR brings them down : 63 taps, Kaiser window, more than 80 dB against what folds in the band
    const OS = 2, ISR2 = ISR / OS;
    const HB_T = 63, HB_H = HB_T - 1;
    const hbIdx = [], hbCoef = [];
    {
        const bessel = (x) => { let sum = 1, term = 1; for (let k = 1; k < 40; k++) { term *= (x / (2 * k)) * (x / (2 * k)); sum += term; } return sum; };
        const beta = 9, mid = HB_H / 2, tmp = [];
        let total = 0;
        for (let n = 0; n < HB_T; n++) {
            const m = n - mid;
            const sinc = m === 0 ? 0.5 : Math.sin(PI * m / 2) / (PI * m);
            const w = bessel(beta * Math.sqrt(1 - (m / mid) * (m / mid))) / bessel(beta);
            tmp.push(sinc * w); total += sinc * w;
        }
        for (let n = 0; n < HB_T; n++) if (Math.abs(tmp[n]) > 1e-12) { hbIdx.push(n); hbCoef.push(tmp[n] / total); }
    }
    const HB_N = hbIdx.length;
    const xL = f64(HB_H + OS * CTL), xR = f64(HB_H + OS * CTL);
    const note2inc = (n) => 440 * Math.pow(2, (n - 69) / 12) * ISR2;

    /* }}} */
    /* {{{ Voices */

    function voiceOn(note, vel, tag, unisonIndex, unisonCount) {
        // a free voice, else the oldest one in release, else the oldest
        let v = -1, best = -1;
        for (let i = 0; i < NV; i++) if (vOn[i] === 0) { v = i; break; }
        if (v < 0) { for (let i = 0; i < NV; i++) if (vOn[i] === 3 && vAge[i] > best) { best = vAge[i]; v = i; } }
        if (v < 0) { best = -1; for (let i = 0; i < NV; i++) if (vAge[i] > best) { best = vAge[i]; v = i; } }
        const wasIdle = vOn[v] === 0;
        vOn[v] = 1; vSa[v] = 1; vSf[v] = 1; vNote[v] = note; vTag[v] = tag; vVel[v] = vel; vAge[v] = 0;
        const spreadK = unisonCount > 1 ? (unisonIndex / (unisonCount - 1)) * 2 - 1 : 0;
        vDet[v] = spreadK * CUR[I.uniDetune] / 100;
        vPan[v] = unisonCount > 1 ? spreadK * CUR[I.uniSpread] : (((v & 1) ? 0.12 : -0.12));
        vTgt[v] = note;
        // glide starts from the last note, or from where the voice was
        vPitch[v] = CUR[I.glide] > 0.001 && lastNote >= 0 ? lastPitch : note;
        // the oscillators restart at a random phase : the drift of an analog one, so a chord isn't phase locked
        if (wasIdle || true) { vPa[v] = rnd() * (CUR[I.drift] > 0.01 ? 1 : 0); vPb[v] = rnd() * (CUR[I.drift] > 0.01 ? 1 : 0); vPs[v] = vPa[v]; }
        if (wasIdle) { vS1[v] = vS2[v] = vS3[v] = vS4[v] = 0; vEa[v] = 0; vEf[v] = 0; }
        else { vEf[v] = 0; }
        return v;
    }
    function noteOnVoices(note, vel, tag) {
        const n = Math.round(CUR[I.unison]);
        for (let u = 0; u < n; u++) voiceOn(note, vel, tag, u, n);
        lastNote = note; lastPitch = note;
        lfoSince = 0;
    }
    function noteOffVoices(note, tag) {
        for (let v = 0; v < NV; v++) if (vOn[v] === 1 && vNote[v] === note && vTag[v] === tag) release(v);
    }
    function release(v) { vOn[v] = 3; vSa[v] = 3; vSf[v] = 3; }
    function allOff() { for (let v = 0; v < NV; v++) if (vOn[v] === 1) release(v); }

    /* }}} */
    /* {{{ Keyboard, arpeggiator, sequencer */

    const TAG_KEY = 1, TAG_ARP = 2, TAG_SEQ = 3;

    function keyOn(note, vel) {
        physical++;
        lastKey = note;
        if (CUR[I.arpLatch] > 0.5 && CUR[I.arpOn] > 0.5 && physical === 1) held.length = 0;
        const i = held.indexOf(note); if (i >= 0) held.splice(i, 1);
        held.push(note);
        if (CUR[I.arpOn] > 0.5 || CUR[I.seqOn] > 0.5) { rebuildArp(); if (!clockOn) startClock(); return; }
        noteOnVoices(note, vel, TAG_KEY);
    }
    function keyOff(note) {
        physical = Math.max(0, physical - 1);
        if (CUR[I.arpOn] > 0.5 || CUR[I.seqOn] > 0.5) {
            if (!(CUR[I.arpLatch] > 0.5)) { const i = held.indexOf(note); if (i >= 0) held.splice(i, 1); rebuildArp(); }
            return;
        }
        const i = held.indexOf(note); if (i >= 0) held.splice(i, 1);
        noteOffVoices(note, TAG_KEY);
    }
    function rebuildArp() {
        arpList.length = 0;
        const base = held.slice();
        const mode = Math.round(CUR[I.arpMode]);
        if (mode !== 4) base.sort((a, b) => a - b);
        const oct = Math.round(CUR[I.arpOct]);
        for (let o = 0; o < oct; o++) for (let k = 0; k < base.length; k++) arpList.push(base[k] + o * 12);
        if (mode === 2 && arpList.length > 2) { for (let k = arpList.length - 2; k > 0; k--) arpList.push(arpList[k]); }
        if (mode === 1) arpList.reverse();
        if (arpIdx >= arpList.length) arpIdx = 0;
    }
    function stepSamples(odd) {
        const q = [4, 2, 1, 2 / 3][Math.round(CUR[I.arpRate])] || 1;
        const base = SR * 60 / CUR[I.bpm] / 4 * q;
        const sw = CUR[I.swing] * 0.33;
        return Math.round(base * (odd ? 1 - sw : 1 + sw));
    }
    function startClock() { clockOn = true; clockCount = 0; stepIdx = 0; arpIdx = 0; arpDir = 1; tickOdd = 0; seqPos = -1; }
    function stopClock() {
        clockOn = false;
        if (arpNote >= 0) { noteOffVoices(arpNote, TAG_ARP); arpNote = -1; }
        if (seqNote >= 0) { noteOffVoices(seqNote, TAG_SEQ); seqNote = -1; }
        seqPos = -1; arpShown = -1;
    }
    function clockTick() {
        // one step : close the previous note (unless tied), open the next
        const seqOn = CUR[I.seqOn] > 0.5, arpOn = CUR[I.arpOn] > 0.5;
        const len = stepSamples(tickOdd);
        tickOdd ^= 1;
        clockCount = len;
        if (seqOn) {
            const s = steps[stepIdx & 15];
            seqPos = stepIdx & 15;
            const prev = steps[(stepIdx + 15) & 15];
            const root = (held.length ? held[held.length - 1] : lastKey) - 12;
            const note = root + s[0];
            const tied = prev && prev[2] && seqNote >= 0;
            if (seqNote >= 0 && !tied) { noteOffVoices(seqNote, TAG_SEQ); seqNote = -1; }
            if (s[1]) {
                if (tied && seqNote >= 0 && seqNote !== note) { glideTo(seqNote, note); seqNote = note; }
                else if (!tied) { noteOnVoices(note, s[3] ? 1 : 0.65, TAG_SEQ); seqNote = note; accentLevel = s[3] ? 1 : 0; }
            }
            noteOffAt = s[2] ? -1 : Math.round(len * clamp(CUR[I.arpGate] + 0.2, 0.2, 0.95));
            stepIdx++;
        } else if (arpOn && arpList.length) {
            if (arpNote >= 0) { noteOffVoices(arpNote, TAG_ARP); arpNote = -1; }
            let n;
            if (Math.round(CUR[I.arpMode]) === 3) n = arpList[(rnd() * arpList.length) | 0];
            else { n = arpList[arpIdx % arpList.length]; arpIdx++; }
            arpShown = n;
            noteOnVoices(n, 0.85, TAG_ARP); arpNote = n;
            noteOffAt = Math.round(len * CUR[I.arpGate]);
        } else if (arpOn || seqOn) {
            stopClock();
        } else { stopClock(); }
    }
    // a tied step : the sounding voices move to the new note, with the glide
    function glideTo(oldNote, note) {
        for (let v = 0; v < NV; v++) if (vOn[v] === 1 && vTag[v] === TAG_SEQ && vNote[v] === oldNote) { vNote[v] = note; vTgt[v] = note; }
    }

    /* }}} */
    /* {{{ Commands */

    function setParam(name, value) {
        const i = INDEX[name];
        if (i === undefined) return;
        const v = clamp(+value, MIN[i], MAX[i]);
        if (v !== v) return;
        TGT[i] = v;
        if (STEPPED[i]) CUR[i] = v;
        if (name === "arpOn" || name === "seqOn") {
            const on = CUR[I.arpOn] > 0.5 || CUR[I.seqOn] > 0.5;
            if (on) { if (name === "arpOn") { allOff(); } rebuildArp(); if (!clockOn) startClock(); } else { stopClock(); }
        } else if (name === "arpMode" || name === "arpOct") rebuildArp();
        else if (name === "arpLatch" && v < 0.5) { if (physical === 0) { held.length = 0; rebuildArp(); } }
    }
    function loadPreset(n, instant) {
        const pr = PRESETS[clamp(n | 0, 0, PRESETS.length - 1)];
        const was = clockOn;
        for (let i = 0; i < NP; i++) { TGT[i] = DEF[i]; if (instant || STEPPED[i]) CUR[i] = DEF[i]; }
        const q = pr.p;
        for (const k in q) { if (k !== "seq") setParam(k, q[k]); }
        { const sq = q.seq || SEQ_DEFAULT; for (let i = 0; i < 16; i++) steps[i] = sq[i].slice(); }
        if (instant) CUR.set(TGT);
        if (!(CUR[I.arpOn] > 0.5 || CUR[I.seqOn] > 0.5)) { if (was) stopClock(); }
        else { rebuildArp(); if (!clockOn) startClock(); }
        // a preset plays on its own tempo
        return pr;
    }
    // a MIDI message as bytes : notes with their velocity, the pitch bend, the mod wheel (CC 1), all notes off (CC 123)
    function midi(d) {
        if (!d || d.length < 1) return;
        const st = d[0] & 0xF0, a = d[1] | 0, b = d[2] | 0;
        if (st === 0x90 && b > 0) keyOn(a, clamp(b / 127, 0.01, 1));
        else if (st === 0x80 || st === 0x90) keyOff(a);
        else if (st === 0xE0) bendT = clamp(((b << 7 | a) - 8192) / 8192, -1, 1);
        else if (st === 0xB0) { if (a === 1) modT = b / 127; else if (a === 123 || a === 120) { allOff(); held.length = 0; physical = 0; } }
    }
    function cmd(c) {
        switch (c.op) {
            case "on": keyOn(c.note | 0, c.vel === undefined ? 0.8 : clamp(+c.vel, 0.01, 1)); break;
            case "off": keyOff(c.note | 0); break;
            case "set": { const p = c.p || {}; for (const k in p) setParam(k, p[k]); break; }
            case "preset": loadPreset(c.n, !!c.instant); break;
            case "step": { const i = c.i & 15, s = steps[i]; if (c.n !== undefined) s[0] = clamp(c.n | 0, -24, 24); if (c.gate !== undefined) s[1] = c.gate ? 1 : 0; if (c.tie !== undefined) s[2] = c.tie ? 1 : 0; if (c.acc !== undefined) s[3] = c.acc ? 1 : 0; break; }
            case "bend": bendT = clamp(+c.v, -1, 1); break;
            case "mod": modT = clamp(+c.v, 0, 1); break;
            case "midi": midi(c.d); break;
            case "panic": allOff(); for (let v = 0; v < NV; v++) vOn[v] = 0; held.length = 0; physical = 0; stopClock(); break;
            case "release": allOff(); held.length = 0; physical = 0; if (arpNote >= 0 || seqNote >= 0 || clockOn) stopClock(); break;
        }
    }

    /* }}} */
    /* {{{ Audio */

    const OUTG = 1.0;

    function process(outL, outR, n) {
        let pos = 0;
        while (pos < n) {
            let len = Math.min(CTL, n - pos);
            // the clock : a chunk ends at the next event
            if (clockOn) {
                if (noteOffAt >= 0 && noteOffAt < len) { len = Math.max(1, noteOffAt); }
                if (clockCount > 0 && clockCount < len) len = Math.max(1, clockCount);
            }
            chunk(outL, outR, pos, len);
            pos += len;
            if (clockOn) {
                if (noteOffAt >= 0) { noteOffAt -= len; if (noteOffAt <= 0) { noteOffAt = -1; if (CUR[I.seqOn] > 0.5) { if (seqNote >= 0) { noteOffVoices(seqNote, TAG_SEQ); seqNote = -1; } } else if (arpNote >= 0) { noteOffVoices(arpNote, TAG_ARP); arpNote = -1; } } }
                clockCount -= len;
                if (clockCount <= 0) clockTick();
            }
        }
    }

    function chunk(outL, outR, pos, len) {
        const cs = 1 - Math.exp(-len * ISR / 0.012);
        for (let i = 0; i < NP; i++) if (!STEPPED[i]) CUR[i] += (TGT[i] - CUR[i]) * cs;

        // LFO : one for all the voices
        lfoSince += len * ISR;
        const lfoFadeNow = CUR[I.lfoDelay] > 0.001 ? clamp((lfoSince - 0.0) / CUR[I.lfoDelay], 0, 1) : 1;
        const prevPh = lfoPh;
        lfoPh += CUR[I.lfoRate] * len * ISR;
        if (lfoPh >= 1) { lfoPh -= 1; lfoSH = srnd(); }
        const sh = Math.round(CUR[I.lfoShape]);
        const lp = lfoPh;
        lfoVal = (sh === 0 ? Math.sin(lp * TAU) : sh === 1 ? (lp < 0.5 ? 4 * lp - 1 : 3 - 4 * lp) : sh === 2 ? 1 - 2 * lp : sh === 3 ? (lp < 0.5 ? 1 : -1) : lfoSH) * lfoFadeNow;

        const wA = Math.round(CUR[I.waveA]), wB = Math.round(CUR[I.waveB]), sync = CUR[I.sync] > 0.5;
        const pwA0 = CUR[I.pwA], pwB0 = CUR[I.pwB];
        const levA = CUR[I.levA], levB = CUR[I.levB], levSub = CUR[I.levSub], levN = CUR[I.levNoise];
        const res = CUR[I.res], kRes = res * 4.35, drv = 1 + CUR[I.drive] * 3.5;
        const keytrack = CUR[I.keytrack], envAmt = CUR[I.envAmt], cutBase = CUR[I.cutoff];
        bendC += (bendT - bendC) * cs * 2; modC += (modT - modC) * cs * 2;
        const bendSemi = bendC * CUR[I.bendRange];
        const lfoPitch = lfoVal * (CUR[I.lfoPitch] + modC * 0.7), lfoCut = lfoVal * (CUR[I.lfoCut] + modC * 1.2), lfoPwm = lfoVal * CUR[I.lfoPwm];
        const lfoAmpG = 1 - CUR[I.lfoAmp] * (0.5 - 0.5 * lfoVal);
        const pmEF = CUR[I.pmEnvFreq], pmEP = CUR[I.pmEnvPwm], pmBF = CUR[I.pmBFreq], pmBC = CUR[I.pmBCut];
        const tune = CUR[I.tune] / 100, drift = CUR[I.drift], velSens = CUR[I.velSens];
        const rangeA = Math.round(CUR[I.rangeA]) * 12, rangeB = Math.round(CUR[I.rangeB]) * 12 + CUR[I.semiB] + CUR[I.fineB] / 100;
        const glide = CUR[I.glide], gcoef = glide > 0.001 ? 1 - Math.exp(-len * ISR / (glide * 0.35)) : 1;
        const aA = CUR[I.aA], aD = CUR[I.aD], aS = CUR[I.aS], aR = CUR[I.aR], fA = CUR[I.fA], fD = CUR[I.fD], fS = CUR[I.fS], fR = CUR[I.fR];
        const dlen = len * ISR;

        const len2 = OS * len;
        for (let i = 0; i < len2; i++) { xL[HB_H + i] = 0; xR[HB_H + i] = 0; }
        let active = 0;
        for (let v = 0; v < NV; v++) {
            if (vOn[v] === 0) continue;
            active++;
            vAge[v] += dlen;
            // drift : a slow random walk of the pitch and of the cutoff, plus a fixed tolerance
            if (rnd() < dlen * 0.9) { vDt1[v] = srnd(); }
            if (rnd() < dlen * 0.7) { vDt2[v] = srnd(); }
            vDr1[v] += (vDt1[v] - vDr1[v]) * (dlen * 0.8);
            vDr2[v] += (vDt2[v] - vDr2[v]) * (dlen * 0.8);
            const driftSemi = drift * (vDr1[v] * 0.06 + vTolP[v] * 0.035), driftCut = drift * (vDr2[v] * 0.08 + vTolC[v] * 0.05);

            // envelopes : exponential segments, each with its own stage
            let ea = vEa[v], ef = vEf[v];
            const tol = 1 + drift * 0.1 * vTolT[v];
            const sa = vSa[v], sf = vSf[v];
            if (sa === 1) { ea += (1.2 - ea) * (1 - Math.exp(-dlen / (aA * tol / 1.79))); if (ea >= 1) { ea = 1; vSa[v] = 2; } }
            else if (sa === 2) ea += (aS - ea) * (1 - Math.exp(-dlen / (aD * tol / 4.6)));
            else { ea -= ea * (1 - Math.exp(-dlen / (aR * tol / 4.6))); if (ea < 0.0003) { vOn[v] = 0; vEa[v] = 0; vEf[v] = 0; continue; } }
            if (sf === 1) { ef += (1.2 - ef) * (1 - Math.exp(-dlen / (fA * tol / 1.79))); if (ef >= 1) { ef = 1; vSf[v] = 2; } }
            else if (sf === 2) ef += (fS - ef) * (1 - Math.exp(-dlen / (fD * tol / 4.6)));
            else ef -= ef * (1 - Math.exp(-dlen / (fR * tol / 4.6)));
            const eaPrev = vEa[v];
            vEa[v] = ea; vEf[v] = ef;

            // pitch
            vPitch[v] += (vTgt[v] - vPitch[v]) * gcoef;
            const base = vPitch[v] + vDet[v] + tune + driftSemi + bendSemi;
            const incA0 = note2inc(base + rangeA + lfoPitch + pmEF * ef);
            let incB = note2inc(base + rangeB + lfoPitch);
            const pwA = clamp(pwA0 + lfoPwm * 1 + pmEP * ef, 0.04, 0.96), pwB = clamp(pwB0 + lfoPwm * 0.7, 0.04, 0.96);
            const velG = (1 - velSens) + velSens * vVel[v];
            // cutoff
            const keyOct = keytrack * (vPitch[v] - 60) / 12;
            const cutOct = envAmt * ef + lfoCut + keyOct + driftCut;
            let cut = cutBase * Math.pow(2, cutOct);
            const gain = ea * velG * lfoAmpG;
            const gainPrev = eaPrev * velG * lfoAmpG;

            // per sample
            let pa = vPa[v], pb = vPb[v], ps = vPs[v], bPrev = vBprev[v];
            let s1 = vS1[v], s2 = vS2[v], s3 = vS3[v], s4 = vS4[v];
            let pendA = 0, skipB = vSkip[v], obp = vObp[v], p1 = vP1[v], p2 = vP2[v];
            const panR = clamp(0.5 + vPan[v] * 0.5, 0, 1), panL = 1 - panR;
            const gPanL = Math.sqrt(panL), gPanR = Math.sqrt(panR);
            const staticG = pmBC === 0;
            let g = 0, G = 0, a1 = 0, G4 = 0;
            if (staticG) { cut = clamp(cut, 20, Math.min(NYQ, 18000)); g = Math.tan(PI * cut * ISR2); G = g / (1 + g); a1 = 1 - G; G4 = G * G * G * G; }
            const comp = 1 + kRes * 0.28;
            const dg = (gain - gainPrev) / len2;
            let gcur = gainPrev;
            for (let i = 0; i < len2; i++) {
                // oscillator A, the master
                const dtA = incA0 * (1 + pmBF * bPrev);
                let oa;
                if (wA === 0) oa = 2 * pa - 1 - blep(pa, dtA);
                else if (wA === 1) oa = (pa < pwA ? 1 : -1) + blep(pa, dtA) - blep(pa - pwA < 0 ? pa - pwA + 1 : pa - pwA, dtA);
                else oa = pa < 0.5 ? 4 * pa - 1 : 3 - 4 * pa;
                oa += pendA; pendA = 0;
                // oscillator B, the slave
                let ob;
                const bb = skipB > 0 ? 0 : blep(pb, incB);       // the edge at phase 0 of a slave that was just reset by the sync is the sync's, not its own
                if (skipB > 0) skipB--;
                if (wB === 0) ob = 2 * pb - 1 - bb;
                else if (wB === 1) ob = (pb < pwB ? 1 : -1) + bb - blep(pb - pwB < 0 ? pb - pwB + 1 : pb - pwB, incB);
                else ob = pb < 0.5 ? 4 * pb - 1 : 3 - 4 * pb;
                ob += p1; p1 = p2; p2 = 0;
                // the slave is played one sample late : a sync reset corrects the two samples before it, one of them already computed
                                // the sub : a square an octave under A
                const incS = dtA * 0.5;
                const os = (ps < 0.5 ? 1 : -1) + blep(ps, incS) - blep(ps < 0.5 ? ps + 0.5 : ps - 0.5, incS);
                bPrev = ob;
                nz ^= nz << 13; nz ^= nz >>> 17; nz ^= nz << 5;
                const noise = ((nz >>> 0) * 2.3283064365386963e-10) * 2 - 1;

                // advance : the sync, with a BLEP at the instant of the reset of B
                let na = pa + dtA, nb = pb + incB;
                if (na >= 1) {
                    na -= 1;
                    if (sync) {
                        const f = 1 - na / dtA;                    // when the wrap happens, in samples after this one
                        const pj = (pb + f * incB) % 1;
                        const D = naive(wB, 0, pwB) - naive(wB, pj, pwB);
                        // the step of the reset, smoothed over 2 samples before and 2 after
                        obp += D * corr4(-(f + 1)); ob += D * corr4(-f);
                        p1 += D * corr4(1 - f); p2 += D * corr4(2 - f);
                        // the edges of the slave (its wrap, and the falling edge of a pulse) : one that came before the reset in this
                        // interval keeps its after-part (its before-part is in ob already), one that the reset cancels was smoothed into the
                        // samples before it by mistake : take it back. So a reset that lands on an edge of its own is one step, not two.
                        if (wB !== 2) {
                            for (let e = 0; e < (wB === 1 ? 2 : 1); e++) {
                                const pe = e === 0 ? 0 : pwB, De = wB === 0 ? -2 : (e === 0 ? 2 : -2);
                                let fw = (pe - pb) / incB; if (pe <= pb) fw = (pe - pb + 1) / incB;
                                if (fw <= f) { p1 += De * corr4(1 - fw); p2 += De * corr4(2 - fw); }
                                else { ob -= De * corr4(-fw); obp -= De * corr4(-(fw + 1)); }
                            }
                        }
                        nb = (1 - f) * incB; skipB = 2;
                    }
                }
                if (nb >= 1) nb -= 1;
                let nsub = ps + incS; if (nsub >= 1) nsub -= 1;
                pa = na; pb = nb; ps = nsub;

                const obOut = obp; obp = ob;
                // mixer, then the ladder
                let x = (oa * levA + obOut * levB + os * levSub * 0.8 + noise * levN) * 0.32;
                if (!staticG) {
                    const cc = clamp(cutBase * Math.pow(2, cutOct + pmBC * bPrev), 20, Math.min(NYQ, 18000));
                    g = Math.tan(PI * cc * ISR2); G = g / (1 + g); a1 = 1 - G; G4 = G * G * G * G;
                }
                x = sat(x * drv * 1.4) / drv * comp;
                const S = (G * G * G * s1 + G * G * s2 + G * s3 + s4) * a1;
                let u = (x - kRes * S) / (1 + kRes * G4);
                u = sat(u * 1.2) / 1.2;
                let y1 = G * u + a1 * s1; const t1 = y1; s1 = 2 * y1 - s1;
                const i2 = sat(t1);
                let y2 = G * i2 + a1 * s2; s2 = 2 * y2 - s2;
                const i3 = sat(y2);
                let y3 = G * i3 + a1 * s3; s3 = 2 * y3 - s3;
                const i4 = sat(y3);
                const y4 = G * i4 + a1 * s4; s4 = 2 * y4 - s4;
                gcur += dg;
                const o = y4 * gcur * OUTG;
                xL[HB_H + i] += o * gPanL;
                xR[HB_H + i] += o * gPanR;
            }
            vPa[v] = pa; vPb[v] = pb; vPs[v] = ps; vBprev[v] = bPrev; vObp[v] = obp; vP1[v] = p1; vP2[v] = p2; vSkip[v] = skipB;
            vS1[v] = Math.abs(s1) < 1e-20 ? 0 : s1; vS2[v] = Math.abs(s2) < 1e-20 ? 0 : s2; vS3[v] = Math.abs(s3) < 1e-20 ? 0 : s3; vS4[v] = Math.abs(s4) < 1e-20 ? 0 : s4;
        }
        voicesShown = active;
        // down to the sample rate : the output i is the newest sample of the pair 2i, 2i+1
        for (let i = 0; i < len; i++) {
            const e = OS * i + 1;
            let l = 0, rr = 0;
            for (let k = 0; k < HB_N; k++) { const c = hbCoef[k], ix = e + HB_H - hbIdx[k] - (HB_H - HB_H) ; l += c * xL[ix]; rr += c * xR[ix]; }
            outL[pos + i] = l; outR[pos + i] = rr;
        }
        xL.copyWithin(0, len2, len2 + HB_H); xR.copyWithin(0, len2, len2 + HB_H);

        // chorus, volume, soft output
        const vol = CUR[I.vol], mix = CUR[I.chorus], crate = CUR[I.chorusRate];
        for (let i = 0; i < len; i++) {
            const l = outL[pos + i], r = outR[pos + i];
            chL[chW] = l; chR[chW] = r;
            chPh += crate * ISR; if (chPh >= 1) chPh -= 1;
            const m1 = 0.5 + 0.5 * Math.sin(chPh * TAU), m2 = 0.5 + 0.5 * Math.sin((chPh + 0.33) * TAU);
            const d1 = (0.011 + 0.0045 * m1) * SR, d2 = (0.013 + 0.0045 * m2) * SR;
            let rp1 = chW - d1; if (rp1 < 0) rp1 += CH;
            let rp2 = chW - d2; if (rp2 < 0) rp2 += CH;
            const i1 = rp1 | 0, f1 = rp1 - i1, j1 = (i1 + 1) % CH, i2 = rp2 | 0, f2 = rp2 - i2, j2 = (i2 + 1) % CH;
            const wl = chL[i1] * (1 - f1) + chL[j1] * f1, wr = chR[i2] * (1 - f2) + chR[j2] * f2;
            const cl = l + mix * 0.7 * (wr - l * 0.0), cr = r + mix * 0.7 * (wl - r * 0.0);
            chW = (chW + 1) % CH;
            const ol = sat(cl * vol * 0.9) * 0.95, or = sat(cr * vol * 0.9) * 0.95;
            outL[pos + i] = ol; outR[pos + i] = or;
            const ap = Math.abs(ol) > Math.abs(or) ? Math.abs(ol) : Math.abs(or);
            if (ap > peak) peak = ap;
        }
    }

    /* }}} */

    return {
        sampleRate: SR, params: PARAMS, names: NAMES, presets: PRESETS,
        cmd, process,
        // what the panel shows : level, voices in use, the step of the sequencer, the note of the arpeggiator
        meter() { const m = { peak, voices: voicesShown, step: clockOn && CUR[I.seqOn] > 0.5 ? seqPos : -1, arp: clockOn && CUR[I.arpOn] > 0.5 ? arpShown : -1, held: held.length }; peak = 0; return m; },
        get(name) { return CUR[INDEX[name]]; },
        steps: () => steps.map((s) => s.slice())
    };
}

if (typeof module !== "undefined" && module.exports) module.exports = PolySynth;
