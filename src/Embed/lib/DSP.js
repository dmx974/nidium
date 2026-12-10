/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    DSP : the building blocks of an instrument or an effect written in JS, for the processor of a custom node
    (the audio thread) as for the main thread or nidium-server (offline rendering, tests).

        const DSP = require("DSP");
        const synth = dsp.createNode("custom-source", 0, 2);
        DSP.inject(synth);                              // scope.DSP in the processor, at the rate of the context
        synth.assignProcessor(function (frames, scope) {
            const D = scope.DSP;
            if (!this.osc) { this.osc = D.osc("saw", 110); this.env = D.adsr(0.01, 0.2, 0.6, 0.3); }
            ...
        });

        const D = DSP.create(48000);                    // the same library, here (nidium-server :
                                                        // require("<root>/src/Embed/lib/DSP.js"))

    DSPLib is one function with no dependency and no free variable : its text is what goes to the audio thread
    (a function crosses threads as its text). What it creates allocates when it's created (typed arrays), never
    when it runs : create the objects once (in the first call of the processor, or in an init), then call them
    for each sample or each block.

    - osc(shape, freq) : "sine", "saw", "square" (pulse width pw), "triangle", band limited (polyBLEP)
    - adsr(a, d, s, r) : envelope with analog-like curves, gate(), next(), process()
    - svf(type, freq, q, gain) : the state variable filter of the native nodes (Andrew Simper's)
    - delay(maxSeconds) : a delay line with cubic interpolation, allpass(maxSamples, g), allpass1(coef)
    - fft(n) : radix-2 FFT, complex and real, in place
    - voices(count, make) : voice allocation with stealing, for polyphony
    - noise(seed), smoother(ms), midi(data), mtof(), dbToGain(), gainToDb()
*/

function DSPLib(sampleRate) {
    "use strict";

    const SR = sampleRate > 0 ? sampleRate : 48000;
    const ISR = 1 / SR;
    const TAU = 6.283185307179586;
    const PI = 3.141592653589793;

    const D = { sampleRate: SR };

    /* {{{ Utilities */
    D.mtof = function(note) { return 440 * Math.pow(2, (note - 69) / 12); };
    D.ftom = function(freq) { return 69 + 12 * Math.log2(freq / 440); };
    D.dbToGain = function(db) { return Math.pow(10, db / 20); };
    D.gainToDb = function(g) { return g > 1e-10 ? 20 * Math.log10(g) : -200; };
    D.clamp = function(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); };

    /* White noise in [-1, 1), the same sequence for the same seed */
    D.noise = function(seed) {
        let s = (seed | 0) || 0x12345678;
        return {
            next() {
                s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
                return (s >>> 0) / 2147483648 - 1;
            },
            process(out, n) {
                for (let i = 0; i < (n || out.length); i++) out[i] = this.next();
            }
        };
    };

    /* A one pole glide toward |target| : about |ms| to get there (99 %) */
    D.smoother = function(ms, initial) {
        const a = 1 - Math.exp(-4.6 / Math.max(1, (ms === undefined ? 20 : ms) * 0.001 * SR));
        return {
            value: initial || 0,
            target: initial || 0,
            set(v) { this.target = v; },
            jump(v) { this.value = this.target = v; },
            next() { this.value += a * (this.target - this.value); return this.value; }
        };
    };

    /*
        A MIDI message (the bytes of frames.midi[i].data, or of a "message" event) :
        { type: "noteon" | "noteoff" | "cc" | "pitchbend" | "aftertouch" | "pressure" | "program" | "other",
          channel, note, velocity (0 to 1), controller, value (0 to 1), bend (-1 to 1) }
        A "noteon" of velocity 0 is a "noteoff".
    */
    D.midi = function(data) {
        const st = data[0] & 0xF0, ch = data[0] & 0x0F;
        const m = { type: "other", channel: ch };
        if (st === 0x90 && data[2] > 0) { m.type = "noteon"; m.note = data[1]; m.velocity = data[2] / 127; }
        else if (st === 0x80 || st === 0x90) { m.type = "noteoff"; m.note = data[1]; m.velocity = data[2] / 127; }
        else if (st === 0xB0) { m.type = "cc"; m.controller = data[1]; m.value = data[2] / 127; }
        else if (st === 0xE0) { m.type = "pitchbend"; m.bend = (((data[2] << 7) | data[1]) - 8192) / 8192; }
        else if (st === 0xA0) { m.type = "aftertouch"; m.note = data[1]; m.value = data[2] / 127; }
        else if (st === 0xD0) { m.type = "pressure"; m.value = data[1] / 127; }
        else if (st === 0xC0) { m.type = "program"; m.value = data[1]; }
        return m;
    };
    /* }}} */

    /* {{{ Oscillators */
    /* The correction of a step at the phase |t| (0 to 1) for an increment of |dt| per sample */
    function polyBlep(t, dt) {
        if (t < dt) {
            t /= dt;
            return t + t - t * t - 1;
        } else if (t > 1 - dt) {
            t = (t - 1) / dt;
            return t * t + t + t + 1;
        }
        return 0;
    }
    D.polyBlep = polyBlep;

    /*
        A band limited oscillator : shape "sine", "saw", "square" (pw : width of the high part, 0 to 1),
        "triangle". freq can change at any sample. sync(phase) restarts it (hard sync).
    */
    D.osc = function(shape, freq) {
        const o = {
            shape: shape || "saw",
            freq: freq || 440,
            pw: 0.5,
            phase: 0,
            amp: 1,
            tri: 0,
            reset(phase) { this.phase = phase || 0; this.tri = 0; },
            next() {
                const dt = Math.min(this.freq * ISR, 0.5);
                const t = this.phase;
                let v;
                switch (this.shape) {
                    case "sine":
                        v = Math.sin(TAU * t);
                        break;
                    case "square":
                    case "pulse": {
                        const pw = this.pw < 0.01 ? 0.01 : (this.pw > 0.99 ? 0.99 : this.pw);
                        let t2 = t + 1 - pw;
                        if (t2 >= 1) t2 -= 1;
                        v = (t < pw ? 1 : -1) + polyBlep(t, dt) - polyBlep(t2, dt);
                        break;
                    }
                    case "triangle": {
                        /* A band limited square, integrated (and slightly leaky) */
                        let t2 = t + 0.5;
                        if (t2 >= 1) t2 -= 1;
                        const sq = (t < 0.5 ? 1 : -1) + polyBlep(t, dt) - polyBlep(t2, dt);
                        this.tri = this.tri * 0.9995 + 4 * dt * sq;
                        v = this.tri;
                        break;
                    }
                    default:
                        v = 2 * t - 1 - polyBlep(t, dt);
                }
                this.phase = t + dt;
                if (this.phase >= 1) this.phase -= 1;
                return v * this.amp;
            },
            /* Fills |out| (n samples), or adds to it with add = true */
            process(out, n, add) {
                n = n || out.length;
                if (add) for (let i = 0; i < n; i++) out[i] += this.next();
                else for (let i = 0; i < n; i++) out[i] = this.next();
            }
        };
        if (o.shape === "triangle") {
            /* Starts on its slope : no offset to leak away */
            o.phase = 0.25;
            o.tri = 0;
        }
        return o;
    };
    /* }}} */

    /* {{{ Envelope */
    /*
        ADSR with the curves of an analog envelope (exponential, aiming past their target so they end in a finite
        time) : attack, decay, release in seconds (the release from the full level : shorter from a lower one),
        sustain 0 to 1. gate(true, velocity) starts it (from where it
        is : no click when a voice is retriggered), gate(false) releases it. stage : "idle", "attack", "decay",
        "sustain", "release".
    */
    D.adsr = function(attack, decay, sustain, release) {
        function coef(time, ratio) {
            return time <= 0 ? 0 : Math.exp(-Math.log((1 + ratio) / ratio) / (time * SR));
        }
        const RA = 0.3, RDR = 0.0001;
        const e = {
            value: 0,
            stage: "idle",
            velocity: 1,
            set(a, d, s, r) {
                this.attack = a; this.decay = d; this.sustain = s; this.release = r;
                this._ac = coef(a, RA); this._ab = (1 + RA) * (1 - this._ac);
                this._dc = coef(d, RDR); this._db = (s - RDR) * (1 - this._dc);
                this._rc = coef(r, RDR); this._rb = -RDR * (1 - this._rc);
            },
            gate(on, velocity) {
                if (on) {
                    this.velocity = velocity === undefined ? 1 : velocity;
                    this.stage = "attack";
                } else if (this.stage !== "idle") {
                    this.stage = "release";
                }
            },
            /* At once, to 0 */
            reset() { this.value = 0; this.stage = "idle"; },
            get active() { return this.stage !== "idle"; },
            next() {
                switch (this.stage) {
                    case "attack":
                        if (this._ac === 0) { this.value = 1; this.stage = "decay"; break; }
                        this.value = this._ab + this.value * this._ac;
                        if (this.value >= 1) { this.value = 1; this.stage = "decay"; }
                        break;
                    case "decay":
                        if (this._dc === 0) { this.value = this.sustain; this.stage = "sustain"; break; }
                        this.value = this._db + this.value * this._dc;
                        if (this.value <= this.sustain) { this.value = this.sustain; this.stage = "sustain"; }
                        break;
                    case "sustain":
                        this.value = this.sustain;
                        break;
                    case "release":
                        if (this._rc === 0) { this.value = 0; this.stage = "idle"; break; }
                        this.value = this._rb + this.value * this._rc;
                        if (this.value <= 0) { this.value = 0; this.stage = "idle"; }
                        break;
                }
                return this.value * this.velocity;
            },
            /* Multiplies |buf| (n samples) by the envelope */
            apply(buf, n) {
                n = n || buf.length;
                for (let i = 0; i < n; i++) buf[i] *= this.next();
            }
        };
        e.set(attack === undefined ? 0.01 : attack, decay === undefined ? 0.1 : decay,
              sustain === undefined ? 0.7 : sustain, release === undefined ? 0.2 : release);
        return e;
    };
    /* }}} */

    /* {{{ Filters */
    const SVF_TYPES = ["lowpass", "highpass", "bandpass", "notch", "peak", "allpass", "bell", "lowshelf", "highshelf"];

    /*
        The state variable filter of the native "filter" node (Andrew Simper, trapezoidal) : stable however fast
        freq moves. type : one of SVF_TYPES, q (0.7071 : butterworth), gain in dB (bell and shelves).
    */
    D.svf = function(type, freq, q, gain) {
        const f = {
            type: type || "lowpass",
            ic1: 0, ic2: 0,
            a1: 0, a2: 0, a3: 0, m0: 0, m1: 0, m2: 0,
            set(freq, q, gain) {
                this.freq = freq; this.q = q || 0.7071; this.gain = gain || 0;
                const fr = Math.min(Math.max(freq, 1), SR * 0.49);
                const A = Math.pow(10, this.gain / 40);
                let g = Math.tan(PI * fr / SR), k = 1 / this.q;
                let m0 = 0, m1 = 0, m2 = 0;
                switch (this.type) {
                    case "lowpass": m2 = 1; break;
                    case "highpass": m0 = 1; m1 = -k; m2 = -1; break;
                    case "bandpass": m1 = 1; break;
                    case "notch": m0 = 1; m1 = -k; break;
                    case "peak": m0 = 1; m1 = -k; m2 = -2; break;
                    case "allpass": m0 = 1; m1 = -2 * k; break;
                    case "bell": k = 1 / (this.q * A); m0 = 1; m1 = k * (A * A - 1); break;
                    case "lowshelf": g /= Math.sqrt(A); m0 = 1; m1 = k * (A - 1); m2 = A * A - 1; break;
                    case "highshelf": g *= Math.sqrt(A); m0 = A * A; m1 = k * (1 - A) * A; m2 = 1 - A * A; break;
                    default: throw new Error("Unknown filter type " + this.type);
                }
                this.a1 = 1 / (1 + g * (g + k));
                this.a2 = g * this.a1;
                this.a3 = g * this.a2;
                this.m0 = m0; this.m1 = m1; this.m2 = m2;
            },
            next(v0) {
                const v3 = v0 - this.ic2;
                const v1 = this.a1 * this.ic1 + this.a2 * v3;
                const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
                this.ic1 = 2 * v1 - this.ic1;
                this.ic2 = 2 * v2 - this.ic2;
                return this.m0 * v0 + this.m1 * v1 + this.m2 * v2;
            },
            /* In place, n samples */
            process(buf, n) {
                n = n || buf.length;
                for (let i = 0; i < n; i++) buf[i] = this.next(buf[i]);
                if (Math.abs(this.ic1) < 1e-20) this.ic1 = 0;
                if (Math.abs(this.ic2) < 1e-20) this.ic2 = 0;
            },
            reset() { this.ic1 = this.ic2 = 0; }
        };
        f.set(freq || 1000, q, gain);
        return f;
    };
    D.svfTypes = SVF_TYPES;

    /* A one pole low pass (or high pass with highpass = true) */
    D.onePole = function(freq, highpass) {
        return {
            z: 0, a: 0, hp: !!highpass,
            set(freq) { this.a = 1 - Math.exp(-TAU * Math.min(Math.max(freq, 1), SR * 0.49) / SR); },
            next(x) { this.z += this.a * (x - this.z); return this.hp ? x - this.z : this.z; },
            process(buf, n) { n = n || buf.length; for (let i = 0; i < n; i++) buf[i] = this.next(buf[i]); }
        };
    };
    /* }}} */

    /* {{{ Delay lines */
    /*
        A delay line of up to |maxSeconds| : write() one sample, then read(delay) samples behind the last one
        written (fractions : cubic interpolation, delay >= 1), or process(x, delay) does both (read first).
    */
    D.delay = function(maxSeconds) {
        let size = 4;
        while (size < (maxSeconds || 1) * SR + 4) size <<= 1;
        const buf = new Float32Array(size), mask = size - 1;
        return {
            buffer: buf,
            pos: 0,
            size: size,
            write(x) { buf[this.pos] = x; this.pos = (this.pos + 1) & mask; },
            /* |delay| samples behind the last sample written */
            read(delay) {
                const rp = this.pos - 1 - delay;
                const i = Math.floor(rp), fr = rp - i;
                const y1 = buf[i & mask];
                if (fr === 0) return y1;
                const y0 = buf[(i - 1) & mask], y2 = buf[(i + 1) & mask], y3 = buf[(i + 2) & mask];
                const c1 = 0.5 * (y2 - y0);
                const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
                const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
                return ((c3 * fr + c2) * fr + c1) * fr + y1;
            },
            readMs(ms) { return this.read(ms * 0.001 * SR); },
            /* What came |delay| samples ago (delay >= 1), then x goes in */
            process(x, delay) {
                this.write(x);
                return this.read(delay);
            },
            clear() { buf.fill(0); }
        };
    };

    /* A Schroeder all-pass of |delay| samples (integer) and gain g : diffusion, reverbs */
    D.allpass = function(delay, g) {
        const buf = new Float32Array(Math.max(1, delay | 0));
        return {
            g: g === undefined ? 0.5 : g,
            pos: 0,
            next(x) {
                const d = buf[this.pos];
                const v = x + this.g * d;
                buf[this.pos] = v;
                this.pos = this.pos + 1 === buf.length ? 0 : this.pos + 1;
                return d - this.g * v;
            },
            process(b, n) { n = n || b.length; for (let i = 0; i < n; i++) b[i] = this.next(b[i]); },
            clear() { buf.fill(0); }
        };
    };

    /* A first order all-pass (phasers) : coef in (-1, 1), or setFreq() for a 90 degrees shift at freq */
    D.allpass1 = function(coef) {
        return {
            a: coef || 0, z: 0,
            setFreq(freq) {
                const t = Math.tan(PI * Math.min(Math.max(freq, 1), SR * 0.49) / SR);
                this.a = (t - 1) / (t + 1);
            },
            next(x) {
                const y = this.a * x + this.z;
                this.z = x - this.a * y;
                return y;
            }
        };
    };
    /* }}} */

    /* {{{ FFT */
    /*
        A radix-2 FFT of n points (a power of 2). forward(re, im) and inverse(re, im) in place (inverse scaled
        by 1/n). real(input, re, im) : the spectrum of n real samples, bins 0 to n/2. magnitudes(re, im, out)
        and window(name) ("hann", "blackman-harris") help for analysers.
    */
    D.fft = function(n) {
        if (n < 2 || (n & (n - 1))) throw new Error("fft size must be a power of 2");
        const bits = Math.round(Math.log2(n));
        const rev = new Uint32Array(n);
        for (let i = 0; i < n; i++) {
            let r = 0;
            for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
            rev[i] = r;
        }
        const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
        for (let i = 0; i < n / 2; i++) {
            cos[i] = Math.cos(TAU * i / n);
            sin[i] = Math.sin(TAU * i / n);
        }
        const tre = new Float64Array(n), tim = new Float64Array(n);

        function transform(re, im, sign) {
            for (let i = 0; i < n; i++) {
                const j = rev[i];
                if (j > i) {
                    let t = re[i]; re[i] = re[j]; re[j] = t;
                    t = im[i]; im[i] = im[j]; im[j] = t;
                }
            }
            for (let size = 2; size <= n; size <<= 1) {
                const half = size >> 1, step = n / size;
                for (let start = 0; start < n; start += size) {
                    for (let k = 0, t = 0; k < half; k++, t += step) {
                        const wr = cos[t], wi = sign * sin[t];
                        const a = start + k, b = a + half;
                        const xr = re[b] * wr - im[b] * wi;
                        const xi = re[b] * wi + im[b] * wr;
                        re[b] = re[a] - xr; im[b] = im[a] - xi;
                        re[a] += xr; im[a] += xi;
                    }
                }
            }
        }

        return {
            size: n,
            forward(re, im) { transform(re, im, -1); },
            inverse(re, im) {
                transform(re, im, 1);
                const s = 1 / n;
                for (let i = 0; i < n; i++) { re[i] *= s; im[i] *= s; }
            },
            /* The spectrum of n real samples : re and im get the bins 0 to n/2 */
            real(input, re, im) {
                for (let i = 0; i < n; i++) { tre[i] = input[i]; tim[i] = 0; }
                transform(tre, tim, -1);
                for (let i = 0; i <= n / 2; i++) { re[i] = tre[i]; im[i] = tim[i]; }
            },
            /* |X| of the bins 0 to n/2, scaled so that a sine of amplitude 1 reads 1 (with the window's sum) */
            magnitudes(re, im, out, windowSum) {
                const s = 2 / (windowSum || n);
                for (let i = 0; i <= n / 2; i++) out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]) * s;
            },
            window(name) {
                const w = new Float32Array(n);
                for (let i = 0; i < n; i++) {
                    const t = TAU * i / n;
                    w[i] = name === "blackman-harris"
                        ? 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t)
                        : 0.5 - 0.5 * Math.cos(t);
                }
                return w;
            }
        };
    };
    /* }}} */

    /* {{{ Voices */
    /*
        Polyphony : |count| voices made by make(index) (any object). noteOn(note, velocity) gives the voice to
        play (a free one, else the oldest released, else the oldest : stealing), noteOff(note) the one that
        plays it (or null). A voice is free when it has no note and its active() (if it has one) is false : give
        the voices an active() that tells if their envelope still sounds. Each voice gets note, velocity, gate,
        age (the order of the notes) and stolen (true when it was taken from another note).
    */
    D.voices = function(count, make) {
        const list = [];
        for (let i = 0; i < count; i++) {
            const v = make ? make(i) : {};
            v.note = -1; v.velocity = 0; v.gate = false; v.age = 0; v.stolen = false; v.index = i;
            list.push(v);
        }
        let clock = 0;
        function sounding(v) { return typeof v.active === "function" ? v.active() : v.gate; }
        return {
            list: list,
            noteOn(note, velocity) {
                /* The same note again : the same voice */
                let pick = null;
                for (const v of list) if (v.note === note && v.gate) { pick = v; break; }
                if (!pick) for (const v of list) if (!v.gate && !sounding(v)) { pick = v; break; }
                let stolen = false;
                if (!pick) {
                    for (const v of list) if (!v.gate && (!pick || v.age < pick.age)) pick = v;
                    if (!pick) for (const v of list) if (!pick || v.age < pick.age) pick = v;
                    stolen = true;
                }
                pick.note = note; pick.velocity = velocity === undefined ? 1 : velocity;
                pick.gate = true; pick.age = ++clock; pick.stolen = stolen;
                return pick;
            },
            noteOff(note) {
                for (const v of list) if (v.note === note && v.gate) { v.gate = false; return v; }
                return null;
            },
            allOff() { for (const v of list) v.gate = false; },
            /* The voices that hold a note or still sound */
            active() { return list.filter(function(v) { return v.gate || sounding(v); }); },
            forEach(fn) { list.forEach(fn); }
        };
    };
    /* }}} */

    return D;
}

const DSP = {
    /* The library, here : DSP.create(48000) */
    create: function(sampleRate) { return DSPLib(sampleRate); },

    /* Its text, for a thread or a worker */
    source: String(DSPLib),

    /*
        Gives scope.DSP (the library at the rate of the context) to the processor of a custom node, before its
        first block. init(scope), if given, runs after (it's sent as text : it uses nothing of this script).
    */
    inject: function(node, init) {
        let body = "if (!scope.DSP) scope.DSP = (" + DSP.source + ")(" + Audio.getContext().sampleRate + ");\n";
        if (init) body += "(" + String(init) + ").call(this, scope);\n";
        node.assignInit(new Function("scope", body));
        return node;
    }
};

if (typeof module !== "undefined") module.exports = DSP;
