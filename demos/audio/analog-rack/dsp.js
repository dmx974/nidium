/*
 * Analog Rack: the DSP. One function with no free variable: its source is what the audio thread gets (a function
 * crosses threads as its text), and the UI and the selftest run the same code on the main thread (transfer curves,
 * harmonics, offline renders).
 *
 *     const rack = AnalogRackDSP(48000);
 *     rack.set("tube.m.pentode", 6);          // see PARAMS below
 *     rack.process(left, right, frames);      // two Float32Array, in place
 *
 * The chain:
 *   source (the input, or the built-in loop) -> tube M/S -> colour -> loudness match / bypass -> output
 *
 *   Tube M/S: each channel (mid and side, or left and right) goes through a focus emphasis, then a pentode and a
 *   triode stage, 8x oversampled (three half-band FIR stages up and down). The stages are tables solved from the
 *   Koren equations of the tubes on their load lines; the grid conducts above 0 V and charges the coupling
 *   capacitor (the bias moves with what came before: blocking), and the pentode's screen supply sags with its
 *   current. Then air (a high shelf), density (a soft compressor or expander), mono maker, width.
 *   Colour: noise (vinyl, tape, hiss, hum, generated), wobble (wow and flutter: a modulated delay), distortion
 *   (a push-pull tube pair or tape, 4x oversampled), digital (rate and bits, with or without anti-aliasing),
 *   space (an 8-line FDN reverb), magnetic (wear, level flutter, dropouts), then a tone EQ. A magnitude scales
 *   them all, and each one's flux moves its amount at random.
 *
 * process() allocates nothing: buffers are made by the constructor for blocks of up to MAXN samples (bigger blocks
 * are done in parts).
 */
function AnalogRackDSP(sampleRate, options) {
    "use strict";
    const opt = options || {};
    const SR = sampleRate > 0 ? sampleRate : 48000;
    const TAU = 6.283185307179586;
    const MAXN = 1024;
    const clamp = (x, a, b) => x < a ? a : (x > b ? b : x);
    const db = (d) => Math.pow(10, d / 20);
    const now = typeof performance !== "undefined" && performance.now ? () => performance.now() : () => Date.now();

    /* {{{ Random numbers (xorshift32) */
    let seed = (opt.seed | 0) || 0x2545F491;
    function rnd() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) * 2.3283064365386963e-10; }
    function rnds() { return rnd() * 2 - 1; }
    /* }}} */

    /* {{{ Biquads (RBJ cookbook, transposed direct form II) */
    class Biquad {
        constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
        set(type, f, q, gain, sr) {
            const fs = sr || SR;
            const w = TAU * clamp(f, 1, fs * 0.49) / fs, cs = Math.cos(w), sn = Math.sin(w);
            const A = Math.pow(10, (gain || 0) / 40), al = sn / (2 * (q || 0.7071));
            let b0, b1, b2, a0, a1, a2;
            switch (type) {
                case "lp": b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
                case "hp": b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
                case "bp": b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
                case "peak": b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
                case "ls": {
                    const s = 2 * Math.sqrt(A) * al;
                    b0 = A * ((A + 1) - (A - 1) * cs + s); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - s);
                    a0 = (A + 1) + (A - 1) * cs + s; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - s;
                    break;
                }
                case "hs": {
                    const s = 2 * Math.sqrt(A) * al;
                    b0 = A * ((A + 1) + (A - 1) * cs + s); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - s);
                    a0 = (A + 1) - (A - 1) * cs + s; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - s;
                    break;
                }
                default: b0 = 1; b1 = 0; b2 = 0; a0 = 1; a1 = 0; a2 = 0;
            }
            this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
            return this;
        }
        run(x) {
            const y = this.b0 * x + this.z1;
            this.z1 = this.b1 * x - this.a1 * y + this.z2;
            this.z2 = this.b2 * x - this.a2 * y;
            return y;
        }
        reset() { this.z1 = this.z2 = 0; }
        // The magnitude at f (for the displays)
        mag(f, sr) {
            const w = TAU * f / (sr || SR), c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
            const nr = this.b0 + this.b1 * c1 + this.b2 * c2, ni = -(this.b1 * s1 + this.b2 * s2);
            const dr = 1 + this.a1 * c1 + this.a2 * c2, di = -(this.a1 * s1 + this.a2 * s2);
            return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
        }
    }
    // A one-pole lowpass (smoothing, damping)
    const onePole = (fc, sr) => 1 - Math.exp(-TAU * fc / (sr || SR));
    /* }}} */

    /* {{{ Oversampling: half-band FIR stages (Kaiser windowed sinc), each up and down by 2 */
    function bessel0(x) {
        let s = 1, t = 1;
        for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; if (t < 1e-12 * s) break; }
        return s;
    }
    // A half-band lowpass of N taps (N = 4k + 3): every other tap is 0 but the center one
    function halfBand(N, beta) {
        const h = new Float64Array(N), c = (N - 1) / 2, i0 = bessel0(beta);
        let sum = 0;
        for (let i = 0; i < N; i++) {
            const t = i - c, x = 0.5 * t;
            const sinc = t == 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
            const r = t / c, w = bessel0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0;
            h[i] = 0.5 * sinc * w;
            if (Math.abs(t) > 0 && (t % 2) == 0) h[i] = 0;
            sum += h[i];
        }
        for (let i = 0; i < N; i++) h[i] /= sum;
        return h;
    }
    /* One stage: up(in, n, out) writes 2n samples, down(in, 2n, out) writes n. The histories are doubled (each
       sample written twice) so that a window never wraps. */
    class HalfBandStage {
        constructor(N, beta) {
            const h = halfBand(N, beta);
            this.N = N; this.c = (N - 1) / 2;
            // Up: even outputs use the even taps on the input history, odd outputs the center tap
            const even = [];
            for (let j = 0; j < N; j += 2) even.push(h[j] * 2);
            this.ue = new Float64Array(even);
            this.L = even.length;
            this.uh = new Float64Array(this.L * 2);
            this.up_ = 0;
            this.oddDelay = (this.c - 1) / 2;
            // Down: the nonzero taps on the history at the double rate
            const taps = [], coef = [];
            for (let j = 0; j < N; j++) if (h[j] != 0) { taps.push(j); coef.push(h[j]); }
            this.dt = new Int32Array(taps); this.dc = new Float64Array(coef);
            this.dh = new Float64Array(N * 2);
            this.dp = 0;
        }
        up(src, n, dst) {
            const ue = this.ue, L = this.L, h = this.uh, od = this.oddDelay;
            let p = this.up_;
            for (let i = 0; i < n; i++) {
                p = p == 0 ? L - 1 : p - 1;
                h[p] = h[p + L] = src[i];
                // h[p] is the newest, h[p + k] the one k samples before
                let acc = 0;
                for (let k = 0; k < L; k++) acc += ue[k] * h[p + k];
                dst[2 * i] = acc;
                dst[2 * i + 1] = h[p + od];
            }
            this.up_ = p;
        }
        down(src, n2, dst) {
            const N = this.N, h = this.dh, t = this.dt, c = this.dc, m = t.length;
            let p = this.dp;
            // the output is taken on the even phase (the newest sample is src[i]): a delay of c samples at the
            // higher rate, so up and down together delay by an integer number of samples of the lower rate
            for (let i = 0, o = 0; i < n2; i += 2, o++) {
                p = p == 0 ? N - 1 : p - 1; h[p] = h[p + N] = src[i];
                let acc = 0;
                for (let k = 0; k < m; k++) acc += c[k] * h[p + t[k]];
                dst[o] = acc;
                p = p == 0 ? N - 1 : p - 1; h[p] = h[p + N] = src[i + 1];
            }
            this.dp = p;
        }
        // In samples of the lower rate, up and down
        get latency() { return (this.N - 1) / 2; }
        reset() { this.uh.fill(0); this.dh.fill(0); }
    }
    /* 2^stages times: the first stage (the one at the lowest rate) is the steep one. Up and down, stage s delays
       by c_s / 2^s samples of the base rate (c, the center of its filter, is odd): 35 + 5.5 + 2.25. A delay at
       the top rate pads every factor to the same OS_LATENCY, so changing the factor doesn't move the sound and
       the dry signal (bypass, mix, loudness match) is aligned to the sample. */
    const STAGE_SPECS = [[71, 9.0], [23, 8.0], [19, 8.0]];
    const OS_LATENCY = 43;
    // The distortion of the colour section: 4x, shorter filters (17 + 3.5 samples, padded to 21)
    const DIST_SPECS = [[35, 8.0], [15, 7.0]], DIST_LATENCY = 21;
    class Oversampler {
        constructor(stages, maxn, specs, lat) {
            specs = specs || STAGE_SPECS;
            this.lat = lat || OS_LATENCY;
            this.k = stages;
            this.stages = [];
            for (let s = 0; s < stages; s++) this.stages.push(new HalfBandStage(specs[s][0], specs[s][1]));
            this.bufs = [];
            for (let s = 0; s <= stages; s++) this.bufs.push(new Float64Array(maxn << s));
            this.factor = 1 << stages;
            let l = 0;
            for (let s = 0; s < stages; s++) l += this.stages[s].c / (1 << s);
            this.pad = Math.round((this.lat - l) * this.factor);
            this.ring = new Float64Array(128); this.rp = 0;
        }
        // in: n samples -> the buffer of n * factor samples (returned), already delayed by the pad
        up(src, n) {
            const top = this.bufs[this.k];
            if (this.k == 0) for (let i = 0; i < n; i++) top[i] = src[i];
            else {
                this.stages[0].up(src, n, this.bufs[1]);
                for (let s = 1; s < this.k; s++) this.stages[s].up(this.bufs[s], n << s, this.bufs[s + 1]);
            }
            const d = this.pad, m = n << this.k, ring = this.ring;
            if (d > 0) {
                let rp = this.rp;
                for (let i = 0; i < m; i++) {
                    ring[rp] = top[i];
                    top[i] = ring[(rp - d) & 127];
                    rp = (rp + 1) & 127;
                }
                this.rp = rp;
            }
            return top;
        }
        // the buffer given by up() (processed in place) -> n samples in dst
        down(n, dst) {
            if (this.k == 0) { const b = this.bufs[0]; for (let i = 0; i < n; i++) dst[i] = b[i]; return; }
            for (let s = this.k - 1; s >= 1; s--) this.stages[s].down(this.bufs[s + 1], n << (s + 1), this.bufs[s]);
            this.stages[0].down(this.bufs[1], n << 1, dst);
        }
        // Samples of the base rate, up and down
        get latency() { return this.lat; }
        reset() { for (const s of this.stages) s.reset(); this.ring.fill(0); }
    }
    /* }}} */

    /* {{{ The tubes: Koren's equations, solved on a load line into a table of the plate voltage by grid voltage */
    const TUBES = {
        // A small signal triode, high mu: common cathode, plate resistor
        "12AX7": { kind: "triode", mu: 100, ex: 1.4, kg1: 1060, kp: 600, kvb: 300, B: 250, R: 100e3, bias: -1.5, gmin: -12, gmax: 2, block: 0.5 },
        // The alternate triode: low mu, more headroom, softer
        "12AU7": { kind: "triode", mu: 21.5, ex: 1.3, kg1: 1180, kp: 84, kvb: 300, B: 250, R: 22e3, bias: -6.5, gmin: -30, gmax: 2, block: 0.4 },
        // A power pentode, single ended: an AC load line through its quiescent point (output transformer)
        "EL84": { kind: "pentode", mu: 19, ex: 1.35, kg1: 380, kp: 600, kvb: 300, B: 250, G2: 250, R: 5200, bias: -7.3, gmin: -40, gmax: 3, block: 0.3 },
        // The alternate pentode: a small signal one (sharper knee at a lower current)
        "EF86": { kind: "pentode", mu: 38, ex: 1.35, kg1: 2400, kp: 450, kvb: 120, B: 250, G2: 140, R: 100e3, bias: -2.0, gmin: -14, gmax: 2, block: 0.35 }
    };
    const TABLE = 4096;
    function plateCurrent(t, vg, vp) {
        if (t.kind == "triode") {
            const e1 = vp / t.kp * Math.log1p(Math.exp(t.kp * (1 / t.mu + vg / Math.sqrt(t.kvb + vp * vp))));
            return e1 > 0 ? 2 * Math.pow(e1, t.ex) / t.kg1 : 0;
        }
        const e1 = t.G2 / t.kp * Math.log1p(Math.exp(t.kp * (1 / t.mu + vg / t.G2)));
        return e1 > 0 ? 2 * Math.pow(e1, t.ex) / t.kg1 * Math.atan(Math.max(vp, 0) / t.kvb) : 0;
    }
    function solvePlate(t, vg, vq, iq) {
        // triode: vp = B - Ip R (DC load line); pentode: vp = Vq - (Ip - Iq) R (AC load line), up to 2 Vq
        let lo = 0, hi = t.kind == "triode" ? t.B : 2 * vq + iq * t.R;
        for (let i = 0; i < 48; i++) {
            const vp = 0.5 * (lo + hi), ip = plateCurrent(t, vg, vp);
            const f = t.kind == "triode" ? vp - (t.B - ip * t.R) : vp - (vq - (ip - iq) * t.R);
            if (f > 0) hi = vp; else lo = vp;
        }
        return 0.5 * (lo + hi);
    }
    function buildTube(name) {
        const t = TUBES[name], T = new Float64Array(TABLE + 1);
        // Quiescent point of the pentode (its AC load line passes there)
        const vq = t.B, iq = t.kind == "pentode" ? plateCurrent(t, t.bias, t.B) : 0;
        for (let i = 0; i <= TABLE; i++) T[i] = solvePlate(t, t.gmin + (t.gmax - t.gmin) * i / TABLE, vq, iq);
        return { name, t, T, gmin: t.gmin, scale: TABLE / (t.gmax - t.gmin), block: t.block, bias: t.bias };
    }
    const TABLES = {};
    for (const k in TUBES) TABLES[k] = buildTube(k);
    function look(tb, g) {
        let x = (g - tb.gmin) * tb.scale;
        if (x < 0) x = 0; else if (x > TABLE - 1e-6) x = TABLE - 1e-6;
        const i = x | 0, f = x - i, T = tb.T;
        return T[i] + (T[i + 1] - T[i]) * f;
    }
    /* A stage: the grid voltage is the signal (volts) plus the bias plus what the coupling capacitor holds. Over
       0 V the grid conducts: it can hardly go higher (vgc), and the current charges the capacitor, which moves
       the bias down until it discharges (memory). Output: the plate voltage around its rest value, divided by
       the small signal gain and the input scale, so a quiet signal comes out at its level (inverted back). */
    class TubeStage {
        constructor(name) {
            this.shift = 0;           // volts held by the coupling capacitor
            this.sag = 0;             // envelope of the current (pentode supply)
            this.setTube(name);
            this.drive = 0; this.biasK = 0;
            this.update(0, 0);
        }
        setTube(name) { this.tb = TABLES[name]; this.kind = this.tb.t.kind; }
        // drive: 0..10, bias: -1 (hot) .. 1 (cold)
        update(drive, bias) {
            const tb = this.tb;
            this.drive = drive; this.biasK = bias;
            this.bias = tb.bias * (1 + 0.5 * bias);
            // volts of grid for a signal of 1: from a whisper to well over the bias
            this.vin = Math.abs(tb.bias) * (0.03 + 0.42 * Math.pow(drive / 10, 1.6) * 10);
            const e = 1e-3;
            const g0 = (look(tb, this.bias + e) - look(tb, this.bias - e)) / (2 * e);
            this.vrest = look(tb, this.bias);
            this.norm = 1 / (-g0 * this.vin);
        }
        // Per sample at the oversampled rate (relax and kc are per sample at that rate)
        run(x, relax, kc, vgc, sagK) {
            let g = x * this.vin * (1 - this.sag * sagK) + this.bias + this.shift;
            if (g > 0) { this.shift -= g * kc * this.tb.block; g = vgc * Math.tanh(g / vgc); }
            this.shift *= relax;
            const y = (look(this.tb, g) - this.vrest) * this.norm;
            return y;
        }
        // The static curve (no memory): the displays
        curve(x) {
            let g = x * this.vin + this.bias;
            if (g > 0) g = 0.6 * Math.tanh(g / 0.6);
            return (look(this.tb, g) - this.vrest) * this.norm;
        }
    }
    /* }}} */

    /* {{{ Parameters */
    // name: [default, min, max]. The UI reads this list (rack.params).
    const PARAMS = {
        "source": [0, 0, 1],                     // 0 the input, 1 the built-in loop
        "loop.level": [0, -24, 6], "loop.play": [1, 0, 1],
        "tube.on": [1, 0, 1], "tube.ms": [1, 0, 1], "tube.link": [0, 0, 1],
        "tube.density": [0, -1, 1], "tube.calib": [1, 0, 2], "tube.mono": [20, 20, 2000], "tube.width": [1, 0, 4],
        "tube.mix": [1, 0, 1], "tube.out": [0, -12, 12], "tube.os": [3, 0, 3],
        "colour.on": [1, 0, 1], "colour.magnitude": [1, 0, 1],
        "noise.on": [1, 0, 1], "noise.amount": [0.3, 0, 1], "noise.type": [0, 0, 3], "noise.tone": [0, -1, 1], "noise.follow": [0, 0, 1], "noise.duck": [0, 0, 1], "noise.flux": [0, 0, 1],
        "wobble.on": [1, 0, 1], "wobble.amount": [0.3, 0, 1], "wobble.balance": [0.3, 0, 1], "wobble.wowRate": [0.6, 0.1, 4], "wobble.flutterRate": [9, 3, 25], "wobble.stereo": [0.3, 0, 1], "wobble.mix": [1, 0, 1], "wobble.flux": [0, 0, 1],
        "distort.on": [1, 0, 1], "distort.amount": [0.3, 0, 1], "distort.type": [0, 0, 1], "distort.focus": [0, -1, 1], "distort.mix": [1, 0, 1], "distort.flux": [0, 0, 1],
        "digital.on": [0, 0, 1], "digital.amount": [0.3, 0, 1], "digital.balance": [0.5, 0, 1], "digital.smooth": [1, 0, 1], "digital.mix": [1, 0, 1], "digital.flux": [0, 0, 1],
        "space.on": [1, 0, 1], "space.type": [0, 0, 4], "space.amount": [0.2, 0, 1], "space.decay": [0.4, 0, 1], "space.predelay": [12, 0, 120], "space.focus": [0.5, 0, 1], "space.stereo": [0.8, 0, 1], "space.flux": [0, 0, 1],
        "magnetic.on": [1, 0, 1], "magnetic.amount": [0.3, 0, 1], "magnetic.balance": [0.3, 0, 1], "magnetic.rate": [0.6, 0.05, 4], "magnetic.dropouts": [0.3, 0, 1], "magnetic.stereo": [0.3, 0, 1], "magnetic.flux": [0, 0, 1],
        "eq.lowcut": [20, 20, 1000], "eq.highcut": [20000, 1000, 20000], "eq.tone": [0, -1, 1], "eq.width": [1, 0, 2], "eq.gain": [0, -18, 18], "eq.in": [0, -18, 18],
        "bypass": [0, 0, 1], "match": [1, 0, 1], "out.gain": [0, -24, 12],
        "ext.latency": [0, 0, 6000], "gate": [1, 0, 1],          // processBack(): set by the host
        "master.js": [0, 0, 1]   // processBack(): the EQ and the multiband in JS (else the host's native nodes do them)
    };
    for (const c of ["m", "s"]) {
        PARAMS["tube." + c + ".on"] = [1, 0, 1];
        PARAMS["tube." + c + ".pentode"] = [3, 0, 10];
        PARAMS["tube." + c + ".triode"] = [3, 0, 10];
        PARAMS["tube." + c + ".bias"] = [0, -1, 1];
        PARAMS["tube." + c + ".alt"] = [0, 0, 1];
        PARAMS["tube." + c + ".sat"] = [0, 0, 10];       // focused saturation: dB of emphasis at freq
        PARAMS["tube." + c + ".freq"] = [1500, 20, 20000];
        PARAMS["tube." + c + ".q"] = [0.5, 0.1, 1];
        PARAMS["tube." + c + ".air"] = [0, 0, 10];
        PARAMS["tube." + c + ".out"] = [0, -12, 12];
        PARAMS["tube." + c + ".solo"] = [0, 0, 1];
    }
    const P = {};
    for (const k in PARAMS) P[k] = PARAMS[k][0];
    let dirty = true;
    /* }}} */

    /* {{{ Tube channel (mid, side or left, right) */
    const MAXOS = 3;
    class TubeChannel {
        constructor(name) {
            this.name = name;
            this.os = [];
            for (let k = 0; k <= MAXOS; k++) this.os.push(new Oversampler(k, MAXN));
            this.pent = new TubeStage("EL84");
            this.tri = new TubeStage("12AX7");
            this.pre = new Biquad(); this.post = new Biquad();       // focused saturation: emphasis and its inverse
            this.cpre = new Biquad(); this.cpost = new Biquad();     // calibration (dark, bright)
            this.air = new Biquad();
            this.dc = 0; this.dcy = 0;
            this.tmp = new Float64Array(MAXN);
            this.env = 0;
            this.glowP = 0; this.glowT = 0;      // average grid excursion of each stage, for the tube windows
            this.lastIn = 0; this.lastOut = 0;   // levels for the dots on the transfer curves
        }
        update(c, oskey) {
            const q = "tube." + c + ".";
            this.on = P["tube.on"] > 0.5 && P[q + "on"] > 0.5;
            const alt = P[q + "alt"] > 0.5;
            this.pent.setTube(alt ? "EF86" : "EL84");
            this.tri.setTube(alt ? "12AU7" : "12AX7");
            this.pent.update(P[q + "pentode"], P[q + "bias"]);
            this.tri.update(P[q + "triode"], -P[q + "bias"] * 0.5);
            const sat = P[q + "sat"] * 1.2, f = P[q + "freq"], bw = 0.3 + P[q + "q"] * 3;
            this.pre.set("peak", f, 1 / bw, sat); this.post.set("peak", f, 1 / bw, -sat);
            const cal = P["tube.calib"] | 0;
            if (cal == 0) { this.cpre.set("ls", 250, 0.7, 4); this.cpost.set("ls", 250, 0.7, -4); }
            else if (cal == 2) { this.cpre.set("hs", 4000, 0.7, 4); this.cpost.set("hs", 4000, 0.7, -4); }
            else { this.cpre.set("x"); this.cpost.set("x"); }
            this.air.set("hs", 11000, 0.6, P[q + "air"] * 0.8);
            this.gain = db(P[q + "out"]);
            this.mix = P["tube.mix"];
            this.osk = oskey;
            const sr8 = SR * (1 << oskey);
            this.relax = Math.exp(-1 / (0.08 * sr8));
            this.kc = 0.5 / (0.08 * sr8) * 4;
            this.sagA = Math.exp(-1 / (0.03 * sr8));
        }
        process(x, n) {
            if (!this.on) {
                // the oversampler latency is kept, bypassed or not (so switching doesn't move the sound)
                const o = this.os[this.osk], b = o.up(x, n);
                o.down(n, this.tmp);
                for (let i = 0; i < n; i++) x[i] = this.tmp[i];
                this.glowP *= 0.9; this.glowT *= 0.9;
                return;
            }
            const pre = this.pre, cpre = this.cpre;
            let inPk = 0;
            for (let i = 0; i < n; i++) { const v = cpre.run(pre.run(x[i])); this.tmp[i] = v; const a = v < 0 ? -v : v; if (a > inPk) inPk = a; }
            const o = this.os[this.osk], b = o.up(this.tmp, n), m = n << this.osk;
            const P1 = this.pent, T1 = this.tri, relax = this.relax, kc = this.kc, sagA = this.sagA, mix = this.mix, dry = 1 - mix;
            let gp = 0, gt = 0, outPk = 0, sag = P1.sag;
            for (let i = 0; i < m; i++) {
                const v = b[i];
                const y1 = P1.run(v, relax, kc, 0.6, 0.35);
                // supply sag of the pentode: follows its output (its current)
                const a1 = y1 < 0 ? -y1 : y1;
                sag = sag * sagA + (1 - sagA) * a1 * 0.5;
                P1.sag = sag > 0.9 ? 0.9 : sag;
                const y2 = -T1.run(-y1, relax, kc, 0.6, 0);
                gp += a1; gt += y2 < 0 ? -y2 : y2;
                const y = y2 * mix + v * dry;
                b[i] = y;
            }
            o.down(n, this.tmp);
            const post = this.post, cpost = this.cpost, air = this.air, g = this.gain;
            // DC blocker (the output coupling capacitor), 8 Hz
            const R = 1 - TAU * 8 / SR;
            let dc = this.dc, dcy = this.dcy;
            for (let i = 0; i < n; i++) {
                const v = air.run(cpost.run(post.run(this.tmp[i])));
                const y = v - dc + R * dcy;
                dc = v; dcy = y;
                const out = y * g;
                x[i] = out;
                const a = out < 0 ? -out : out; if (a > outPk) outPk = a;
            }
            this.dc = dc; this.dcy = dcy;
            const k = 1 / m;
            this.glowP = this.glowP * 0.7 + 0.3 * gp * k * P1.drive / 10 * 3;
            this.glowT = this.glowT * 0.7 + 0.3 * gt * k * T1.drive / 10 * 3;
            this.lastIn = inPk; this.lastOut = outPk;
        }
        get latency() { return this.os[this.osk].latency; }
    }
    /* }}} */

    /* {{{ The tube section: M/S, density, mono maker, width */
    const tubeM = new TubeChannel("m"), tubeS = new TubeChannel("s");
    const tube = { m: tubeM, s: tubeS, env: 0, gr: 0, monoHP: new Biquad(), monoHP2: new Biquad(), bufA: new Float32Array(MAXN), bufB: new Float32Array(MAXN) };
    function tubeUpdate() {
        const osk = clamp(P["tube.os"] | 0, 0, MAXOS);
        tubeM.update("m", osk);
        tubeS.update(P["tube.link"] > 0.5 ? "m" : "s", osk);
        tube.ms = P["tube.ms"] > 0.5;
        tube.density = P["tube.density"];
        tube.width = P["tube.width"];
        tube.mono = P["tube.mono"];
        tube.monoHP.set("hp", tube.mono, 0.7071); tube.monoHP2.set("hp", tube.mono, 0.7071);
        tube.out = db(P["tube.out"]);
        tube.soloM = P["tube.m.solo"] > 0.5; tube.soloS = P["tube.s.solo"] > 0.5;
        tube.atk = Math.exp(-1 / (0.008 * SR)); tube.rel = Math.exp(-1 / (0.15 * SR));
    }
    function tubeProcess(L, R, n) {
        const A = tube.bufA, B = tube.bufB, ms = tube.ms;
        for (let i = 0; i < n; i++) {
            const l = L[i], r = R[i];
            if (ms) { A[i] = (l + r) * 0.5; B[i] = (l - r) * 0.5; } else { A[i] = l; B[i] = r; }
        }
        tubeM.process(A, n);
        tubeS.process(B, n);
        // Density: positive compresses (soft knee, 2.5:1 at most), negative expands the peaks
        const d = tube.density, atk = tube.atk, rel = tube.rel, w = tube.width, out = tube.out;
        const mono = ms && tube.mono > 21;
        let env = tube.env, grMax = 0;
        for (let i = 0; i < n; i++) {
            let a = A[i], b = B[i];
            if (mono) b = tube.monoHP2.run(tube.monoHP.run(b));
            b *= w;
            let l, r;
            if (ms) { l = a + b; r = a - b; } else { l = a; r = b; }
            if (tube.soloM) { l = r = a; } else if (tube.soloS) { l = b; r = -b; }
            if (d != 0) {
                const lv = Math.max(l < 0 ? -l : l, r < 0 ? -r : r);
                env = lv > env ? atk * env + (1 - atk) * lv : rel * env + (1 - rel) * lv;
                const edb = 20 * Math.log10(env + 1e-9);
                // threshold -24 dBFS, knee 12 dB
                const over = edb + 24;
                const k = over <= -6 ? 0 : (over >= 6 ? over : (over + 6) * (over + 6) / 24);
                let gdb = d > 0 ? -k * (1 - 1 / (1 + 1.5 * d)) : k * (-d) * 0.25;
                const gg = Math.pow(10, gdb / 20);
                if (-gdb > grMax) grMax = -gdb;
                l *= gg; r *= gg;
            }
            L[i] = l * out; R[i] = r * out;
        }
        tube.env = env;
        tube.gr = grMax;
    }
    /* }}} */

    /* {{{ Colour: six modules, a magnitude, a flux each, a tone EQ */
    // Flux: a slow random walk in [-1, 1] per module
    class Flux {
        constructor() { this.v = 0; this.t = 0; this.next = 0; }
        step(n) {
            this.next -= n;
            if (this.next <= 0) { this.t = rnds(); this.next = SR * (1 + rnd() * 3); }
            this.v += (this.t - this.v) * (1 - Math.exp(-n / (SR * 0.8)));
            return this.v;
        }
    }
    const DELAY = 8192;            // samples of the wobble delay line (power of 2)
    const col = {
        flux: { noise: new Flux(), wobble: new Flux(), distort: new Flux(), digital: new Flux(), space: new Flux(), magnetic: new Flux() },
        amt: { noise: 0, wobble: 0, distort: 0, digital: 0, space: 0, magnetic: 0 },
        // noise
        nTone: [new Biquad(), new Biquad()], nTone2: [new Biquad(), new Biquad()],
        hissHS: [new Biquad(), new Biquad()], hissLP: [new Biquad(), new Biquad()],
        clickBP: [new Biquad(), new Biquad()], popLP: [new Biquad(), new Biquad()], surfBP: [new Biquad(), new Biquad()],
        rumbleLP: new Biquad(), rumbleLP2: new Biquad(),
        click: [0, 0], clickK: [0, 0], pop: [0, 0], popK: [0, 0], rpm: 0, humPh: 0, env: 0,
        // wobble
        dl: [new Float32Array(DELAY), new Float32Array(DELAY)], dw: 0, wowPh: [0, 0.25], flPh: [0, 0.4], drift: [0, 0], driftT: [0, 0],
        // distort (4x)
        dos: [new Oversampler(2, MAXN, DIST_SPECS, DIST_LATENCY), new Oversampler(2, MAXN, DIST_SPECS, DIST_LATENCY)], ddl: [new Float32Array(64), new Float32Array(64)], ddp: 0, dpre: [new Biquad(), new Biquad()], dpost: [new Biquad(), new Biquad()],
        dpair: new TubeStage("12AX7"), hyst: [0, 0], dprev: [0, 0], dtmp: new Float64Array(MAXN),
        // digital
        hold: [0, 0], ph: 0, aaPre: [[new Biquad(), new Biquad()], [new Biquad(), new Biquad()]], aaPost: [[new Biquad(), new Biquad()], [new Biquad(), new Biquad()]],
        // space: 8 line FDN
        fdn: [], fdnLen: new Int32Array(8), fdnPos: new Int32Array(8), fdnG: new Float64Array(8), fdnLP: new Float64Array(8), fdnOut: new Float64Array(8),
        pd: new Float32Array(16384), pdPos: 0,
        // magnetic
        wearLP: [new Biquad(), new Biquad()], wearLP2: [new Biquad(), new Biquad()], drop: [0, 0], dropT: [0, 0], dropLen: [0, 0], dropDepth: [0, 0], magPh: 0,
        // tone EQ
        lc: [new Biquad(), new Biquad()], hc: [new Biquad(), new Biquad()], tLo: [new Biquad(), new Biquad()], tHi: [new Biquad(), new Biquad()],
        dtL: new Float64Array(MAXN), dtR: new Float64Array(MAXN)
    };
    const COLOUR_KEYS = ["noise", "wobble", "distort", "digital", "space", "magnetic"].map((k) => ({ name: k, on: k + ".on", amount: k + ".amount", flux: k + ".flux" }));
    const FDN_PRIMES = [1031, 1153, 1277, 1381, 1499, 1613, 1753, 1889];
    for (let i = 0; i < 8; i++) col.fdn.push(new Float32Array(8192));
    let lastCoefAt = -1;
    function colourUpdate() {
        // what doesn't move with flux
        for (let c = 0; c < 2; c++) {
            col.hissHS[c].set("hs", 4000, 0.7, 6); col.hissLP[c].set("lp", 15000, 0.7);
            col.clickBP[c].set("bp", 3200, 0.8); col.popLP[c].set("lp", 700, 0.7); col.surfBP[c].set("bp", 2500, 0.5);
            const t = P["noise.tone"];
            col.nTone[c].set("ls", 900, 0.7, -t * 9); col.nTone2[c].set("hs", 900, 0.7, t * 9);
            const f = P["distort.focus"];
            col.dpre[c].set("peak", 700 * Math.pow(6, f), 0.7, 9); col.dpost[c].set("peak", 700 * Math.pow(6, f), 0.7, -9);
            col.lc[c].set("hp", P["eq.lowcut"], 0.7071); col.hc[c].set("lp", P["eq.highcut"], 0.7071);
            col.tLo[c].set("ls", 800, 0.6, -P["eq.tone"] * 6); col.tHi[c].set("hs", 800, 0.6, P["eq.tone"] * 6);
        }
        col.rumbleLP.set("lp", 35, 0.7); col.rumbleLP2.set("lp", 35, 0.7);
        // FDN
        const decay = P["space.decay"], rt = 0.25 + 4.5 * decay * decay, size = 0.6 + 0.6 * decay;
        for (let i = 0; i < 8; i++) {
            const len = Math.min(8191, Math.round(FDN_PRIMES[i] * size * SR / 48000));
            col.fdnLen[i] = len;
            col.fdnG[i] = Math.pow(10, -3 * len / (SR * rt));
        }
        col.damp = onePole(1500 + 14000 * P["space.focus"] * P["space.focus"]);
        lastCoefAt = -1;
    }
    // Coefficients that follow the amounts (with flux): once per block
    function colourCoefs(amt) {
        const dig = amt.digital, bal = P["digital.balance"];
        col.rate = SR * Math.pow(2, -dig * (1 - bal) * 2 * 5);
        col.bits = 16 - dig * bal * 2 * 14;
        if (col.rate > SR * 0.999) col.rate = SR;
        if (col.bits > 16) col.bits = 16; if (col.bits < 1.5) col.bits = 1.5;
        if (P["digital.smooth"] > 0.5 && col.rate < SR) {
            const fc = col.rate * 0.45;
            for (let c = 0; c < 2; c++) {
                col.aaPre[c][0].set("lp", fc, 0.5412); col.aaPre[c][1].set("lp", fc, 1.3066);
                col.aaPost[c][0].set("lp", fc, 0.5412); col.aaPost[c][1].set("lp", fc, 1.3066);
            }
        }
        const m = amt.magnetic, wear = m * (1 - P["magnetic.balance"]);
        const fc = 19000 * Math.pow(0.12, wear);
        for (let c = 0; c < 2; c++) { col.wearLP[c].set("lp", fc, 0.6); col.wearLP2[c].set("lp", fc * 1.3, 0.6); }
    }
    function colourProcess(L, R, n) {
        const mag = P["colour.magnitude"], amt = col.amt;
        for (let j = 0; j < 6; j++) {
            const K = COLOUR_KEYS[j], k = K.name;
            const f = col.flux[k].step(n);
            amt[k] = P[K.on] > 0.5 ? clamp(P[K.amount] * mag * (1 + P[K.flux] * f * 0.8), 0, 1) : 0;
        }
        colourCoefs(amt);
        const X = [L, R];
        // input envelope (noise follow and duck)
        let env = col.env;
        const ea = Math.exp(-1 / (0.05 * SR));

        /* Noise */
        const na = amt.noise;
        if (na > 0) {
            const type = P["noise.type"] | 0, level = db(-62 + 46 * na), fol = P["noise.follow"], duck = P["noise.duck"];
            const clickRate = (4 + 70 * na * na) / SR, popRate = (0.1 + 0.8 * na) / SR;
            const rumbleA = Math.exp(-1 / (0.0008 * SR));
            for (let i = 0; i < n; i++) {
                const lv = Math.max(Math.abs(L[i]), Math.abs(R[i]));
                env = env * ea + (1 - ea) * lv;
                let g = level * ((1 - fol) + fol * Math.min(1, env * 6)) * (1 - duck * Math.min(1, env * 5));
                let nl = 0, nr = 0;
                if (type == 0) {
                    // vinyl: clicks, pops, the surface, the rumble of the turntable (33 rpm)
                    for (let c = 0; c < 2; c++) {
                        if (rnd() < clickRate) { col.click[c] = rnds() * Math.pow(rnd(), 2.5) * 6; col.clickK[c] = Math.exp(-1 / ((0.00008 + rnd() * 0.0004) * SR)); }
                        if (rnd() < popRate * 0.5) { col.pop[c] = rnds() * (2 + rnd() * 6); col.popK[c] = Math.exp(-1 / ((0.001 + rnd() * 0.002) * SR)); }
                        const ck = col.clickBP[c].run(col.click[c]); col.click[c] *= col.clickK[c];
                        const pk = col.popLP[c].run(col.pop[c]); col.pop[c] *= col.popK[c];
                        const sf = col.surfBP[c].run(rnds()) * 0.08;
                        const v = ck + pk + sf;
                        if (c == 0) nl = v; else nr = v;
                    }
                    col.rpm += 0.5555 / SR;
                    if (col.rpm > 1) col.rpm -= 1;
                    const rm = col.rumbleLP2.run(col.rumbleLP.run(rnds())) * 6 * (0.6 + 0.4 * Math.sin(TAU * col.rpm));
                    nl += rm; nr += rm;
                } else if (type == 1) {
                    // tape: hiss with its pre-emphasis, modulated by the signal
                    const mod = 1 + 2 * Math.min(1, env * 4);
                    nl = col.hissLP[0].run(col.hissHS[0].run(rnds())) * 0.25 * mod;
                    nr = col.hissLP[1].run(col.hissHS[1].run(rnds())) * 0.25 * mod;
                } else if (type == 2) {
                    nl = rnds() * 0.3; nr = rnds() * 0.3;
                } else {
                    // hum: 50 Hz and its harmonics, a little rectified buzz
                    col.humPh += 50 / SR; if (col.humPh > 1) col.humPh -= 1;
                    const p = TAU * col.humPh;
                    const h = Math.sin(p) + 0.5 * Math.sin(2 * p) + 0.3 * Math.sin(3 * p) + 0.15 * Math.abs(Math.sin(p)) * Math.sin(20 * p) * 0.3;
                    nl = nr = h * 0.35;
                }
                nl = col.nTone2[0].run(col.nTone[0].run(nl));
                nr = col.nTone2[1].run(col.nTone[1].run(nr));
                L[i] += nl * g; R[i] += nr * g;
            }
        } else {
            for (let i = 0; i < n; i++) env = env * ea + (1 - ea) * Math.max(Math.abs(L[i]), Math.abs(R[i]));
        }
        col.env = env;

        /* Wobble: a delay modulated by wow, flutter and a random drift; cubic interpolation */
        const wa = amt.wobble;
        if (wa > 0 || col.wobbleWas) {
            col.wobbleWas = wa > 0;
            const bal = P["wobble.balance"], mix = P["wobble.mix"], st = P["wobble.stereo"];
            const wowD = wa * (1 - bal) * 0.006 * SR, flD = wa * bal * 0.0004 * SR, base = 0.0125 * SR;
            const wi = P["wobble.wowRate"] / SR, fi = P["wobble.flutterRate"] / SR;
            let w = col.dw;
            for (let i = 0; i < n; i++) {
                col.dl[0][w] = L[i]; col.dl[1][w] = R[i];
                for (let c = 0; c < 2; c++) {
                    col.wowPh[c] += wi * (c ? 1 + 0.07 * st : 1); if (col.wowPh[c] > 1) col.wowPh[c] -= 1;
                    col.flPh[c] += fi * (c ? 1 + 0.13 * st : 1); if (col.flPh[c] > 1) col.flPh[c] -= 1;
                    if ((i & 63) == 0) {
                        if (rnd() < 64 / SR * 1.5) col.driftT[c] = rnds();
                        col.drift[c] += (col.driftT[c] - col.drift[c]) * 0.002;
                    }
                    const ph = c ? st * 0.25 : 0;
                    const d = base + wowD * (0.5 + 0.35 * Math.sin(TAU * (col.wowPh[c] + ph)) + 0.15 * col.drift[c])
                        + flD * (0.5 + 0.5 * Math.sin(TAU * (col.flPh[c] + ph)));
                    let rp = w - d;
                    while (rp < 0) rp += DELAY;
                    const i1 = rp | 0, f = rp - i1, buf = col.dl[c];
                    const y0 = buf[(i1 - 1 + DELAY) & (DELAY - 1)], y1 = buf[i1 & (DELAY - 1)], y2 = buf[(i1 + 1) & (DELAY - 1)], y3 = buf[(i1 + 2) & (DELAY - 1)];
                    // reads backwards in time from i1: the sample at rp is between y1 (older) and y2? the line is
                    // written forward, so index i1 is older than i1 + 1: interpolate from y1 to y2
                    const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
                    const v = ((c3 * f + c2) * f + c1) * f + y1;
                    const dry = c ? R[i] : L[i];
                    const o = dry * (1 - mix) + v * mix;
                    if (c) R[i] = o; else L[i] = o;
                }
                w = (w + 1) & (DELAY - 1);
            }
            col.dw = w;
        }

        /* Distortion: 4x oversampled. The section always delays by DIST_LATENCY (on or off, and the dry part of
           the mix), so that it can be switched without moving the sound. */
        const da = amt.distort;
        {
            const type = P["distort.type"] | 0, mix = da > 0 ? P["distort.mix"] : 0;
            const pair = col.dpair;
            if (da > 0) pair.update(da * 10, 0);
            const drive = 0.5 + da * 12;
            const p0 = col.ddp, starting = da > 0 && !col.distOn;
            col.distOn = da > 0;
            for (let c = 0; c < 2; c++) {
                const x = X[c], t = col.dtmp, pre = col.dpre[c], post = col.dpost[c], dl = col.ddl[c];
                if (da > 0) {
                    // from off to on: no old samples left in the filters
                    if (starting) { col.dos[c].reset(); col.hyst[c] = col.dprev[c] = 0; pre.reset(); post.reset(); }
                    for (let i = 0; i < n; i++) t[i] = pre.run(x[i]);
                    const o = col.dos[c], b = o.up(t, n), m = n << 2;
                    if (type == 0) {
                        // push-pull: the two halves of a 12AX7 pair, a 4 % imbalance
                        const vin = pair.vin, bias = pair.bias, tb = pair.tb, nm = pair.norm * 0.5;
                        for (let i = 0; i < m; i++) {
                            const g = b[i] * vin;
                            let ga = bias + g, gb = bias - g * 0.96;
                            if (ga > 0) ga = 0.6 * Math.tanh(ga / 0.6);
                            if (gb > 0) gb = 0.6 * Math.tanh(gb / 0.6);
                            b[i] = (look(tb, ga) - look(tb, gb)) * nm;
                        }
                    } else {
                        // tape: the magnetization follows a saturating curve, later on the way down than up
                        let h = col.hyst[c], prev = col.dprev[c];
                        const kUp = 0.35, kDown = 0.22, k = 1 / Math.tanh(drive);
                        for (let i = 0; i < m; i++) {
                            const xin = b[i] * drive;
                            h += (Math.tanh(xin) - h) * (xin >= prev ? kUp : kDown);
                            prev = xin;
                            b[i] = h * k;
                        }
                        col.hyst[c] = h; col.dprev[c] = prev;
                    }
                    o.down(n, t);
                    for (let i = 0; i < n; i++) t[i] = post.run(t[i]);
                }
                let p = p0;
                for (let i = 0; i < n; i++) {
                    dl[p] = x[i];
                    const dry = dl[(p - DIST_LATENCY) & 63];
                    x[i] = da > 0 ? dry * (1 - mix) + t[i] * mix : dry;
                    p = (p + 1) & 63;
                }
                if (c == 1) col.ddp = p;
            }
        }

        /* Digital: sample and hold at a lower rate, fewer bits; the anti-aliasing filters are a choice */
        const ga = amt.digital;
        if (ga > 0 && (col.rate < SR || col.bits < 16)) {
            const mix = P["digital.mix"], smooth = P["digital.smooth"] > 0.5 && col.rate < SR;
            const step = col.rate / SR, q = Math.pow(2, col.bits - 1);
            let ph = col.ph;
            for (let i = 0; i < n; i++) {
                ph += step;
                const take = ph >= 1;
                if (take) ph -= 1;
                for (let c = 0; c < 2; c++) {
                    const x = X[c];
                    let v = x[i];
                    if (smooth) v = col.aaPre[c][1].run(col.aaPre[c][0].run(v));
                    if (take || step >= 1) col.hold[c] = Math.round(v * q) / q;
                    let y = col.hold[c];
                    if (smooth) y = col.aaPost[c][1].run(col.aaPost[c][0].run(y));
                    x[i] = x[i] * (1 - mix) + y * mix;
                }
            }
            col.ph = ph;
        }

        /* Space: predelay, then 8 delay lines mixed by a Householder matrix, damped */
        const sa = amt.space;
        // a convolution (space.type >= 1) when the host gives a send (processFront): the predelayed signal goes out
        // to its convolver, the reverb comes back after the rack
        if (col.sendL && P["space.type"] >= 1) {
            const pd = Math.min(16383, Math.round(P["space.predelay"] * 0.001 * SR)), sL = col.sendL, sR = col.sendR, g = sa * 0.6;
            for (let i = 0; i < n; i++) {
                col.pd[col.pdPos] = (L[i] + R[i]) * 0.5;
                const v = col.pd[(col.pdPos - pd + 16384) & 16383] * g;
                col.pdPos = (col.pdPos + 1) & 16383;
                sL[i] = v; sR[i] = v;
                L[i] *= 1 - sa * 0.4; R[i] *= 1 - sa * 0.4;
            }
            col.spaceTail = 0;
        } else if (sa > 0 || col.spaceTail > 0) {
            col.spaceTail = sa > 0 ? SR * 5 : col.spaceTail - n;
            const pd = Math.min(16383, Math.round(P["space.predelay"] * 0.001 * SR)), st = P["space.stereo"], damp = col.damp;
            const fdn = col.fdn, len = col.fdnLen, pos = col.fdnPos, g = col.fdnG, lp = col.fdnLP, o = col.fdnOut;
            for (let i = 0; i < n; i++) {
                col.pd[col.pdPos] = (L[i] + R[i]) * 0.5;
                const xin = col.pd[(col.pdPos - pd + 16384) & 16383];
                col.pdPos = (col.pdPos + 1) & 16383;
                let s = 0;
                for (let k = 0; k < 8; k++) {
                    let p = pos[k] - len[k]; if (p < 0) p += 8192;
                    const v = fdn[k][p];
                    lp[k] += (v - lp[k]) * damp;
                    o[k] = lp[k] * g[k];
                    s += o[k];
                }
                s *= 0.25;
                let wl = 0, wr = 0;
                for (let k = 0; k < 8; k++) {
                    const v = o[k] - s;
                    fdn[k][pos[k]] = v + xin * ((k & 1) ? 0.35 : -0.35);
                    pos[k] = (pos[k] + 1) & 8191;
                    if (k & 1) wr += o[k]; else wl += o[k];
                }
                const mid = (wl + wr) * 0.5;
                wl = mid + (wl - mid) * st; wr = mid + (wr - mid) * st;
                L[i] = L[i] * (1 - sa * 0.4) + wl * sa * 0.6;
                R[i] = R[i] * (1 - sa * 0.4) + wr * sa * 0.6;
            }
        }

        /* Magnetic: wear (high frequencies lost), level flutter, dropouts */
        const ma = amt.magnetic;
        if (ma > 0) {
            const bal = P["magnetic.balance"], rate = P["magnetic.rate"] * (0.3 + ma) / SR, depth = P["magnetic.dropouts"], st = P["magnetic.stereo"];
            const flut = ma * bal * 0.25;
            for (let i = 0; i < n; i++) {
                col.magPh += (7 + 3 * Math.sin(col.magPh * 0.01)) / SR; if (col.magPh > 1e6) col.magPh = 0;
                const fl = 1 - flut * (0.5 + 0.5 * Math.sin(TAU * col.magPh));
                for (let c = 0; c < 2; c++) {
                    if (col.dropT[c] <= 0) {
                        if (rnd() < rate && (c == 0 || rnd() < st)) {
                            col.dropLen[c] = col.dropT[c] = (0.03 + rnd() * 0.22) * SR;
                            col.dropDepth[c] = 1 - db(-(4 + 26 * rnd()) * depth);
                            if (c == 0 && st < 1 && rnd() > st) { col.dropLen[1] = col.dropT[1] = col.dropLen[0]; col.dropDepth[1] = col.dropDepth[0]; }
                        }
                    }
                    let gdrop = 1;
                    if (col.dropT[c] > 0) {
                        const u = 1 - col.dropT[c] / col.dropLen[c];
                        gdrop = 1 - col.dropDepth[c] * 0.5 * (1 - Math.cos(TAU * u));
                        col.dropT[c]--;
                    }
                    const x = X[c];
                    const v = col.wearLP2[c].run(col.wearLP[c].run(x[i]));
                    x[i] = v * fl * gdrop;
                }
            }
        }

        /* Tone EQ */
        const wid = P["eq.width"], og = db(P["eq.gain"]);
        for (let i = 0; i < n; i++) {
            let l = col.tHi[0].run(col.tLo[0].run(col.hc[0].run(col.lc[0].run(L[i]))));
            let r = col.tHi[1].run(col.tLo[1].run(col.hc[1].run(col.lc[1].run(R[i]))));
            const m = (l + r) * 0.5, s = (l - r) * 0.5 * wid;
            L[i] = (m + s) * og; R[i] = (m - s) * og;
        }
    }
    /* }}} */

    /* {{{ Loudness (ITU-R BS.1770: K weighting, 100 ms blocks): momentary 400 ms, short term 3 s, integrated */
    class Loudness {
        constructor() {
            this.f = [[new Biquad().set("hs", 1681.974450955533, 0.7071752369554196, 3.999843853973347), new Biquad().set("hp", 38.13547087602444, 0.5003270373238773)],
                      [new Biquad().set("hs", 1681.974450955533, 0.7071752369554196, 3.999843853973347), new Biquad().set("hp", 38.13547087602444, 0.5003270373238773)]];
            this.blk = Math.round(SR * 0.1);
            this.acc = 0; this.cnt = 0;
            this.ring = new Float64Array(30); this.ri = 0; this.filled = 0;
            this.hist = new Float32Array(36000); this.hn = 0;       // 400 ms mean squares, one per 100 ms, for the integrated value
            this.M = -70; this.S = -70; this.I = -70;
        }
        run(l, r) {
            const a = this.f[0][1].run(this.f[0][0].run(l)), b = this.f[1][1].run(this.f[1][0].run(r));
            this.acc += a * a + b * b;
            if (++this.cnt >= this.blk) {
                this.ring[this.ri] = this.acc / this.cnt;
                this.ri = (this.ri + 1) % 30;
                if (this.filled < 30) this.filled++;
                this.acc = 0; this.cnt = 0;
                this.compute();
            }
        }
        compute() {
            let m = 0, s = 0;
            const nm = Math.min(4, this.filled), ns = this.filled;
            for (let k = 1; k <= ns; k++) { const v = this.ring[(this.ri - k + 30) % 30]; if (k <= nm) m += v; s += v; }
            m /= Math.max(1, nm); s /= Math.max(1, ns);
            this.M = m > 0 ? -0.691 + 10 * Math.log10(m) : -70;
            this.S = s > 0 ? -0.691 + 10 * Math.log10(s) : -70;
            if (nm == 4 && this.hn < this.hist.length) this.hist[this.hn++] = m;
            // gated integrated loudness
            let sum = 0, c = 0;
            for (let k = 0; k < this.hn; k++) { const v = this.hist[k]; if (v > 1.1724653e-7) { sum += v; c++; } }        // -70 LUFS
            if (c) {
                const rel = sum / c * 0.1;       // -10 LU
                let s2 = 0, c2 = 0;
                for (let k = 0; k < this.hn; k++) { const v = this.hist[k]; if (v > rel && v > 1.1724653e-7) { s2 += v; c2++; } }
                this.I = c2 ? -0.691 + 10 * Math.log10(s2 / c2) : -70;
            }
        }
        resetIntegrated() { this.hn = 0; this.I = -70; }
    }
    // True peak: 4x polyphase interpolation (32 taps), per channel
    class TruePeak {
        constructor() {
            const N = 48, h = new Float64Array(N), c = (N - 1) / 2, beta = 7, i0 = bessel0(beta);
            for (let i = 0; i < N; i++) {
                const t = (i - c) / 4, r = (i - c) / c;
                h[i] = (t == 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * bessel0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0;
            }
            this.ph = [];
            for (let p = 0; p < 4; p++) { const a = []; for (let j = p; j < N; j += 4) a.push(h[j]); this.ph.push(new Float64Array(a)); }
            this.L = this.ph[0].length;
            this.hist = new Float64Array(this.L * 2); this.p = 0; this.peak = 0;
        }
        run(x) {
            const L = this.L, h = this.hist;
            this.p = this.p == 0 ? L - 1 : this.p - 1;
            h[this.p] = h[this.p + L] = x;
            let pk = this.peak;
            for (let q = 0; q < 4; q++) {
                const c = this.ph[q];
                let acc = 0;
                for (let k = 0; k < L; k++) acc += c[k] * h[this.p + k];
                const a = acc < 0 ? -acc : acc;
                if (a > pk) pk = a;
            }
            this.peak = pk;
        }
    }
    /* }}} */


    /* {{{ FFT: complex, radix 2, in place (re, im are Float64Array of n, a power of 2) */
    const fftCache = {};
    function fftTables(n) {
        if (fftCache[n]) return fftCache[n];
        const rev = new Int32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
        let bits = 0; while ((1 << bits) < n) bits++;
        for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
        for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(TAU * i / n); sin[i] = Math.sin(TAU * i / n); }
        return (fftCache[n] = { rev, cos, sin });
    }
    function fft(re, im, n, inverse) {
        const T = fftTables(n), rev = T.rev, C = T.cos, S = T.sin;
        for (let i = 0; i < n; i++) {
            const j = rev[i];
            if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        const sg = inverse ? 1 : -1;
        for (let size = 2; size <= n; size <<= 1) {
            const half = size >> 1, step = n / size;
            for (let i = 0; i < n; i += size) {
                for (let j = 0, k = 0; j < half; j++, k += step) {
                    const wr = C[k], wi = sg * S[k];
                    const a = i + j, b = a + half;
                    const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr; im[b] = im[a] - ti;
                    re[a] += tr; im[a] += ti;
                }
            }
        }
        if (inverse) { const k = 1 / n; for (let i = 0; i < n; i++) { re[i] *= k; im[i] *= k; } }
    }
    /* }}} */

    /* {{{ Master: EQ (minimum or linear phase), 3 band compressor, true peak limiter */
    const MEQ_BANDS = 6;        // low cut, low shelf, 3 bells, high shelf
    const MEQ_TYPES = ["hp", "ls", "peak", "peak", "peak", "hs"];
    const FIR = 4096, PART = 256, NPART = FIR / PART, FFTN = 2 * PART, NB = PART + 1;
    const LIN_LATENCY = PART + FIR / 2;
    const mst = {
        eq: [[], []], eqDirty: true, firDirty: true, firWait: 0,
        // linear phase: the kernels (two, for a fade), the delay lines of input spectra, the buffers of a partition
        kRe: [new Float64Array(NPART * NB), new Float64Array(NPART * NB)], kIm: [new Float64Array(NPART * NB), new Float64Array(NPART * NB)],
        kCur: 0, fade: 0,
        fdlRe: [new Float64Array(NPART * NB), new Float64Array(NPART * NB)], fdlIm: [new Float64Array(NPART * NB), new Float64Array(NPART * NB)], fdlPos: 0,
        inBuf: [new Float64Array(FFTN), new Float64Array(FFTN)], outBuf: [new Float64Array(PART), new Float64Array(PART)], fill: 0,
        wr: new Float64Array(FFTN), wi: new Float64Array(FFTN), ar: new Float64Array(NB), ai: new Float64Array(NB),
        firRe: new Float64Array(FIR), firIm: new Float64Array(FIR),
        // multiband
        xo: [], mbEnv: [0, 0, 0], mbGr: [0, 0, 0], mbGrMax: [0, 0, 0],
        // limiter
        limDelay: [new Float32Array(1024), new Float32Array(1024)], limPos: 0,
        need: new Float64Array(1024), mq: new Int32Array(1024), mh: 0, mt: 0, idx: 0,
        rel: 1, avg: new Float64Array(1024), avgSum: 0, avgPos: 0, limGr: 0, limTp: [new TruePeak(), new TruePeak()], tpOut: [new TruePeak(), new TruePeak()],
        mode: 0, limGrMax: 0, look: 0
    };
    for (let c = 0; c < 2; c++) for (let b = 0; b < MEQ_BANDS; b++) mst.eq[c].push(new Biquad());
    // crossovers: per channel, LR4 = two Butterworth sections. lo1, hi1 at x1; lo2, hi2 at x2; ap: lo2 + hi2 for the low band
    for (let c = 0; c < 2; c++) {
        const o = {};
        for (const k of ["lo1a", "lo1b", "hi1a", "hi1b", "lo2a", "lo2b", "hi2a", "hi2b", "aplo_a", "aplo_b", "aphi_a", "aphi_b"]) o[k] = new Biquad();
        mst.xo.push(o);
    }
    for (let b = 0; b < MEQ_BANDS; b++) {
        const f = [30, 90, 250, 1200, 4000, 11000][b];
        PARAMS["meq." + b + ".on"] = [b == 0 ? 0 : 1, 0, 1];
        PARAMS["meq." + b + ".freq"] = [f, 20, 20000];
        PARAMS["meq." + b + ".gain"] = [0, -15, 15];
        PARAMS["meq." + b + ".q"] = [b == 0 ? 0.7071 : (b == 1 || b == 5 ? 0.7 : 1), 0.2, 8];
    }
    Object.assign(PARAMS, {
        "master.on": [1, 0, 1], "meq.on": [1, 0, 1], "meq.linear": [0, 0, 1],
        "mb.on": [1, 0, 1], "mb.x1": [180, 40, 1000], "mb.x2": [3000, 800, 12000], "mb.mix": [1, 0, 1],
        "lim.on": [1, 0, 1], "lim.gain": [0, 0, 18], "lim.ceiling": [-1, -12, 0], "lim.release": [80, 5, 1000], "lim.tp": [1, 0, 1], "lim.look": [1.5, 0.5, 5]
    });
    for (let b = 0; b < 3; b++) {
        PARAMS["mb." + b + ".thr"] = [-18, -48, 0];
        PARAMS["mb." + b + ".ratio"] = [b == 1 ? 2 : 2.5, 1, 20];
        PARAMS["mb." + b + ".att"] = [[25, 10, 4][b], 0.2, 200];
        PARAMS["mb." + b + ".rel"] = [[250, 150, 90][b], 10, 2000];
        PARAMS["mb." + b + ".gain"] = [0, -12, 12];
        PARAMS["mb." + b + ".solo"] = [0, 0, 1];
    }
    for (const k in PARAMS) if (!(k in P)) P[k] = PARAMS[k][0];
    const MB_KEYS = [0, 1, 2].map((b) => ({ thr: "mb." + b + ".thr", ratio: "mb." + b + ".ratio", att: "mb." + b + ".att", rel: "mb." + b + ".rel", gain: "mb." + b + ".gain", solo: "mb." + b + ".solo" }));

    function masterUpdate() {
        for (let c = 0; c < 2; c++) for (let b = 0; b < MEQ_BANDS; b++) {
            const q = "meq." + b + ".";
            if (P[q + "on"] > 0.5) mst.eq[c][b].set(MEQ_TYPES[b], P[q + "freq"], P[q + "q"], P[q + "gain"]); else mst.eq[c][b].set("x");
        }
        const x1 = P["mb.x1"], x2 = Math.max(P["mb.x2"], x1 * 1.5);
        for (const o of mst.xo) {
            o.lo1a.set("lp", x1, 0.7071); o.lo1b.set("lp", x1, 0.7071); o.hi1a.set("hp", x1, 0.7071); o.hi1b.set("hp", x1, 0.7071);
            o.lo2a.set("lp", x2, 0.7071); o.lo2b.set("lp", x2, 0.7071); o.hi2a.set("hp", x2, 0.7071); o.hi2b.set("hp", x2, 0.7071);
            o.aplo_a.set("lp", x2, 0.7071); o.aplo_b.set("lp", x2, 0.7071); o.aphi_a.set("hp", x2, 0.7071); o.aphi_b.set("hp", x2, 0.7071);
        }
        const look = Math.max(16, Math.min(1000, Math.round(P["lim.look"] * 0.001 * SR)));
        if (look != mst.look) { mst.look = look; mst.avg.fill(1); mst.avgSum = look; mst.avgPos = 0; mst.mh = mst.mt = 0; }
        mst.relK = 1 - Math.exp(-1 / (P["lim.release"] * 0.001 * SR));
        // the mode changes while the output is muted (see "pending"): it can start from silence, with its kernel
        const mode = P["meq.linear"] > 0.5 && P["meq.on"] > 0.5 ? 1 : 0;
        if (mode != mst.mode) {
            mst.mode = mode;
            if (mode == 1) {
                for (let c = 0; c < 2; c++) { mst.fdlRe[c].fill(0); mst.fdlIm[c].fill(0); mst.inBuf[c].fill(0); mst.outBuf[c].fill(0); }
                mst.fill = 0; mst.fdlPos = 0;
                designFIR();
                mst.kCur = 1 - mst.kCur; mst.fade = 0; mst.firDirty = false;
                return;
            }
        }
        mst.firDirty = true;
    }
    // The magnitude of the master EQ at f (linear), for the FIR and the display
    function meqMag(f) {
        if (P["meq.on"] < 0.5) return 1;
        let m = 1;
        for (let b = 0; b < MEQ_BANDS; b++) m *= mst.eq[0][b].mag(f);
        return m;
    }
    /* The FIR of the linear phase EQ: the magnitude sampled on FIR bins, zero phase, centered, windowed, then cut in
       partitions and transformed into the kernel not in use (the fade goes to it) */
    function designFIR() {
        const re = mst.firRe, im = mst.firIm;
        for (let k = 0; k <= FIR / 2; k++) {
            const m = meqMag(Math.max(1, k * SR / FIR));
            re[k] = m; im[k] = 0;
            if (k > 0 && k < FIR / 2) { re[FIR - k] = m; im[FIR - k] = 0; }
        }
        fft(re, im, FIR, true);
        // centered at FIR / 2, Blackman window
        const h = mst.wr;        // reused below; the impulse goes into firIm (free now)
        for (let n = 0; n < FIR; n++) {
            const v = re[(n - FIR / 2 + FIR) % FIR];
            const w = 0.42 - 0.5 * Math.cos(TAU * n / FIR) + 0.08 * Math.cos(2 * TAU * n / FIR);
            im[n] = v * w;
        }
        const K = 1 - mst.kCur, KR = mst.kRe[K], KI = mst.kIm[K], wr = mst.wr, wi = mst.wi;
        for (let p = 0; p < NPART; p++) {
            for (let i = 0; i < FFTN; i++) { wr[i] = i < PART ? im[p * PART + i] : 0; wi[i] = 0; }
            fft(wr, wi, FFTN, false);
            for (let k = 0; k < NB; k++) { KR[p * NB + k] = wr[k]; KI[p * NB + k] = wi[k]; }
        }
        mst.fade = PART;         // samples of the fade, one partition
    }
    // One partition of the convolution: in inBuf[c] (the last 2 PART samples), out into outBuf[c]
    function convolvePart() {
        const pos = mst.fdlPos, wr = mst.wr, wi = mst.wi, ar = mst.ar, ai = mst.ai;
        for (let c = 0; c < 2; c++) {
            const x = mst.inBuf[c];
            for (let i = 0; i < FFTN; i++) { wr[i] = x[i]; wi[i] = 0; }
            fft(wr, wi, FFTN, false);
            const FR = mst.fdlRe[c], FI = mst.fdlIm[c];
            for (let k = 0; k < NB; k++) { FR[pos * NB + k] = wr[k]; FI[pos * NB + k] = wi[k]; }
            const kernels = mst.fade > 0 ? 2 : 1;
            for (let q = 0; q < kernels; q++) {
                const K = q == 0 ? mst.kCur : 1 - mst.kCur, KR = mst.kRe[K], KI = mst.kIm[K];
                ar.fill(0); ai.fill(0);
                for (let p = 0; p < NPART; p++) {
                    const s = ((pos - p + NPART) % NPART) * NB, h = p * NB;
                    for (let k = 0; k < NB; k++) {
                        const xr = FR[s + k], xi = FI[s + k], hr = KR[h + k], hi = KI[h + k];
                        ar[k] += xr * hr - xi * hi; ai[k] += xr * hi + xi * hr;
                    }
                }
                for (let k = 0; k < NB; k++) { wr[k] = ar[k]; wi[k] = ai[k]; }
                for (let k = NB; k < FFTN; k++) { wr[k] = ar[FFTN - k]; wi[k] = -ai[FFTN - k]; }
                fft(wr, wi, FFTN, true);
                const o = mst.outBuf[c];
                if (q == 0) for (let i = 0; i < PART; i++) o[i] = wr[PART + i];
                else for (let i = 0; i < PART; i++) { const t = (i + 1) / PART; o[i] = o[i] * (1 - t) + wr[PART + i] * t; }
            }
        }
        if (mst.fade > 0) { mst.kCur = 1 - mst.kCur; mst.fade = 0; }
        mst.fdlPos = (pos + 1) % NPART;
    }
    function linearEQ(L, R, n) {
        const fill0 = mst.fill;
        let f = fill0;
        for (let i = 0; i < n; i++) {
            const a = mst.inBuf[0], b = mst.inBuf[1];
            a[PART + f] = L[i]; b[PART + f] = R[i];
            L[i] = mst.outBuf[0][f]; R[i] = mst.outBuf[1][f];
            if (++f == PART) {
                convolvePart();
                for (let j = 0; j < PART; j++) { a[j] = a[PART + j]; b[j] = b[PART + j]; }
                f = 0;
            }
        }
        mst.fill = f;
    }
    // The reduction (dB) for a level (linear peak): soft knee of 6 dB
    function reduction(lv, thr, slope) {
        const ldb = lv > 1e-6 ? 20 * Math.log10(lv) : -120, over = ldb - thr;
        if (over > 3) return over * slope;
        if (over > -3) { const t = over + 3; return slope * t * t / 12; }
        return 0;
    }
    const mbT = new Float64Array(3), mbS = new Float64Array(3), mbA = new Float64Array(3), mbR = new Float64Array(3), mbG = new Float64Array(3), mbOn = new Float64Array(3);
    function masterProcess(L, R, n) {
        masterEqMb(L, R, n);
        if (P["lim.on"] > 0.5) limiterProcess(L, R, n); else mst.limGr = 0;
    }
    // The EQ and the multiband (what the native nodes replace: see processFront/processBack)
    function masterEqMb(L, R, n) {
        if (mst.firDirty && P["meq.linear"] > 0.5 && mst.firWait <= 0 && mst.fade == 0) { designFIR(); mst.firDirty = false; mst.firWait = 3; }
        if (mst.firWait > 0) mst.firWait--;
        const meqOn = P["meq.on"] > 0.5;
        /* EQ */
        if (meqOn) {
            if (mst.mode == 1) linearEQ(L, R, n);
            else {
                const e0 = mst.eq[0], e1 = mst.eq[1];
                for (let i = 0; i < n; i++) {
                    let l = L[i], r = R[i];
                    for (let b = 0; b < MEQ_BANDS; b++) { l = e0[b].run(l); r = e1[b].run(r); }
                    L[i] = l; R[i] = r;
                }
            }
        }
        /* Multiband */
        if (P["mb.on"] > 0.5) {
            let anySolo = false;
            for (let b = 0; b < 3; b++) {
                const q = MB_KEYS[b];
                mbT[b] = P[q.thr]; mbS[b] = 1 - 1 / P[q.ratio];
                mbA[b] = Math.exp(-1 / (P[q.att] * 0.001 * SR)); mbR[b] = Math.exp(-1 / (P[q.rel] * 0.001 * SR));
                mbG[b] = db(P[q.gain]);
                if (P[q.solo] > 0.5) anySolo = true;
            }
            for (let b = 0; b < 3; b++) mbOn[b] = !anySolo || P[MB_KEYS[b].solo] > 0.5 ? 1 : 0;
            const mix = P["mb.mix"], dry = 1 - mix;
            const xa = mst.xo[0], xb = mst.xo[1], env = mst.mbEnv;
            let e0 = env[0], e1 = env[1], e2 = env[2], g0m = 0, g1m = 0, g2m = 0;
            for (let i = 0; i < n; i++) {
                const l = L[i], r = R[i];
                // low: LP1 then the allpass of x2; mid: HP1 then LP2; high: HP1 then HP2
                const lLo1 = xa.lo1b.run(xa.lo1a.run(l)), rLo1 = xb.lo1b.run(xb.lo1a.run(r));
                const lHi1 = xa.hi1b.run(xa.hi1a.run(l)), rHi1 = xb.hi1b.run(xb.hi1a.run(r));
                const l0 = xa.aplo_b.run(xa.aplo_a.run(lLo1)) + xa.aphi_b.run(xa.aphi_a.run(lLo1));
                const r0 = xb.aplo_b.run(xb.aplo_a.run(rLo1)) + xb.aphi_b.run(xb.aphi_a.run(rLo1));
                const l1 = xa.lo2b.run(xa.lo2a.run(lHi1)), r1 = xb.lo2b.run(xb.lo2a.run(rHi1));
                const l2 = xa.hi2b.run(xa.hi2a.run(lHi1)), r2 = xb.hi2b.run(xb.hi2a.run(rHi1));
                // attack when the reduction grows, release when it falls (dB domain), stereo linked
                let d = reduction(Math.max(Math.abs(l0), Math.abs(r0)), mbT[0], mbS[0]);
                e0 = d + (e0 - d) * (d > e0 ? mbA[0] : mbR[0]);
                d = reduction(Math.max(Math.abs(l1), Math.abs(r1)), mbT[1], mbS[1]);
                e1 = d + (e1 - d) * (d > e1 ? mbA[1] : mbR[1]);
                d = reduction(Math.max(Math.abs(l2), Math.abs(r2)), mbT[2], mbS[2]);
                e2 = d + (e2 - d) * (d > e2 ? mbA[2] : mbR[2]);
                const g0 = (Math.pow(10, -e0 / 20) * mbG[0] * mix + dry) * mbOn[0];
                const g1 = (Math.pow(10, -e1 / 20) * mbG[1] * mix + dry) * mbOn[1];
                const g2 = (Math.pow(10, -e2 / 20) * mbG[2] * mix + dry) * mbOn[2];
                L[i] = l0 * g0 + l1 * g1 + l2 * g2;
                R[i] = r0 * g0 + r1 * g1 + r2 * g2;
                if (e0 > g0m) g0m = e0; if (e1 > g1m) g1m = e1; if (e2 > g2m) g2m = e2;
            }
            env[0] = e0; env[1] = e1; env[2] = e2;
            mst.mbGr[0] = g0m; mst.mbGr[1] = g1m; mst.mbGr[2] = g2m;
            for (let b = 0; b < 3; b++) if (mst.mbGr[b] > mst.mbGrMax[b]) mst.mbGrMax[b] = mst.mbGr[b];
        } else { mst.mbGr[0] = mst.mbGr[1] = mst.mbGr[2] = 0; }
    }
        /* Limiter: the gain each sample needs (its 4x true peak), the minimum over the lookahead, released, then
           averaged over the lookahead: the average of values all under the need of a peak is under it too. The
           signal is delayed by the lookahead and by the 6 samples of the true peak interpolator. */
    function limiterProcess(L, R, n) {
        {
            const D = mst.look, size = 1024, ceil = db(P["lim.ceiling"] - 0.05), pre = db(P["lim.gain"]), tp = P["lim.tp"] > 0.5;
            const need = mst.need, q = mst.mq, avg = mst.avg, relK = mst.relK;
            const dl0 = mst.limDelay[0], dl1 = mst.limDelay[1], T0 = mst.limTp[0], T1 = mst.limTp[1];
            let mh = mst.mh, mt = mst.mt, idx = mst.idx, rl = mst.rel, sum = mst.avgSum, ap = mst.avgPos, pos = mst.limPos, grMax = 0;
            const lat = D + 6;
            for (let i = 0; i < n; i++) {
                const l = L[i] * pre, r = R[i] * pre;
                dl0[pos] = l; dl1[pos] = r;
                let pk;
                if (tp) { T0.peak = 0; T1.peak = 0; T0.run(l); T1.run(r); pk = Math.max(T0.peak, T1.peak); }
                else {
                    // the sample 6 back, as the true peak interpolator
                    const a = dl0[(pos - 6 + size) & (size - 1)], b = dl1[(pos - 6 + size) & (size - 1)];
                    pk = Math.max(a < 0 ? -a : a, b < 0 ? -b : b);
                }
                const g = pk > ceil ? ceil / pk : 1;
                // sliding minimum over the last D + 1 needs (a deque of indexes)
                need[idx & (size - 1)] = g;
                while (mt > mh && need[q[(mt - 1) & (size - 1)] & (size - 1)] >= g) mt--;
                q[mt & (size - 1)] = idx; mt++;
                while (q[mh & (size - 1)] <= idx - D - 1) mh++;
                const m = need[q[mh & (size - 1)] & (size - 1)];
                idx++;
                rl = m < rl ? m : rl + (m - rl) * relK;
                sum += rl - avg[ap]; avg[ap] = rl; ap = ap + 1 == D ? 0 : ap + 1;
                const gg = sum / D;
                const dp = (pos - lat + size) & (size - 1);
                L[i] = dl0[dp] * gg; R[i] = dl1[dp] * gg;
                pos = (pos + 1) & (size - 1);
                if (1 - gg > grMax) grMax = 1 - gg;
            }
            if (idx > 1e9) { /* keep the indexes small: shift the deque */ const sh = idx - 4096; for (let k = mh; k < mt; k++) q[k & (size - 1)] -= sh; idx -= sh; }
            mst.mh = mh; mst.mt = mt; mst.idx = idx; mst.rel = rl; mst.avgSum = sum; mst.avgPos = ap; mst.limPos = pos;
            mst.limGr = grMax > 0 ? -20 * Math.log10(Math.max(1e-6, 1 - grMax)) : 0;
            if (mst.limGr > mst.limGrMax) mst.limGrMax = mst.limGr;
        }
    }
    function masterLatency() {
        if (P["master.on"] < 0.5) return 0;
        return (mst.mode == 1 && P["meq.on"] > 0.5 ? LIN_LATENCY : 0) + (P["lim.on"] > 0.5 ? mst.look + 6 : 0);
    }
    /* }}} */

    /* {{{ The built-in loop: drums, bass and keys, generated (90 BPM, 4 bars) */
    const loop = {
        t: 0, bpm: 90, notes: [], ph: new Float64Array(16), env: new Float64Array(16),
        kick: { ph: 0, t: 1e9 }, snare: { t: 1e9 }, hat: { t: 1e9, open: 0 },
        bassLP: new Biquad(), bassPh: 0, bassF: 55, bassEnv: 0, bassT: 1e9,
        snBP: new Biquad().set("bp", 1800, 0.6), hatHP: new Biquad().set("hp", 7500, 0.7), hatHP2: new Biquad().set("hp", 7500, 0.7),
        keys: [], keyLP: [new Biquad().set("lp", 3200, 0.6), new Biquad().set("lp", 3200, 0.6)], lastStep: -1
    };
    // Chords (midi notes) per bar, a bass note each half bar
    const CHORDS = [[50, 57, 60, 64, 65], [55, 59, 62, 65, 69], [48, 55, 59, 62, 64], [45, 52, 55, 60, 64]];
    const BASS = [[38, 38], [43, 43], [36, 40], [33, 40]];
    // 16 steps per bar: kick, snare, hats
    const KICK = [1,0,0,0, 0,0,0,1, 0,0,1,0, 0,0,0,0], SNARE = [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,1], HAT = [1,1,1,1, 1,1,1,1, 1,1,1,1, 1,1,0.5,1];
    for (let v = 0; v < 6; v++) loop.keys.push({ f: 0, ph: 0, mph: 0, env: 0, on: false });
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    function loopProcess(L, R, n, gain) {
        const stepLen = 60 / loop.bpm / 4 * SR;
        for (let i = 0; i < n; i++) {
            const pos = loop.t / stepLen, step = Math.floor(pos) % 64;
            if (step != loop.lastStep) {
                loop.lastStep = step;
                const bar = (step >> 4) & 3, s = step & 15;
                if (KICK[s]) loop.kick.t = 0;
                if (SNARE[s]) loop.snare.t = 0;
                if (HAT[s]) { loop.hat.t = 0; loop.hat.vel = HAT[s] * (s & 1 ? 0.6 : 1); loop.hat.open = s == 14 ? 1 : 0; }
                if (s == 0 || s == 8) { loop.bassF = mtof(BASS[bar][s >> 3]); loop.bassT = 0; }
                if (s == 0 || s == 10) {
                    const ch = CHORDS[bar];
                    for (let v = 0; v < ch.length; v++) { const k = loop.keys[v]; k.f = mtof(ch[v] + 12); k.env = s == 0 ? 1 : 0.6; k.on = true; }
                }
            }
            loop.t++;
            if (loop.t >= stepLen * 64) { loop.t = 0; loop.lastStep = -1; }
            let l = 0, r = 0;
            // kick: a sine falling from 150 to 48 Hz
            const k = loop.kick;
            if (k.t < SR * 0.5) {
                const tt = k.t / SR, f = 48 + 100 * Math.exp(-tt * 28);
                k.ph += f / SR;
                const v = Math.sin(TAU * k.ph) * Math.exp(-tt * 7) * 0.9 + (tt < 0.003 ? rnds() * 0.3 : 0);
                l += v; r += v; k.t++;
            }
            // snare: a tone and band passed noise
            const sn = loop.snare;
            if (sn.t < SR * 0.4) {
                const tt = sn.t / SR;
                const v = (Math.sin(TAU * 190 * tt) * Math.exp(-tt * 30) * 0.4 + loop.snBP.run(rnds()) * Math.exp(-tt * 16) * 0.9) * 0.7;
                l += v; r += v; sn.t++;
            }
            // hats
            const h = loop.hat;
            if (h.t < SR * 0.4) {
                const tt = h.t / SR;
                const v = loop.hatHP2.run(loop.hatHP.run(rnds())) * Math.exp(-tt * (h.open ? 9 : 55)) * 0.22 * h.vel;
                l += v * 0.8; r += v * 1.1; h.t++;
            }
            // bass: a saw through a lowpass that opens on each note
            if (loop.bassT < SR * 2) {
                const tt = loop.bassT / SR;
                loop.bassPh += loop.bassF / SR; if (loop.bassPh > 1) loop.bassPh -= 1;
                if ((loop.bassT & 31) == 0) loop.bassLP.set("lp", 180 + 900 * Math.exp(-tt * 9), 1.1);
                const v = loop.bassLP.run(loop.bassPh * 2 - 1) * Math.min(1, tt * 400) * Math.exp(-tt * 1.2) * 0.55;
                l += v; r += v; loop.bassT++;
            }
            // keys: a two operator FM electric piano
            let kl = 0;
            for (let v = 0; v < loop.keys.length; v++) {
                const kk = loop.keys[v];
                if (!kk.on) continue;
                kk.mph += kk.f / SR; if (kk.mph > 1) kk.mph -= 1;
                kk.ph += kk.f / SR; if (kk.ph > 1) kk.ph -= 1;
                const mod = Math.sin(TAU * kk.mph) * 1.4 * kk.env;
                kl += Math.sin(TAU * kk.ph + mod) * kk.env * 0.09;
                kk.env *= 0.99995;
                if (kk.env < 1e-4) kk.on = false;
            }
            l += loop.keyLP[0].run(kl) * 0.9; r += loop.keyLP[1].run(kl) * 1.1;
            L[i] = l * gain; R[i] = r * gain;
        }
    }
    /* }}} */

    /* {{{ The top: bypass and loudness match, meters */
    const DRY = 8192;
    const st = {
        dryL: new Float32Array(DRY), dryR: new Float32Array(DRY), dw: 0,
        inL: new Float32Array(MAXN), inR: new Float32Array(MAXN),
        ldIn: new Loudness(), ldOut: new Loudness(), ldDry: new Loudness(), ldWet: new Loudness(),
        tpL: new TruePeak(), tpR: new TruePeak(),
        match: 0, bypassMix: 0, gate: 1, gateWant: 1, npending: 0, pendingK: [], pendingV: new Float64Array(16),
        // meters, since the last report
        pkIn: [0, 0], msIn: [0, 0], pkOut: [0, 0], msOut: [0, 0], cnt: 0,
        cpu: 0, cpuN: 0, cpuMax: 0, blocks: 0,
        scope: new Float32Array(4096), scopeW: 0
    };
    // Always the same, whatever is on: the tube's oversampler (kept when bypassed) and the distortion's
    function latency() { return OS_LATENCY + DIST_LATENCY + masterLatency(); }
    // The colour section off: only its delay
    function colourDelay(L, R, n) {
        let p = col.ddp;
        for (let i = 0; i < n; i++) {
            col.ddl[0][p] = L[i]; col.ddl[1][p] = R[i];
            const q = (p - DIST_LATENCY) & 63;
            L[i] = col.ddl[0][q]; R[i] = col.ddl[1][q];
            p = (p + 1) & 63;
        }
        col.ddp = p;
        col.distOn = false;
    }
    function update() {
        tubeUpdate();
        colourUpdate();
        masterUpdate();
        dirty = false;
    }

    // The input, the tube, the colour (in place)
    function frontBlock(L, R, n) {
        // what changes the latency waits for the output to be silent
        if (st.npending > 0) {
            if (st.gate <= 0) {
                for (let k = 0; k < st.npending; k++) P[st.pendingK[k]] = st.pendingV[k];
                st.npending = 0; dirty = true;
                st.gateWant = 1;
            } else st.gateWant = 0;
        }
        if (dirty) update();
        const t0 = now();
        if (P["source"] > 0.5) {
            if (P["loop.play"] > 0.5) loopProcess(L, R, n, db(P["loop.level"]));
            else for (let i = 0; i < n; i++) L[i] = R[i] = 0;
        }
        const ig = db(P["eq.in"]);
        // input meters and the dry copy (delayed by the latency of the rack, for the bypass)
        for (let i = 0; i < n; i++) {
            const l = L[i] * ig, r = R[i] * ig;
            L[i] = l; R[i] = r;
            st.inL[i] = l; st.inR[i] = r;
            st.dryL[st.dw] = l; st.dryR[st.dw] = r; st.dw = (st.dw + 1) & (DRY - 1);
            const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
            if (al > st.pkIn[0]) st.pkIn[0] = al; if (ar > st.pkIn[1]) st.pkIn[1] = ar;
            st.msIn[0] += l * l; st.msIn[1] += r * r;
            st.ldIn.run(l, r);
        }
        tubeProcess(L, R, n);
        if (P["colour.on"] > 0.5) colourProcess(L, R, n); else colourDelay(L, R, n);
        st.t0 = t0;
    }
    // The input of processBack(): the dry signal comes from the front, into the ring of this instance
    function dryIn(dL, dR, n) {
        for (let i = 0; i < n; i++) { st.dryL[st.dw] = dL[i]; st.dryR[st.dw] = dR[i]; st.dw = (st.dw + 1) & (DRY - 1); }
    }
    // Match and bypass against the dry signal |lat| samples back, the output meters
    function matchBlock(L, R, n, lat) {
        const t0 = st.t0;
        // Match: the processed sound at the loudness of the dry one (short term), slowly
        const want = P["bypass"] > 0.5 ? 1 : 0, bstep = 1 / (0.03 * SR);
        let mg = st.match;
        const target = P["match"] > 0.5 && st.ldDry.S > -60 && st.ldWet.S > -60 ? clamp(st.ldDry.S - st.ldWet.S, -24, 24) : 0;
        const ma = 1 - Math.exp(-n / (SR * 1.5));
        mg += (target - mg) * ma;
        st.match = mg;
        // only the louder one is turned down: the processed sound never goes over what its limiter allows
        const mlin0 = db(Math.min(0, mg)), dlin = db(Math.min(0, -mg)), og = db(P["out.gain"]), gstep = 1 / (0.01 * SR), gw = st.gateWant;
        let bm = st.bypassMix, gate = st.gate;
        for (let i = 0; i < n; i++) {
            const dpos = (st.dw - n + i - lat + 2 * DRY) & (DRY - 1);
            const dl0 = st.dryL[dpos], dr0 = st.dryR[dpos];
            st.ldDry.run(dl0, dr0);
            const dl = dl0 * dlin, dr = dr0 * dlin;
            st.ldWet.run(L[i], R[i]);
            bm += want > bm ? bstep : (want < bm ? -bstep : 0);
            if (bm < 0) bm = 0; else if (bm > 1) bm = 1;
            const wl = L[i] * mlin0, wr = R[i] * mlin0;
            gate += gw > gate ? gstep : (gw < gate ? -gstep : 0);
            if (gate < 0) gate = 0; else if (gate > 1) gate = 1;
            const l = (wl + (dl - wl) * bm) * og * gate, r = (wr + (dr - wr) * bm) * og * gate;
            L[i] = l; R[i] = r;
            const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
            if (al > st.pkOut[0]) st.pkOut[0] = al; if (ar > st.pkOut[1]) st.pkOut[1] = ar;
            st.msOut[0] += l * l; st.msOut[1] += r * r;
            st.ldOut.run(l, r);
            st.tpL.run(l); st.tpR.run(r);
            st.scope[st.scopeW] = (l + r) * 0.5; st.scopeW = (st.scopeW + 1) & 4095;
        }
        st.bypassMix = bm; st.gate = gate;
        st.cnt += n;
        cpuEnd(t0);
    }
    function cpuEnd(t0) {
        const dt = now() - t0;
        st.cpu += dt; st.cpuN++; if (dt > st.cpuMax) st.cpuMax = dt; st.blocks++;
    }
    // Everything in JS: front, master, match
    function processBlock(L, R, n) {
        frontBlock(L, R, n);
        if (P["master.on"] > 0.5) masterProcess(L, R, n);
        matchBlock(L, R, n, latency());
    }
    /* Split around native nodes (the host's graph): front, then [EQ, bands... native] then back.
       processFront(): L, R processed; dryL, dryR get the input delayed by FRONT_LATENCY; sendL, sendR the send of
       a convolution space (zeros otherwise). */
    const FRONT_LATENCY = OS_LATENCY + DIST_LATENCY;
    function processFront(L, R, n, dryL, dryR, sendL, sendR) {
        st.gate = 0;             // nothing of the front waits for a fade: what changes the latency is the back's
        col.sendL = sendL; col.sendR = sendR;
        if (sendL) for (let i = 0; i < n; i++) sendL[i] = sendR[i] = 0;
        frontBlock(L, R, n);
        for (let i = 0; i < n; i++) {
            const p = (st.dw - n + i - FRONT_LATENCY + 2 * DRY) & (DRY - 1);
            dryL[i] = st.dryL[p]; dryR[i] = st.dryR[p];
        }
        st.cnt += n;
        cpuEnd(st.t0);
        col.sendL = col.sendR = null;
    }
    /* processBack(): the true peak limiter, then the match and the bypass against dry (as processFront gave it),
       delayed by "ext.latency" (the native nodes between the two) and the lookahead of the limiter */
    function backLatency() {
        const js = P["master.js"] > 0.5 && P["master.on"] > 0.5;
        return (js ? 0 : P["ext.latency"] | 0) + (js && mst.mode == 1 && P["meq.on"] > 0.5 ? LIN_LATENCY : 0) +
            (P["master.on"] > 0.5 && P["lim.on"] > 0.5 ? mst.look + 6 : 0);
    }
    function processBack(L, R, dL, dR, n) {
        if (st.npending > 0) {
            if (st.gate <= 0) {
                for (let k = 0; k < st.npending; k++) P[st.pendingK[k]] = st.pendingV[k];
                st.npending = 0; dirty = true;
            }
        }
        st.gateWant = st.npending > 0 || P["gate"] < 0.5 ? 0 : 1;
        if (dirty) update();
        st.t0 = now();
        dryIn(dL, dR, n);
        if (P["master.on"] > 0.5) {
            if (P["master.js"] > 0.5) masterEqMb(L, R, n); else mst.mbGr[0] = mst.mbGr[1] = mst.mbGr[2] = 0;
            if (P["lim.on"] > 0.5) limiterProcess(L, R, n); else mst.limGr = 0;
        } else mst.limGr = 0;
        matchBlock(L, R, n, backLatency());
    }

    function process(L, R, n) {
        for (let o = 0; o < n; o += MAXN) {
            const m = Math.min(MAXN, n - o);
            if (o == 0 && m == n) processBlock(L, R, n);
            else {
                const l = L.subarray(o, o + m), r = R.subarray(o, o + m);
                processBlock(l, r, m);
            }
        }
    }

    /* {{{ Impulses of the space, for a convolver (space.type 1 to 4): room, plate, hall, spring. Made from the
       params of the space (decay, bright, stereo), the same each time (a seeded noise). [L, R] Float32Arrays. */
    const SPACE_TYPES = ["fdn", "room", "plate", "hall", "spring"];
    function impulse(type) {
        type = type === undefined ? Math.round(P["space.type"]) : type;
        const decay = P["space.decay"], focus = P["space.focus"], stereo = P["space.stereo"];
        let seed = 0x9e3779b9 ^ (type * 7919);
        const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return ((seed >>> 8) / 16777216) * 2 - 1; };
        const rt = [0, 0.25 + 1.1 * decay, 0.7 + 3.2 * decay * decay + 0.6 * decay, 1.1 + 4.4 * decay * decay + 0.8 * decay, 0.9 + 2.6 * decay][type] || 1;
        const len = Math.min(Math.round(SR * Math.min(6, rt * 1.15 + 0.05)), SR * 6);
        const out = [new Float32Array(len), new Float32Array(len)];
        const fc0 = Math.min(18000, (1500 + 14000 * focus * focus) * (type == 2 ? 1.4 : 1));
        if (type == 4) {
            /* Spring: echoes of a period of 30-40 ms that lose their highs, each one dispersed into a falling chirp by
               a chain of first order allpasses (the spring delays the low frequencies less than the high ones) */
            for (let c = 0; c < 2; c++) {
                const h = out[c], T = Math.round(SR * (c == 0 ? 0.0313 : 0.0371));
                const g = Math.exp(-6.9078 * T / (SR * rt));
                for (let k = 0, a = 1; k * T < len; k++, a *= -g) h[k * T] = a;
                for (let stage = 0; stage < 80; stage++) {
                    const ap = 0.62; let x1 = 0, y1 = 0;
                    for (let i = 0; i < len; i++) { const x = h[i], y = -ap * x + x1 + ap * y1; x1 = x; y1 = y; h[i] = y; }
                }
                // its band: 120 Hz to 4.5 kHz (two one-poles each), a little noise of the coil
                let lp1 = 0, lp2 = 0, hpS = 0;
                const kl = 1 - Math.exp(-TAU * Math.min(4500, fc0) / SR), kh = 1 - Math.exp(-TAU * 120 / SR);
                for (let i = 0; i < len; i++) {
                    let x = h[i] + rnd() * 0.002 * Math.exp(-6.9078 * i / (SR * rt));
                    lp1 += (x - lp1) * kl; lp2 += (lp1 - lp2) * kl;
                    hpS += (lp2 - hpS) * kh;
                    h[i] = lp2 - hpS;
                }
            }
        } else {
            /* Noise decaying by 60 dB in rt, darker as it decays (a lowpass that closes), with early reflections
               (room, hall) and a build-up (hall) */
            const nL = new Float32Array(len), nR = new Float32Array(len);
            for (let i = 0; i < len; i++) { nL[i] = rnd(); nR[i] = rnd(); }
            const er = type == 1 ? [3, 45, 14] : (type == 3 ? [9, 85, 18] : null);   // first (ms), last, count
            if (er) for (let c = 0; c < 2; c++) {
                const n = c == 0 ? nL : nR;
                for (let k = 0; k < er[2]; k++) {
                    const t = er[0] + (er[1] - er[0]) * Math.pow((k + 0.5 + 0.4 * rnd()) / er[2], 1.4);
                    const i = Math.round(t * 0.001 * SR);
                    if (i < len) n[i] += (rnd() > 0 ? 1 : -1) * 9 * Math.exp(-t / 70);
                }
            }
            const a = (1 + stereo) * 0.5, b = (1 - stereo) * 0.5;
            const build = type == 3 ? 0.035 : (type == 2 ? 0.004 : 0.008);
            let lpL = 0, lpR = 0;
            for (let i = 0; i < len; i++) {
                const t = i / SR;
                const env = Math.exp(-6.9078 * t / rt) * (1 - Math.exp(-t / build));
                const fc = Math.max(350, fc0 * Math.exp(-1.6 * t / rt)), k = 1 - Math.exp(-TAU * fc / SR);
                lpL += (nL[i] - lpL) * k; lpR += (nR[i] - lpR) * k;
                out[0][i] = (a * lpL + b * lpR) * env; out[1][i] = (b * lpL + a * lpR) * env;
            }
        }
        // the energy of the FDN's impulse (measured: its level for the same amount)
        for (let c = 0; c < 2; c++) {
            const h = out[c];
            let e = 0;
            for (let i = 0; i < len; i++) e += h[i] * h[i];
            const k = Math.sqrt(IR_ENERGY * rt / Math.max(1e-12, e));
            for (let i = 0; i < len; i++) h[i] *= k;
        }
        return out;
    }
    const IR_ENERGY = 0.18;      // Σh² per second of RT60: the level of the FDN (measured on noise, the 4 types agree)
    /* }}} */

    // The levels since the last call (and resets them)
    const meterOut = {
        inPk: [0, 0], inRms: [0, 0], outPk: [0, 0], outRms: [0, 0], tp: 0,
        glow: [0, 0, 0, 0], curve: [0, 0, 0, 0], gr: 0, match: 0, lufs: { m: -70, s: -70, i: -70, inS: -70 },
        cpu: 0, cpuMax: 0, budget: 0, latency: 0, colour: [0, 0, 0, 0, 0, 0], bypass: 0, mbGr: [0, 0, 0], limGr: 0
    };
    function meter() {
        const k = st.cnt > 0 ? 1 / st.cnt : 0, M = meterOut;
        for (let c = 0; c < 2; c++) {
            M.inPk[c] = st.pkIn[c]; M.outPk[c] = st.pkOut[c];
            M.inRms[c] = Math.sqrt(st.msIn[c] * k); M.outRms[c] = Math.sqrt(st.msOut[c] * k);
            st.pkIn[c] = st.pkOut[c] = st.msIn[c] = st.msOut[c] = 0;
        }
        st.cnt = 0;
        M.tp = Math.max(st.tpL.peak, st.tpR.peak); st.tpL.peak = st.tpR.peak = 0;
        M.glow[0] = tubeM.glowP; M.glow[1] = tubeM.glowT; M.glow[2] = tubeS.glowP; M.glow[3] = tubeS.glowT;
        M.curve[0] = tubeM.lastIn; M.curve[1] = tubeM.lastOut; M.curve[2] = tubeS.lastIn; M.curve[3] = tubeS.lastOut;
        M.gr = tube.gr; M.match = st.match;
        M.lufs.m = st.ldOut.M; M.lufs.s = st.ldOut.S; M.lufs.i = st.ldOut.I; M.lufs.inS = st.ldIn.S;
        M.cpu = st.cpuN ? st.cpu / st.cpuN : 0; M.cpuMax = st.cpuMax; st.cpu = 0; st.cpuN = 0; st.cpuMax = 0;
        M.latency = opt.role == "back" ? FRONT_LATENCY + backLatency() : latency();
        const keys = ["noise", "wobble", "distort", "digital", "space", "magnetic"];
        for (let i = 0; i < 6; i++) M.colour[i] = col.amt[keys[i]];
        M.bypass = st.bypassMix;
        M.mbGr[0] = mst.mbGrMax[0]; M.mbGr[1] = mst.mbGrMax[1]; M.mbGr[2] = mst.mbGrMax[2];
        mst.mbGrMax[0] = mst.mbGrMax[1] = mst.mbGrMax[2] = 0;
        M.limGr = mst.limGrMax; mst.limGrMax = 0;
        return M;
    }
    // The last 4096 samples of the output (mono), oldest first, into dst
    function scope(dst) {
        const w = st.scopeW;
        for (let i = 0; i < 4096; i++) dst[i] = st.scope[(w + i) & 4095];
        return dst;
    }
    /* }}} */

    const LATENCY_KEYS = { "meq.linear": 1, "meq.on": 1, "lim.on": 1, "lim.look": 1, "master.on": 1, "ext.latency": 1, "master.js": 1 };
    function set(key, value) {
        if (!(key in P)) return false;
        // nothing played yet: nothing to fade
        if (LATENCY_KEYS[key] && +value != P[key] && st.npending < 16 && st.blocks > 0) {
            // replaces a pending value of the same key
            let k = 0;
            while (k < st.npending && st.pendingK[k] != key) k++;
            st.pendingK[k] = key; st.pendingV[k] = +value;
            if (k == st.npending) st.npending++;
            return true;
        }
        P[key] = +value;
        if (key == "eq.in" || key == "out.gain" || key == "bypass" || key == "match" || key == "source" || key == "loop.level") return true;
        dirty = true;
        return true;
    }

    // For the displays: the static transfer curve of a stage of a tube channel ("m" or "s", "pentode" or "triode")
    function curve(ch, stage, x) {
        if (dirty) update();
        const c = ch == "s" ? tubeS : tubeM;
        if (stage == "pentode") return c.pent.curve(x);
        if (stage == "triode") return -c.tri.curve(-x);
        return -c.tri.curve(-c.pent.curve(x));
    }
    // The magnitude of the tone EQ at f (dB), for the display
    function eqResponse(f) {
        if (dirty) update();
        const m = col.lc[0].mag(f) * col.hc[0].mag(f) * col.tLo[0].mag(f) * col.tHi[0].mag(f);
        return 20 * Math.log10(m + 1e-12) + P["eq.gain"];
    }

    // The master EQ at f (dB), for the display
    function masterEqResponse(f) { if (dirty) update(); return 20 * Math.log10(meqMag(f) + 1e-12); }
    return {
        params: PARAMS, P, set, process, processFront, processBack, meter, scope, curve, eqResponse, masterEqResponse, fft,
        frontLatency: FRONT_LATENCY, get backLatency() { if (dirty) update(); return backLatency(); },
        // the FIR of the linear phase EQ (its taps, centered at FIR / 2), for a native convolver
        linearFIR() { if (dirty) update(); designFIR(); mst.kCur = 1 - mst.kCur; mst.fade = 0; const h = new Float32Array(FIR); for (let i = 0; i < FIR; i++) h[i] = mst.firIm[i]; return h; },
        linearLatency: FIR / 2, jsLinearLatency: LIN_LATENCY,
        masterEqMb(L, R, n) { if (dirty) update(); masterEqMb(L, R, n); },
        impulse, spaceTypes: SPACE_TYPES,
        get latency() { if (dirty) update(); return latency(); },
        resetLoudness() { st.ldOut.resetIntegrated(); },
        get(key) { for (let k = 0; k < st.npending; k++) if (st.pendingK[k] == key) return st.pendingV[k]; return P[key]; },
        sampleRate: SR,
        tubes: Object.keys(TUBES),
        // tests
        _tube: () => ({ m: tubeM, s: tubeS }), _loudness: () => ({ dry: st.ldDry.S, wet: st.ldWet.S, out: st.ldOut, inp: st.ldIn }),
        Oversampler, TubeStage, Biquad
    };
}
if (typeof module !== "undefined" && module.exports) module.exports = AnalogRackDSP;
