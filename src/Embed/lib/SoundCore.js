/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    SoundCore : the DSP of the procedural sound engine (see Sound.js for the API of the applications).

    One function, with no dependency and no free variable : its source is what is given to the audio thread
    (a function crosses threads as its text), and the same code renders offline with nidium-server
    (tools/sound/render.js), which is how it is tested.

        const engine = SoundCore(44100);
        engine.cmd({ op: "hit", name: "impact", p: { intensity: 0.8 } });
        engine.process(left, right, frames);        // two Float32Array

    Everything is generated : subtractive, FM and wavetable voices, modal resonators, grains, noise textures
    and an engine model, mixed on four buses (sfx, ui, music, amb) with three sends (chorus, delay, FDN
    reverb), then a compressor, a saturation and a limiter on the master.

    process() allocates nothing : what a block needs exists before (pools, typed arrays). The work is done in
    chunks of at most CTL samples : envelopes, LFOs, the modulation matrix and the coefficients of the filters
    are computed once per chunk, and a chunk ends where the next event starts, so events are sample accurate.
    Random numbers come from seeded generators : the same commands give the same samples.
*/

function SoundCore(sampleRate, options) {
    "use strict";

    const opt = options || {};
    const SR = sampleRate > 0 ? sampleRate : 44100;
    const ISR = 1 / SR;
    const TAU = 6.283185307179586;
    const PI = 3.141592653589793;
    const CTL = 32;
    const NYQ = SR * 0.45;
    const MAX_VOICES = opt.voices || 40;
    const MAX_MODAL = opt.modal || 16;
    const MAX_SPATIAL = opt.spatial || 16;
    const SOUND_SPEED = 343;

    const clamp = (x, a, b) => x < a ? a : (x > b ? b : x);
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const dbToGain = (d) => Math.pow(10, d / 20);
    const num = (v, d) => (typeof v === "number" && v === v) ? v : d;

    /* {{{ Random numbers */

    // xorshift32 : a function returning a float in [0, 1)
    function Rng(seed) {
        let s = (seed | 0) || 0x9E3779B9;
        const f = function() {
            s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
            return (s >>> 0) * 2.3283064365386963e-10;
        };
        f.seed = (n) => { s = (n | 0) || 0x9E3779B9; };
        f.range = (a, b) => a + (b - a) * f();
        f.int = (n) => (f() * n) | 0;
        f.pick = (arr) => arr[(f() * arr.length) | 0];
        f.bi = () => f() * 2 - 1;
        f.next = () => { f(); return s; };
        return f;
    }

    let rng = Rng(opt.seed || 0x1234567);

    // a seed for a noise source : two states that follow each other would give the same noise, one sample apart
    const newSeed = () => (Math.imul(rng.next(), 0x9E3779B1) ^ 0x5bd1e995) || 1;

    /*
        The noise of the sources is the same xorshift, written in their loops : ns ^= ns << 13; ...
        Only shifts and xors : SpiderMonkey compiles an addition of integers that can overflow with a check,
        and a generator that overflows at each sample (a * ns + c) keeps the whole function out of Ion.
    */

    /* }}} */

    /* {{{ Tables */

    const SIN_N = 4096, SIN_M = SIN_N - 1;
    const SIN = new Float32Array(SIN_N + 1);
    for (let i = 0; i <= SIN_N; i++) SIN[i] = Math.sin(i / SIN_N * TAU);

    // sine of a phase in turns, any value (Math.floor() is slow where a negative zero can come out)
    function sinT(p) {
        p -= p | 0;
        if (p < 0) p += 1;
        const x = p * SIN_N, i = x | 0, a = SIN[i];
        return a + (SIN[i + 1] - a) * (x - i);
    }

    // tanh, by a rational approximation
    function sat(x) {
        if (x > 3) return 1;
        if (x < -3) return -1;
        const x2 = x * x;
        return x * (27 + x2) / (27 + 9 * x2);
    }

    // band limited step, for the saw and the square
    function blep(t, dt) {
        if (t < dt) { t /= dt; return t + t - t * t - 1; }
        if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
        return 0;
    }

    const W_SIN = 0, W_TRI = 1, W_SAW = 2, W_SQ = 3, W_SH = 4;

    function osc(w, p, dp, pw) {
        if (w === W_SAW) return 2 * p - 1 - blep(p, dp);
        if (w === W_SQ) {
            let v = (p < pw ? 1 : -1) + blep(p, dp), p2 = p - pw;
            if (p2 < 0) p2 += 1;
            return v - blep(p2, dp) - (2 * pw - 1);
        }
        if (w === W_TRI) return 4 * Math.abs(p - 0.5) - 1;
        const x = p * SIN_N, i = x | 0, a = SIN[i];
        return a + (SIN[i + 1] - a) * (x - i);
    }

    /*
        Wavetables : a set is a list of frames a voice morphs between, a frame is one cycle at 9 levels of
        detail (256 harmonics, then half as many at each level), read at the level that doesn't alias.
    */
    const WT_N = 1024, WT_LEVELS = 9;
    const WT_SIN = new Float32Array(WT_N);
    for (let i = 0; i < WT_N; i++) WT_SIN[i] = Math.sin(i / WT_N * TAU);

    function wtFrame(amp, phase) {
        const mips = [];
        let scale = 0;
        for (let l = 0; l < WT_LEVELS; l++) {
            const t = new Float32Array(WT_N + 1), hmax = Math.max(1, 256 >> l);
            for (let h = 1; h <= hmax; h++) {
                const a = amp(h);
                if (a === 0) continue;
                const ph = phase ? ((phase(h) * WT_N) | 0) : 0;
                for (let i = 0; i < WT_N; i++) t[i] += a * WT_SIN[(i * h + ph) & (WT_N - 1)];
            }
            if (l === 0) {
                let pk = 0;
                for (let i = 0; i < WT_N; i++) pk = Math.max(pk, Math.abs(t[i]));
                scale = pk > 0 ? 1 / pk : 1;
            }
            for (let i = 0; i < WT_N; i++) t[i] *= scale;
            t[WT_N] = t[0];
            mips.push(t);
        }
        return mips;
    }

    const formant = (h, f0, list) => {
        let a = 0;
        const f = h * f0;
        for (let i = 0; i < list.length; i += 3) {
            const d = (f - list[i]) / list[i + 1];
            a += list[i + 2] * Math.exp(-d * d);
        }
        return a / (1 + h * 0.05);
    };

    const WT_SETS = {};
    const WT_NAMES = ["analog", "vox", "digital", "glass", "organ"];
    (function buildWavetables() {
        const r = Rng(77);
        WT_SETS.analog = [
            wtFrame((h) => h === 1 ? 1 : 0),
            wtFrame((h) => (h & 1) ? 1 / (h * h) : 0, (h) => (h & 2) ? 0.5 : 0),
            wtFrame((h) => 1 / h),
            wtFrame((h) => (h & 1) ? 1 / h : 0),
            wtFrame((h) => Math.sin(h * PI * 0.2) / h)
        ];
        const vowels = [
            [730, 90, 1, 1090, 110, 0.5, 2440, 160, 0.25],     // a
            [530, 80, 1, 1840, 120, 0.45, 2480, 160, 0.25],    // e
            [270, 60, 1, 2290, 130, 0.35, 3010, 180, 0.2],     // i
            [570, 80, 1, 840, 100, 0.6, 2410, 160, 0.15],      // o
            [300, 60, 1, 870, 90, 0.45, 2240, 160, 0.1]        // u
        ];
        WT_SETS.vox = vowels.map((v) => wtFrame((h) => formant(h, 110, v)));
        WT_SETS.digital = [];
        for (let k = 0; k < 6; k++) {
            const hs = new Float32Array(257);
            for (let j = 0; j < 4 + k * 3; j++) hs[1 + r.int(8 + k * 12)] = r.range(0.2, 1);
            hs[1] = 1;
            WT_SETS.digital.push(wtFrame((h) => hs[h]));
        }
        WT_SETS.glass = [
            wtFrame((h) => [0, 1, 0, 0.3, 0, 0, 0.5, 0, 0, 0.2, 0, 0.35, 0, 0, 0, 0, 0.15][h] || 0),
            wtFrame((h) => [0, 1, 0.1, 0, 0.5, 0, 0, 0.4, 0, 0, 0, 0.3, 0, 0, 0.25, 0, 0, 0, 0, 0.2][h] || 0),
            wtFrame((h) => (h === 1 || h === 5 || h === 9 || h === 14 || h === 22 || h === 31) ? 1 / Math.sqrt(h) : 0),
            wtFrame((h) => (h % 7 === 1 || h % 11 === 3) ? 1 / Math.sqrt(h) : 0)
        ];
        const bars = [[1, 8, 0, 0, 0, 0, 0, 0], [8, 8, 8, 0, 0, 0, 0, 0], [8, 6, 8, 4, 0, 2, 0, 3], [8, 8, 8, 8, 8, 8, 8, 8]];
        const barH = [1, 2, 3, 4, 6, 8, 10, 16];
        WT_SETS.organ = bars.map((b) => wtFrame((h) => {
            const i = barH.indexOf(h);
            return i < 0 ? 0 : b[i] / 8;
        }));
    })();

    /* }}} */

    /* {{{ Scratch buffers, buses */

    const M = new Float32Array(CTL);              // what a mono source renders
    const SL = new Float32Array(CTL), SR_ = new Float32Array(CTL);    // what a stereo source renders
    const X = new Float32Array(CTL);              // exciter of the modal voices

    const BUS_NAMES = { sfx: 0, ui: 1, music: 2, amb: 3 };
    const NBUS = 4;
    const BUSL = [], BUSR = [];
    for (let i = 0; i < NBUS; i++) { BUSL.push(new Float32Array(CTL)); BUSR.push(new Float32Array(CTL)); }
    const RVL = new Float32Array(CTL), RVR = new Float32Array(CTL);
    const DLL = new Float32Array(CTL), DLR = new Float32Array(CTL);
    const CHL = new Float32Array(CTL), CHR = new Float32Array(CTL);
    const OL = new Float32Array(CTL), OR = new Float32Array(CTL);

    /* }}} */

    /* {{{ Envelope */

    const DT_CTL = CTL * ISR;

    class Env {
        constructor() { this.v = 0; this.st = 0; this.a = 0.01; this.d = 0.1; this.s = 1; this.r = 0.1; this.kd = 0; this.kr = 0; }

        on(a, d, s, r) {
            this.a = a > 1e-4 ? a : 1e-4;
            this.d = d > 1e-3 ? d : 1e-3;
            this.s = s;
            this.st = 1;
            // what a whole chunk multiplies by, which is what almost every tick is
            this.kd = Math.exp(-DT_CTL * 5 / this.d);
            this.setRelease(r);
        }

        setRelease(r) {
            this.r = r > 1e-3 ? r : 1e-3;
            this.kr = Math.exp(-DT_CTL * 5 / this.r);
        }

        off() { if (this.st) this.st = 4; }

        tick(dt) {
            switch (this.st) {
                case 1:
                    this.v += dt / this.a;
                    if (this.v >= 1) { this.v = 1; this.st = 2; }
                    break;
                case 2:
                    this.v = this.s + (this.v - this.s) * (dt === DT_CTL ? this.kd : Math.exp(-dt * 5 / this.d));
                    if (this.v - this.s < 1e-4) { this.v = this.s; this.st = this.s > 0 ? 3 : 0; }
                    break;
                case 4:
                    this.v *= dt === DT_CTL ? this.kr : Math.exp(-dt * 5 / this.r);
                    if (this.v < 1e-4) { this.v = 0; this.st = 0; }
                    break;
            }
            return this.v;
        }
    }

    /* }}} */

    /* {{{ Patches */

    const K_VA = 0, K_FM = 1, K_WT = 2;
    const F_NONE = 0, F_LP = 1, F_BP = 2, F_HP = 3, F_NOTCH = 4;
    const N_WHITE = 0, N_PINK = 1, N_BROWN = 2;
    const MOD_SRC = { lfo1: 0, lfo2: 1, env2: 2, vel: 3, key: 4, rnd: 5, env1: 6 };
    const MOD_DST = { pitch: 0, cut: 1, amp: 2, pan: 3, pw: 4, index: 5, pos: 6 };
    const ENUMS = {
        kind: { va: K_VA, fm: K_FM, wt: K_WT },
        wave: { sin: W_SIN, sine: W_SIN, tri: W_TRI, saw: W_SAW, sq: W_SQ, square: W_SQ, sh: W_SH },
        ft: { none: F_NONE, lp: F_LP, bp: F_BP, hp: F_HP, notch: F_NOTCH },
        color: { white: N_WHITE, pink: N_PINK, brown: N_BROWN },
        bus: BUS_NAMES
    };
    ENUMS.wave2 = ENUMS.l1w = ENUMS.l2w = ENUMS.wave;

    /*
        The numbers of a patch. A voice copies them when a note starts, then the note overrides the ones it
        gives, so a recipe changes any of them per note.
    */
    const PATCH = {
        kind: K_VA,
        // oscillators : A (wave, unison), B (wave2, mix2, semi2, det2 in cents), a sine one octave below, noise
        wave: W_SAW, pw: 0.5, uni: 1, spread: 12, wave2: W_SAW, mix2: 0, semi2: 0, det2: 0, sub: 0,
        noise: 0, color: N_WHITE, level: 1,
        // FM : operator 2 modulates operator 1 (with feedback), which modulates the carrier. Indexes in radians
        cratio: 1, ratio1: 1, index1: 0, fb: 0, ratio2: 1, index2: 0, idxEnv: 0,
        // wavetable : a set, and a position among its frames
        table: 0, pos: 0,
        // filter : cutoff in Hz, moved by the second envelope (envAmt, in octaves) and the key (0 to 1)
        ft: F_LP, cut: 20000, res: 0.707, envAmt: 0, key: 0, drive: 0,
        // envelopes : amplitude (a d s r), filter and modulation (fa fd fs fr), pitch (pEnv semitones, pDec)
        a: 0.005, d: 0.1, s: 1, r: 0.1, fa: 0.005, fd: 0.2, fs: 0, fr: 0.2, pEnv: 0, pDec: 0.05,
        // LFOs : rate in Hz, wave, time to fade in
        l1r: 5, l1w: W_SIN, l1d: 0, l2r: 0.3, l2w: W_SIN, l2d: 0,
        // output
        gain: 0.5, pan: 0, rev: 0, del: 0, cho: 0, bus: 0, dur: 0
    };
    const PATCH_KEYS = Object.keys(PATCH);
    const patches = {};

    function enumValue(key, v) {
        if (typeof v !== "string") return v;
        if (key === "table") return Math.max(0, WT_NAMES.indexOf(v));
        const e = ENUMS[key];
        return e && e[v] !== undefined ? e[v] : 0;
    }

    // { wave: "saw", cut: 800, mod: [["lfo1", "pitch", 0.1]] } -> numbers only
    function compilePatch(def) {
        const p = {};
        for (let i = 0; i < PATCH_KEYS.length; i++) {
            const k = PATCH_KEYS[i];
            p[k] = def[k] !== undefined ? +enumValue(k, def[k]) : PATCH[k];
        }
        const mod = def.mod || [];
        p.mod = new Float32Array(mod.length * 3);
        for (let i = 0; i < mod.length; i++) {
            p.mod[i * 3] = MOD_SRC[mod[i][0]] || 0;
            p.mod[i * 3 + 1] = MOD_DST[mod[i][1]] || 0;
            p.mod[i * 3 + 2] = mod[i][2];
        }
        return p;
    }

    function definePatch(name, def) {
        patches[name] = compilePatch(def);
        return patches[name];
    }

    /* }}} */

    /* {{{ Mixing fields shared by every source */

    function mixInit(s) {
        s.alive = false;
        s.bus = 0; s.gain = 1; s.pan = 0; s.rev = 0; s.del = 0; s.cho = 0;
        s.gL = 0; s.gR = 0; s.fresh = true;
        s.fade = 1; s.fadeTo = 1; s.fadeTime = 0.1;
        s.sp = null; s.grp = null;
    }

    function mixReset(s) {
        s.bus = 0; s.gain = 1; s.pan = 0; s.rev = 0; s.del = 0; s.cho = 0;
        s.fresh = true; s.fade = 1; s.fadeTo = 1; s.fadeTime = 0.1;
        s.grp = null;
    }

    /* }}} */

    /* {{{ Voice : subtractive, FM or wavetable */

    class Voice {
        constructor(seed) {
            mixInit(this);
            for (let i = 0; i < PATCH_KEYS.length; i++) this[PATCH_KEYS[i]] = PATCH[PATCH_KEYS[i]];
            this.mod = null;
            this.e1 = new Env(); this.e2 = new Env();
            this.ph = new Float32Array(8);
            this.det = new Float32Array(8);
            this.srcv = new Float32Array(8);
            this.phB = 0; this.phS = 0; this.ph1 = 0; this.ph2 = 0; this.fbz = 0;
            this.freq = 440; this.midi = 69; this.vel = 1; this.age = 0; this.gate = 0;
            this.pe = 0; this.l1p = 0; this.l2p = 0; this.l1v = 0; this.l2v = 0;
            this.ic1 = 0; this.ic2 = 0; this.amp = 0;
            this.fOct = -1e9; this.fCut = 0; this.fa1 = 0; this.fa2 = 0; this.fa3 = 0; this.fkq = 0; this.panMod = 0;
            this.ns = (seed | 0) || 1; this.b0 = 0; this.b1 = 0; this.b2 = 0; this.br = 0;
            this.id = 0;
        }

        start(patch, freq, vel, dur, ov) {
            mixReset(this);
            for (let i = 0; i < PATCH_KEYS.length; i++) {
                const k = PATCH_KEYS[i];
                this[k] = patch[k];
            }
            this.mod = patch.mod;
            if (ov) {
                for (const k in ov) {
                    if (PATCH[k] !== undefined) this[k] = +enumValue(k, ov[k]);
                }
            }
            this.bus = this.bus | 0;
            this.freq = freq;
            this.midi = 69 + 12 * Math.log2(freq / 440);
            this.vel = vel;
            this.age = 0;
            // without a duration, a patch that sustains is held for its attack and decay : nobody can release it
            this.gate = dur > 0 ? dur : (this.dur > 0 ? this.dur : (this.s > 0 ? this.a + this.d : -1));
            this.pe = 1;
            this.l1p = 0; this.l2p = 0;
            this.l1v = rng.bi(); this.l2v = rng.bi();
            this.srcv[5] = rng.bi();
            this.ic1 = 0; this.ic2 = 0; this.amp = 0; this.fbz = 0;
            this.fOct = -1e9; this.panMod = 0;
            this.uni = clamp(this.uni | 0, 1, 7);
            for (let u = 0; u < this.uni; u++) {
                // unison : phases spread at random, detune spread evenly around the note
                this.ph[u] = this.uni > 1 ? rng() : 0;
                const d = this.uni > 1 ? (u / (this.uni - 1) * 2 - 1) : 0;
                this.det[u] = Math.pow(2, d * this.spread / 1200);
            }
            this.phB = this.mix2 > 0 ? rng() : 0;
            this.phS = 0; this.ph1 = 0; this.ph2 = 0;
            this.e1.v = 0; this.e2.v = 0;
            this.e1.on(this.a, this.d, this.s, this.r);
            this.e2.on(this.fa, this.fd, this.fs, this.fr);
            this.alive = true;
        }

        release() { this.e1.off(); this.e2.off(); this.gate = -1; }

        lfo(w, p, held) {
            if (w === W_SIN) return sinT(p);
            if (w === W_TRI) return 4 * Math.abs(p - 0.5) - 1;
            if (w === W_SAW) return 1 - 2 * p;
            if (w === W_SQ) return p < 0.5 ? 1 : -1;
            return held;
        }

        render(n) {
            const dt = n * ISR;
            this.age += dt;
            if (this.gate > 0) {
                this.gate -= dt;
                if (this.gate <= 0) this.release();
            }
            const e1 = this.e1.tick(dt), e2 = this.e2.tick(dt);
            if (this.e1.st === 0) {
                this.alive = false;
                if (this.amp < 1e-5) return 0;
            }

            // modulation sources, and what the matrix makes of them
            let mPitch = 0, mCut = 0, mAmp = 1, mPan = 0, mPw = 0, mIdx = 0, mPos = 0;
            const mod = this.mod;
            if (mod.length) {
                const sv = this.srcv;
                this.l1p += this.l1r * dt;
                if (this.l1p >= 1) { this.l1p -= Math.floor(this.l1p); this.l1v = rng.bi(); }
                this.l2p += this.l2r * dt;
                if (this.l2p >= 1) { this.l2p -= Math.floor(this.l2p); this.l2v = rng.bi(); }
                sv[0] = this.lfo(this.l1w, this.l1p, this.l1v) * (this.l1d > 0 ? Math.min(1, this.age / this.l1d) : 1);
                sv[1] = this.lfo(this.l2w, this.l2p, this.l2v) * (this.l2d > 0 ? Math.min(1, this.age / this.l2d) : 1);
                sv[2] = e2; sv[3] = this.vel; sv[4] = (this.midi - 60) / 60; sv[6] = e1;
            }
            for (let k = 0; k < mod.length; k += 3) {
                const sv = this.srcv;
                const v = sv[mod[k]] * mod[k + 2];
                switch (mod[k + 1]) {
                    case 0: mPitch += v; break;
                    case 1: mCut += v; break;
                    case 2: mAmp *= Math.max(0, 1 + v); break;
                    case 3: mPan += v; break;
                    case 4: mPw += v; break;
                    case 5: mIdx += v; break;
                    case 6: mPos += v; break;
                }
            }
            this.panMod = mPan;

            if (this.pEnv !== 0 && this.pe > 0) {
                this.pe *= Math.exp(-dt * 5 / this.pDec);
                if (this.pe < 1e-5) this.pe = 0;
                mPitch += this.pEnv * this.pe;
            }
            const freq = mPitch !== 0 ? this.freq * Math.pow(2, mPitch / 12) : this.freq;
            const inc = Math.min(freq * ISR, 0.45);

            // filter
            const ft = this.ft;
            let a1 = 0, a2 = 0, a3 = 0, kq = 0;
            if (ft !== F_NONE) {
                const oct = this.envAmt * e2 + mCut + this.key * (this.midi - 60) / 12;
                if (oct !== this.fOct || this.cut !== this.fCut) {
                    this.fOct = oct; this.fCut = this.cut;
                    const g = Math.tan(PI * clamp(oct !== 0 ? this.cut * Math.pow(2, oct) : this.cut, 20, NYQ) * ISR);
                    kq = 1 / Math.max(0.3, this.res);
                    this.fa1 = 1 / (1 + g * (g + kq)); this.fa2 = g * this.fa1; this.fa3 = g * this.fa2; this.fkq = kq;
                }
                a1 = this.fa1; a2 = this.fa2; a3 = this.fa3; kq = this.fkq;
            }
            let ic1 = this.ic1, ic2 = this.ic2;

            const amp1 = e1 * this.vel * mAmp;       // the gain of the patch is applied by mix()
            let amp = this.amp;
            const ampStep = (amp1 - amp) / n;

            const level = this.level, nz = this.noise, color = this.color;
            const drive = this.drive, dg = 1 + drive * 5, dn = drive > 0 ? 1 / sat(dg * 0.7) * 0.7 : 1;
            let ns = this.ns, b0 = this.b0, b1 = this.b1, b2 = this.b2, br = this.br;
            const kind = this.kind;

            // what differs between the kinds, before the loop
            const uni = this.uni, ph = this.ph, det = this.det, un = 1 / Math.sqrt(uni);
            const wave = this.wave, pw = clamp(this.pw + mPw, 0.05, 0.95);
            const mix2 = this.mix2, wave2 = this.wave2, incB = mix2 > 0 ? Math.min(inc * Math.pow(2, (this.semi2 + this.det2 / 100) / 12), 0.45) : 0;
            const sub = this.sub;
            let phB = this.phB, phS = this.phS, ph1 = this.ph1, ph2 = this.ph2, fbz = this.fbz;
            const i1 = (this.index1 * (1 - this.idxEnv + this.idxEnv * e2) + mIdx) / TAU, i2 = this.index2 / TAU;
            const inc1 = inc * this.ratio1, inc2 = inc * this.ratio2, incC = inc * this.cratio, fb = this.fb / TAU;
            let tA = null, tB = null, posF = 0;
            if (kind === K_WT) {
                const set = WT_SETS[WT_NAMES[this.table | 0]] || WT_SETS.analog;
                const pos = clamp(this.pos + mPos, 0, 1) * (set.length - 1), f0 = Math.min(pos | 0, set.length - 1);
                const lvl = clamp(Math.ceil(Math.log2(inc * 512 * det[uni - 1])), 0, WT_LEVELS - 1);
                tA = set[f0][lvl];
                tB = set[Math.min(f0 + 1, set.length - 1)][lvl];
                posF = pos - f0;
            }

            for (let i = 0; i < n; i++) {
                let o = 0;
                if (kind === K_VA) {
                    if (level > 0) {
                        if (uni === 1) {
                            let p = ph[0] + inc;
                            if (p >= 1) p -= 1;
                            ph[0] = p;
                            o = osc(wave, p, inc, pw);
                        } else {
                            for (let u = 0; u < uni; u++) {
                                const di = inc * det[u];
                                let p = ph[u] + di;
                                if (p >= 1) p -= 1;
                                ph[u] = p;
                                o += osc(wave, p, di, pw);
                            }
                            o *= un;
                        }
                        if (mix2 > 0) {
                            phB += incB;
                            if (phB >= 1) phB -= 1;
                            o += (osc(wave2, phB, incB, 0.5) - o) * mix2;
                        }
                    }
                    if (sub > 0) {
                        phS += inc * 0.5;
                        if (phS >= 1) phS -= 1;
                        const x = phS * SIN_N, j = x | 0;
                        o += (SIN[j] + (SIN[j + 1] - SIN[j]) * (x - j)) * sub;
                    }
                } else if (kind === K_FM) {
                    ph2 += inc2; if (ph2 >= 1) ph2 -= 1;
                    ph1 += inc1; if (ph1 >= 1) ph1 -= 1;
                    const o1 = sinT(ph1 + sinT(ph2) * i2 + fbz * fb);
                    fbz = (fbz + o1) * 0.5;
                    let p = ph[0] + incC;
                    if (p >= 1) p -= 1;
                    ph[0] = p;
                    o = sinT(p + o1 * i1);
                } else {
                    for (let u = 0; u < uni; u++) {
                        let p = ph[u] + inc * det[u];
                        if (p >= 1) p -= 1;
                        ph[u] = p;
                        const x = p * WT_N, j = x | 0, fr = x - j;
                        const a = tA[j] + (tA[j + 1] - tA[j]) * fr;
                        o += a + (tB[j] + (tB[j + 1] - tB[j]) * fr - a) * posF;
                    }
                    o *= un;
                    if (sub > 0) {
                        phS += inc * 0.5;
                        if (phS >= 1) phS -= 1;
                        const x = phS * SIN_N, j = x | 0;
                        o += (SIN[j] + (SIN[j + 1] - SIN[j]) * (x - j)) * sub;
                    }
                }
                o *= level;

                if (nz > 0) {
                    ns ^= ns << 13; ns ^= ns >>> 17; ns ^= ns << 5;
                    let w = ns * 4.656612873e-10;
                    if (color === N_PINK) {
                        b0 = 0.99765 * b0 + w * 0.0990460;
                        b1 = 0.96300 * b1 + w * 0.2965164;
                        b2 = 0.57000 * b2 + w * 1.0526913;
                        w = (b0 + b1 + b2 + w * 0.1848) * 0.22;
                    } else if (color === N_BROWN) {
                        br = (br + 0.02 * w) * 0.990099;
                        w = br * 3.5;
                    }
                    o += w * nz;
                }

                if (drive > 0) o = sat(o * dg) * dn;

                if (ft !== F_NONE) {
                    const v3 = o - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
                    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
                    if (ft === F_LP) o = v2;
                    else if (ft === F_BP) o = v1 * kq;
                    else if (ft === F_HP) o = o - kq * v1 - v2;
                    else o = o - kq * v1;
                }

                amp += ampStep;
                M[i] = o * amp;
            }

            this.amp = amp1;
            this.ic1 = Math.abs(ic1) < 1e-20 ? 0 : ic1; this.ic2 = Math.abs(ic2) < 1e-20 ? 0 : ic2;
            this.phB = phB; this.phS = phS; this.ph1 = ph1; this.ph2 = ph2; this.fbz = fbz;
            this.ns = ns; this.b0 = b0; this.b1 = b1; this.b2 = b2; this.br = br;
            return 1;
        }
    }

    /* }}} */

    /* {{{ Modal voice : a noise burst hits a bank of resonators (impacts, bells, glass, metal) */

    const MODES = 10;

    class Modal {
        constructor(seed) {
            mixInit(this);
            this.n = 0;
            this.y1 = new Float32Array(MODES); this.y2 = new Float32Array(MODES);
            this.c1 = new Float32Array(MODES); this.c2 = new Float32Array(MODES); this.g = new Float32Array(MODES);
            this.ex = 0; this.exK = 0; this.lp = 0; this.lpz = 0; this.life = 0;
            this.ns = (seed | 0) || 1;
            this.id = 0;
        }

        /*
            freq : the lowest mode. ratios, decays (seconds to -60 dB) and gains describe the others.
            hard (0 to 1) : how short and bright the hit is.
        */
        start(freq, ratios, decays, gains, hard, amp, decayScale) {
            mixReset(this);
            let n = 0, longest = 0;
            for (let m = 0; m < ratios.length && n < MODES; m++) {
                const f = freq * ratios[m];
                if (f > NYQ) continue;
                const t60 = Math.max(0.01, decays[m] * decayScale), r = Math.exp(-6.908 / (t60 * SR)), w = TAU * f * ISR;
                this.c1[n] = 2 * r * Math.cos(w);
                this.c2[n] = -r * r;
                this.g[n] = gains[m] * Math.sin(w);
                this.y1[n] = 0; this.y2[n] = 0;
                if (t60 > longest) longest = t60;
                n++;
            }
            this.n = n;
            // the burst : 0.3 ms (hard) to 6 ms (soft), low passed when soft
            const len = 0.006 - 0.0057 * clamp(hard, 0, 1);
            this.ex = amp * 2.45 / Math.sqrt(len * SR);
            this.exK = Math.exp(-1 / (len * SR));
            this.lp = clamp(0.03 + hard * hard * 0.97, 0.03, 1);
            this.lpz = 0;
            this.life = longest * 1.1 + 0.02;
            this.alive = true;
        }

        release() { this.life = Math.min(this.life, 0.05); }

        render(n) {
            this.life -= n * ISR;
            if (this.life <= 0) { this.alive = false; return 0; }
            // fade the last 20 ms, the resonators never reach zero
            const tail = this.life < 0.02 ? this.life / 0.02 : 1;
            let ex = this.ex, ns = this.ns, lpz = this.lpz;
            const exK = this.exK, lp = this.lp;
            if (ex > 1e-6) {
                for (let i = 0; i < n; i++) {
                    ns ^= ns << 13; ns ^= ns >>> 17; ns ^= ns << 5;
                    lpz += (ns * 4.656612873e-10 * ex - lpz) * lp;
                    X[i] = lpz;
                    ex *= exK;
                }
            } else {
                ex = 0;
                for (let i = 0; i < n; i++) X[i] = 0;
            }
            this.ex = ex; this.ns = ns; this.lpz = lpz;
            for (let i = 0; i < n; i++) M[i] = 0;
            for (let m = 0; m < this.n; m++) {
                const c1 = this.c1[m], c2 = this.c2[m], g = this.g[m] * tail;
                let y1 = this.y1[m], y2 = this.y2[m];
                for (let i = 0; i < n; i++) {
                    const y = c1 * y1 + c2 * y2 + X[i];
                    y2 = y1; y1 = y;
                    M[i] += y * g;
                }
                this.y1[m] = y1; this.y2[m] = y2;
            }
            return 1;
        }
    }

    /* }}} */

    /* {{{ Listener and spatial sources */

    const LIS = {
        x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, rx: 1, ry: 0, rz: 0,
        unit: 1,            // meters per unit of the application
        ref: 2,             // distance (m) under which a source isn't attenuated
        rolloff: 1,
        air: 0.012,         // how fast the distance removes the high frequencies
        doppler: 1
    };

    const DL_N = 32768, DL_M = DL_N - 1;
    const delayPool = [];
    for (let i = 0; i < MAX_SPATIAL; i++) delayPool.push(new Float32Array(DL_N));

    class Spatial {
        constructor() {
            this.x = 0; this.y = 0; this.z = 0;
            this.buf = null; this.w = 0;
            this.d1 = 0; this.d2 = 0; this.lpz = 0; this.init = false;
            this.max = 0; this.size = 0;
        }

        // Doppler needs a delay line : there are MAX_SPATIAL of them, the sources after that have none
        setDoppler(on) {
            if (on && !this.buf && delayPool.length) {
                this.buf = delayPool.pop();
                this.buf.fill(0);
                this.w = 0;
            } else if (!on && this.buf) {
                delayPool.push(this.buf);
                this.buf = null;
            }
        }

        free() { this.setDoppler(false); }
    }

    let SP_GAIN = 1, SP_PAN = 0, SP_WET = 0;

    /*
        M, in place : the delay of the distance (which is what makes the Doppler effect when it changes), the
        loss of high frequencies with the distance and behind the listener. Gives the gain and the pan.
    */
    function spatialize(sp, n) {
        const dx = (sp.x - LIS.x) * LIS.unit, dy = (sp.y - LIS.y) * LIS.unit, dz = (sp.z - LIS.z) * LIS.unit;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz), inv = d > 1e-6 ? 1 / d : 0;
        const ref = LIS.ref + sp.size;
        const front = (dx * LIS.fx + dy * LIS.fy + dz * LIS.fz) * inv;
        SP_PAN = clamp((dx * LIS.rx + dy * LIS.ry + dz * LIS.rz) * inv * Math.min(1, d / ref), -1, 1);
        let gain = ref / (ref + LIS.rolloff * (Math.max(d, ref) - ref));
        if (sp.max > 0) gain *= clamp((sp.max - d) / (sp.max * 0.2), 0, 1);
        SP_GAIN = gain;
        SP_WET = (1 - gain) * 0.35;

        const cutoff = 21000 / (1 + d * LIS.air) * (0.4 + 0.6 * clamp(1 + front * 1.5, 0, 1));
        const k = cutoff >= NYQ ? 1 : 1 - Math.exp(-TAU * cutoff * ISR);
        let lpz = sp.lpz;

        if (!sp.init || Math.abs(d - sp.d1) > 40) { sp.d1 = d; sp.d2 = d; sp.init = true; }
        const buf = sp.buf;
        if (buf) {
            const ka = 1 - Math.exp(-ISR / 0.03), perM = SR / SOUND_SPEED * LIS.doppler;
            let d1 = sp.d1, d2 = sp.d2, w = sp.w;
            for (let i = 0; i < n; i++) {
                buf[w] = M[i];
                d1 += (d - d1) * ka; d2 += (d1 - d2) * ka;
                let del = d2 * perM;
                if (del > DL_N - 4) del = DL_N - 4;
                const rp = w - del + DL_N, ri = rp | 0, fr = rp - ri;
                const a = buf[ri & DL_M], s = a + (buf[(ri + 1) & DL_M] - a) * fr;
                lpz += (s - lpz) * k;
                M[i] = lpz;
                w = (w + 1) & DL_M;
            }
            sp.d1 = d1; sp.d2 = d2; sp.w = w;
        } else if (k < 1) {
            for (let i = 0; i < n; i++) {
                lpz += (M[i] - lpz) * k;
                M[i] = lpz;
            }
            sp.d1 = sp.d2 = d;
        }
        sp.lpz = Math.abs(lpz) < 1e-20 ? 0 : lpz;
    }

    function setListener(p) {
        for (const k in p) if (LIS[k] !== undefined && typeof p[k] === "number") LIS[k] = p[k];
        // right = forward x up
        const ux = num(p.ux, 0), uy = num(p.uy, p.ux === undefined && p.uz === undefined ? 1 : 0), uz = num(p.uz, 0);
        const fl = Math.sqrt(LIS.fx * LIS.fx + LIS.fy * LIS.fy + LIS.fz * LIS.fz) || 1;
        LIS.fx /= fl; LIS.fy /= fl; LIS.fz /= fl;
        if (p.fx !== undefined || p.fy !== undefined || p.fz !== undefined || p.ux !== undefined || p.uy !== undefined || p.uz !== undefined) {
            let rx = LIS.fy * uz - LIS.fz * uy, ry = LIS.fz * ux - LIS.fx * uz, rz = LIS.fx * uy - LIS.fy * ux;
            const rl = Math.sqrt(rx * rx + ry * ry + rz * rz);
            if (rl > 1e-6) { LIS.rx = rx / rl; LIS.ry = ry / rl; LIS.rz = rz / rl; }
        }
    }

    // x, y, z of the parameters of a source : makes it spatial, or moves it
    function place(s, p) {
        if (!p) return;
        if (p.doppler === false) s.wantsDoppler = false;
        if (p.x === undefined && p.y === undefined && p.z === undefined) return;
        if (!s.sp) {
            s.sp = new Spatial();
            if (s.wantsDoppler) s.sp.setDoppler(true);
        }
        if (typeof p.x === "number") s.sp.x = p.x;
        if (typeof p.y === "number") s.sp.y = p.y;
        if (typeof p.z === "number") s.sp.z = p.z;
        if (typeof p.maxDistance === "number") s.sp.max = p.maxDistance;
        if (typeof p.size === "number") s.sp.size = p.size;
    }

    /* }}} */

    /* {{{ Tex : layers of filtered noise, tones and dust, driven by a few parameters (wind, rain, hum...) */

    const L_WHITE = 0, L_PINK = 1, L_BROWN = 2, L_SIN = 3, L_SAW = 4, L_DUST = 5;
    const LAYER_SRC = { white: L_WHITE, pink: L_PINK, brown: L_BROWN, sin: L_SIN, saw: L_SAW, dust: L_DUST };

    /*
        def : {
            params: { speed: 0, ... },          what set() changes, with the initial values
            tau: 0.08,                          smoothing of the parameters, in seconds
            layers: [{ src: "pink", mode: "bp", wide: true, pan: 0, am: [rate, depth, power] }],
            update(t, c, dt)                    once per chunk : sets t.f[i] (filter, Hz), t.q[i], t.a[i] (gain)
                                                and t.of[i] (frequency of a tone, density of the dust) from the
                                                smoothed parameters c.x
        }
    */
    class Tex {
        constructor(def, seed) {
            mixInit(this);
            this.def = def;
            this.rng = Rng(seed);
            this.keys = Object.keys(def.params || {});
            this.tgt = {}; this.c = {};
            for (const k of this.keys) { this.tgt[k] = def.params[k]; this.c[k] = def.params[k]; }
            this.tau = def.tau || 0.08;
            this.time = 0;
            const nl = def.layers.length;
            this.nl = nl;
            const F = () => new Float32Array(nl);
            this.src = new Uint8Array(nl); this.mode = new Uint8Array(nl); this.wide = new Uint8Array(nl);
            this.lpan = F(); this.f = F(); this.q = F(); this.a = F(); this.of = F(); this.ac = F();
            this.amR = F(); this.amD = F(); this.amP = F(); this.amPh = F(); this.amV = F(); this.amT = F();
            this.ph = F();
            // filter and noise states, left then right
            this.st = new Float64Array(nl * 12);
            this.ns = new Int32Array(nl * 2);
            for (let i = 0; i < nl; i++) {
                const l = def.layers[i];
                this.src[i] = LAYER_SRC[l.src] || 0;
                this.mode[i] = ENUMS.ft[l.mode || "none"] || 0;
                this.wide[i] = l.wide ? 1 : 0;
                this.lpan[i] = l.pan || 0;
                this.f[i] = 1000; this.q[i] = 0.707; this.a[i] = 0; this.of[i] = 100;
                if (l.am) { this.amR[i] = l.am[0]; this.amD[i] = l.am[1]; this.amP[i] = l.am[2] || 1; }
                this.amV[i] = 0.5; this.amT[i] = 0.5;
                this.ns[i * 2] = Math.imul(this.rng.next(), 0x9E3779B1) || 1; this.ns[i * 2 + 1] = Math.imul(this.rng.next(), 0x85EBCA6B) || 1;
            }
            this.state = def.state ? def.state() : null;
            this.alive = true;
            this.first = true;
        }

        set(p) {
            for (const k in p) if (this.tgt[k] !== undefined && typeof p[k] === "number") this.tgt[k] = p[k];
        }

        render(n) {
            const dt = n * ISR, def = this.def, c = this.c, tgt = this.tgt;
            const ks = this.first ? 1 : 1 - Math.exp(-dt / this.tau);
            for (let i = 0; i < this.keys.length; i++) {
                const k = this.keys[i];
                c[k] += (tgt[k] - c[k]) * ks;
            }
            this.time += dt;
            def.update(this, c, dt);

            for (let i = 0; i < n; i++) { SL[i] = 0; SR_[i] = 0; }
            const st = this.st;
            for (let l = 0; l < this.nl; l++) {
                // amplitude, with its random modulation
                let at = this.a[l];
                if (this.amD[l] > 0) {
                    this.amPh[l] += this.amR[l] * dt;
                    if (this.amPh[l] >= 1) {
                        this.amPh[l] -= Math.floor(this.amPh[l]);
                        this.amT[l] = Math.pow(this.rng(), this.amP[l]);
                    }
                    this.amV[l] += (this.amT[l] - this.amV[l]) * Math.min(1, this.amR[l] * dt * 3);
                    at *= 1 - this.amD[l] + this.amD[l] * this.amV[l] * (1 + this.amP[l]);
                }
                let ac = this.first ? at : this.ac[l];
                if (ac < 1e-6 && at < 1e-6) { this.ac[l] = at; continue; }
                const aStep = (at - ac) / n;

                const mode = this.mode[l], src = this.src[l];
                let a1 = 0, a2 = 0, a3 = 0, kq = 1, dustG = 1;
                if (mode !== F_NONE) {
                    const g = Math.tan(PI * clamp(this.f[l], 20, NYQ) * ISR);
                    kq = 1 / Math.max(0.3, this.q[l]);
                    a1 = 1 / (1 + g * (g + kq)); a2 = g * a1; a3 = g * a2;
                    // what makes a click of level 1 out of an impulse, for each filter
                    dustG = mode === F_BP ? Math.min(40, 1 / (2 * g * kq)) : (mode === F_LP ? Math.min(40, 1 / (2 * g)) : 1);
                }
                const pan = this.lpan[l], pl = pan <= 0 ? 1 : 1 - pan, pr = pan >= 0 ? 1 : 1 + pan;
                const chans = (this.wide[l] && (src <= L_BROWN || src === L_DUST)) ? 2 : 1;
                for (let ch = 0; ch < chans; ch++) {
                    const o = l * 12 + ch * 6, out = ch === 0 ? SL : SR_;
                    let ic1 = st[o], ic2 = st[o + 1], b0 = st[o + 2], b1 = st[o + 3], b2 = st[o + 4], br = st[o + 5];
                    let ns = this.ns[l * 2 + ch], amp = ac, ph = this.ph[l];
                    const inc = Math.min(0.45, this.of[l] * ISR), dens = this.of[l] * ISR, gch = chans === 2 ? 1 : pl;
                    for (let i = 0; i < n; i++) {
                        let w;
                        if (src <= L_BROWN || src === L_DUST) {
                            ns ^= ns << 13; ns ^= ns >>> 17; ns ^= ns << 5;
                            w = ns * 4.656612873e-10;
                            if (src === L_PINK) {
                                b0 = 0.99765 * b0 + w * 0.0990460;
                                b1 = 0.96300 * b1 + w * 0.2965164;
                                b2 = 0.57000 * b2 + w * 1.0526913;
                                w = (b0 + b1 + b2 + w * 0.1848) * 0.22;
                            } else if (src === L_BROWN) {
                                br = (br + 0.02 * w) * 0.990099;
                                w = br * 3.5;
                            } else if (src === L_DUST) {
                                // one sample out of 1/dens, of a random level
                                if (w * 0.5 + 0.5 < dens) {
                                    ns ^= ns << 13; ns ^= ns >>> 17; ns ^= ns << 5;
                                    w = ns * 4.656612873e-10 * dustG;
                                } else {
                                    w = 0;
                                }
                            }
                        } else {
                            ph += inc;
                            if (ph >= 1) ph -= 1;
                            w = src === L_SIN ? SIN[(ph * SIN_N) | 0] : 2 * ph - 1 - blep(ph, inc);
                        }
                        if (mode !== F_NONE) {
                            const v3 = w - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
                            ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
                            if (mode === F_LP) w = v2;
                            else if (mode === F_BP) w = v1 * kq;
                            else if (mode === F_HP) w = w - kq * v1 - v2;
                            else w = w - kq * v1;
                        }
                        amp += aStep;
                        out[i] += w * amp * gch;
                        if (chans === 1) SR_[i] += w * amp * pr;
                    }
                    st[o] = Math.abs(ic1) < 1e-20 ? 0 : ic1; st[o + 1] = Math.abs(ic2) < 1e-20 ? 0 : ic2;
                    st[o + 2] = b0; st[o + 3] = b1; st[o + 4] = b2; st[o + 5] = br;
                    this.ns[l * 2 + ch] = ns;
                    this.ph[l] = ph;
                }
                this.ac[l] = at;
            }
            this.first = false;
            return 2;
        }
    }

    /* }}} */

    /* {{{ Motor : a combustion engine, one table per cycle of two revolutions */

    const MOTORS = {
        // amplitude of each firing, a cut off (in harmonics of the cycle) when coasting and under load,
        // the two resonances of the exhaust (Hz)
        v8: { amps: [1, 0.5, 1, 1, 0.5, 1, 0.5, 0.5], soft: 9, hard: 40, f1: 95, f2: 380 },
        i4: { amps: [1, 0.9, 1, 0.88], soft: 6, hard: 26, f1: 150, f2: 640 },
        v6: { amps: [1, 0.65, 0.95, 0.7, 1, 0.65], soft: 8, hard: 32, f1: 120, f2: 520 },
        truck: { amps: [1, 0.8, 0.95, 0.8, 1, 0.85], soft: 5, hard: 16, f1: 70, f2: 260 },
        twin: { amps: [1, 0, 0, 0.85, 0, 0, 0, 0], soft: 7, hard: 30, f1: 110, f2: 450 }
    };
    const MOTOR_N = 2048;
    const motorTables = {};

    function motorTable(type) {
        if (motorTables[type]) return motorTables[type];
        const m = MOTORS[type] || MOTORS.i4, cyl = m.amps.length, r = Rng(cyl * 7919);
        const offs = m.amps.map((a, k) => k / cyl + r.bi() * 0.004);
        const build = (nc) => {
            const t = new Float32Array(MOTOR_N + 1);
            for (let h = 1; h <= 96; h++) {
                let re = 0, im = 0;
                for (let k = 0; k < cyl; k++) {
                    re += m.amps[k] * Math.cos(TAU * h * offs[k]);
                    im -= m.amps[k] * Math.sin(TAU * h * offs[k]);
                }
                const a = Math.sqrt(re * re + im * im) / (1 + (h / nc) * (h / nc)) * (h / (h + 1));
                if (a < 1e-4) continue;
                const po = Math.round((Math.atan2(re, -im) / TAU + 1) * SIN_N);
                for (let i = 0; i < MOTOR_N; i++) t[i] += a * SIN[(i * h * 2 + po) & SIN_M];
            }
            let sum = 0;
            for (let i = 0; i < MOTOR_N; i++) sum += t[i] * t[i];
            const g = 0.3 / Math.sqrt(sum / MOTOR_N);
            for (let i = 0; i < MOTOR_N; i++) t[i] *= g;
            t[MOTOR_N] = t[0];
            return t;
        };
        return (motorTables[type] = { soft: build(m.soft), hard: build(m.hard), f1: m.f1, f2: m.f2 });
    }

    class Motor {
        constructor(type, seed) {
            mixInit(this);
            this.wantsDoppler = true;
            this.t = motorTable(type);
            this.rpm = 900; this.load = 0; this.rpmS = 900; this.loadS = 0; this.whine = 0;
            this.ph = 0; this.phW = 0;
            this.ns = (seed | 0) || 1;
            this.b0 = 0; this.b1 = 0; this.b2 = 0;
            this.s1 = 0; this.s2 = 0; this.s3 = 0; this.s4 = 0; this.lp = 0;
            this.pop = 0; this.amp = 0; this.wob = 0;
            this.rng = Rng(seed ^ 0x5bd1e995);
            this.alive = true;
        }

        set(p) {
            if (typeof p.rpm === "number") this.rpm = clamp(p.rpm, 300, 12000);
            if (typeof p.load === "number") this.load = clamp(p.load, 0, 1);
            if (typeof p.whine === "number") this.whine = p.whine;
        }

        render(n) {
            const dt = n * ISR, k = 1 - Math.exp(-dt / 0.06);
            const prev = this.rpmS;
            this.rpmS += (this.rpm - this.rpmS) * k;
            this.loadS += (this.load - this.loadS) * k;
            const rpm = this.rpmS, load = this.loadS, rn = clamp(rpm / 7000, 0, 1);
            // an idling engine isn't steady
            this.wob += (this.rng.bi() - this.wob) * 0.02;
            const inc = rpm / 120 * ISR * (1 + this.wob * 0.03 * (1 - rn));
            const bright = clamp(0.1 + load * 0.75 + rn * 0.25, 0, 1);
            const amp1 = 0.45 + 0.4 * load + 0.25 * rn;
            let amp = this.amp || amp1;
            const aStep = (amp1 - amp) / n;
            const nz = 0.05 + 0.25 * load + 0.1 * rn;

            // pops when the throttle is released at high rpm
            if (load < 0.08 && rpm > 2800 && rpm < prev && this.rng() < dt * 5) this.pop = 0.5 + this.rng() * 0.5;
            let pop = this.pop;
            const popK = Math.exp(-ISR / 0.012);

            const t = this.t, soft = t.soft, hard = t.hard;
            const g1 = Math.tan(PI * t.f1 * (0.9 + 0.3 * rn) * ISR), k1 = 1 / 2.5, a11 = 1 / (1 + g1 * (g1 + k1)), a12 = g1 * a11, a13 = g1 * a12;
            const g2 = Math.tan(PI * t.f2 * (0.9 + 0.4 * rn) * ISR), k2 = 1 / 2, a21 = 1 / (1 + g2 * (g2 + k2)), a22 = g2 * a21, a23 = g2 * a22;
            const lpk = 1 - Math.exp(-TAU * (500 + load * 4500 + rpm * 0.5) * ISR);
            let ph = this.ph, ns = this.ns, b0 = this.b0, b1 = this.b1, b2 = this.b2;
            let s1 = this.s1, s2 = this.s2, s3 = this.s3, s4 = this.s4, lp = this.lp, phW = this.phW;
            const wInc = Math.min(0.4, inc * 23.7), wAmp = this.whine * (0.2 + 0.8 * load) * rn * 0.12;

            for (let i = 0; i < n; i++) {
                ph += inc;
                if (ph >= 1) ph -= 1;
                const x = ph * MOTOR_N, j = x | 0, fr = x - j;
                const a = soft[j] + (soft[j + 1] - soft[j]) * fr;
                let s = a + (hard[j] + (hard[j + 1] - hard[j]) * fr - a) * bright;

                ns ^= ns << 13; ns ^= ns >>> 17; ns ^= ns << 5;
                let w = ns * 4.656612873e-10;
                b0 = 0.99765 * b0 + w * 0.0990460;
                b1 = 0.96300 * b1 + w * 0.2965164;
                b2 = 0.57000 * b2 + w * 1.0526913;
                const pk = (b0 + b1 + b2 + w * 0.1848) * 0.22;
                // the noise of the gases follows the firings
                s += pk * nz * (0.4 + Math.abs(s) * 3);
                if (pop > 1e-4) { s += w * pop; pop *= popK; }

                let v3 = s - s2, v1 = a11 * s1 + a12 * v3, v2 = s2 + a12 * s1 + a13 * v3;
                s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
                const r1 = v1 * k1;
                v3 = s - s4; v1 = a21 * s3 + a22 * v3; v2 = s4 + a22 * s3 + a23 * v3;
                s3 = 2 * v1 - s3; s4 = 2 * v2 - s4;
                let o = s * 0.55 + r1 * 1.1 + v1 * k2 * 0.6;
                lp += (o - lp) * lpk;
                o = sat(lp * (1.2 + load * 1.5));
                if (wAmp > 0) {
                    phW += wInc;
                    if (phW >= 1) phW -= 1;
                    o += SIN[(phW * SIN_N) | 0] * wAmp;
                }
                amp += aStep;
                M[i] = o * amp;
            }
            this.ph = ph; this.ns = ns; this.b0 = b0; this.b1 = b1; this.b2 = b2;
            this.s1 = s1; this.s2 = s2; this.s3 = s3; this.s4 = s4; this.lp = lp; this.phW = phW;
            this.pop = pop; this.amp = amp1;
            return 1;
        }
    }

    /* }}} */

    /* {{{ Cloud : grains read from a generated sample */

    const GRAIN_N = 65536, GRAIN_M = GRAIN_N - 1, MAX_GRAINS = 40;
    const grainTables = {};

    function grainTable(name) {
        if (grainTables[name]) return grainTables[name];
        const t = new Float32Array(GRAIN_N), r = Rng(name.length * 131 + name.charCodeAt(0));
        const ping = (at, f, dec, a) => {
            const len = Math.min(GRAIN_N, (dec * 4 * SR) | 0), w = TAU * f * ISR, k = Math.exp(-1 / (dec * SR));
            let e = a;
            for (let i = 0; i < len; i++) { t[(at + i) & GRAIN_M] += Math.sin(w * i) * e; e *= k; }
        };
        switch (name) {
            case "metal":
                for (let i = 0; i < 40; i++) ping(r.int(GRAIN_N), 300 * Math.pow(1.31, r.int(14)) * r.range(0.98, 1.02), r.range(0.03, 0.25), r.range(0.2, 1));
                break;
            case "glass":
                for (let i = 0; i < 90; i++) ping(r.int(GRAIN_N), r.range(2200, 9000), r.range(0.004, 0.05), r.range(0.2, 1));
                break;
            case "water":
                // bubbles : short sines that rise
                for (let b = 0; b < 160; b++) {
                    const at = r.int(GRAIN_N), f0 = r.range(350, 2400), len = (r.range(0.008, 0.045) * SR) | 0, a = r.range(0.2, 1);
                    let p = 0;
                    for (let i = 0; i < len; i++) {
                        const x = i / len;
                        p += f0 * (1 + x * 0.9) * ISR;
                        t[(at + i) & GRAIN_M] += Math.sin(TAU * p) * a * Math.sin(PI * x) * (1 - x);
                    }
                }
                break;
            case "paper": {
                // crumpling : clicks of every size through a band pass
                let z1 = 0, z2 = 0;
                for (let i = 0; i < GRAIN_N; i++) {
                    const x = r() < 0.02 ? r.bi() * r() * 6 : r.bi() * 0.02;
                    z1 += (x - z1) * 0.5; z2 += (z1 - z2) * 0.05;
                    t[i] = z1 - z2;
                }
                break;
            }
            case "voice": {
                // a slow vowel sweep, with some vibrato
                const set = WT_SETS.vox;
                let p = 0;
                for (let i = 0; i < GRAIN_N; i++) {
                    const x = i / GRAIN_N, pos = (0.5 - 0.5 * Math.cos(TAU * x)) * (set.length - 1.001), f0 = pos | 0;
                    p += 110 * (1 + 0.006 * Math.sin(TAU * 5.3 * i * ISR)) * ISR;
                    p -= Math.floor(p);
                    const j = (p * WT_N) | 0;
                    t[i] = set[f0][1][j] + (set[f0 + 1][1][j] - set[f0][1][j]) * (pos - f0);
                }
                break;
            }
            default: {
                // "strings" : a detuned saw chord, already filtered
                const fs = [110, 110.7, 164.8, 165.5, 220.4, 277.2, 329.1];
                let z = 0;
                for (let i = 0; i < GRAIN_N; i++) {
                    let s = 0;
                    for (let k = 0; k < fs.length; k++) { const q = fs[k] * i * ISR; s += 2 * (q - Math.floor(q)) - 1; }
                    z += (s / fs.length - z) * 0.25;
                    t[i] = z;
                }
            }
        }
        let pk = 0;
        for (let i = 0; i < GRAIN_N; i++) pk = Math.max(pk, Math.abs(t[i]));
        if (pk > 0) for (let i = 0; i < GRAIN_N; i++) t[i] /= pk;
        return (grainTables[name] = t);
    }

    class Cloud {
        constructor(table, seed) {
            mixInit(this);
            this.t = grainTable(table);
            this.rng = Rng(seed);
            // density (grains per second), size (s), pitch (ratio) and its jitter (semitones), position in the
            // sample (0 to 1) and its jitter, stereo spread, level
            this.p = { density: 20, size: 0.08, pitch: 1, jitter: 0, pos: 0.5, posJitter: 1, spread: 1, level: 0.5 };
            this.lvl = 0;
            this.acc = 0;
            this.gp = new Float64Array(MAX_GRAINS); this.gi = new Float32Array(MAX_GRAINS);
            this.ga = new Float32Array(MAX_GRAINS); this.gd = new Float32Array(MAX_GRAINS);
            this.gl = new Float32Array(MAX_GRAINS); this.gr = new Float32Array(MAX_GRAINS);
            this.on = new Uint8Array(MAX_GRAINS);
            this.alive = true;
        }

        set(p) {
            for (const k in p) if (this.p[k] !== undefined && typeof p[k] === "number") this.p[k] = p[k];
        }

        render(n) {
            const p = this.p, r = this.rng, t = this.t;
            this.lvl += (p.level - this.lvl) * Math.min(1, n * ISR / 0.05);
            this.acc += p.density * n * ISR;
            while (this.acc >= 1) {
                this.acc -= 1;
                for (let g = 0; g < MAX_GRAINS; g++) {
                    if (this.on[g]) continue;
                    this.on[g] = 1;
                    this.gp[g] = (clamp(p.pos + r.bi() * p.posJitter * 0.5, 0, 1) * GRAIN_N) | 0;
                    this.gi[g] = p.pitch * Math.pow(2, r.bi() * p.jitter / 12);
                    this.ga[g] = 0;
                    this.gd[g] = 1 / (Math.max(0.004, p.size * r.range(0.7, 1.3)) * SR);
                    const pan = r.bi() * p.spread, a = (pan + 1) * 0.25 * PI, lv = this.lvl * r.range(0.5, 1);
                    this.gl[g] = Math.cos(a) * lv; this.gr[g] = Math.sin(a) * lv;
                    break;
                }
            }
            for (let i = 0; i < n; i++) { SL[i] = 0; SR_[i] = 0; }
            for (let g = 0; g < MAX_GRAINS; g++) {
                if (!this.on[g]) continue;
                let pos = this.gp[g], age = this.ga[g];
                const inc = this.gi[g], da = this.gd[g], gl = this.gl[g], gr = this.gr[g];
                for (let i = 0; i < n; i++) {
                    if (age >= 1) { this.on[g] = 0; break; }
                    const j = pos | 0, fr = pos - j, a = t[j & GRAIN_M];
                    const w = SIN[(age * (SIN_N >> 1)) | 0], s = (a + (t[(j + 1) & GRAIN_M] - a) * fr) * w * w;
                    SL[i] += s * gl; SR_[i] += s * gr;
                    pos += inc; age += da;
                }
                this.gp[g] = pos; this.ga[g] = age;
            }
            return 2;
        }
    }

    /* }}} */

    /* {{{ Effects : chorus, delay, reverb */

    const pow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };

    const chorus = (function() {
        const N = pow2(SR * 0.06), MSK = N - 1, bl = new Float32Array(N), br = new Float32Array(N);
        let cw = 0, cph = 0;
        const fx = { rate: 0.6, depth: 0.0035, base: 0.012, mix: 1 };
        // adds the wet signal to OL, OR
        let idle = 1e9;
        fx.run = function(n) {
            // nothing came in for longer than the delay : nothing comes out
            let any = false;
            for (let i = 0; i < n; i++) if (CHL[i] !== 0 || CHR[i] !== 0) { any = true; break; }
            idle = any ? 0 : idle + n;
            if (idle > N) return;
            const inc = fx.rate * ISR, base = fx.base * SR, dep = fx.depth * SR, mix = fx.mix;
            let w = cw, ph = cph;
            // the three delays move in straight lines during a chunk
            const pe = ph + inc * n;
            let d1 = base + dep * sinT(ph), d2 = base + dep * sinT(ph + 0.25), d3 = base * 1.4 + dep * sinT(ph + 0.5);
            const s1 = (base + dep * sinT(pe) - d1) / n, s2 = (base + dep * sinT(pe + 0.25) - d2) / n, s3 = (base * 1.4 + dep * sinT(pe + 0.5) - d3) / n;
            ph = pe - Math.floor(pe);
            for (let i = 0; i < n; i++) {
                bl[w] = CHL[i]; br[w] = CHR[i];
                d1 += s1; d2 += s2; d3 += s3;
                let rp = w - d1 + N, j = rp | 0, f = rp - j;
                const l1 = bl[j & MSK] + (bl[(j + 1) & MSK] - bl[j & MSK]) * f;
                rp = w - d2 + N; j = rp | 0; f = rp - j;
                const r1 = br[j & MSK] + (br[(j + 1) & MSK] - br[j & MSK]) * f;
                rp = w - d3 + N; j = rp | 0; f = rp - j;
                const l2 = br[j & MSK] + (br[(j + 1) & MSK] - br[j & MSK]) * f;
                const r2 = bl[j & MSK] + (bl[(j + 1) & MSK] - bl[j & MSK]) * f;
                OL[i] += (l1 + l2 * 0.6) * mix;
                OR[i] += (r1 + r2 * 0.6) * mix;
                w = (w + 1) & MSK;
            }
            cw = w; cph = ph;
        };
        fx.reset = () => { bl.fill(0); br.fill(0); idle = 1e9; };
        return fx;
    })();

    // ping-pong : what comes out of one side goes back in the other, darker each time
    const delay = (function() {
        const N = pow2(SR * 2), MSK = N - 1, bl = new Float32Array(N), br = new Float32Array(N);
        let dw = 0, zlpl = 0, zlpr = 0, zhpl = 0, zhpr = 0, dcur = 0.375 * SR, idle = 1e9;
        const fx = { time: 0.375, fb: 0.38, tone: 3500, mix: 1, toReverb: 0.25 };
        fx.run = function(n) {
            const fb = Math.min(0.9, fx.fb), tr = fx.toReverb, mix = fx.mix;
            // silent once the echoes are 100 dB down
            let any = false;
            for (let i = 0; i < n; i++) if (DLL[i] !== 0 || DLR[i] !== 0) { any = true; break; }
            idle = any ? 0 : idle + n;
            if (idle > dcur * (1 + 11.5 / -Math.log(Math.max(0.05, fb))) + N * 0.01) {
                if (idle < 1e8) { bl.fill(0); br.fill(0); zlpl = zlpr = zhpl = zhpr = 0; idle = 1e9; }
                return;
            }
            const tgt = clamp(fx.time, 0.01, 1.9) * SR, k = 1 - Math.exp(-TAU * fx.tone * ISR), hk = 1 - Math.exp(-TAU * 180 * ISR);
            let w = dw, lpl = zlpl, lpr = zlpr, hpl = zhpl, hpr = zhpr, cur = dcur;
            for (let i = 0; i < n; i++) {
                cur += (tgt - cur) * 0.0005;
                const rp = w - cur + N, j = rp | 0, f = rp - j;
                let l = bl[j & MSK] + (bl[(j + 1) & MSK] - bl[j & MSK]) * f;
                let r = br[j & MSK] + (br[(j + 1) & MSK] - br[j & MSK]) * f;
                lpl += (l - lpl) * k; lpr += (r - lpr) * k;
                hpl += (lpl - hpl) * hk; hpr += (lpr - hpr) * hk;
                l = lpl - hpl; r = lpr - hpr;
                bl[w] = DLL[i] + DLR[i] * 0.5 + r * fb;
                br[w] = DLR[i] * 0.5 + l * fb;
                w = (w + 1) & MSK;
                OL[i] += l * mix; OR[i] += r * mix;
                RVL[i] += l * tr; RVR[i] += r * tr;
            }
            dw = w; dcur = cur;
            zlpl = Math.abs(lpl) < 1e-20 ? 0 : lpl; zlpr = Math.abs(lpr) < 1e-20 ? 0 : lpr;
            zhpl = Math.abs(hpl) < 1e-20 ? 0 : hpl; zhpr = Math.abs(hpr) < 1e-20 ? 0 : hpr;
        };
        fx.reset = () => { bl.fill(0); br.fill(0); zlpl = zlpr = zhpl = zhpr = 0; idle = 1e9; };
        return fx;
    })();

    /*
        Feedback delay network : 8 delay lines mixed by a Hadamard matrix, each with a low pass (the high
        frequencies die first) and a gain computed from the decay time. Two allpass filters per input diffuse
        the attacks, and two lines are read at a position that moves slowly, which hides the resonances.
    */
    const reverb = (function() {
        const LEN = [1123, 1291, 1499, 1657, 1867, 2063, 2239, 2423];
        const N = pow2(2600 * SR / 44100 * 1.6 + 64), MSK = N - 1;
        const bufs = [], len = new Float32Array(8), gain = new Float32Array(8), lp = new Float64Array(8);
        const v = new Float64Array(8);
        for (let i = 0; i < 8; i++) bufs.push(new Float32Array(N));
        const b0 = bufs[0], b1 = bufs[1], b2 = bufs[2], b3 = bufs[3], b4 = bufs[4], b5 = bufs[5], b6 = bufs[6], b7 = bufs[7];
        // input : pre-delay then two allpass per side
        const PN = pow2(SR * 0.12), PM = PN - 1, pl = new Float32Array(PN), pr = new Float32Array(PN);
        const AP = [347, 113, 389, 127].map((x) => Math.round(x * SR / 44100));
        const ap0 = new Float32Array(AP[0]), ap1 = new Float32Array(AP[1]), ap2 = new Float32Array(AP[2]), ap3 = new Float32Array(AP[3]);
        const n0 = AP[0], n1 = AP[1], n2 = AP[2], n3 = AP[3];
        let rw = 0, rpw = 0, rph = 0, zhl = 0, zhr = 0, i0 = 0, i1 = 0, i2 = 0, i3 = 0, idle = 1e9;
        const fx = { time: 2.2, size: 1, damp: 0.35, pre: 0.012, mix: 0.9, lowcut: 140 };
        let confTime = -1, confSize = -1, damp = 0;

        function configure() {
            confTime = fx.time; confSize = fx.size;
            for (let i = 0; i < 8; i++) {
                len[i] = Math.min(N - 40, LEN[i] * SR / 44100 * clamp(fx.size, 0.3, 1.6));
                gain[i] = Math.pow(10, -3 * len[i] / (Math.max(0.1, fx.time) * SR));
            }
        }

        fx.run = function(n) {
            if (confTime !== fx.time || confSize !== fx.size) configure();
            // silent once the tail is 100 dB down
            let any = false;
            for (let i = 0; i < n; i++) if (RVL[i] !== 0 || RVR[i] !== 0) { any = true; break; }
            idle = any ? 0 : idle + n;
            if (idle > (fx.time * 1.7 + 0.3) * SR) {
                if (idle < 1e8) { fx.reset(); idle = 1e9; }
                return;
            }
            let w = rw, pw = rpw, ph = rph, hpl = zhl, hpr = zhr, a0i = i0, a1i = i1, a2i = i2, a3i = i3;
            damp = clamp(fx.damp, 0, 0.95);
            const pre = clamp(fx.pre, 0, 0.1) * SR | 0, hk = 1 - Math.exp(-TAU * fx.lowcut * ISR), mix = fx.mix;
            const l0 = len[0], l1 = len[1] | 0, l2 = len[2] | 0, l3 = len[3] | 0, l4 = len[4], l5 = len[5] | 0, l6 = len[6] | 0, l7 = len[7] | 0;
            const g0 = gain[0], g1 = gain[1], g2 = gain[2], g3 = gain[3], g4 = gain[4], g5 = gain[5], g6 = gain[6], g7 = gain[7];
            const dk = 1 - damp;
            let f0 = lp[0], f1 = lp[1], f2 = lp[2], f3 = lp[3], f4 = lp[4], f5 = lp[5], f6 = lp[6], f7 = lp[7];
            // lines 0 and 4 are read at a position that moves, in a straight line during a chunk
            const pe = ph + 0.7 * ISR * n;
            let m0 = 9 * sinT(ph), m4 = 9 * sinT(ph + 0.37);
            const ms0 = (9 * sinT(pe) - m0) / n, ms4 = (9 * sinT(pe + 0.37) - m4) / n;
            ph = pe - Math.floor(pe);
            for (let i = 0; i < n; i++) {
                pl[pw] = RVL[i]; pr[pw] = RVR[i];
                // two allpass filters per side
                let x = pl[(pw - pre) & PM], d = ap0[a0i], y = d - x * 0.6;
                ap0[a0i] = x + y * 0.6; a0i = a0i + 1 === n0 ? 0 : a0i + 1;
                x = y; d = ap1[a1i]; y = d - x * 0.6;
                ap1[a1i] = x + y * 0.6; a1i = a1i + 1 === n1 ? 0 : a1i + 1;
                const il = y;
                x = pr[(pw - pre) & PM]; d = ap2[a2i]; y = d - x * 0.6;
                ap2[a2i] = x + y * 0.6; a2i = a2i + 1 === n2 ? 0 : a2i + 1;
                x = y; d = ap3[a3i]; y = d - x * 0.6;
                ap3[a3i] = x + y * 0.6; a3i = a3i + 1 === n3 ? 0 : a3i + 1;
                const ir = y;
                pw = (pw + 1) & PM;

                m0 += ms0; m4 += ms4;
                let rp = w - l0 + m0 + N, j = rp | 0, f = rp - j;
                let x0 = b0[j & MSK] + (b0[(j + 1) & MSK] - b0[j & MSK]) * f;
                rp = w - l4 + m4 + N; j = rp | 0; f = rp - j;
                let x4 = b4[j & MSK] + (b4[(j + 1) & MSK] - b4[j & MSK]) * f;
                let x1 = b1[(w - l1) & MSK], x2 = b2[(w - l2) & MSK], x3 = b3[(w - l3) & MSK];
                let x5 = b5[(w - l5) & MSK], x6 = b6[(w - l6) & MSK], x7 = b7[(w - l7) & MSK];

                // damping and decay
                f0 += (x0 - f0) * dk; x0 = f0 * g0; f1 += (x1 - f1) * dk; x1 = f1 * g1;
                f2 += (x2 - f2) * dk; x2 = f2 * g2; f3 += (x3 - f3) * dk; x3 = f3 * g3;
                f4 += (x4 - f4) * dk; x4 = f4 * g4; f5 += (x5 - f5) * dk; x5 = f5 * g5;
                f6 += (x6 - f6) * dk; x6 = f6 * g6; f7 += (x7 - f7) * dk; x7 = f7 * g7;

                let ol = x0 - x1 + x2 - x3 + x4 - x5 + x6 - x7;
                let or = x0 + x1 - x2 - x3 + x4 + x5 - x6 - x7;

                // Hadamard, in three passes of sums and differences
                let a0 = x0 + x1, a1 = x0 - x1, a2 = x2 + x3, a3 = x2 - x3, a4 = x4 + x5, a5 = x4 - x5, a6 = x6 + x7, a7 = x6 - x7;
                x0 = a0 + a2; x1 = a1 + a3; x2 = a0 - a2; x3 = a1 - a3; x4 = a4 + a6; x5 = a5 + a7; x6 = a4 - a6; x7 = a5 - a7;
                const s = 0.35355339059;
                b0[w] = (x0 + x4) * s + il; b1[w] = (x1 + x5) * s + ir; b2[w] = (x2 + x6) * s + il; b3[w] = (x3 + x7) * s + ir;
                b4[w] = (x0 - x4) * s + il; b5[w] = (x1 - x5) * s + ir; b6[w] = (x2 - x6) * s + il; b7[w] = (x3 - x7) * s + ir;
                w = (w + 1) & MSK;

                hpl += (ol - hpl) * hk; hpr += (or - hpr) * hk;
                OL[i] += (ol - hpl) * 0.3 * mix; OR[i] += (or - hpr) * 0.3 * mix;
            }
            lp[0] = Math.abs(f0) < 1e-20 ? 0 : f0; lp[1] = Math.abs(f1) < 1e-20 ? 0 : f1;
            lp[2] = Math.abs(f2) < 1e-20 ? 0 : f2; lp[3] = Math.abs(f3) < 1e-20 ? 0 : f3;
            lp[4] = Math.abs(f4) < 1e-20 ? 0 : f4; lp[5] = Math.abs(f5) < 1e-20 ? 0 : f5;
            lp[6] = Math.abs(f6) < 1e-20 ? 0 : f6; lp[7] = Math.abs(f7) < 1e-20 ? 0 : f7;
            rw = w; rpw = pw; rph = ph; i0 = a0i; i1 = a1i; i2 = a2i; i3 = a3i;
            zhl = Math.abs(hpl) < 1e-20 ? 0 : hpl; zhr = Math.abs(hpr) < 1e-20 ? 0 : hpr;
        };
        fx.reset = () => {
            for (let i = 0; i < 8; i++) { bufs[i].fill(0); lp[i] = 0; }
            pl.fill(0); pr.fill(0);
            ap0.fill(0); ap1.fill(0); ap2.fill(0); ap3.fill(0);
            zhl = zhr = 0; idle = 1e9;
        };
        return fx;
    })();

    /* }}} */

    /* {{{ Master : DC filter, compressor, saturation, limiter */

    const master = (function() {
        const fx = {
            gain: 1,
            threshold: -16, ratio: 3, knee: 8, makeup: 3, attack: 0.008, release: 0.16,
            soft: 0.6,                  // level where the saturation starts
            ceiling: 0.89,              // of the limiter : -1 dBFS before the level below
            level: 0.5,                 // what the volume 1 gives : the output never goes over -7 dBFS, since
                                        // several applications may play at once (1 for an application alone)
            reduction: 0, limiting: 0   // what the meters read, in dB
        };
        const LOOK = Math.max(8, Math.round(SR * 0.005)), LN = pow2(LOOK + 1), LM = LN - 1;
        const dl = new Float32Array(LN), dr = new Float32Array(LN);
        let mw = 0, zx1l = 0, zy1l = 0, zx1r = 0, zy1r = 0, zenv = 0, zcg = 1, zheld = 1, zhold = 0, zlg = 1, zgcur = 1;

        // OL, OR in place
        fx.run = function(n) {
            const R = 1 - TAU * 18 * ISR;
            let w = mw, x1l = zx1l, y1l = zy1l, x1r = zx1r, y1r = zy1r, env = zenv, cg = zcg, held = zheld, hold = zhold, lg = zlg, gcur = zgcur;
            const ka = 1 - Math.exp(-ISR / fx.attack), kr = 1 - Math.exp(-ISR / fx.release);
            // the gain of the compressor is computed once per chunk, from the level at its start
            const lv = 20 * Math.log10(env + 1e-9), over = lv - fx.threshold, kn = fx.knee;
            let red = 0;
            if (over > kn / 2) red = over * (1 - 1 / fx.ratio);
            else if (over > -kn / 2) red = (over + kn / 2) * (over + kn / 2) / (2 * kn) * (1 - 1 / fx.ratio);
            fx.reduction = red;
            const cg1 = Math.pow(10, (fx.makeup - red) / 20), cgStep = (cg1 - cg) / n;
            const knee = clamp(fx.soft, 0.1, 0.99), kr1 = 1 - knee, ceil = fx.ceiling;
            const relK = 1 - Math.exp(-ISR / 0.12), smK = 1 - Math.exp(-ISR / (LOOK * ISR * 0.22));
            const g1 = fx.gain * clamp(fx.level, 0, 1), gStep = (g1 - gcur) / n;
            let minG = 1;
            for (let i = 0; i < n; i++) {
                // DC
                let l = OL[i] - x1l + R * y1l; x1l = OL[i]; y1l = l;
                let r = OR[i] - x1r + R * y1r; x1r = OR[i]; y1r = r;
                // compressor
                let pk = l < 0 ? -l : l;
                const ar = r < 0 ? -r : r;
                if (ar > pk) pk = ar;
                env += (pk - env) * (pk > env ? ka : kr);
                cg += cgStep;
                l *= cg; r *= cg;
                // saturation : nothing under the knee, then softer and softer, never above 1
                if (l > knee) l = knee + kr1 * sat((l - knee) / kr1);
                else if (l < -knee) l = -knee - kr1 * sat((-l - knee) / kr1);
                if (r > knee) r = knee + kr1 * sat((r - knee) / kr1);
                else if (r < -knee) r = -knee - kr1 * sat((-r - knee) / kr1);
                // limiter : the gain a sample needs is applied LOOK samples before it comes out
                pk = l < 0 ? -l : l;
                const pr = r < 0 ? -r : r;
                if (pr > pk) pk = pr;
                const need = pk > ceil ? ceil / pk : 1;
                if (need <= held) { held = need; hold = LOOK; }
                else if (hold > 0) hold--;
                else held += (1 - held) * relK;
                lg += (held - lg) * smK;
                if (lg < minG) minG = lg;
                dl[w] = l; dr[w] = r;
                const rd = (w - LOOK) & LM;
                l = dl[rd] * lg; r = dr[rd] * lg;
                w = (w + 1) & LM;
                // what the smoothing of the gain let through, then the volume : the mix is the same at any volume
                gcur += gStep;
                OL[i] = (l > ceil ? ceil : (l < -ceil ? -ceil : l)) * gcur;
                OR[i] = (r > ceil ? ceil : (r < -ceil ? -ceil : r)) * gcur;
            }
            fx.limiting = -20 * Math.log10(minG);
            mw = w; zx1l = x1l; zx1r = x1r; zheld = held; zhold = hold; zlg = lg;
            zcg = cg1; zgcur = g1;
            zy1l = Math.abs(y1l) < 1e-20 ? 0 : y1l; zy1r = Math.abs(y1r) < 1e-20 ? 0 : y1r;
            zenv = env < 1e-20 ? 0 : env;
        };
        fx.reset = () => { dl.fill(0); dr.fill(0); zx1l = zy1l = zx1r = zy1r = zenv = 0; zcg = 1; zheld = 1; zlg = 1; };
        fx.latency = LOOK;
        return fx;
    })();

    /* }}} */

    /* {{{ Mixer */

    const voices = [], modals = [], loopList = [];
    for (let i = 0; i < MAX_VOICES; i++) voices.push(new Voice(newSeed()));
    for (let i = 0; i < MAX_MODAL; i++) modals.push(new Modal(newSeed()));
    const loopsById = {};

    // sfx, ui, music, amb
    const busGain = new Float32Array([1, 0.8, 0.7, 0.35]), busCur = new Float32Array(busGain);
    let duck = 0.5, duckEnv = 0, duckCur = 1;

    // adds what a source rendered (M, or SL and SR_) to its bus and to the sends
    function mix(s, kind, n) {
        let f = s.fade;
        if (f !== s.fadeTo) {
            const step = n * ISR / Math.max(0.003, s.fadeTime);
            f = s.fadeTo > f ? Math.min(s.fadeTo, f + step) : Math.max(s.fadeTo, f - step);
            s.fade = f;
        }
        // also a loop stopped at the sample it started : its fade never moved
        if (f <= 0 && s.dying) s.alive = false;
        let g = s.gain * f * (s.grp ? s.grp.g : 1), pan = s.pan + (s.panMod || 0), rev = s.rev;
        if (s.sp) {
            if (kind === 2) for (let i = 0; i < n; i++) M[i] = (SL[i] + SR_[i]) * 0.6;
            spatialize(s.sp, n);
            g *= SP_GAIN; pan = SP_PAN; rev += SP_WET;
            kind = 1;
        }
        let tl, tr;
        if (kind === 1) {
            const a = (clamp(pan, -1, 1) + 1) * 0.25 * PI;
            tl = Math.cos(a) * g; tr = Math.sin(a) * g;
        } else {
            tl = g * (pan <= 0 ? 1 : 1 - pan); tr = g * (pan >= 0 ? 1 : 1 + pan);
        }
        if (s.fresh) { s.gL = tl; s.gR = tr; s.fresh = false; }
        let gl = s.gL, gr = s.gR;
        const sl = (tl - gl) / n, sr = (tr - gr) / n;
        const bl = BUSL[s.bus], br = BUSR[s.bus], inL = kind === 1 ? M : SL, inR = kind === 1 ? M : SR_;
        const del = s.del, cho = s.cho;
        if (rev > 0 || del > 0 || cho > 0) {
            for (let i = 0; i < n; i++) {
                gl += sl; gr += sr;
                const l = inL[i] * gl, r = inR[i] * gr;
                bl[i] += l; br[i] += r;
                RVL[i] += l * rev; RVR[i] += r * rev;
                DLL[i] += l * del; DLR[i] += r * del;
                CHL[i] += l * cho; CHR[i] += r * cho;
            }
        } else {
            for (let i = 0; i < n; i++) {
                gl += sl; gr += sr;
                bl[i] += inL[i] * gl; br[i] += inR[i] * gr;
            }
        }
        s.gL = tl; s.gR = tr;
    }

    function freeSource(s) {
        if (s.sp) { s.sp.free(); s.sp = null; }
        s.alive = false;
    }

    const stat = { peak: 0, sum: 0, count: 0, voices: 0, loops: 0, panics: 0, tSum: 0, tMax: 0, blocks: 0, frames: 0 };
    const RING_N = 1024, ring = new Float32Array(RING_N);
    let ringW = 0;
    let ambs = [];

    function renderChunk(n) {
        for (let b = 0; b < NBUS; b++) {
            const l = BUSL[b], r = BUSR[b];
            for (let i = 0; i < n; i++) { l[i] = 0; r[i] = 0; }
        }
        for (let i = 0; i < n; i++) { RVL[i] = 0; RVR[i] = 0; DLL[i] = 0; DLR[i] = 0; CHL[i] = 0; CHR[i] = 0; }

        const dt = n * ISR;
        tickGroups(dt);
        for (let i = 0; i < ambs.length; i++) ambTick(ambs[i], dt);

        let nv = 0;
        for (let i = 0; i < MAX_VOICES; i++) {
            const v = voices[i];
            if (!v.alive) continue;
            const k = v.render(n);
            if (k) mix(v, k, n);
            if (!v.alive) freeSource(v);
            nv++;
        }
        for (let i = 0; i < MAX_MODAL; i++) {
            const v = modals[i];
            if (!v.alive) continue;
            const k = v.render(n);
            if (k) mix(v, k, n);
            if (!v.alive) freeSource(v);
            nv++;
        }
        for (let i = loopList.length - 1; i >= 0; i--) {
            const s = loopList[i], k = s.render(n);
            if (k) mix(s, k, n);
            if (!s.alive) {
                freeSource(s);
                if (loopsById[s.id] === s) delete loopsById[s.id];
                loopList[i] = loopList[loopList.length - 1];
                loopList.pop();
            }
        }
        stat.voices = nv; stat.loops = loopList.length;

        // the effects make room for the music and the ambience
        let pk = 0;
        const sl = BUSL[0], sr = BUSR[0];
        for (let i = 0; i < n; i += 4) {
            const a = Math.abs(sl[i]) + Math.abs(sr[i]);
            if (a > pk) pk = a;
        }
        duckEnv += (pk - duckEnv) * (pk > duckEnv ? Math.min(1, dt / 0.01) : Math.min(1, dt / 0.35));
        const duck1 = 1 / (1 + duck * duckEnv * 3);

        for (let i = 0; i < n; i++) { OL[i] = 0; OR[i] = 0; }
        for (let b = 0; b < NBUS; b++) {
            const l = BUSL[b], r = BUSR[b];
            const d0 = b >= 2 ? duckCur : 1, d1 = b >= 2 ? duck1 : 1;
            let g = busCur[b] * d0;
            const g1 = busGain[b] * d1, gs = (g1 - g) / n;
            if (g < 1e-6 && g1 < 1e-6) continue;
            for (let i = 0; i < n; i++) { g += gs; OL[i] += l[i] * g; OR[i] += r[i] * g; }
            busCur[b] = busGain[b];
        }
        duckCur = duck1;

        chorus.run(n);
        delay.run(n);
        reverb.run(n);
        master.run(n);

        // nothing invalid ever leaves : silence instead, and the states that could keep it are cleared
        let acc = 0, peak = stat.peak, sum = 0, rw = ringW;
        for (let i = 0; i < n; i++) {
            const l = OL[i], r = OR[i], a = l < 0 ? -l : l, c = r < 0 ? -r : r;
            acc += a + c;
            if (a > peak) peak = a;
            if (c > peak) peak = c;
            sum += l * l + r * r;
            ring[rw] = (l + r) * 0.5;
            rw = (rw + 1) & (RING_N - 1);
        }
        ringW = rw;
        if (!(acc === acc) || acc > 1e6) {
            panic();
            for (let i = 0; i < n; i++) { OL[i] = 0; OR[i] = 0; }
            stat.panics++;
        } else {
            stat.peak = peak; stat.sum += sum; stat.count += n * 2;
        }
    }

    function panic() {
        for (const v of voices) freeSource(v);
        for (const v of modals) freeSource(v);
        for (const s of loopList) { s.dying = true; s.fadeTo = 0; s.fade = 0; s.alive = false; }
        chorus.reset(); delay.reset(); reverb.reset(); master.reset();
        duckEnv = 0;
    }

    /* }}} */

    /* {{{ Clock : events, sequencer, timeline */

    let now = 0;                    // samples since the engine started

    // a heap of { t, fn, a, b } ordered by time
    const heap = [];
    function at(t, fn, a, b) {
        const e = { t: t, fn: fn, a: a, b: b };
        let i = heap.length;
        heap.push(e);
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (heap[p].t <= e.t) break;
            heap[i] = heap[p];
            i = p;
        }
        heap[i] = e;
    }
    function after(seconds, fn, a, b) { at(now + seconds * SR, fn, a, b); }
    function popEvent() {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
            let i = 0;
            const n = heap.length;
            for (;;) {
                let c = i * 2 + 1;
                if (c >= n) break;
                if (c + 1 < n && heap[c + 1].t < heap[c].t) c++;
                if (heap[c].t >= last.t) break;
                heap[i] = heap[c];
                i = c;
            }
            heap[i] = last;
        }
        return top;
    }

    // the cues of a timeline : commands at given times (seconds), played when the timeline runs
    const tl = { cues: [], idx: 0, pos: 0, playing: false, len: 0 };

    /*
        The timeline starts from t, as if it had played until there : what was set before and still holds is
        set again (the ambience, the score, the effects, the loops with their last parameters), and the notes
        that were held at t start again for what is left of them. Short sounds of the past are not played.
    */
    function timelineSeek(t) {
        tl.pos = t;
        let i = 0;
        while (i < tl.cues.length && tl.cues[i].t < t - 1e-9) i++;
        const state = {}, loops = {}, held = [];
        for (let k = 0; k < i; k++) {
            const c = tl.cues[k].c;
            if (c.op === "amb" || c.op === "score" || c.op === "duck") state[c.op] = c;
            else if (c.op === "fx" || c.op === "bus") state[c.op + c.name] = c;
            else if (c.op === "loop") loops[c.id] = { name: c.name, p: Object.assign({}, c.p) };
            else if (c.op === "set" && loops[c.id]) Object.assign(loops[c.id].p, c.p);
            else if (c.op === "stop") delete loops[c.id];
            else if (c.op === "note" && c.dur > 0 && tl.cues[k].t + c.dur > t + 0.3) held.push(tl.cues[k]);
        }
        for (const k in state) cmd(state[k]);
        for (const id in loops) loop(id, loops[id].name, loops[id].p);
        for (const q of held) {
            const c = q.c;
            fire(c.patch, c.note, num(c.vel, 0.7), q.t + c.dur - t, c.ov, c.p || { bus: 2 });
        }
        tl.idx = i;
    }

    function process(outL, outR, frames, offset) {
        const t0 = E.clock ? E.clock() : 0;
        let pos = offset | 0;
        const end = pos + frames;
        while (pos < end) {
            while (heap.length && heap[0].t <= now) {
                const e = popEvent();
                e.fn(e.a, e.b);
            }
            let n = end - pos;
            if (n > CTL) n = CTL;
            if (tl.playing) {
                while (tl.idx < tl.cues.length && tl.cues[tl.idx].t <= tl.pos + 0.5 * ISR) cmd(tl.cues[tl.idx++].c);
                if (tl.idx < tl.cues.length) {
                    const d = Math.ceil((tl.cues[tl.idx].t - tl.pos) * SR);
                    if (d < n) n = d < 1 ? 1 : d;
                }
            }
            if (heap.length) {
                const d = Math.ceil(heap[0].t - now);
                if (d < n) n = d < 1 ? 1 : d;
            }
            renderChunk(n);
            for (let i = 0; i < n; i++) { outL[pos + i] = OL[i]; outR[pos + i] = OR[i]; }
            pos += n;
            now += n;
            if (tl.playing) tl.pos += n * ISR;
        }
        if (E.clock) {
            const dt = E.clock() - t0;
            stat.tSum += dt;
            if (dt > stat.tMax) stat.tMax = dt;
        }
        stat.blocks++; stat.frames += frames;
    }

    /* }}} */

    /* {{{ Notes */

    function allocVoice() {
        let best = null, score = Infinity;
        for (let i = 0; i < MAX_VOICES; i++) {
            const v = voices[i];
            if (!v.alive) return v;
            // steal the quietest, a releasing one first; one that just started is quiet too, and is the last choice
            const s = v.amp + (v.e1.st === 4 ? 0 : 10) + (v.age < 0.25 ? 100 : 0);
            if (s < score) { score = s; best = v; }
        }
        freeSource(best);
        return best;
    }

    function allocModal() {
        let best = null, score = Infinity;
        for (let i = 0; i < MAX_MODAL; i++) {
            const v = modals[i];
            if (!v.alive) return v;
            if (v.life < score) { score = v.life; best = v; }
        }
        freeSource(best);
        return best;
    }

    // what every sound accepts : gain, pan, rev, del, cho, bus, and a position
    function applyMix(s, p) {
        if (!p) return;
        if (typeof p.gain === "number") s.gain *= p.gain;
        if (typeof p.pan === "number") s.pan = clamp(p.pan, -1, 1);
        if (typeof p.rev === "number") s.rev = p.rev;
        if (typeof p.del === "number") s.del = p.del;
        if (typeof p.cho === "number") s.cho = p.cho;
        if (p.bus !== undefined) s.bus = enumValue("bus", p.bus) | 0;
        place(s, p);
    }

    /*
        note : a MIDI number, or { f: Hz }. ov overrides numbers of the patch for this note, p places it.
    */
    function fire(patch, note, vel, dur, ov, p) {
        const pt = typeof patch === "string" ? patches[patch] : patch;
        if (!pt) return null;
        const v = allocVoice(), f = typeof note === "number" ? mtof(note) : note.f;
        v.start(pt, clamp(f, 8, NYQ), vel, dur, ov);
        applyMix(v, p);
        return v;
    }

    function strike(freq, ratios, decays, gains, hard, amp, decayScale, p) {
        const v = allocModal();
        v.start(freq, ratios, decays, gains, hard, amp, decayScale === undefined ? 1 : decayScale);
        applyMix(v, p);
        return v;
    }

    /* }}} */

    /* {{{ Patches of the engine */

    (function builtinPatches() {
        const P = definePatch;
        // effects
        P("thump", { wave: "sin", pEnv: 24, pDec: 0.03, a: 0.001, d: 0.22, s: 0, cut: 900, gain: 0.9 });
        P("boom", { wave: "sin", sub: 0.6, noise: 0.5, color: "brown", pEnv: 30, pDec: 0.09, a: 0.002, d: 1.6, s: 0, cut: 420, envAmt: 2.5, fd: 0.5, drive: 0.5, gain: 0.9, rev: 0.35 });
        P("burst", { level: 0, noise: 1, a: 0.001, d: 0.08, s: 0, ft: "bp", cut: 2500, res: 0.9, gain: 0.6 });
        P("click", { level: 0, noise: 1, a: 0.0005, d: 0.006, s: 0, ft: "hp", cut: 2500, gain: 0.28 });
        P("whoosh", { level: 0, noise: 1, color: "pink", a: 0.35, d: 0.5, s: 0, ft: "bp", cut: 500, res: 2.2, envAmt: 3, fa: 0.4, fd: 0.5, gain: 2.2, rev: 0.25,
            mod: [["lfo2", "pan", 0.9]], l2w: "saw", l2r: 1 });
        P("riser", { wave: "saw", uni: 5, spread: 30, noise: 0.5, color: "pink", a: 1, d: 0.05, s: 1, r: 0.08, ft: "lp", cut: 300, envAmt: 5, fa: 1, fd: 0.1, fs: 1, res: 2,
            gain: 0.4, rev: 0.4, mod: [["env2", "pitch", 12], ["lfo1", "amp", 0.25]], l1r: 9, l1w: "sq" });
        P("fall", { wave: "saw", uni: 3, spread: 20, a: 0.005, d: 0.9, s: 0, cut: 6000, envAmt: -4, fa: 0.001, fd: 0.9, fs: 1, gain: 0.4, rev: 0.4, mod: [["env1", "pitch", 24]] });
        P("blip", { wave: "sin", a: 0.002, d: 0.07, s: 0, gain: 0.35 });
        P("tick", { wave: "tri", a: 0.0005, d: 0.018, s: 0, pEnv: 12, pDec: 0.004, gain: 0.4 });
        P("beep", { wave: "sq", pw: 0.5, a: 0.004, d: 0.05, s: 0.8, r: 0.03, ft: "lp", cut: 3500, gain: 0.25 });
        P("tone", { wave: "sin", a: 0.01, d: 0.1, s: 1, r: 0.08, gain: 0.3 });
        P("chirp", { kind: "fm", ratio1: 2, index1: 3, idxEnv: 1, fd: 0.05, a: 0.002, d: 0.09, s: 0, pEnv: -12, pDec: 0.05, gain: 0.3 });
        P("zap", { wave: "saw", pEnv: 36, pDec: 0.06, a: 0.001, d: 0.18, s: 0, cut: 5000, res: 3, envAmt: -3, fd: 0.15, fs: 1, gain: 0.35 });
        P("bubble", { wave: "sin", pEnv: -10, pDec: 0.05, a: 0.004, d: 0.06, s: 0, gain: 0.35 });
        P("horn", { wave: "sq", pw: 0.38, wave2: "saw", mix2: 0.4, det2: 6, a: 0.02, d: 0.1, s: 0.9, r: 0.12, cut: 1700, res: 1.5, gain: 0.3, rev: 0.4 });
        P("wail", { wave: "saw", a: 0.4, d: 0.2, s: 1, r: 1.5, ft: "bp", cut: 1100, res: 1.2, gain: 0.25, rev: 0.6, mod: [["lfo1", "pitch", 3.5]], l1r: 0.22, l1w: "tri" });
        P("pass", { level: 0, noise: 1, color: "pink", a: 0.45, d: 0.6, s: 0, ft: "bp", cut: 420, res: 0.8, envAmt: 1.2, fa: 0.45, fd: 0.6, gain: 0.5, rev: 0.2,
            mod: [["lfo2", "pan", 1]], l2w: "saw", l2r: 0.8 });
        P("static", { level: 0, noise: 1, a: 0.002, d: 0.05, s: 0.7, r: 0.03, ft: "bp", cut: 3200, res: 1.5, gain: 0.25, mod: [["lfo1", "amp", 0.8]], l1w: "sh", l1r: 60 });
        // instruments
        P("pad", { kind: "wt", table: "analog", pos: 0.45, uni: 5, spread: 22, a: 0.9, d: 1.5, s: 0.8, r: 1.8, cut: 900, envAmt: 1.2, fa: 1.2, fd: 2, fs: 0.5, res: 0.8,
            gain: 0.22, rev: 0.45, cho: 0.4, mod: [["lfo1", "pos", 0.12], ["lfo2", "cut", 0.3]], l1r: 0.13, l2r: 0.08 });
        P("choir", { kind: "wt", table: "vox", pos: 0.1, uni: 5, spread: 16, a: 0.7, d: 1, s: 0.85, r: 1.6, cut: 3200, gain: 0.2, rev: 0.6, cho: 0.3,
            mod: [["lfo1", "pos", 0.3], ["lfo2", "pitch", 0.08]], l1r: 0.09, l2r: 4.6, l2d: 0.6 });
        P("strings", { wave: "saw", uni: 7, spread: 26, a: 0.5, d: 1, s: 0.85, r: 1.2, cut: 2400, envAmt: 0.6, fa: 0.8, fd: 1.5, fs: 0.6, gain: 0.2, rev: 0.5, cho: 0.25 });
        P("bass", { wave: "saw", wave2: "sq", mix2: 0.35, sub: 0.6, a: 0.004, d: 0.22, s: 0.55, r: 0.08, cut: 260, envAmt: 2.6, fa: 0.002, fd: 0.16, fs: 0.15, res: 1.6, drive: 0.25, gain: 0.5 });
        P("sub", { wave: "sin", a: 0.03, d: 0.3, s: 1, r: 0.4, gain: 0.5 });
        P("pluck", { wave: "saw", wave2: "sq", mix2: 0.3, det2: 7, a: 0.002, d: 0.28, s: 0, r: 0.2, cut: 600, envAmt: 3.2, fa: 0.001, fd: 0.14, fs: 0, res: 1.4, key: 0.4, gain: 0.3, del: 0.3, rev: 0.2 });
        P("arp", { kind: "wt", table: "digital", pos: 0.3, a: 0.002, d: 0.16, s: 0.1, r: 0.15, cut: 1800, envAmt: 2.4, fd: 0.12, res: 1.2, gain: 0.26, del: 0.35, rev: 0.2,
            mod: [["rnd", "pos", 0.3], ["rnd", "pan", 0.5]] });
        P("bell", { kind: "fm", ratio1: 3.5, index1: 3.2, idxEnv: 0.85, ratio2: 7.1, index2: 0.6, fa: 0.001, fd: 1.1, fs: 0, a: 0.001, d: 2.4, s: 0, r: 1.2, gain: 0.26, rev: 0.5, del: 0.25 });
        P("epiano", { kind: "fm", ratio1: 1, index1: 1.6, idxEnv: 0.8, ratio2: 14, index2: 0.25, fa: 0.001, fd: 0.5, fs: 0.1, a: 0.002, d: 1.6, s: 0.2, r: 0.4, gain: 0.3, rev: 0.3, cho: 0.35,
            mod: [["vel", "index", 1.2]] });
        P("glass", { kind: "wt", table: "glass", pos: 0.3, a: 0.003, d: 1.4, s: 0, r: 0.8, cut: 9000, gain: 0.22, rev: 0.6, del: 0.3, mod: [["rnd", "pos", 0.4]] });
        P("lead", { wave: "sq", pw: 0.35, wave2: "saw", mix2: 0.4, det2: 9, a: 0.01, d: 0.2, s: 0.7, r: 0.25, cut: 2200, envAmt: 1.5, fd: 0.3, fs: 0.4, res: 1.8, gain: 0.24, del: 0.35, rev: 0.25,
            mod: [["lfo1", "pitch", 0.18], ["lfo2", "pw", 0.2]], l1r: 5.4, l1d: 0.25, l2r: 0.4 });
        P("stab", { wave: "saw", uni: 5, spread: 18, a: 0.003, d: 0.25, s: 0, r: 0.15, cut: 1400, envAmt: 2.5, fd: 0.2, res: 1.2, gain: 0.26, rev: 0.3, del: 0.2 });
        P("kick", { wave: "sin", pEnv: 30, pDec: 0.035, a: 0.0008, d: 0.3, s: 0, drive: 0.4, cut: 3000, gain: 0.85 });
        P("snare", { wave: "tri", noise: 0.9, pEnv: 12, pDec: 0.02, a: 0.0008, d: 0.16, s: 0, ft: "bp", cut: 1900, res: 0.7, gain: 0.5, rev: 0.15 });
        P("hat", { level: 0, noise: 1, a: 0.0008, d: 0.04, s: 0, ft: "hp", cut: 7500, gain: 0.22 });
        P("clap", { level: 0, noise: 1, a: 0.001, d: 0.14, s: 0, ft: "bp", cut: 1300, res: 1.3, gain: 0.45, rev: 0.25, mod: [["lfo1", "amp", 0.9]], l1w: "saw", l1r: 85 });
        P("tom", { wave: "sin", pEnv: 14, pDec: 0.06, a: 0.001, d: 0.3, s: 0, gain: 0.6, rev: 0.2 });
    })();

    /* }}} */

    /* {{{ Hits : one shot sounds, by name */

    // ratios, decays (s) and gains of the modes of a few materials, and the pitch of a middle sized object
    const MATERIALS = {
        metal: { f: 420, r: [1, 2.76, 5.4, 8.93, 13.34, 18.64], d: [1.4, 1.1, 0.8, 0.6, 0.4, 0.3], g: [1, 0.7, 0.55, 0.45, 0.3, 0.2], amp: 0.17, body: 0.09 },
        wood: { f: 240, r: [1, 2.57, 4.9, 7.8], d: [0.14, 0.09, 0.06, 0.04], g: [1, 0.6, 0.35, 0.2], amp: 0.39, body: 0.24 },
        glass: { f: 1300, r: [1, 2.32, 4.25, 6.63, 9.38], d: [0.6, 0.45, 0.3, 0.2, 0.12], g: [1, 0.7, 0.5, 0.4, 0.3], amp: 0.17, body: 0.03 },
        stone: { f: 620, r: [1, 1.73, 2.91, 4.2, 5.87], d: [0.07, 0.055, 0.04, 0.03, 0.02], g: [1, 0.8, 0.6, 0.5, 0.4], amp: 0.39, body: 0.18 },
        rubber: { f: 150, r: [1, 1.9, 3.1], d: [0.1, 0.05, 0.03], g: [1, 0.4, 0.2], amp: 0.33, body: 0.42 },
        plastic: { f: 480, r: [1, 2.1, 3.9, 6.2], d: [0.08, 0.05, 0.03, 0.02], g: [1, 0.6, 0.4, 0.25], amp: 0.39, body: 0.15 },
        bell: { f: 520, r: [1, 2, 2.4, 3, 4.5, 5.33, 6.6], d: [4, 3, 2.4, 2, 1.4, 1, 0.8], g: [1, 0.6, 0.8, 0.5, 0.4, 0.3, 0.2], amp: 0.14, body: 0.048 }
    };

    const HITS = {
        /* p: intensity (0 to 1), material, size (0 small to 1 big) */
        impact(p) {
            const k = clamp(num(p.intensity, 0.6), 0.02, 1.5), size = clamp(num(p.size, 0.5), 0, 1);
            const mat = MATERIALS[p.material], tune = Math.pow(2, (0.5 - size) * 2.4) * (1 + rng.bi() * 0.06);
            if (mat) strike(mat.f * tune, mat.r, mat.d, mat.g, 0.25 + 0.75 * Math.min(1, k), mat.amp * Math.pow(k, 1.3), 0.6 + size * 0.8, p);
            // the body of the hit : a low thump, and the noise of the contact
            const body = (mat ? mat.body : 1) * Math.pow(Math.min(1, k), 1.3) * 0.6;
            fire("thump", { f: (55 + 90 * (1 - size)) * (1 + rng.bi() * 0.08) }, body, 0,
                { d: 0.08 + 0.22 * size, pEnv: 12 + 20 * k, cut: 300 + 1500 * k }, p);
            fire("burst", 60, Math.min(1, k * k) * (mat ? 0.25 : 0.5), 0, { ft: "lp", cut: 500 + 7000 * k * k, d: 0.02 + 0.05 * size }, p);
        },
        /* a struck object that rings : material, pitch (Hz) */
        ring(p) {
            const mat = MATERIALS[p.material] || MATERIALS.bell, k = clamp(num(p.intensity, 0.6), 0.02, 1);
            strike(num(p.pitch, mat.f), mat.r, mat.d, mat.g, 0.3 + 0.6 * k, mat.amp * k, num(p.decay, 1), p);
        },
        boom(p) {
            const k = clamp(num(p.intensity, 0.8), 0.05, 1.5);
            fire("boom", { f: 48 - 10 * Math.min(1, k) }, Math.min(1, k), 0, { d: 0.8 + 1.4 * k }, p);
            fire("burst", 60, Math.min(1, k) * 0.9, 0, { color: "brown", ft: "lp", cut: 900 + 2500 * k, d: 0.5 + k, rev: 0.5 }, p);
            fire("burst", 60, Math.min(1, k) * 0.5, 0, { ft: "bp", cut: 2800, res: 0.6, d: 0.12, rev: 0.4 }, p);
        },
        explosion(p) {
            HITS.boom(p);
            const k = clamp(num(p.intensity, 0.8), 0.05, 1);
            // debris
            for (let i = 0; i < 5; i++) after(0.08 + rng() * 0.5, lateHit, "impact", { intensity: k * rng.range(0.15, 0.4), material: "stone", size: rng(), pan: rng.bi() * 0.8, rev: 0.4, bus: p.bus });
        },
        whoosh(p) {
            const k = clamp(num(p.intensity, 0.6), 0.05, 1), dur = num(p.dur, 0.5);
            fire("whoosh", 60, k, 0, { a: dur * 0.55, d: dur * 0.6, fa: dur * 0.55, fd: dur * 0.6, cut: 350 + 500 * k, l2r: 0.9 / dur }, p);
        },
        riser(p) {
            const dur = num(p.dur, 2), k = clamp(num(p.intensity, 0.7), 0.05, 1);
            fire("riser", num(p.note, 45), k, dur, { a: dur, fa: dur }, p);
        },
        fall(p) {
            const dur = num(p.dur, 1);
            fire("fall", num(p.note, 81), clamp(num(p.intensity, 0.6), 0.05, 1), 0, { d: dur, fd: dur }, p);
        },
        subdrop(p) {
            fire("thump", { f: 90 }, clamp(num(p.intensity, 0.9), 0, 1), 0, { d: 1.6, pEnv: -18, pDec: 0.6, cut: 300, rev: 0.2 }, p);
        },
        zap(p) { fire("zap", num(p.note, 72) + rng.bi() * 2, clamp(num(p.intensity, 0.6), 0.05, 1), 0, null, p); },
        glass(p) {
            const k = clamp(num(p.intensity, 0.7), 0.05, 1);
            for (let i = 0; i < 6; i++) after(i * 0.012 + rng() * 0.05, lateHit, "ring", { material: "glass", pitch: rng.range(1400, 5200), intensity: k * rng.range(0.3, 0.8), decay: 0.5, pan: num(p.pan, 0) + rng.bi() * 0.3, x: p.x, y: p.y, z: p.z, bus: p.bus });
            fire("burst", 60, k * 0.6, 0, { ft: "hp", cut: 3500, d: 0.09 }, p);
        },
        splash(p) {
            const k = clamp(num(p.intensity, 0.6), 0.05, 1);
            fire("burst", 60, k, 0, { gain: 1.4, color: "pink", a: 0.01, d: 0.25 + 0.3 * k, cut: 1800, res: 0.6, envAmt: -1.5, fd: 0.3, fs: 1 }, p);
            for (let i = 0; i < 4 + k * 6; i++) after(0.02 + rng() * 0.3, lateFire, ["bubble", { f: rng.range(500, 2200) }, k * rng.range(0.2, 0.6), { d: rng.range(0.02, 0.07) }, p]);
        },
        pop(p) { fire("bubble", { f: num(p.pitch, 900) * (1 + rng.bi() * 0.2) }, clamp(num(p.intensity, 0.6), 0.05, 1), 0, null, p); },
        thunder(p) {
            const k = clamp(num(p.intensity, 0.8), 0.1, 1);
            fire("burst", 60, k, 0, { color: "brown", a: 0.02, d: 3.5, ft: "lp", cut: 260, envAmt: 2.5, fa: 0.005, fd: 0.8, rev: 0.7, gain: 1.1 }, p);
            fire("burst", 60, k * 0.6, 0, { ft: "bp", cut: 1500, res: 0.5, d: 0.25, rev: 0.6 }, p);
        },
        horn(p) {
            const n = num(p.note, 57), d = num(p.dur, 0.35);
            fire("horn", n, 0.7, d, null, p);
            fire("horn", n + 4, 0.6, d, null, p);
        },
        // --- interface
        click(p) { fire("click", 60, 0.7, 0, null, uiMix(p)); fire("tick", 92, 0.35, 0, null, uiMix(p)); },
        tick(p) { fire("tick", num(p.note, 96), num(p.intensity, 0.5), 0, null, uiMix(p)); },
        hover(p) { fire("blip", 96, 0.18, 0, { d: 0.025 }, uiMix(p)); },
        blip(p) { fire("blip", num(p.note, 84), num(p.intensity, 0.6), 0, null, uiMix(p)); },
        toggle(p) { fire("tick", p.on === false ? 76 : 88, 0.6, 0, { d: 0.03 }, uiMix(p)); },
        select(p) { fire("blip", 79, 0.5, 0, { d: 0.05 }, uiMix(p)); after(0.05, lateFire, ["blip", 86, 0.5, { d: 0.08 }, uiMix(p)]); },
        confirm(p) {
            fire("blip", 76, 0.55, 0, { d: 0.09 }, uiMix(p));
            after(0.07, lateFire, ["blip", 83, 0.55, { d: 0.09 }, uiMix(p)]);
            after(0.14, lateFire, ["blip", 88, 0.6, { d: 0.22, rev: 0.25 }, uiMix(p)]);
        },
        deny(p) {
            fire("beep", 52, 0.6, 0.09, { cut: 900 }, uiMix(p));
            after(0.12, lateFire, ["beep", 49, 0.6, { cut: 900, dur: 0.16 }, uiMix(p)]);
        },
        error(p) { HITS.deny(p); },
        notify(p) {
            fire("bell", 84, 0.5, 0, { d: 0.9, gain: 0.2 }, uiMix(p));
            after(0.11, lateFire, ["bell", 91, 0.45, { d: 1.2, gain: 0.2 }, uiMix(p)]);
        },
        type(p) { fire("click", 60, rng.range(0.3, 0.55), 0, { cut: rng.range(1800, 3200) }, uiMix(p)); },
        beep(p) { fire("beep", num(p.note, 81), num(p.intensity, 0.6), num(p.dur, 0.08), null, uiMix(p)); },
        // a sonar or radar contact
        ping(p) {
            const k = num(p.intensity, 0.6), n = num(p.note, 88);
            fire("tone", n, k, 0, { a: 0.002, d: 0.5, s: 0, rev: 0.55, del: 0.25, pEnv: 0.6, pDec: 0.03 }, uiMix(p));
            fire("tone", n + 12.1, k * 0.25, 0, { a: 0.002, d: 0.2, s: 0, rev: 0.5 }, uiMix(p));
        },
        // one cycle of an alarm : severity 0 (advisory) to 1 (critical)
        alarm(p) {
            const sv = clamp(num(p.severity, 0.6), 0, 1), u = uiMix(p);
            if (sv < 0.34) {
                fire("tone", 81, 0.5, 0.12, null, u);
                after(0.2, lateFire, ["tone", 81, 0.5, { dur: 0.12 }, u]);
            } else if (sv < 0.67) {
                fire("beep", 77, 0.6, 0.16, { cut: 2600 }, u);
                after(0.22, lateFire, ["beep", 72, 0.6, { dur: 0.22, cut: 2600 }, u]);
            } else {
                for (let i = 0; i < 3; i++) after(i * 0.16, lateFire, ["beep", 86, 0.7, { dur: 0.09, cut: 5000, pw: 0.3, rev: 0.15 }, u]);
            }
        },
        static(p) { fire("static", 60, num(p.intensity, 0.5), num(p.dur, 0.25), null, uiMix(p)); },
        data(p) {
            // a burst of digital chatter
            const cnt = (num(p.count, 6)) | 0, u = uiMix(p);
            for (let i = 0; i < cnt; i++) after(i * 0.035, lateFire, ["chirp", 84 + rng.int(24), rng.range(0.2, 0.45), { d: 0.03 }, u]);
        },
        // --- music, one shots
        note(p) { fire(p.patch || "bell", num(p.note, 72), num(p.vel, 0.7), num(p.dur, 0), p.ov, p); },
        chord(p) {
            const ns = p.notes || [60, 64, 67];
            for (let i = 0; i < ns.length; i++) after(i * num(p.strum, 0), lateFire, [p.patch || "pad", ns[i], num(p.vel, 0.6), Object.assign({ dur: num(p.dur, 2) }, p.ov), p]);
        }
    };

    function uiMix(p) {
        if (p.bus === undefined) p.bus = 1;
        return p;
    }
    function lateHit(name, p) { HITS[name](p); }
    function lateFire(a) { fire(a[0], a[1], a[2], (a[3] && a[3].dur) || 0, a[3], a[4]); }

    function hit(name, p) {
        const h = HITS[name];
        if (!h) return false;
        h(p || {});
        return true;
    }

    /* }}} */

    /* {{{ Loops : sounds that last, driven by parameters */

    const TEX = {
        /* speed : 0 (still air) to 1 (storm) */
        wind: {
            params: { speed: 0.3 }, tau: 0.4,
            layers: [
                { src: "pink", mode: "bp", wide: true, am: [0.35, 0.6, 1] },
                { src: "pink", mode: "bp", wide: true, am: [0.2, 0.4, 1] },
                { src: "white", mode: "bp", pan: -0.35, am: [0.5, 0.9, 2] },
                { src: "white", mode: "bp", pan: 0.4, am: [0.4, 0.9, 2] }
            ],
            update(t, c) {
                const s = clamp(c.speed, 0, 1.5), s2 = s * s;
                t.f[0] = 250 + 1100 * s + 150 * Math.sin(t.time * 0.31); t.q[0] = 0.9; t.a[0] = 0.55 * Math.pow(s, 1.3);
                t.f[1] = 160 + 240 * s; t.q[1] = 0.5; t.a[1] = 0.45 * s;
                t.f[2] = 700 + 900 * s + 200 * Math.sin(t.time * 0.83); t.q[2] = 14; t.a[2] = 0.12 * s2;
                t.f[3] = 1300 + 1200 * s + 300 * Math.sin(t.time * 0.57 + 1); t.q[3] = 18; t.a[3] = 0.08 * s2;
            }
        },
        /* speed in m/s, slip : 0 (grip) to 1 (sliding) */
        tires: {
            params: { speed: 0, slip: 0 }, tau: 0.06,
            state: () => ({ w: 0 }),
            layers: [
                { src: "pink", mode: "bp" },
                { src: "white", mode: "hp" },
                { src: "saw", mode: "bp", am: [14, 0.35, 1] },
                { src: "white", mode: "bp", am: [20, 0.4, 1] }
            ],
            update(t, c) {
                const v = clamp(c.speed / 45, 0, 1.4), sl = clamp(c.slip, 0, 1), k = Math.pow(sl, 1.5);
                t.state.w += (t.rng.bi() - t.state.w) * 0.08;
                t.f[0] = 180 + 14 * Math.min(c.speed, 90); t.q[0] = 0.8; t.a[0] = 0.5 * Math.pow(v, 1.2);
                t.f[1] = 2500; t.q[1] = 0.7; t.a[1] = 0.12 * v * v;
                t.of[2] = (620 + 480 * sl) * (1 + 0.05 * t.state.w); t.f[2] = t.of[2] * 2; t.q[2] = 6; t.a[2] = 0.22 * k;
                t.f[3] = (1150 + 400 * sl) * (1 + 0.08 * t.state.w); t.q[3] = 20; t.a[3] = 0.3 * k;
            }
        },
        /* a rocket, a furnace : level 0 to 1 */
        rumble: {
            params: { level: 0 }, tau: 0.15,
            layers: [
                { src: "brown", mode: "lp", wide: true },
                { src: "pink", mode: "lp", wide: true, am: [70, 0.8, 4] },
                { src: "white", mode: "bp", wide: true, am: [140, 0.9, 6] },
                { src: "sin" }
            ],
            update(t, c) {
                const l = clamp(c.level, 0, 1.2);
                t.f[0] = 60 + 300 * l; t.q[0] = 0.8; t.a[0] = 1.3 * l;
                t.f[1] = 300 + 2500 * l * l; t.q[1] = 0.7; t.a[1] = 0.7 * Math.pow(l, 1.5);
                t.f[2] = 1800 + 2500 * l; t.q[2] = 0.6; t.a[2] = 0.25 * l * l;
                t.of[3] = 31 + 9 * l; t.a[3] = 0.45 * l;
            }
        },
        rain: {
            params: { level: 0.5 }, tau: 0.5,
            layers: [
                { src: "white", mode: "hp", wide: true },
                { src: "pink", mode: "bp", wide: true },
                { src: "dust", mode: "bp", wide: true },
                { src: "dust", mode: "bp", wide: true }
            ],
            update(t, c) {
                const l = clamp(c.level, 0, 1);
                t.f[0] = 5000 - 2500 * l; t.q[0] = 0.7; t.a[0] = 0.16 * l;
                t.f[1] = 1800; t.q[1] = 0.5; t.a[1] = 0.32 * l;
                t.of[2] = 40 + 900 * l; t.f[2] = 4200; t.q[2] = 3; t.a[2] = 0.45 * Math.pow(l, 0.7);
                t.of[3] = 6 + 30 * l; t.f[3] = 900; t.q[3] = 6; t.a[3] = 0.35 * l;
            }
        },
        fire: {
            params: { level: 0.5 }, tau: 0.3,
            layers: [
                { src: "brown", mode: "bp", wide: true, am: [3, 0.5, 1] },
                { src: "pink", mode: "bp", wide: true, am: [8, 0.6, 2] },
                { src: "dust", mode: "hp", wide: true },
                { src: "dust", mode: "bp" }
            ],
            update(t, c) {
                const l = clamp(c.level, 0, 1);
                t.f[0] = 200; t.q[0] = 0.5; t.a[0] = 1.1 * l;
                t.f[1] = 1500; t.q[1] = 0.6; t.a[1] = 0.25 * l;
                t.of[2] = 8 + 50 * l; t.f[2] = 1500; t.q[2] = 0.7; t.a[2] = 0.35 * l;
                t.of[3] = 1.5 + 4 * l; t.f[3] = 420; t.q[3] = 2; t.a[3] = 0.45 * l;
            }
        },
        ocean: {
            params: { level: 0.5 }, tau: 0.5,
            layers: [{ src: "pink", mode: "lp", wide: true }, { src: "white", mode: "hp", wide: true }, { src: "brown", mode: "bp", wide: true }],
            update(t, c) {
                const l = clamp(c.level, 0, 1);
                let w = 0.5 + 0.5 * Math.sin(TAU * t.time / 9 + Math.sin(TAU * t.time / 23));
                w *= w;
                t.f[0] = 300 + 1400 * w; t.q[0] = 0.7; t.a[0] = l * (0.25 + 0.6 * w);
                t.f[1] = 3000; t.q[1] = 0.7; t.a[1] = l * 0.2 * w * w;
                t.f[2] = 110; t.q[2] = 0.5; t.a[2] = l * 0.6;
            }
        },
        /* mains and transformers : freq (50 or 60 Hz, a deviation is heard), level, buzz 0 to 1 */
        hum: {
            params: { freq: 50, level: 0.5, buzz: 0.3 }, tau: 0.1,
            layers: [{ src: "sin" }, { src: "sin" }, { src: "saw", mode: "bp" }, { src: "sin" }, { src: "pink", mode: "lp", wide: true }],
            update(t, c) {
                const l = clamp(c.level, 0, 1), f = c.freq;
                t.of[0] = f; t.a[0] = 0.22 * l;
                t.of[1] = f * 2; t.a[1] = 0.2 * l;
                t.of[2] = f * 2; t.f[2] = f * 7; t.q[2] = 2; t.a[2] = 0.14 * l * c.buzz;
                t.of[3] = f * 3; t.a[3] = 0.1 * l;
                t.f[4] = 400; t.q[4] = 0.7; t.a[4] = 0.04 * l;
            }
        },
        /* the air of a room with machines in it */
        room: {
            params: { level: 0.5 }, tau: 0.5,
            layers: [{ src: "brown", mode: "bp", wide: true }, { src: "pink", mode: "bp", wide: true }, { src: "sin" }, { src: "white", mode: "hp", wide: true }],
            update(t, c) {
                const l = clamp(c.level, 0, 1);
                t.f[0] = 140; t.q[0] = 0.5; t.a[0] = 0.5 * l;
                t.f[1] = 600; t.q[1] = 0.5; t.a[1] = 0.14 * l;
                t.of[2] = 120; t.a[2] = 0.02 * l;
                t.f[3] = 6000; t.q[3] = 0.7; t.a[3] = 0.015 * l;
            }
        },
        /* a city heard from far */
        traffic: {
            params: { level: 0.5 }, tau: 0.5,
            layers: [{ src: "brown", mode: "bp", wide: true, am: [0.15, 0.5, 1] }, { src: "pink", mode: "bp", wide: true, am: [0.1, 0.6, 1] }],
            update(t, c) {
                const l = clamp(c.level, 0, 1);
                t.f[0] = 160; t.q[0] = 0.5; t.a[0] = 0.7 * l;
                t.f[1] = 500; t.q[1] = 0.6; t.a[1] = 0.4 * l;
            }
        },
        /* motion : how much the cloth moves, 0 to 1 */
        cloth: {
            params: { motion: 0 }, tau: 0.05,
            layers: [
                { src: "pink", mode: "bp", wide: true, am: [22, 0.7, 2] },
                { src: "white", mode: "hp", wide: true, am: [35, 0.8, 2] },
                { src: "brown", mode: "lp", wide: true, am: [4, 0.8, 1] }
            ],
            update(t, c) {
                const m = clamp(c.motion, 0, 1.2);
                t.f[0] = 1800 + 2500 * m; t.q[0] = 0.7; t.a[0] = 0.5 * Math.pow(m, 1.2);
                t.f[1] = 5000; t.q[1] = 0.7; t.a[1] = 0.15 * m * m;
                t.f[2] = 200; t.q[2] = 0.7; t.a[2] = 0.3 * m;
            }
        },
        /* flow : 0 to 1, splash : 0 to 1 */
        fluid: {
            params: { flow: 0, splash: 0 }, tau: 0.08,
            state: () => ({ next: 0 }),
            layers: [
                { src: "pink", mode: "bp", wide: true, am: [6, 0.4, 1] },
                { src: "white", mode: "hp", wide: true },
                { src: "brown", mode: "lp", wide: true }
            ],
            update(t, c, dt) {
                const f = clamp(c.flow, 0, 1.2), s = clamp(c.splash, 0, 1);
                t.f[0] = 500 + 1500 * f; t.q[0] = 0.8; t.a[0] = 0.4 * f;
                t.f[1] = 4000; t.q[1] = 0.7; t.a[1] = 0.25 * s + 0.08 * f * f;
                t.f[2] = 150; t.q[2] = 0.7; t.a[2] = 0.4 * f;
                // bubbles
                t.state.next -= dt * (2 + 40 * f + 30 * s);
                if (t.state.next <= 0 && f + s > 0.02) {
                    t.state.next = -Math.log(1 - t.rng() * 0.999);
                    const v = fire("bubble", { f: t.rng.range(400, 2600) }, t.rng.range(0.1, 0.4) * Math.min(1, f + s), 0, { d: t.rng.range(0.015, 0.06) }, null);
                    if (v) { v.pan = t.rng.bi() * 0.7; v.bus = t.bus; v.grp = t.grp; v.gain *= t.gain * t.fade; }
                }
            }
        },
        /* kind : 0 two tones, 1 sweep, 2 pulses, 3 fast pulses */
        alarm: {
            params: { kind: 0, level: 0.6, pitch: 1 }, tau: 0.02,
            layers: [{ src: "saw", mode: "bp" }, { src: "sin" }],
            update(t, c) {
                const k = Math.round(c.kind), x = t.time, p = c.pitch;
                let f = 660, gate = 1;
                if (k === 0) f = (Math.floor(x * 2) & 1) ? 587 : 784;
                else if (k === 1) { const s = (x * 0.9) % 1; f = 520 + 760 * (s < 0.6 ? s / 0.6 : 1 - (s - 0.6) / 0.4); }
                else if (k === 2) { f = 932; gate = (x * 2.5) % 1 < 0.5 ? 1 : 0; }
                else { f = 1568; gate = (x * 8) % 1 < 0.5 && (x * 1.1) % 1 < 0.7 ? 1 : 0; }
                t.of[0] = f * p; t.f[0] = f * p * 2; t.q[0] = 1.5; t.a[0] = 0.25 * c.level * gate;
                t.of[1] = f * p; t.a[1] = 0.2 * c.level * gate;
            }
        },
        /* the siren of a vehicle : mode 0 wail, 1 yelp, 2 two tones */
        siren: {
            params: { mode: 0, level: 0.6 }, tau: 0.05,
            layers: [{ src: "saw", mode: "bp" }, { src: "saw", mode: "bp" }],
            update(t, c) {
                const m = Math.round(c.mode), x = t.time;
                let f;
                if (m === 0) { const s = (x / 4.2) % 1; f = 600 + 750 * (s < 0.5 ? s * 2 : 2 - s * 2); }
                else if (m === 1) { const s = (x * 3.3) % 1; f = 650 + 700 * (s < 0.5 ? s * 2 : 2 - s * 2); }
                else f = (Math.floor(x * 1.7) & 1) ? 440 : 587;
                t.of[0] = f; t.f[0] = 1250; t.q[0] = 1.2; t.a[0] = 0.5 * c.level;
                t.of[1] = f * 1.006; t.f[1] = 2700; t.q[1] = 2; t.a[1] = 0.25 * c.level;
            }
        },
        /* the horn of a vehicle, held : two tones a third apart. pitch : 1 a car, 0.6 a truck */
        horn: {
            params: { pitch: 1, level: 0.6 }, tau: 0.01,
            layers: [{ src: "saw", mode: "bp" }, { src: "saw", mode: "bp" }, { src: "sin" }],
            update(t, c) {
                const f = 410 * clamp(c.pitch, 0.3, 3);
                t.of[0] = f; t.f[0] = f * 4; t.q[0] = 1.3; t.a[0] = 0.4 * c.level;
                t.of[1] = f * 1.26; t.f[1] = f * 4.6; t.q[1] = 1.3; t.a[1] = 0.34 * c.level;
                t.of[2] = f; t.a[2] = 0.12 * c.level;
            }
        },
        /* an electric motor : rpm, load */
        emotor: {
            params: { rpm: 0, load: 0 }, tau: 0.08,
            layers: [{ src: "sin" }, { src: "sin" }, { src: "saw", mode: "bp" }, { src: "pink", mode: "bp" }],
            update(t, c) {
                const r = clamp(c.rpm / 12000, 0, 1.2), l = clamp(c.load, 0, 1), f = 40 + c.rpm * 0.11;
                t.of[0] = f; t.a[0] = 0.12 * r * (0.4 + l);
                t.of[1] = f * 4.02; t.a[1] = 0.07 * r * (0.3 + l);
                t.of[2] = f * 8; t.f[2] = f * 16; t.q[2] = 4; t.a[2] = 0.05 * r * l;
                t.f[3] = 900 + 2500 * r; t.q[3] = 0.8; t.a[3] = 0.2 * r * r;
            }
        },
        /* a turning radar : period in seconds, a ping each turn and a faint noise that goes around */
        radar: {
            params: { period: 4, level: 0.5 }, tau: 0.1,
            state: () => ({ ph: 0 }),
            layers: [{ src: "white", mode: "bp" }],
            update(t, c, dt) {
                const st = t.state;
                st.ph += dt / Math.max(0.2, c.period);
                if (st.ph >= 1) {
                    st.ph -= 1;
                    HITS.ping({ intensity: 0.35 * c.level, note: 91, bus: t.bus });
                }
                t.lpan[0] = Math.sin(TAU * st.ph);
                t.f[0] = 2400; t.q[0] = 5; t.a[0] = 0.03 * c.level * (0.6 + 0.4 * Math.cos(TAU * st.ph));
            }
        },
        /* the noise of a radio, of a data link : level, tone (Hz) */
        static: {
            params: { level: 0.3, tone: 2500 }, tau: 0.1,
            layers: [{ src: "white", mode: "bp", wide: true, am: [30, 0.7, 2] }, { src: "dust", mode: "hp", wide: true }],
            update(t, c) {
                t.f[0] = c.tone; t.q[0] = 1.2; t.a[0] = 0.25 * c.level;
                t.of[1] = 60; t.f[1] = 3000; t.q[1] = 0.7; t.a[1] = 0.2 * c.level;
            }
        }
    };

    // every table now : computing one takes up to 20 ms, which is a hole in the sound if it waits for the
    // loop that needs it
    for (const k in MOTORS) motorTable(k);
    for (const k of ["metal", "glass", "water", "paper", "voice", "strings"]) grainTable(k);

    function makeLoop(name, p) {
        const seed = newSeed();
        let s = null;
        if (name === "engine") {
            s = new Motor(p.type || "i4", seed);
        } else if (name === "grains") {
            s = new Cloud(p.table || "strings", seed);
        } else if (TEX[name]) {
            s = new Tex(TEX[name], seed);
            s.wantsDoppler = name === "siren" || name === "emotor" || name === "horn";
        }
        return s;
    }

    /*
        Starts the loop of this id, or changes the one that plays. p : the parameters of the loop, and gain,
        pan, rev, bus, x, y, z, fade (seconds).
    */
    function loop(id, name, p) {
        p = p || {};
        let s = loopsById[id];
        if (s && !s.dying) return loopSet(id, p);
        s = makeLoop(name, p);
        if (!s) return null;
        s.id = id;
        s.user = 1;
        s.bus = p.bus !== undefined ? enumValue("bus", p.bus) | 0 : 0;
        s.fade = 0; s.fadeTo = 1; s.fadeTime = num(p.fade, 0.15);
        s.dying = false;
        loopsById[id] = s;
        loopList.push(s);
        loopSet(id, p);
        return s;
    }

    function loopSet(id, p) {
        const s = loopsById[id];
        if (!s || !p) return null;
        s.set(p);
        if (typeof p.gain === "number") s.gain = p.gain;
        if (typeof p.pan === "number") s.pan = clamp(p.pan, -1, 1);
        if (typeof p.rev === "number") s.rev = p.rev;
        if (typeof p.del === "number") s.del = p.del;
        place(s, p);
        return s;
    }

    function loopStop(id, fade) {
        const s = loopsById[id];
        if (!s) return;
        s.dying = true;
        s.fadeTo = 0;
        s.fadeTime = num(fade, 0.3);
        delete loopsById[id];
    }

    /* }}} */

    /* {{{ Groups : what fades together (an ambience, a score) */

    const groups = [];

    function Group(fadeIn) {
        const g = { g: fadeIn > 0 ? 0 : 1, to: 1, time: fadeIn || 0.01, done: null };
        groups.push(g);
        return g;
    }

    function tickGroups(dt) {
        for (let i = groups.length - 1; i >= 0; i--) {
            const g = groups[i];
            if (g.g !== g.to) {
                const step = dt / Math.max(0.005, g.time);
                g.g = g.to > g.g ? Math.min(g.to, g.g + step) : Math.max(g.to, g.g - step);
            } else if (g.to === 0) {
                if (g.done) g.done();
                groups[i] = groups[groups.length - 1];
                groups.pop();
            }
        }
    }

    function releaseGroup(grp) {
        for (let i = 0; i < MAX_VOICES; i++) if (voices[i].alive && voices[i].grp === grp) voices[i].release();
    }

    /* }}} */

    /* {{{ Ambiences : loops and random events that make a place */

    function afire(a, patch, note, vel, dur, ov, p) {
        const v = fire(patch, note, vel * a.level, dur, ov, p);
        if (v) { v.bus = 3; v.grp = a.grp; }
        return v;
    }

    const AMBS = {
        "city-night"(A) {
            A.loop("traffic", { level: 0.55 });
            A.loop("wind", { speed: 0.12 });
            A.loop("hum", { freq: 60, level: 0.06, buzz: 0.5, pan: -0.5 });
            A.every(3, 9, (a) => afire(a, "pass", 60, rng.range(0.25, 0.6), 0, { cut: rng.range(300, 600), l2r: rng.range(0.5, 1.1), a: rng.range(0.35, 0.7) }, null));
            A.every(14, 40, (a) => afire(a, "wail", rng.pick([62, 64, 65]), 0.3, rng.range(4, 8), null, { pan: rng.bi() * 0.8, gain: 0.6 }));
            A.every(7, 22, (a) => {
                const n = rng.pick([55, 57, 60]), pan = rng.bi() * 0.9, d = rng.range(0.15, 0.6);
                afire(a, "horn", n, 0.35, d, { cut: 900, rev: 0.7 }, { pan: pan, gain: 0.5 });
                afire(a, "horn", n + 4, 0.3, d, { cut: 900, rev: 0.7 }, { pan: pan, gain: 0.5 });
            });
        },
        "city-day"(A) {
            A.loop("traffic", { level: 0.8 });
            A.loop("wind", { speed: 0.08 });
            A.every(1.5, 5, (a) => afire(a, "pass", 60, rng.range(0.3, 0.7), 0, { cut: rng.range(350, 700), l2r: rng.range(0.6, 1.3) }, null));
            A.every(5, 14, (a) => {
                const n = rng.pick([55, 57, 60, 62]), pan = rng.bi() * 0.9, d = rng.range(0.12, 0.5);
                afire(a, "horn", n, 0.4, d, { cut: 1100, rev: 0.6 }, { pan: pan, gain: 0.55 });
                afire(a, "horn", n + 4, 0.35, d, { cut: 1100, rev: 0.6 }, { pan: pan, gain: 0.55 });
            });
        },
        "control-room"(A) {
            A.loop("room", { level: 0.55 });
            A.loop("hum", { freq: 60, level: 0.05, buzz: 0.2 });
            // consoles : a few quiet notes, a relay
            A.every(2, 7, (a) => {
                const n = rng.int(3) + 1, pan = rng.bi() * 0.8, base = rng.pick([84, 86, 89, 91, 93]);
                for (let i = 0; i < n; i++) after(i * 0.09, (x) => afire(a, "blip", base + x * rng.pick([0, 2, 5]), 0.16, 0, { d: 0.05, rev: 0.3 }, { pan: pan }), i);
            });
            A.every(5, 16, (a) => afire(a, "click", 60, 0.25, 0, { cut: 1500, rev: 0.25 }, { pan: rng.bi() }));
            A.every(9, 30, (a) => afire(a, "static", 60, 0.18, rng.range(0.15, 0.6), { rev: 0.2 }, { pan: rng.bi() * 0.7 }));
        },
        "data-center"(A) {
            A.loop("room", { level: 0.9 });
            A.loop("hum", { freq: 60, level: 0.09, buzz: 0.6 });
            A.loop("static", { level: 0.05, tone: 5200 });
            A.every(0.4, 2.5, (a) => afire(a, "chirp", 96 + rng.int(18), 0.07, 0, { d: 0.02, rev: 0.3 }, { pan: rng.bi() }));
        },
        lab(A) {
            A.loop("room", { level: 0.4 });
            A.loop("hum", { freq: 50, level: 0.04, buzz: 0.1 });
            A.every(6, 18, (a) => afire(a, "tick", 100, 0.12, 0, { rev: 0.4 }, { pan: rng.bi() }));
        },
        space(A) {
            A.loop("room", { level: 0.3 });
            A.loop("grains", { table: "voice", density: 5, size: 0.9, pitch: 0.25, jitter: 0.1, level: 0.16, rev: 0.7 });
            A.every(8, 25, (a) => afire(a, "static", 60, 0.12, rng.range(0.2, 0.9), { cut: rng.range(1500, 5000), rev: 0.4 }, { pan: rng.bi() }));
            A.every(12, 35, (a) => afire(a, "tone", rng.pick([93, 96, 98]), 0.12, 0, { a: 0.003, d: 0.7, s: 0, rev: 0.7, del: 0.4 }, { pan: rng.bi() * 0.6 }));
        },
        wind(A) { A.loop("wind", { speed: 0.5 }); },
        rain(A) {
            A.loop("rain", { level: 0.65 });
            A.loop("wind", { speed: 0.2 });
            A.every(18, 50, (a) => { HITS.thunder({ intensity: rng.range(0.3, 0.8) * a.level, pan: rng.bi() * 0.6, bus: 3 }); });
        },
        ocean(A) {
            A.loop("ocean", { level: 0.7 });
            A.loop("wind", { speed: 0.25 });
        },
        forest(A) {
            A.loop("wind", { speed: 0.22 });
            // birds : short FM phrases
            A.every(1.5, 6, (a) => {
                const n = 2 + rng.int(5), base = 96 + rng.int(14), pan = rng.bi() * 0.9, gap = rng.range(0.07, 0.16), step = rng.pick([-2, 0, 2, 3]);
                for (let i = 0; i < n; i++) {
                    after(i * gap, (x) => afire(a, "chirp", base + x * step, 0.2, 0, { ratio1: 1.5, index1: 2, pEnv: rng.pick([-8, 6, 10]), pDec: 0.04, d: 0.07, rev: 0.45 }, { pan: pan }), i);
                }
            });
            A.every(0.2, 0.5, (a) => afire(a, "tone", 109, 0.03, 0, { a: 0.002, d: 0.03, s: 0 }, { pan: 0.6 }));
        },
        fire(A) { A.loop("fire", { level: 0.6 }); A.loop("wind", { speed: 0.08 }); },
        room(A) { A.loop("room", { level: 0.4 }); }
    };

    let ambSeq = 1;

    function ambTick(a, dt) {
        for (let i = 0; i < a.emit.length; i++) {
            const e = a.emit[i];
            e.t -= dt;
            if (e.t <= 0) {
                e.t = rng.range(e.min, e.max);
                if (!a.dying) e.fn(a);
            }
        }
    }

    /* Replaces the ambience (null : none), with a cross fade. p : level, fade (seconds) */
    function ambience(name, p) {
        p = p || {};
        const fade = num(p.fade, 2);
        if (name && ambs.length && ambs[ambs.length - 1].name === name && !ambs[ambs.length - 1].dying) {
            const a = ambs[ambs.length - 1];
            if (typeof p.level === "number") { a.level = p.level; a.grp.to = p.level; a.grp.time = fade; }
            return;
        }
        for (const a of ambs) {
            if (a.dying) continue;
            a.dying = true;
            a.grp.to = 0; a.grp.time = fade;
            a.grp.done = () => {
                for (const id of a.ids) loopStop(id, 0.01);
                ambs = ambs.filter((x) => x !== a);
            };
        }
        if (!name || !AMBS[name]) return;
        const a = { name: name, level: num(p.level, 1), grp: Group(fade), emit: [], ids: [], dying: false };
        a.grp.to = a.level;
        const A = {
            loop(lname, lp) {
                const id = "amb" + (ambSeq++);
                lp.bus = 3; lp.fade = 0.01;
                const s = loop(id, lname, lp);
                if (s) { s.grp = a.grp; a.ids.push(id); }
            },
            every(min, max, fn) { a.emit.push({ t: rng.range(min * 0.3, max), min: min, max: max, fn: fn }); }
        };
        AMBS[name](A);
        ambs.push(a);
    }

    /* }}} */

    /* {{{ Scores : generated music, with a level (0 to 1) that brings the layers in */

    const SCALES = {
        major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
        phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], pmajor: [0, 2, 4, 7, 9], pminor: [0, 3, 5, 7, 10]
    };
    const deg = (root, scale, d) => {
        const n = scale.length, o = Math.floor(d / n);
        return root + scale[d - o * n] + 12 * o;
    };

    const seq = { def: null, name: null, level: 0, levelTo: 0, step: 0, next: 0, grp: null, rng: Rng(99), data: null, id: 0 };

    // a note of the score : the length is in steps (sixteenths)
    function sp(patch, note, vel, steps, ov, pan) {
        const v = fire(patch, note, vel, steps * 15 / seq.def.bpm, ov, null);
        if (v) {
            v.bus = 2; v.grp = seq.grp;
            if (pan !== undefined) v.pan = pan;
        }
        return v;
    }

    const SCORES = {
        // a low pulse, a cluster that doesn't resolve, a heartbeat, then everything tightens
        tension: {
            bpm: 100,
            step(S, i, lvl) {
                const b = i & 15, bar = i >> 4, r = S.rng;
                if ((i & 31) === 0) {
                    sp("sub", 26, 0.45 + 0.3 * lvl, 32);
                    const c = 500 + 1500 * lvl;
                    sp("pad", 50, 0.35 + 0.3 * lvl, 33, { cut: c }, -0.3);
                    sp("pad", 51, 0.3 + 0.3 * lvl, 33, { cut: c }, 0.3);
                    sp("pad", 57, 0.3 + 0.3 * lvl, 33, { cut: c });
                    if (lvl > 0.5) sp("choir", 62 + (bar & 2 ? 1 : 0), 0.3 * lvl, 30);
                }
                if (lvl > 0.15) {
                    const fast = lvl > 0.6;
                    if (fast || (b & 1) === 0) {
                        const oct = fast && (b & 3) === 3 ? 12 : 0;
                        sp("bass", 38 + oct, (0.4 + 0.4 * lvl) * ((b & 7) === 0 ? 1 : 0.75), 1.2, { cut: 160 + 900 * lvl * lvl });
                    }
                }
                if (lvl > 0.3 && (b === 0 || b === 3 || (lvl > 0.75 && (b === 8 || b === 11)))) sp("kick", 33, b === 0 || b === 8 ? 0.85 : 0.55, 2, { cut: 800 });
                if (lvl > 0.45) sp("hat", 60, [0.5, 0.2, 0.35, 0.2][b & 3] * (0.5 + 0.5 * lvl) * (0.8 + 0.2 * r()), 1, null, 0.25);
                if (lvl > 0.6 && (bar & 3) === 0 && b === 0) {
                    sp("strings", 62, 0.4, 60, { a: 3 }); sp("strings", 68, 0.35, 60, { a: 3 }); sp("strings", 75, 0.3, 60, { a: 3 });
                }
                if (lvl > 0.85) {
                    if (b === 12) sp("clap", 60, 0.6, 2);
                    if ((bar & 3) === 3 && b === 0) sp("riser", 50, 0.5, 16, { a: 2.3, fa: 2.3 });
                }
                if ((b & 3) === 0 && r() < 0.05 + 0.08 * lvl) sp("bell", r.pick([74, 75, 81, 86, 87]), 0.3, 4, { del: 0.5 }, r.bi() * 0.6);
            }
        },
        // slow chords and bells that never repeat
        calm: {
            bpm: 66,
            step(S, i, lvl) {
                const b = i & 15, bar = i >> 4, r = S.rng, sc = SCALES.lydian;
                const d = [0, 5, 3, 4][(bar >> 1) & 3];
                if ((i & 31) === 0) {
                    sp("sub", deg(36, sc, d), 0.3, 32);
                    for (const k of [0, 2, 4, 6]) sp("pad", deg(48, sc, d + k) + (k === 6 ? 0 : 0), 0.42, 34, { cut: 700 + 900 * lvl }, (k - 3) * 0.2);
                    if (lvl > 0.6) sp("choir", deg(60, sc, d + 4), 0.3, 30);
                }
                if ((b & 1) === 0 && r() < 0.2 + 0.2 * lvl) sp("bell", deg(72, SCALES.pmajor, r.int(8)) + (d === 5 ? -3 : 0), r.range(0.25, 0.55), 4, null, r.bi() * 0.7);
                if ((b & 3) === 2 && r() < 0.08) sp("glass", deg(84, SCALES.pmajor, r.int(6)), 0.35, 4, null, r.bi());
                if (lvl > 0.5 && (b & 3) === 0) sp("epiano", deg(60, sc, d + [0, 2, 4, 2][(b >> 2) & 3]), 0.45, 4);
            }
        },
        // night drive : four on the floor, an octave bass, an arpeggio
        drive: {
            bpm: 112,
            step(S, i, lvl) {
                const b = i & 15, bar = i >> 4, r = S.rng, sc = SCALES.minor;
                const d = [0, 5, 2, 6][bar & 3], root = deg(33, sc, d);
                if (b === 0) {
                    for (const k of [0, 2, 4]) sp("strings", deg(57, sc, d + k), 0.32 + 0.1 * lvl, 16, { cut: 1200 + 1600 * lvl }, (k - 2) * 0.25);
                }
                if (lvl > 0.05 && (b & 1) === 0) sp("bass", root + ((b & 3) === 2 ? 12 : 0), 0.55 + 0.2 * lvl, 1.6, { cut: 200 + 500 * lvl });
                if (lvl > 0.1 && (b & 3) === 0) sp("kick", 36, 0.9, 2);
                if (lvl > 0.3 && (b === 4 || b === 12)) sp("snare", 50, 0.7, 2);
                if (lvl > 0.2 && ((b & 3) === 2 || (lvl > 0.7 && (b & 1)))) sp("hat", 60, (b & 3) === 2 ? 0.55 : 0.25, 1, null, 0.3);
                if (lvl > 0.4) sp("arp", deg(69, sc, d + [0, 2, 4, 7, 4, 2, 7, 4][b & 7]), 0.4 + 0.25 * lvl, 1.5, { cut: 1200 + 2500 * lvl });
                if (lvl > 0.8 && (bar & 4) && [0, 3, 6, 8, 11, 14].indexOf(b) >= 0) {
                    sp("lead", deg(81, SCALES.pminor, [0, 2, 3, 2, 4, 1][(b + bar * 5) % 6]), 0.5, b === 8 ? 5 : 2.5);
                }
            }
        },
        // open chords that keep rising
        wonder: {
            bpm: 84,
            step(S, i, lvl) {
                const b = i & 15, bar = i >> 4, r = S.rng, sc = SCALES.major;
                const d = [0, 5, 3, 4][bar & 3];
                if (b === 0) {
                    sp("sub", deg(38, sc, d), 0.3, 16);
                    for (const k of [0, 4, 6, 8]) sp("strings", deg(50, sc, d + k), 0.3 + 0.12 * lvl, 17, { cut: 1500 + 2000 * lvl }, (k - 4) * 0.12);
                    if (lvl > 0.6) sp("choir", deg(74, sc, d + 2), 0.3, 16);
                }
                if ((b & 1) === 0) sp("epiano", deg(62, sc, d + [0, 2, 4, 6, 8, 6, 4, 2][(b >> 1) & 7]), 0.35 + 0.2 * lvl, 3, null, ((b >> 1) & 1) ? 0.3 : -0.3);
                if (lvl > 0.3 && (b & 3) === 2 && r() < 0.5) sp("bell", deg(86, SCALES.pmajor, r.int(7)), 0.35, 4, null, r.bi() * 0.6);
                if (lvl > 0.7 && (b === 0 || b === 10)) sp("kick", 36, 0.6, 2, { cut: 600 });
                if (lvl > 0.85 && (bar & 3) === 3 && b === 8) sp("riser", 62, 0.35, 8, { a: 1.2, fa: 1.2 });
            }
        },
        action: {
            bpm: 138,
            step(S, i, lvl) {
                const b = i & 15, bar = i >> 4, r = S.rng, sc = SCALES.minor;
                const d = [0, 0, 5, 6][bar & 3], root = deg(28, sc, d);
                if ((b & 3) === 0) sp("kick", 36, 0.95, 2);
                if (lvl > 0.2 && (b === 4 || b === 12)) { sp("snare", 50, 0.8, 2); if (lvl > 0.6) sp("clap", 60, 0.4, 2); }
                if (lvl > 0.1) sp("hat", 60, (b & 1) ? 0.25 : 0.5, 1, { d: (b & 3) === 2 ? 0.12 : 0.03 }, 0.3);
                if ((b & 3) !== 0) sp("bass", root + 12, 0.6 + 0.2 * lvl, 0.9, { cut: 300 + 1400 * lvl, res: 2.2 });
                if (lvl > 0.4 && [0, 3, 6, 10, 13].indexOf(b) >= 0) {
                    for (const k of [0, 2, 4]) sp("stab", deg(64, sc, d + k), 0.5, 1.5, { cut: 900 + 2500 * lvl }, (k - 2) * 0.3);
                }
                if (lvl > 0.5 && (bar & 3) === 3 && b >= 12) sp("tom", 50 - (b - 12) * 3, 0.7, 2, null, (b - 13.5) * 0.3);
                if (lvl > 0.75 && (bar & 7) === 7 && b === 0) sp("riser", 52, 0.5, 16, { a: 1.7, fa: 1.7 });
                if (lvl > 0.7 && (b & 1) === 0 && r() < 0.5) sp("arp", deg(76, SCALES.pminor, r.int(6)), 0.4, 1.5);
            }
        },
        // no pulse : a drone and distant voices
        space: {
            bpm: 50,
            step(S, i, lvl) {
                const b = i & 15, bar = i >> 4, r = S.rng;
                if ((i & 63) === 0) {
                    sp("sub", 24 + [0, 0, 3, -2][(bar >> 2) & 3], 0.4, 64);
                    const root = 48 + [0, 0, 3, -2][(bar >> 2) & 3];
                    sp("choir", root, 0.4, 66, { a: 3, r: 4 }, -0.4);
                    sp("choir", root + 7, 0.35, 66, { a: 4, r: 4 }, 0.4);
                    if (lvl > 0.4) sp("pad", root + 14, 0.35, 66, { a: 5, cut: 1200 });
                }
                if ((b & 3) === 0 && r() < 0.12 + 0.2 * lvl) sp("glass", deg(72, SCALES.pminor, r.int(9)), r.range(0.2, 0.45), 6, null, r.bi());
                if (b === 8 && r() < 0.15 * lvl) sp("bell", deg(60, SCALES.pminor, r.int(5)), 0.3, 8, { del: 0.5 }, r.bi() * 0.5);
            }
        }
    };

    function seqStep(id) {
        if (id !== seq.id || !seq.def) return;
        seq.level += (seq.levelTo - seq.level) * 0.3;
        seq.def.step(seq, seq.step, seq.level);
        seq.step++;
        seq.next += 15 / seq.def.bpm * SR;
        at(seq.next, seqStep, id);
    }

    /* Starts a score (null : stops it), or changes the level of the one that plays */
    function score(name, level, p) {
        const lvl = clamp(num(level, 0.5), 0, 1);
        if (name && name === seq.name) { seq.levelTo = lvl; return; }
        if (seq.grp) {
            const old = seq.grp;
            old.to = 0; old.time = num(p && p.fade, 1.5);
            releaseGroup(old);
        }
        seq.id++;
        seq.def = name ? SCORES[name] : null;
        seq.name = seq.def ? name : null;
        seq.grp = null;
        if (!seq.def) return;
        seq.grp = Group(0);
        seq.level = seq.levelTo = lvl;
        seq.step = 0;
        seq.rng.seed(num(p && p.seed, 4242));
        seq.next = now;
        delay.time = 45 / seq.def.bpm;
        at(now, seqStep, seq.id);
    }

    /* }}} */

    /* {{{ Meter */

    const fftRe = new Float32Array(RING_N), fftIm = new Float32Array(RING_N), bands = new Float32Array(16);

    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const half = len >> 1, stepT = SIN_N / len;
            for (let i = 0; i < n; i += len) {
                for (let k = 0; k < half; k++) {
                    const wr = SIN[(k * stepT + SIN_N / 4) & SIN_M], wi = -SIN[(k * stepT) & SIN_M];
                    const xr = re[i + k + half] * wr - im[i + k + half] * wi, xi = re[i + k + half] * wi + im[i + k + half] * wr;
                    re[i + k + half] = re[i + k] - xr; im[i + k + half] = im[i + k] - xi;
                    re[i + k] += xr; im[i + k] += xi;
                }
            }
        }
    }

    /*
        What happened since the last call : peak and RMS of the output, 16 bands from 40 Hz to 16 kHz (0 to 1),
        the number of sounds, the gain reductions (dB) and the time taken by the blocks (ms, when E.clock is set).
    */
    function meter() {
        for (let i = 0; i < RING_N; i++) {
            const w = 0.5 - 0.5 * Math.cos(TAU * i / RING_N);
            fftRe[i] = ring[(ringW + i) & (RING_N - 1)] * w;
            fftIm[i] = 0;
        }
        fft(fftRe, fftIm);
        const out = [];
        for (let b = 0; b < 16; b++) {
            const f0 = 40 * Math.pow(400, b / 16), f1 = 40 * Math.pow(400, (b + 1) / 16);
            const k0 = Math.max(1, Math.floor(f0 / SR * RING_N)), k1 = Math.max(k0 + 1, Math.floor(f1 / SR * RING_N));
            let e = 0;
            for (let k = k0; k < k1 && k < RING_N / 2; k++) e += fftRe[k] * fftRe[k] + fftIm[k] * fftIm[k];
            const dbv = 10 * Math.log10(e / (RING_N * RING_N / 16) + 1e-12);
            bands[b] += (clamp((dbv + 60) / 60, 0, 1) - bands[b]) * 0.6;
            out.push(bands[b]);
        }
        const m = {
            time: now * ISR, peak: stat.peak, rms: stat.count ? Math.sqrt(stat.sum / stat.count) : 0, bands: out,
            voices: stat.voices, loops: stat.loops, panics: stat.panics,
            reduction: master.reduction, limiting: master.limiting,
            blockMs: stat.blocks ? stat.tSum / stat.blocks : 0, blockMaxMs: stat.tMax,
            blockFrames: stat.blocks ? stat.frames / stat.blocks : 0,
            timeline: tl.pos, score: seq.name, level: seq.level
        };
        stat.peak = 0; stat.sum = 0; stat.count = 0; stat.tSum = 0; stat.tMax = 0; stat.blocks = 0; stat.frames = 0;
        return m;
    }

    /* }}} */

    /* {{{ Commands */

    const FX = { reverb: reverb, delay: delay, chorus: chorus, master: master };

    function stopAll(fade) {
        for (const v of voices) if (v.alive) { v.e1.setRelease(Math.min(v.e1.r, fade)); v.release(); }
        for (const v of modals) if (v.alive) v.release();
        for (const id in loopsById) loopStop(id, fade);
        ambience(null, { fade: fade });
        score(null, 0, { fade: fade });
    }

    // a NaN given by the application would go through every filter after it, and end in a reset of everything :
    // a number that isn't finite is as if it was not given
    const finite = (v) => v - v === 0;
    function clean(p) {
        for (const k in p) if (typeof p[k] === "number" && !finite(p[k])) delete p[k];
    }

    function cmd(c) {
        if (c.p) clean(c.p);
        if (c.ov) clean(c.ov);
        switch (c.op) {
            case "hit": hit(c.name, c.p); break;
            case "loop": loop(c.id, c.name, c.p); break;
            case "set": loopSet(c.id, c.p); break;
            case "stop": loopStop(c.id, c.fade); break;
            case "amb": ambience(c.name, c.p); break;
            case "score": score(c.name, c.level, c.p); break;
            case "listener": setListener(c.p); break;
            case "note":
                if (typeof c.note === "number" ? finite(c.note) : (c.note && finite(c.note.f))) fire(c.patch, c.note, num(c.vel, 0.7), num(c.dur, 0), c.ov, c.p || { bus: 2 });
                break;
            case "bus": if (BUS_NAMES[c.name] !== undefined && finite(c.gain)) busGain[BUS_NAMES[c.name]] = Math.max(0, c.gain); break;
            case "master": master.gain = clamp(+c.gain || 0, 0, 1); break;
            case "duck": if (finite(c.amount)) duck = c.amount; break;
            case "fx": {
                const f = FX[c.name];
                if (f) for (const k in c.p) if (typeof f[k] === "number" && typeof c.p[k] === "number") f[k] = c.p[k];
                break;
            }
            case "patch": definePatch(c.name, c.def); break;
            case "cues":
                tl.cues = c.list.slice().sort((a, b) => a.t - b.t);
                tl.idx = 0; tl.pos = 0; tl.playing = false;
                break;
            case "sync":
                if (!finite(c.t)) break;
                if (c.playing === false) {
                    // a pause : what lasts stops with the picture, and comes back when it plays again
                    if (tl.playing) stopAll(0.25);
                    tl.playing = false;
                    break;
                }
                if (!tl.playing || Math.abs(c.t - tl.pos) > num(c.tolerance, 0.12)) {
                    if (tl.playing) stopAll(0.05);
                    timelineSeek(c.t);
                } else {
                    tl.pos += (c.t - tl.pos) * 0.02;
                }
                tl.playing = true;
                break;
            case "seed": rng.seed(c.seed); break;
            case "stopAll": stopAll(num(c.fade, 0.2)); break;
            case "panic": panic(); break;
            case "batch": for (let i = 0; i < c.list.length; i++) cmd(c.list[i]); break;
        }
    }

    /* }}} */

    const E = {
        sampleRate: SR,
        clock: null,            // a function giving milliseconds, to measure the blocks
        cmd: cmd, process: process, meter: meter,
        hit: hit, loop: loop, loopSet: loopSet, loopStop: loopStop, ambience: ambience, score: score,
        fire: fire, strike: strike, definePatch: definePatch, setListener: setListener, stopAll: stopAll,
        time: () => now * ISR,
        names: () => ({
            hits: Object.keys(HITS), loops: Object.keys(TEX).concat(["engine", "grains"]), ambiences: Object.keys(AMBS),
            scores: Object.keys(SCORES), patches: Object.keys(patches), materials: Object.keys(MATERIALS)
        }),
        fx: FX, listener: LIS, latency: master.latency
    };

    return E;
}

if (typeof module !== "undefined") module.exports = SoundCore;
