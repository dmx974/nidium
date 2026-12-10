/*
 * Studio: the kinds of nodes. Each one is made of nodes of the audio graph of nidium:
 *   - the native ones (eq, filter, ladder, compressor, chorus, flanger, phaser, ensemble, fdn-reverb, convolver,
 *     delay, gain, source), set with node.set(name, value);
 *   - JS ones for what nidium has no node for (the instruments, drive, crusher, pitch, loop): a custom node whose
 *     functions run on the audio thread. They are built from source text (KIT_INIT + the init of the kind), the
 *     only way to share code there, and allocate nothing once started.
 * Every studio node ends in an analyser (native): its meters, its scope and its CPU are read from the main thread.
 */
"use strict";

const StudioDSP = globalThis.StudioDSP = {};

/* {{{ The JS nodes: what they share */

/* Runs first in the init of every JS node, on the audio thread */
const KIT_INIT = function() {
    if (!this.p) this.p = {};
    this.t = 0;
    this.ready = true;
};

/* The setter of every JS node: the parameters go in this.p, the events to this.onSet() */
const KIT_SETTER = function(key, value) {
    if (!this.p) this.p = {};
    this.p[key] = value;
    if (this.ready && this.onSet) this.onSet(key, value);
};

/* The processor of every JS node: a bypassed effect leaves its input as it is, a bypassed source is silent */
const KIT_PROCESS = function(frames) {
    const L = frames.data[0], R = frames.data[1], n = frames.size;
    if (!this.fx) return;
    if (this.p.bypass) {
        if (this.isSource) {
            for (let i = 0; i < n; i++) { L[i] = 0; R[i] = 0; }
        }
    } else {
        this.fx(L, R, n);
    }
    this.t += n;
};

/* The init of a node of kind |init| (a function), as one function given to assignInit() */
function composeInit(init) {
    /* eslint-disable-next-line no-eval */
    return (0, eval)("(function() { (" + KIT_INIT.toString() + ").call(this); (" + init.toString() + ").call(this); })");
}

/* }}} */
/* {{{ JS instruments (audio thread) */

const SYNTH = function() {
    this.isSource = true;
    const p = this.p;
    const N = 8;
    const V = [];
    for (let i = 0; i < N; i++) {
        V.push({ note: -1, gate: 0, env: 0, stage: 0, vel: 0, ph1: Math.random(), ph2: Math.random(), ph3: 0,
                 s1: 0, s2: 0, age: 0, pan: (i % 2 ? 0.35 : -0.35) * (0.4 + (i >> 1) * 0.2), fromPat: 0 });
    }
    const PATTERNS = [null,
        [0, 7, 12, 15, 19, 15, 12, 7, 0, 7, 12, 15, 19, 22, 19, 15],
        [0, 12, 3, 15, 7, 19, 10, 22, 0, 12, 3, 15, 7, 19, 5, 17],
        [0, -1, 12, -1, 7, 10, -1, 12, 0, -1, 15, -1, 7, -1, 19, 17],
        [0, 3, 7, 3, 12, 7, 3, 7, 0, 3, 7, 3, 14, 7, 3, 7]];
    let stepPos = 0, step = 0;
    const blep = (t, dt) => {
        if (t < dt) { t /= dt; return t + t - t * t - 1; }
        if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
        return 0;
    };
    const noteOn = (note, vel, fromPat) => {
        let best = 0, bestScore = -1;
        for (let i = 0; i < N; i++) {
            const v = V[i];
            const score = v.note < 0 ? 1e15 : (v.gate ? v.age : v.age + 1e12);
            if (score > bestScore) { bestScore = score; best = i; }
        }
        const v = V[best];
        v.note = note; v.gate = 1; v.stage = 0; v.vel = vel; v.age = 0; v.fromPat = fromPat;
    };
    const noteOff = (note, fromPat) => {
        for (let i = 0; i < N; i++) {
            const v = V[i];
            if (v.gate && v.note == note && v.fromPat == fromPat) { v.gate = 0; v.stage = 3; }
        }
    };
    this.onSet = (k, v) => {
        if (k == "note") { if (v[1] > 0) noteOn(v[0], v[1], 0); else noteOff(v[0], 0); }
        else if (k == "sync") { stepPos = 0; step = 0; }
        else if (k == "panic") { for (let i = 0; i < N; i++) { V[i].gate = 0; V[i].stage = 3; } }
    };
    const render = (L, R, from, to) => {
        const sr = p.sr || 48000;
        const a = 1 / Math.max(1, (p.attack || 5) * 0.001 * sr);
        const d = Math.exp(-1 / Math.max(1, (p.decay || 300) * 0.001 * sr * 0.25));
        const r = Math.exp(-1 / Math.max(1, (p.release || 300) * 0.001 * sr * 0.25));
        const sus = p.sustain === undefined ? 0.5 : p.sustain;
        const wave = p.wave | 0, det = 1 + (p.detune || 0) * 0.012;
        const k = 2 - 2 * Math.min(0.98, p.reso || 0);
        const cut = p.cutoff || 2000, envAmt = p.env === undefined ? 0.5 : p.env;
        for (let vi = 0; vi < N; vi++) {
            const v = V[vi];
            if (v.note < 0) continue;
            const f = 440 * Math.pow(2, (v.note - 69) / 12) / sr;
            const gl = Math.cos((v.pan + 1) * Math.PI / 4), gr = Math.sin((v.pan + 1) * Math.PI / 4);
            for (let i = from; i < to; i++) {
                if (v.stage == 0) { v.env += a; if (v.env >= 1) { v.env = 1; v.stage = 1; } }
                else if (v.stage == 1) { v.env = sus + (v.env - sus) * d; }
                else if (v.stage == 3) { v.env *= r; if (v.env < 2e-5) { v.env = 0; v.note = -1; break; } }
                const f1 = f * det, f2 = f / det;
                v.ph1 += f1; if (v.ph1 >= 1) v.ph1 -= 1;
                v.ph2 += f2; if (v.ph2 >= 1) v.ph2 -= 1;
                v.ph3 += f * 0.5; if (v.ph3 >= 1) v.ph3 -= 1;
                let s;
                if (wave == 0) {
                    s = (2 * v.ph1 - 1 - blep(v.ph1, f1)) * 0.5 + (2 * v.ph2 - 1 - blep(v.ph2, f2)) * 0.5;
                } else if (wave == 1) {
                    const q1 = (v.ph1 < 0.5 ? 1 : -1) + blep(v.ph1, f1) - blep((v.ph1 + 0.5) % 1, f1);
                    const q2 = (v.ph2 < 0.5 ? 1 : -1) + blep(v.ph2, f2) - blep((v.ph2 + 0.5) % 1, f2);
                    s = (q1 + q2) * 0.4;
                } else {
                    s = (1 - 4 * Math.abs(v.ph1 - 0.5)) * 0.7 + (1 - 4 * Math.abs(v.ph2 - 0.5)) * 0.5;
                }
                s += Math.sin(v.ph3 * 2 * Math.PI) * (p.sub || 0);
                /* A state variable filter (trapezoidal), opened by the envelope */
                const fc = Math.min(0.49 * sr, cut * (1 + envAmt * 6 * v.env * v.env));
                const g = Math.tan(Math.PI * fc / sr);
                const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
                const v3 = s - v.s2;
                const v1 = a1 * v.s1 + a2 * v3;
                const v2 = v.s2 + a2 * v.s1 + a3 * v3;
                v.s1 = 2 * v1 - v.s1;
                v.s2 = 2 * v2 - v.s2;
                const o = v2 * v.env * v.vel;
                L[i] += o * gl;
                R[i] += o * gr;
            }
            v.age += to - from;
        }
    };
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        for (let i = 0; i < n; i++) { L[i] = 0; R[i] = 0; }
        const pat = PATTERNS[p.pattern | 0];
        let i0 = 0;
        if (pat && p.run) {
            const stepLen = sr * 60 / (p.bpm || 120) / 4;
            while (i0 < n) {
                const left = Math.ceil(stepLen - stepPos);
                const until = Math.min(n, i0 + Math.max(0, left));
                render(L, R, i0, until);
                stepPos += until - i0;
                i0 = until;
                if (stepPos >= stepLen) {
                    stepPos -= stepLen;
                    const prev = pat[(step + pat.length - 1) % pat.length];
                    if (prev >= 0) noteOff((p.root || 48) + prev, 1);
                    const s = pat[step % pat.length];
                    if (s >= 0) noteOn((p.root || 48) + s, step % 4 == 0 ? 1 : 0.75, 1);
                    step++;
                }
            }
        } else {
            render(L, R, 0, n);
        }
        const gain = Math.pow(10, (p.level === undefined ? -6 : p.level) / 20) * 0.3;
        for (let i = 0; i < n; i++) { L[i] *= gain; R[i] *= gain; }
    };
};

const DRUMS = function() {
    this.isSource = true;
    const p = this.p;
    const PATS = [
        { k: "x...x...x...x...", s: "....x.......x...", h: "x.x.x.x.x.x.x.x.", o: "......x.......x.", c: "" },
        { k: "x.....x...x.....", s: "....x.......x..x", h: "xxxxxxxxxxxxxxxx", o: "", c: "....x.......x..." },
        { k: "x..x..x...x..x..", s: "....x.......x...", h: "..x...x...x...x.", o: "", c: "" },
        { k: "x...............", s: "........x.......", h: "....x.......x...", o: "", c: "" }
    ];
    const grid = PATS.map((P) => ["k", "s", "h", "o", "c"].map((v) => {
        const a = new Uint8Array(16);
        for (let i = 0; i < 16; i++) a[i] = (P[v][i] || ".") == "x" ? 1 : 0;
        return a;
    }));
    /* The voices: a phase and an envelope each */
    const kick = { on: 0, t: 0, ph: 0 }, snare = { on: 0, t: 0, ph: 0, bp: 0, lp: 0 };
    const hat = { on: 0, t: 0, len: 0.05, h1: 0, h2: 0, x1: 0, x2: 0 }, clap = { on: 0, t: 0, b1: 0, b2: 0 };
    let seed = 22222;
    const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
    let countdown = 0, step = 0;
    this.onSet = (k) => { if (k == "sync") { countdown = 0; step = 0; } };
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        const stepLen = sr * 60 / (p.bpm || 120) / 4;
        const swing = (p.swing || 0) * stepLen * 0.5;
        const tune = Math.pow(2, (p.tune || 0) / 12), dec = p.decay || 1;
        const g = grid[(p.pattern | 0) % grid.length];
        const gain = Math.pow(10, (p.level === undefined ? -6 : p.level) / 20);
        const hpA = Math.exp(-2 * Math.PI * 7000 / sr);
        for (let i = 0; i < n; i++) {
            if (p.run) {
                if (countdown <= 0) {
                    if (g[0][step]) { kick.on = 1; kick.t = 0; kick.ph = 0; }
                    if (g[1][step]) { snare.on = 1; snare.t = 0; }
                    if (g[2][step]) { hat.on = 1; hat.t = 0; hat.len = 0.045; }
                    if (g[3][step]) { hat.on = 1; hat.t = 0; hat.len = 0.3; }
                    if (g[4][step]) { clap.on = 1; clap.t = 0; }
                    countdown += step % 2 ? stepLen - swing : stepLen + swing;
                    step = (step + 1) & 15;
                }
                countdown -= 1;
            }
            let l = 0, r = 0;
            if (kick.on) {
                const t = kick.t / sr;
                const f = (45 + 110 * Math.exp(-t * 28)) * tune;
                kick.ph += f / sr;
                const e = Math.exp(-t * 7 / dec);
                const v = Math.sin(2 * Math.PI * kick.ph) * e + (t < 0.002 ? noise() * 0.3 : 0);
                l += v; r += v;
                if (++kick.t > sr * 1.5 * dec) kick.on = 0;
            }
            if (snare.on) {
                const t = snare.t / sr;
                snare.ph += 190 * tune / sr;
                const nz = noise();
                snare.bp += (nz - snare.bp) * 0.45;
                const v = Math.sin(2 * Math.PI * snare.ph) * Math.exp(-t * 30 / dec) * 0.5 + (nz - snare.bp * 0.6) * Math.exp(-t * 18 / dec) * 0.55;
                l += v * 0.9; r += v;
                if (++snare.t > sr * 0.6 * dec) snare.on = 0;
            }
            if (hat.on) {
                const t = hat.t / sr;
                const nz = noise();
                /* Two one pole high passes */
                hat.h1 = hpA * (hat.h1 + nz - hat.x1); hat.x1 = nz;
                hat.h2 = hpA * (hat.h2 + hat.h1 - hat.x2); hat.x2 = hat.h1;
                const v = hat.h2 * Math.exp(-t / (hat.len * dec)) * 0.45;
                l += v * 0.7; r += v;
                if (++hat.t > sr * hat.len * dec * 8) hat.on = 0;
            }
            if (clap.on) {
                const t = clap.t / sr;
                const nz = noise();
                clap.b1 += (nz - clap.b1) * 0.35;
                clap.b2 += (clap.b1 - clap.b2) * 0.35;
                const burst = t < 0.03 ? (Math.floor(t * 100) % 1 == 0 ? Math.exp(-((t * 1000) % 10) * 0.4) : 0) : Math.exp(-(t - 0.03) * 22);
                const v = (clap.b1 - clap.b2) * burst * 1.4;
                l += v; r += v * 0.8;
                if (++clap.t > sr * 0.4) clap.on = 0;
            }
            L[i] = l * gain * 0.7;
            R[i] = r * gain * 0.7;
        }
    };
};

const OSC = function() {
    this.isSource = true;
    const p = this.p;
    const ph = new Float64Array(3);
    let lfo = 0, seed = 9, pink0 = 0, pink1 = 0, pink2 = 0;
    const blep = (t, dt) => {
        if (t < dt) { t /= dt; return t + t - t * t - 1; }
        if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
        return 0;
    };
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        const wave = p.wave | 0, f0 = p.freq || 110, spread = p.detune || 0;
        const amp = Math.pow(10, (p.level === undefined ? -12 : p.level) / 20);
        const voices = spread > 0 ? 3 : 1;
        const lr = (p.rate || 0.2) / sr, depth = p.trem || 0;
        for (let i = 0; i < n; i++) {
            lfo += lr; if (lfo >= 1) lfo -= 1;
            const trem = 1 - depth * (0.5 + 0.5 * Math.sin(2 * Math.PI * lfo));
            let l = 0, r = 0;
            if (wave == 3) {
                seed = (seed * 1664525 + 1013904223) >>> 0;
                const w = seed / 2147483648 - 1;
                pink0 = 0.99765 * pink0 + w * 0.099046;
                pink1 = 0.963 * pink1 + w * 0.2965164;
                pink2 = 0.57 * pink2 + w * 1.0526913;
                const v = (pink0 + pink1 + pink2 + w * 0.1848) * 0.25;
                l = v; r = v;
            } else {
                for (let k = 0; k < voices; k++) {
                    const f = f0 * (voices == 1 ? 1 : Math.pow(2, (k - 1) * spread * 0.25 / 12)) / sr;
                    ph[k] += f; if (ph[k] >= 1) ph[k] -= 1;
                    const t = ph[k];
                    let v;
                    if (wave == 0) v = Math.sin(2 * Math.PI * t);
                    else if (wave == 1) v = 2 * t - 1 - blep(t, f);
                    else v = (t < 0.5 ? 1 : -1) + blep(t, f) - blep((t + 0.5) % 1, f);
                    if (voices == 1) { l = v; r = v; }
                    else { l += v * (k == 2 ? 0.25 : 0.5); r += v * (k == 0 ? 0.25 : 0.5); }
                }
            }
            L[i] = l * amp * trem;
            R[i] = r * amp * trem;
        }
    };
};

const SAMPLER = function() {
    this.isSource = true;
    const p = this.p;
    const sr = p.sr || 48000;
    /* The samples are made here, once: a bell (FM), a choir "aah" (formants) and a plucked string */
    const len = Math.round(sr * 2.4);
    const make = (fn) => { const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = fn(i / sr, i); return a; };
    const bell = make((t) => Math.sin(2 * Math.PI * 440 * t + 3.5 * Math.exp(-t * 2.5) * Math.sin(2 * Math.PI * 440 * 3.5 * t)) * Math.exp(-t * 1.8) * Math.min(1, t * 2000) * 0.6);
    const formant = (h, f) => { let a = 0; for (const [fc, bw, g] of [[700, 110, 1], [1220, 120, 0.5], [2600, 160, 0.25]]) a += g / (1 + Math.pow((h * f - fc) / bw, 2)); return a; };
    const choirAmp = [];
    for (let h = 1; h <= 40; h++) choirAmp.push(formant(h, 220) / h * 0.9);
    const choir = make((t) => {
        let s = 0;
        const vib = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t);
        for (let h = 1; h <= 40; h++) s += choirAmp[h - 1] * Math.sin(2 * Math.PI * 220 * h * vib * t + h * 1.7);
        return s * Math.min(1, t * 6) * 0.5;
    });
    const pluck = new Float32Array(len);
    {
        const period = Math.round(sr / 220);
        const buf = new Float32Array(period);
        let s = 777;
        for (let i = 0; i < period; i++) { s = (s * 1664525 + 1013904223) >>> 0; buf[i] = s / 2147483648 - 1; }
        let prev = 0;
        for (let i = 0; i < len; i++) {
            const j = i % period;
            const v = buf[j];
            buf[j] = 0.996 * 0.5 * (v + prev);
            prev = v;
            pluck[i] = v * 0.6;
        }
    }
    const SAMPLES = [{ data: bell, root: 69, loop: false }, { data: choir, root: 57, loop: true }, { data: pluck, root: 57, loop: false }];
    const N = 6;
    const V = [];
    for (let i = 0; i < N; i++) V.push({ on: 0, pos: 0, rate: 1, env: 0, gate: 0, note: -1, vel: 0, age: 0, fromPat: 0 });
    const PAT = [-1, 0, 7, 12, 3, 10, 15, 19];
    let stepPos = 0, step = 0;
    const noteOn = (note, vel, fromPat) => {
        let best = 0, bestScore = -1;
        for (let i = 0; i < N; i++) {
            const score = !V[i].on ? 1e15 : (V[i].gate ? V[i].age : V[i].age + 1e12);
            if (score > bestScore) { bestScore = score; best = i; }
        }
        const v = V[best];
        const smp = SAMPLES[(p.sample | 0) % SAMPLES.length];
        v.on = 1; v.pos = (p.start || 0) * len * 0.5; v.note = note; v.vel = vel; v.gate = 1; v.age = 0; v.fromPat = fromPat;
        v.rate = Math.pow(2, (note - smp.root + (p.pitch || 0)) / 12);
        v.env = 0;
    };
    const noteOff = (note, fromPat) => { for (let i = 0; i < N; i++) if (V[i].note == note && V[i].gate && V[i].fromPat == fromPat) V[i].gate = 0; };
    this.onSet = (k, v) => {
        if (k == "note") { if (v[1] > 0) noteOn(v[0], v[1], 0); else noteOff(v[0], 0); }
        else if (k == "sync") { stepPos = 0; step = 0; }
    };
    this.fx = (L, R, n) => {
        for (let i = 0; i < n; i++) { L[i] = 0; R[i] = 0; }
        const smp = SAMPLES[(p.sample | 0) % SAMPLES.length], d = smp.data;
        const loopStart = Math.round(len * 0.35), loopEnd = Math.round(len * 0.92), xf = Math.round(sr * 0.08);
        const loopLen = loopEnd - loopStart;
        const atk = 1 / Math.max(1, (p.attack || 2) * 0.001 * sr), rel = Math.exp(-1 / Math.max(1, (p.release || 400) * 0.001 * sr * 0.25));
        if (p.run && p.pattern) {
            const stepLen = sr * 60 / (p.bpm || 120) / 2;
            stepPos += n;
            if (stepPos >= stepLen) {
                stepPos -= stepLen;
                const prev = PAT[(step + PAT.length - 1) % PAT.length];
                if (prev >= 0) noteOff((p.root || 57) + prev, 1);
                const s = PAT[step % PAT.length];
                if (s >= 0) noteOn((p.root || 57) + s, 0.8, 1);
                step++;
            }
        }
        for (let vi = 0; vi < N; vi++) {
            const v = V[vi];
            if (!v.on) continue;
            for (let i = 0; i < n; i++) {
                if (v.gate) { v.env += atk; if (v.env > 1) v.env = 1; }
                else { v.env *= rel; if (v.env < 2e-5) { v.on = 0; break; } }
                const ip = v.pos | 0, fr = v.pos - ip;
                if (ip + 1 >= len) { v.on = 0; break; }
                let s = d[ip] + (d[ip + 1] - d[ip]) * fr;
                if (smp.loop && p.loop) {
                    if (v.pos > loopEnd - xf) {
                        const back = v.pos - loopLen, ib = back | 0, fb = back - ib;
                        const a = (v.pos - (loopEnd - xf)) / xf;
                        s = s * (1 - a) + (d[ib] + (d[ib + 1] - d[ib]) * fb) * a;
                    }
                    v.pos += v.rate;
                    if (v.pos >= loopEnd) v.pos -= loopLen;
                } else {
                    v.pos += v.rate;
                }
                const o = s * v.env * v.vel;
                L[i] += o * (vi % 2 ? 0.8 : 1);
                R[i] += o * (vi % 2 ? 1 : 0.8);
            }
            v.age += n;
        }
        const gain = Math.pow(10, (p.level === undefined ? -6 : p.level) / 20);
        for (let i = 0; i < n; i++) { L[i] *= gain; R[i] *= gain; }
    };
};

/* }}} */
/* {{{ JS effects (audio thread) */

/* Saturation, oversampled twice (a half band FIR of 31 taps up and down) */
const DRIVE = function() {
    const p = this.p;
    const TAPS = 31, M = (TAPS - 1) / 2;
    const h = new Float64Array(TAPS);
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
        const x = i - M;
        const sinc = x == 0 ? 0.5 : Math.sin(Math.PI * x * 0.5) / (Math.PI * x);
        const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (TAPS - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (TAPS - 1));
        h[i] = sinc * w;
        sum += h[i];
    }
    for (let i = 0; i < TAPS; i++) h[i] /= sum;
    const chans = [0, 1].map(() => ({ up: new Float64Array(TAPS), down: new Float64Array(TAPS), ui: 0, di: 0, lp: 0, dc: 0, dcx: 0 }));
    const shape = (x, mode) => {
        if (mode == 0) return Math.tanh(x + 0.25) - 0.2449186624037092;          // tube: asymmetric
        if (mode == 1) return Math.sin(x * 1.5707963);                              // fold
        if (mode == 2) return x > 1 ? 1 : x < -1 ? -1 : x;                          // hard
        return (x > 0 ? 1 : -1) * (1 - Math.exp(-Math.abs(x * 1.5)));             // fuzz
    };
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        const g = Math.pow(10, (p.drive || 12) / 20), mode = p.mode | 0;
        const out = Math.pow(10, (p.output || 0) / 20) / Math.sqrt(g) * 1.5, mix = p.mix === undefined ? 1 : p.mix;
        const lpA = 1 - Math.exp(-2 * Math.PI * Math.min(20000, p.tone || 8000) / sr);
        for (let c = 0; c < 2; c++) {
            const X = c ? R : L, s = chans[c];
            const up = s.up, down = s.down;
            for (let i = 0; i < n; i++) {
                const dry = X[i];
                /* Up: the sample, then a zero, through the filter (x2 for the gain) */
                let y = 0;
                for (let ph = 0; ph < 2; ph++) {
                    up[s.ui] = ph == 0 ? dry * 2 : 0;
                    let acc = 0;
                    for (let k = 0, j = s.ui; k < TAPS; k++) {
                        acc += h[k] * up[j];
                        j = j == 0 ? TAPS - 1 : j - 1;
                    }
                    s.ui = s.ui + 1 == TAPS ? 0 : s.ui + 1;
                    /* The curve at twice the rate, then down: filtered, one sample in two kept */
                    down[s.di] = shape(acc * g, mode);
                    if (ph == 1) {
                        for (let k = 0, j = s.di; k < TAPS; k++) {
                            y += h[k] * down[j];
                            j = j == 0 ? TAPS - 1 : j - 1;
                        }
                    }
                    s.di = s.di + 1 == TAPS ? 0 : s.di + 1;
                }
                /* DC out (the tube curve adds some), the tone, the mix */
                const dcOut = y - s.dcx + 0.9995 * s.dc;
                s.dcx = y;
                s.dc = dcOut;
                s.lp += (dcOut - s.lp) * lpA;
                X[i] = dry * (1 - mix) + s.lp * out * mix;
            }
        }
    };
};

const CRUSHER = function() {
    const p = this.p;
    let hold = 0, hl = 0, hr = 0;
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        const steps = Math.pow(2, Math.max(1, p.bits || 8)) / 2;
        const inc = Math.min(1, (p.rate || 8000) / sr), mix = p.mix === undefined ? 1 : p.mix;
        for (let i = 0; i < n; i++) {
            hold += inc;
            if (hold >= 1) {
                hold -= 1;
                hl = Math.round(L[i] * steps) / steps;
                hr = Math.round(R[i] * steps) / steps;
            }
            L[i] = L[i] * (1 - mix) + hl * mix;
            R[i] = R[i] * (1 - mix) + hr * mix;
        }
    };
};

/* A pitch shifter: two taps that slide in a delay line, cross faded */
const PITCH = function() {
    const p = this.p;
    const SIZE = 8192, MASK = SIZE - 1;
    const bl = new Float32Array(SIZE), br = new Float32Array(SIZE);
    let w = 0, phase = 0;
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        const ratio = Math.pow(2, (p.shift === undefined ? 12 : p.shift) / 12);
        const win = Math.max(256, Math.min(SIZE - 4, (p.window || 60) * 0.001 * sr));
        const inc = (1 - ratio) / win, mix = p.mix === undefined ? 1 : p.mix;
        for (let i = 0; i < n; i++) {
            bl[w] = L[i];
            br[w] = R[i];
            phase += inc;
            if (phase >= 1) phase -= 1;
            if (phase < 0) phase += 1;
            let ol = 0, or = 0;
            for (let k = 0; k < 2; k++) {
                const ph = (phase + k * 0.5) % 1;
                const d = ph * win + 2;
                let rp = w - d;
                if (rp < 0) rp += SIZE;
                const ip = rp | 0, fr = rp - ip, i2 = (ip + 1) & MASK;
                const g = Math.sin(Math.PI * ph);
                ol += (bl[ip] + (bl[i2] - bl[ip]) * fr) * g * g;
                or += (br[ip] + (br[i2] - br[ip]) * fr) * g * g;
            }
            w = (w + 1) & MASK;
            L[i] = L[i] * (1 - mix) + ol * mix;
            R[i] = R[i] * (1 - mix) + or * mix;
        }
    };
};

/*
    The node of the feedback loops: a gain under 1, a tone, a cross of the channels (a ping pong), a soft limit
    that keeps the loop from running away, and no DC.
*/
const LOOP = function() {
    const p = this.p;
    let ll = 0, lr = 0, dxl = 0, dyl = 0, dxr = 0, dyr = 0;
    this.fx = (L, R, n) => {
        const sr = p.sr || 48000;
        const g = Math.pow(10, (p.gain === undefined ? -3 : p.gain) / 20);
        const a = 1 - Math.exp(-2 * Math.PI * Math.min(20000, p.tone || 6000) / sr);
        const cross = p.cross || 0;
        const hp = Math.exp(-2 * Math.PI * Math.max(10, p.low || 40) / sr);
        for (let i = 0; i < n; i++) {
            const l0 = L[i] * (1 - cross) + R[i] * cross, r0 = R[i] * (1 - cross) + L[i] * cross;
            ll += (l0 - ll) * a;
            lr += (r0 - lr) * a;
            const yl = hp * (dyl + ll - dxl); dxl = ll; dyl = yl;
            const yr = hp * (dyr + lr - dxr); dxr = lr; dyr = yr;
            L[i] = Math.tanh(yl * g);
            R[i] = Math.tanh(yr * g);
        }
        if (!(dyl < 1e9 && dyl > -1e9)) { ll = lr = dxl = dyl = dxr = dyr = 0; }
    };
};

/* }}} */
/* {{{ The kinds */

const DB = { unit: "dB" }, HZ = { taper: "log", unit: "Hz" }, MS = { taper: "log", unit: "ms" };
const k = (name, label, min, max, def, more = {}) => Object.assign({ name, label, min, max, def }, more);

/*
    A kind: title, group ("source", "fx", "util"), its look (theme, tint), its knobs (params: name for set(), label,
    min, max, def, taper, unit, options for a selector), its inputs, and make(dsp) that builds its nodes.
*/
StudioDSP.kinds = {
    synth: {
        title: "Poly synth", group: "source", theme: "studio", tint: "", keys: true, clock: true,
        params: [
            k("wave", "Wave", 0, 2, 0, { step: 1, options: ["Saw", "Pulse", "Tri"] }),
            k("cutoff", "Cutoff", 40, 16000, 900, HZ), k("reso", "Reso", 0, 1, 0.35), k("env", "Env", 0, 1, 0.55),
            k("attack", "Attack", 1, 2000, 4, MS), k("decay", "Decay", 10, 4000, 320, MS), k("sustain", "Sustain", 0, 1, 0.35),
            k("release", "Release", 10, 4000, 280, MS), k("detune", "Detune", 0, 1, 0.3), k("sub", "Sub", 0, 1, 0.3),
            k("pattern", "Arp", 0, 4, 1, { step: 1, options: ["Keys", "Rise", "Climb", "Funk", "Minor"] }),
            k("root", "Root", 24, 72, 45, { step: 1, unit: "" }), k("level", "Level", -40, 6, -4, DB)],
        js: SYNTH
    },
    drums: {
        title: "Drums", group: "source", theme: "black", tint: "", clock: true,
        params: [
            k("pattern", "Pattern", 0, 3, 0, { step: 1, options: ["Four", "Break", "Dub", "Sparse"] }),
            k("tune", "Tune", -12, 12, 0, { unit: "st", bipolar: true }), k("decay", "Decay", 0.3, 2, 1),
            k("swing", "Swing", 0, 0.6, 0.1), k("level", "Level", -40, 6, -4, DB)],
        js: DRUMS
    },
    osc: {
        title: "Oscillator", group: "source", theme: "cream", tint: "#e8b04a",
        params: [
            k("wave", "Wave", 0, 3, 1, { step: 1, options: ["Sine", "Saw", "Square", "Noise"] }),
            k("freq", "Freq", 20, 4000, 110, HZ), k("detune", "Spread", 0, 1, 0.4), k("trem", "Trem", 0, 1, 0),
            k("rate", "Rate", 0.05, 20, 0.3, { taper: "log", unit: "Hz" }), k("level", "Level", -60, 0, -14, DB)],
        js: OSC
    },
    sampler: {
        title: "Sampler", group: "source", theme: "glass", tint: "", keys: true, clock: true,
        params: [
            k("sample", "Sample", 0, 2, 1, { step: 1, options: ["Bell", "Choir", "Pluck"] }),
            k("pitch", "Pitch", -24, 24, 0, { step: 1, unit: "st", bipolar: true }), k("start", "Start", 0, 1, 0),
            k("attack", "Attack", 1, 2000, 30, MS), k("release", "Release", 10, 4000, 900, MS),
            k("loop", "Loop", 0, 1, 1, { step: 1, options: ["Off", "On"] }),
            k("pattern", "Auto", 0, 1, 0, { step: 1, options: ["Off", "On"] }), k("level", "Level", -40, 6, -6, DB)],
        js: SAMPLER
    },
    player: {
        title: "File player", group: "source", theme: "black", tint: "",
        params: [k("level", "Level", -60, 6, -6, DB)],
        native: "player"
    },
    mic: {
        title: "Microphone", group: "source", theme: "black", tint: "",
        params: [k("level", "Level", -60, 12, 0, DB)],
        native: "mic"
    },
    drive: {
        title: "Drive", group: "fx", theme: "cream", tint: "#d0583e",
        params: [
            k("mode", "Mode", 0, 3, 0, { step: 1, options: ["Tube", "Fold", "Hard", "Fuzz"] }),
            k("drive", "Drive", 0, 48, 14, DB), k("tone", "Tone", 500, 20000, 7000, HZ), k("mix", "Mix", 0, 1, 1),
            k("output", "Output", -24, 12, 0, DB)],
        js: DRIVE
    },
    crusher: {
        title: "Bitcrusher", group: "fx", theme: "glass", tint: "",
        params: [k("bits", "Bits", 1, 16, 6, { step: 1, unit: "" }), k("rate", "Rate", 200, 48000, 6000, HZ), k("mix", "Mix", 0, 1, 1)],
        js: CRUSHER
    },
    pitch: {
        title: "Pitch", group: "fx", theme: "glass", tint: "",
        params: [k("shift", "Shift", -24, 24, 12, { step: 1, unit: "st", bipolar: true }), k("window", "Window", 20, 120, 60, { unit: "ms" }), k("mix", "Mix", 0, 1, 1)],
        js: PITCH
    },
    loop: {
        title: "Feedback", group: "util", theme: "studio", tint: "",
        params: [k("gain", "Gain", -40, 0, -4, DB), k("tone", "Tone", 300, 20000, 5000, HZ), k("low", "Low cut", 10, 1000, 60, HZ),
                 k("cross", "Cross", 0, 1, 0)],
        js: LOOP
    },
    filter: {
        title: "Ladder filter", group: "fx", theme: "black", tint: "",
        params: [k("freq", "Cutoff", 20, 20000, 1200, HZ), k("resonance", "Reso", 0, 1, 0.4), k("drive", "Drive", 0.1, 10, 1.5, { taper: "log" }),
                 k("mix", "Mix", 0, 1, 1)],
        native: "ladder"
    },
    eq: {
        title: "Equalizer", group: "fx", theme: "black", tint: "",
        params: [k("b0.gain", "Low", -18, 18, 0, { unit: "dB", bipolar: true }), k("b0.freq", "Low f", 20, 1000, 120, HZ),
                 k("b3.gain", "Mid", -18, 18, 0, { unit: "dB", bipolar: true }), k("b3.freq", "Mid f", 100, 10000, 1000, HZ),
                 k("b3.q", "Q", 0.1, 10, 0.9, { taper: "log" }),
                 k("b7.gain", "High", -18, 18, 0, { unit: "dB", bipolar: true }), k("b7.freq", "High f", 1000, 20000, 8000, HZ),
                 k("output", "Output", -24, 24, 0, { unit: "dB", bipolar: true })],
        init: { "b0.on": 1, "b3.on": 1, "b7.on": 1 },
        native: "eq"
    },
    compressor: {
        title: "Compressor", group: "fx", theme: "black", tint: "", reduction: true,
        params: [k("threshold", "Thresh", -60, 0, -20, DB), k("ratio", "Ratio", 1, 20, 4, { taper: "log", unit: ":1" }),
                 k("attack", "Attack", 0.1, 200, 8, MS), k("release", "Release", 5, 2000, 150, MS),
                 k("makeup", "Makeup", -12, 24, 4, DB), k("mix", "Mix", 0, 1, 1)],
        native: "compressor"
    },
    chorus: {
        title: "Chorus", group: "fx", theme: "glass", tint: "",
        params: [k("rate", "Rate", 0.01, 10, 0.8, { taper: "log", unit: "Hz" }), k("depth", "Depth", 0, 20, 4, { unit: "ms" }),
                 k("voices", "Voices", 1, 4, 3, { step: 1, unit: "" }), k("mix", "Mix", 0, 1, 0.5)],
        native: "chorus"
    },
    flanger: {
        title: "Flanger", group: "fx", theme: "glass", tint: "",
        params: [k("rate", "Rate", 0.01, 10, 0.2, { taper: "log", unit: "Hz" }), k("depth", "Depth", 0, 10, 2, { unit: "ms" }),
                 k("feedback", "Feedback", -0.95, 0.95, 0.7, { bipolar: true }), k("mix", "Mix", 0, 1, 0.5)],
        native: "flanger"
    },
    phaser: {
        title: "Phaser", group: "fx", theme: "glass", tint: "",
        params: [k("rate", "Rate", 0.01, 10, 0.3, { taper: "log", unit: "Hz" }), k("depth", "Depth", 0, 1, 0.8),
                 k("freq", "Freq", 50, 8000, 700, HZ), k("stages", "Stages", 2, 12, 6, { step: 2, unit: "" }),
                 k("feedback", "Feedback", -0.95, 0.95, 0.5, { bipolar: true }), k("mix", "Mix", 0, 1, 0.5)],
        native: "phaser"
    },
    reverb: {
        title: "Reverb", group: "fx", theme: "studio", tint: "",
        params: [k("decay", "Decay", 0.2, 30, 3, { taper: "log", unit: "s" }), k("size", "Size", 0, 1, 0.6),
                 k("damping", "Damping", 500, 20000, 6000, HZ), k("predelay", "Predelay", 0, 200, 20, { unit: "ms" }),
                 k("modulation", "Mod", 0, 1, 0.5), k("mix", "Mix", 0, 1, 0.35)],
        native: "fdn-reverb"
    },
    delay: {
        title: "Delay", group: "fx", theme: "cream", tint: "#5c9ce0",
        params: [k("delay", "Time", 10, 2000, 375, MS), k("feedback", "Feedback", 0, 0.95, 0.4), k("wet", "Wet", 0, 1, 0.5)],
        native: "delay"
    },
    mixer: {
        title: "Mixer", group: "util", theme: "studio", tint: "", inputs: 4,
        params: [k("in0", "In 1", -60, 6, 0, DB), k("in1", "In 2", -60, 6, 0, DB), k("in2", "In 3", -60, 6, 0, DB),
                 k("in3", "In 4", -60, 6, 0, DB)],
        native: "mixer"
    },
    master: {
        title: "Master", group: "master", theme: "glass", tint: "", master: true,
        params: [k("ceiling", "Ceiling", -12, 0, -1, DB), k("volume", "Volume", -60, 6, 0, DB)],
        native: "master"
    }
};

/* The order of the palette */
StudioDSP.groups = [
    ["Sources", ["synth", "drums", "sampler", "osc", "player", "mic"]],
    ["Effects", ["drive", "filter", "eq", "compressor", "chorus", "flanger", "phaser", "delay", "reverb", "pitch", "crusher"]],
    ["Routing", ["mixer", "loop"]]
];

/* The file the player opens (the song of the tests of nidium), relative to the application */
StudioDSP.song = "../../../tests/jsunittest/AV/358232_j_s_song.mp3";

/*
    Builds the nodes of a kind on |dsp|: returns { ins: [node with 2 inputs]..., out: the analyser, set(name, value),
    nodes: all of them, js: the custom node if any, error: why it could not be made }
*/
StudioDSP.make = function(dsp, kind) {
    const def = StudioDSP.kinds[kind];
    const an = dsp.createNode("analyser", 2, 2);
    const nodes = [an];
    const link = (a, b) => {
        dsp.connect(a.output[0], b.input[0]);
        dsp.connect(a.output[1], b.input[1]);
    };
    const res = { ins: [], out: an, nodes, js: null, set: () => {}, error: null };

    if (def.js) {
        const node = dsp.createNode(def.group == "source" ? "custom-source" : "custom", def.group == "source" ? 0 : 2, 2);
        node.assignSetter(KIT_SETTER);
        node.assignInit(composeInit(def.js));
        node.assignProcessor(KIT_PROCESS);
        const init = { sr: dsp.sampleRate };
        for (const pr of def.params) init[pr.name] = pr.def;
        node.set(init);
        link(node, an);
        if (def.group == "source") {
            node.play();
        } else {
            res.ins.push(node);
        }
        nodes.push(node);
        res.js = node;
        res.set = (name, v) => node.set(name, v);
        return res;
    }

    switch (def.native) {
        case "player": {
            const src = dsp.createNode("source", 0, 2);
            const g = dsp.createNode("gain", 2, 2);
            link(src, g);
            link(g, an);
            nodes.push(src, g);
            src.addEventListener("ready", () => src.play());
            src.addEventListener("end", () => { try { src.position = 0; src.play(); } catch (e) { /* closed */ } });
            src.addEventListener("error", (e) => { res.error = "cannot open the file (" + (e.code || e.message || "error") + ")"; });
            try {
                src.open(StudioDSP.song);
            } catch (e) {
                res.error = String(e.message || e);
            }
            res.source = src;
            let level = 1, off = false;
            res.set = (name, v) => {
                if (name == "level") level = Math.pow(10, v / 20);
                else if (name == "bypass") off = !!v;
                g.set("gain", off ? 0 : level);
            };
            break;
        }
        case "mic": {
            const g = dsp.createNode("gain", 2, 2);
            try {
                const input = dsp.createNode("input", 0, 2);
                link(input, g);
                nodes.push(input);
            } catch (e) {
                res.error = "no audio input in this build of nidium";
            }
            link(g, an);
            nodes.push(g);
            let level = 1, off = false;
            res.set = (name, v) => {
                if (name == "level") level = Math.pow(10, v / 20);
                else if (name == "bypass") off = !!v;
                g.set("gain", off ? 0 : level);
            };
            break;
        }
        case "mixer": {
            const sum = dsp.createNode("gain", 2, 2);
            const gains = [];
            for (let i = 0; i < (def.inputs || 4); i++) {
                const g = dsp.createNode("gain", 2, 2);
                link(g, sum);
                gains.push(g);
                res.ins.push(g);
                nodes.push(g);
            }
            link(sum, an);
            nodes.push(sum);
            res.set = (name, v) => {
                if (name == "bypass") return;
                const i = +name.slice(2);
                if (gains[i]) gains[i].set("gain", Math.pow(10, v / 20));
            };
            break;
        }
        case "master": {
            const trim = dsp.createNode("gain", 2, 2);
            const lim = dsp.createNode("limiter", 2, 2);
            const vol = dsp.createNode("gain", 2, 2);
            const target = dsp.createNode("target", 2, 0);
            link(trim, lim);
            link(lim, vol);
            link(vol, an);
            link(an, target);
            nodes.push(trim, lim, vol, target);
            res.ins.push(trim);
            res.limiter = lim;
            res.set = (name, v) => {
                if (name == "ceiling") lim.set("threshold", v);
                else if (name == "volume") vol.set("gain", Math.pow(10, v / 20));
            };
            break;
        }
        case "delay": {
            const d = dsp.createNode("delay", 2, 2);
            link(d, an);
            nodes.push(d);
            res.ins.push(d);
            /* The delay of nidium has no bypass: no echo instead */
            const values = { delay: 300, feedback: 0, wet: 0.5 };
            let off = false;
            res.set = (name, v) => {
                if (name == "bypass") off = !!v;
                else values[name] = v;
                d.set("delay", values.delay);
                d.set("feedback", off ? 0 : values.feedback);
                d.set("wet", off ? 0 : values.wet);
            };
            break;
        }
        default: {
            const node = dsp.createNode(def.native, 2, 2);
            if (def.init) node.set(def.init);
            link(node, an);
            nodes.push(node);
            res.ins.push(node);
            res.dsp = node;
            res.set = (name, v) => node.set(name, v);
        }
    }
    return res;
};

/* }}} */
