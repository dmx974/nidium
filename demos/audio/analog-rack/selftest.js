/*
    The numbers behind the analog rack, offline: no ear, no window, no audio device.

        node demos/audio/analog-rack/selftest.js          (or bin/nidium-server demos/audio/analog-rack/selftest.js)

    The app runs the same checks with --selftest (index.nml), then the live ones on the audio thread.

    - tube: the harmonics grow with the drive, and are mostly even (H2) at a moderate drive and odd (H3) when pushed
    - oversampling: the aliases of a 7.1 kHz sine driven hard, at 8x and at 1x
    - transparency: the oversampler alone nulls against the input delayed by the latency (1 kHz, 15 kHz)
    - bypass: nulls exactly; the latency is the same whatever is on
    - wobble: the pitch of a 1 kHz sine moves by the depth asked (cents, from the zero crossings)
    - master: the EQ in linear phase has the magnitude of the minimum phase one, and a symmetric impulse; the
      crossover of the 3 bands sums flat; the limiter keeps the true peak under its ceiling (8x interpolation)
    - the split around native nodes (front, back) gives what the whole rack gives
    - loudness match: A and B within 0.5 LU
    - the time per block of 512 samples, everything on
*/
function AnalogRackSelftest(AnalogRackDSP, log) {
    "use strict";
    const SR = 48000, N = 512;
    const clock = typeof performance !== "undefined" ? () => performance.now() : () => Date.now();
    let failures = 0;
    const results = [];
    function check(name, ok, detail) {
        if (!ok) failures++;
        results.push({ name, ok, detail });
        log((ok ? "ok    " : "FAIL  ") + name + (detail ? "  " + detail : ""));
    }
    function goertzel(x, f, from) {
        let s1 = 0, s2 = 0;
        const c = 2 * Math.cos(2 * Math.PI * f / SR);
        for (let i = from; i < x.length; i++) { const s = x[i] + c * s1 - s2; s2 = s1; s1 = s; }
        return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / ((x.length - from) / 2);
    }
    // n samples of fn(i) through the rack (in place); returns the left output
    function render(rack, n, fn) {
        const L = new Float32Array(N), R = new Float32Array(N), out = new Float32Array(Math.ceil(n / N) * N);
        for (let o = 0; o < out.length; o += N) {
            for (let i = 0; i < N; i++) L[i] = R[i] = fn ? fn(o + i) : 0;
            rack.process(L, R, N);
            out.set(L, o);
        }
        return out;
    }
    const sine = (f, a) => (i) => a * Math.sin(2 * Math.PI * f * i / SR);
    function bare(r) { r.set("colour.on", 0); r.set("master.on", 0); r.set("match", 0); }
    const dB = (v) => 20 * Math.log10(Math.max(v, 1e-12));

    /* Tube harmonics */
    let lastThd = -1, monotonic = true;
    const thdOf = {};
    for (const d of [0, 3, 6, 10]) {
        const r = AnalogRackDSP(SR); bare(r);
        for (const c of ["m", "s"]) { r.set("tube." + c + ".pentode", d); r.set("tube." + c + ".triode", d); }
        const y = render(r, SR, sine(1000, 0.25));
        const h = [1, 2, 3, 4, 5, 6, 7].map((k) => goertzel(y, 1000 * k, SR / 2));
        let s = 0; for (let k = 1; k < h.length; k++) s += h[k] * h[k];
        const thd = Math.sqrt(s) / h[0];
        thdOf[d] = { thd, h2: dB(h[1] / h[0]), h3: dB(h[2] / h[0]) };
        if (thd <= lastThd) monotonic = false;
        lastThd = thd;
    }
    check("tube: THD grows with the drive", monotonic,
          [0, 3, 6, 10].map((d) => "drive " + d + ": " + (thdOf[d].thd * 100).toFixed(2) + " %").join(", "));
    check("tube: even harmonics lead at drive 3", thdOf[3].h2 > thdOf[3].h3, "H2 " + thdOf[3].h2.toFixed(1) + " dB, H3 " + thdOf[3].h3.toFixed(1) + " dB");
    check("tube: odd harmonics lead at drive 10", thdOf[10].h3 > thdOf[10].h2, "H2 " + thdOf[10].h2.toFixed(1) + " dB, H3 " + thdOf[10].h3.toFixed(1) + " dB");

    /* Aliasing */
    const alias = {};
    for (const os of [0, 3]) {
        const r = AnalogRackDSP(SR); bare(r); r.set("tube.os", os);
        for (const c of ["m", "s"]) { r.set("tube." + c + ".pentode", 10); r.set("tube." + c + ".triode", 10); }
        const f0 = 7100, y = render(r, SR, sine(f0, 0.5)), fund = goertzel(y, f0, SR / 2);
        let worst = 0, wf = 0;
        for (let k = 2; k < 24; k++) {
            let f = (k * f0) % SR; if (f > SR / 2) f = SR - f;
            if (k * f0 < SR / 2) continue;                     // a harmonic, not an alias
            const m = goertzel(y, f, SR / 2); if (m > worst) { worst = m; wf = f; }
        }
        alias[os] = { db: dB(worst / fund), f: wf };
    }
    check("oversampling 8x: aliases under -60 dB", alias[3].db < -60,
          "8x " + alias[3].db.toFixed(1) + " dB (at " + alias[3].f + " Hz), 1x " + alias[0].db.toFixed(1) + " dB");

    /* Transparency of the oversampler, the bypass, the latency */
    {
        let worst = -300;
        for (const f of [1000, 15000]) {
            const r = AnalogRackDSP(SR); bare(r); r.set("tube.on", 0);
            const lat = r.latency, x = sine(f, 0.5), y = render(r, SR / 2, x);
            let e = 0, s = 0;
            for (let i = 4800; i < y.length; i++) { const d = y[i] - x(i - lat); e += d * d; s += x(i - lat) * x(i - lat); }
            worst = Math.max(worst, 10 * Math.log10(e / s));
        }
        check("oversampler: transparent (null under -70 dB at 1 and 15 kHz)", worst < -70, worst.toFixed(1) + " dB");
    }
    {
        const r = AnalogRackDSP(SR); r.set("match", 0); r.set("bypass", 1);
        render(r, 2048, null);
        let s = 9; const rn = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296) * 2 - 1; };
        const x = new Float32Array(SR / 2); for (let i = 0; i < x.length; i++) x[i] = rn() * 0.3;
        const y = render(r, x.length, (i) => x[i]), lat = r.latency;
        let e = 0; for (let i = lat; i < x.length; i++) e = Math.max(e, Math.abs(y[i] - x[i - lat]));
        check("bypass: the input delayed by the latency, exactly", e == 0, "latency " + lat + " samples, max difference " + e);
        const lats = [];
        for (const k of ["tube.on", "colour.on", "distort.on"]) { const q = AnalogRackDSP(SR); q.set(k, 0); lats.push(q.latency); }
        check("latency: the same with the sections on or off", lats.every((l) => l == lat), lats.join(", "));
    }

    /* Wobble depth: the instantaneous frequency of a 1 kHz sine from its zero crossings */
    {
        const r = AnalogRackDSP(SR); bare(r); r.set("tube.on", 0);
        r.set("colour.on", 1);
        for (const k of ["noise", "distort", "digital", "space", "magnetic"]) r.set(k + ".on", 0);
        r.set("wobble.amount", 1); r.set("wobble.balance", 0); r.set("wobble.wowRate", 1); r.set("eq.lowcut", 20); r.set("eq.highcut", 20000);
        const y = render(r, SR * 3, sine(1000, 0.5));
        const zc = [];
        for (let i = SR / 2; i < y.length - 1; i++) if (y[i] <= 0 && y[i + 1] > 0) zc.push(i + y[i] / (y[i] - y[i + 1]));
        let lo = 1e9, hi = 0;
        for (let k = 1; k < zc.length; k++) { const f = SR / (zc[k] - zc[k - 1]); if (f < lo) lo = f; if (f > hi) hi = f; }
        const cents = 1200 * Math.log2(hi / lo);
        // wow depth: 6 ms * 0.35 * 2 pi * 1 Hz of delay modulation = about 1.3 % of pitch, 46 cents peak to peak
        check("wobble: pitch moves 20 to 120 cents at full wow", cents > 20 && cents < 120, cents.toFixed(1) + " cents peak to peak");
    }

    /* Master */
    {
        const setEq = (r) => { r.set("meq.1.gain", 4); r.set("meq.3.gain", -6); r.set("meq.3.q", 2); r.set("meq.5.gain", 3); r.set("mb.on", 0); r.set("lim.on", 0); };
        let worst = 0;
        for (const f of [60, 300, 1200, 5000, 14000]) {
            const r = AnalogRackDSP(SR); r.set("tube.on", 0); r.set("colour.on", 0); r.set("match", 0); setEq(r); r.set("meq.linear", 1);
            const y = render(r, SR * 1.2, sine(f, 0.3));
            const g = dB(goertzel(y, f, SR * 0.6) / 0.3);
            worst = Math.max(worst, Math.abs(g - r.masterEqResponse(f)));
        }
        check("master EQ: linear phase has the magnitude drawn (within 0.1 dB)", worst < 0.1, "worst " + worst.toFixed(3) + " dB");
        const r = AnalogRackDSP(SR); r.set("tube.on", 0); r.set("colour.on", 0); r.set("match", 0); setEq(r); r.set("meq.linear", 1);
        render(r, N * 6, null);
        const y = render(r, N * 16, (i) => i == 0 ? 1 : 0);
        let pk = 0, pi = 0; for (let i = 0; i < y.length; i++) if (Math.abs(y[i]) > pk) { pk = Math.abs(y[i]); pi = i; }
        let asym = 0; for (let k = 1; k < 1500; k++) asym = Math.max(asym, Math.abs(y[pi + k] - y[pi - k]));
        check("master EQ: linear phase impulse is symmetric, centered on the latency", asym < 1e-6 && pi == r.latency, "peak at " + pi + ", latency " + r.latency + ", asymmetry " + asym.toExponential(1));
    }
    {
        let worst = 0;
        for (const f of [50, 180, 1000, 3000, 12000]) {
            const r = AnalogRackDSP(SR); r.set("tube.on", 0); r.set("colour.on", 0); r.set("match", 0); r.set("lim.on", 0); r.set("meq.on", 0);
            for (let b = 0; b < 3; b++) r.set("mb." + b + ".ratio", 1);
            const y = render(r, SR, sine(f, 0.3));
            worst = Math.max(worst, Math.abs(dB(goertzel(y, f, SR / 2) / 0.3)));
        }
        check("multiband: the 3 bands sum flat (within 0.05 dB)", worst < 0.05, "worst " + worst.toFixed(3) + " dB");
    }
    {
        const r = AnalogRackDSP(SR); r.set("source", 1); r.set("lim.gain", 12); r.set("match", 0);
        const y = render(r, SR * 4, null).subarray(SR / 2);
        let spk = 0, tp = 0;
        for (const v of y) spk = Math.max(spk, Math.abs(v));
        for (let i = 40; i < y.length - 40; i++) {
            for (let ph = 1; ph < 8; ph++) {
                const t = ph / 8; let a = 0;
                for (let k = -32; k <= 32; k++) { const x = k - t; a += y[i + k] * Math.sin(Math.PI * x) / (Math.PI * x) * (0.5 + 0.5 * Math.cos(Math.PI * x / 33)); }
                if (Math.abs(a) > tp) tp = Math.abs(a);
            }
        }
        const tpdb = dB(Math.max(tp, spk));
        check("limiter: true peak under the ceiling of -1 dBTP (+12 dB into it)", tpdb <= -0.95, "true peak " + tpdb.toFixed(2) + " dBTP, sample peak " + dB(spk).toFixed(2));
    }

    /* The split around native nodes: front + back (JS master in the back) = the whole rack, sample for sample;
       with "ext.latency" (what native nodes add, simulated by a delay) the bypass still gives the input exactly */
    {
        const P0 = { "source": 1, "lim.gain": 6, "space.amount": 0.3, "meq.3.gain": 4 };
        const whole = AnalogRackDSP(SR), front = AnalogRackDSP(SR), back = AnalogRackDSP(SR, { role: "back" });
        for (const k in P0) { whole.set(k, P0[k]); front.set(k, P0[k]); back.set(k, P0[k]); }
        back.set("master.js", 1);
        const L = new Float32Array(N), R = new Float32Array(N), L2 = new Float32Array(N), R2 = new Float32Array(N), dL = new Float32Array(N), dR = new Float32Array(N);
        let e = 0;
        for (let b = 0; b < 200; b++) {
            L.fill(0); R.fill(0); L2.fill(0); R2.fill(0);
            whole.process(L, R, N);
            front.processFront(L2, R2, N, dL, dR, null, null);
            back.processBack(L2, R2, dL, dR, N);
            for (let i = 0; i < N; i++) e = Math.max(e, Math.abs(L[i] - L2[i]), Math.abs(R[i] - R2[i]));
        }
        const ok1 = e < 1e-6 && whole.latency == front.frontLatency + back.backLatency;
        // bypass with 300 samples of native latency between the two halves
        const f2 = AnalogRackDSP(SR), b2 = AnalogRackDSP(SR, { role: "back" });
        f2.set("source", 0); b2.set("ext.latency", 300); b2.set("bypass", 1); b2.set("match", 0);
        const X = 300, ring = [new Float32Array(N + X), new Float32Array(N + X)], inL = [];
        let seed = 7, e2 = 0;
        const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) | 0; return (seed >>> 8) / 8388608 - 1; };
        const lat = f2.frontLatency + b2.backLatency;
        for (let b = 0; b < 60; b++) {
            for (let i = 0; i < N; i++) { L[i] = R[i] = rnd() * 0.3; inL.push(L[i]); }
            f2.processFront(L, R, N, dL, dR, null, null);
            // the wet through a delay of X (the native nodes)
            for (let c = 0; c < 2; c++) { const r = ring[c], src = c ? R : L; r.copyWithin(0, N); r.set(src, X); src.set(r.subarray(0, N)); }
            b2.processBack(L, R, dL, dR, N);
            if (b > 10) for (let i = 0; i < N; i++) e2 = Math.max(e2, Math.abs(L[i] - inL[b * N + i - lat]));
        }
        check("split: front + back = the whole rack; bypass exact over native latency", ok1 && e2 < 1e-6,
            "max difference " + e.toExponential(1) + ", latency " + front.frontLatency + " + " + back.backLatency + " = " + whole.latency + "; bypass with 300 more: " + e2.toExponential(1) + " (latency " + lat + ")");
    }

    /* Loudness match: the output in A and in B */
    {
        const r = AnalogRackDSP(SR); r.set("source", 1); r.set("lim.gain", 8);
        render(r, SR * 6, null);
        const a = r._loudness().out; r.resetLoudness();
        const la = (render(r, SR * 4, null), r._loudness().out.S);
        r.set("bypass", 1);
        render(r, SR * 4, null);
        const lb = r._loudness().out.S;
        check("A/B: matched loudness within 0.5 LU", Math.abs(la - lb) < 0.5, "A " + la.toFixed(2) + " LUFS, B " + lb.toFixed(2) + " LUFS, match " + r.meter().match.toFixed(1) + " dB");
    }

    /* Time per block */
    let cpu = 0;
    {
        const r = AnalogRackDSP(SR); r.set("source", 1); r.set("digital.on", 1);
        const L = new Float32Array(N), R = new Float32Array(N);
        for (let i = 0; i < 100; i++) r.process(L, R, N);
        const t0 = clock(); const B = 300;
        for (let i = 0; i < B; i++) r.process(L, R, N);
        cpu = (clock() - t0) / B;
        check("time per block of 512 (main thread, everything on)", cpu < N / SR * 1000 * 0.5, cpu.toFixed(2) + " ms of " + (N / SR * 1000).toFixed(2));
    }
    return { failures, results, cpu, thd: thdOf, alias };
}

if (typeof module !== "undefined" && module.exports && typeof require !== "undefined" && require.main === module) {
    const AnalogRackDSP = require("./dsp.js");
    const r = AnalogRackSelftest(AnalogRackDSP, (s) => console.log(s));
    console.log(r.failures ? r.failures + " failure(s)" : "all ok");
    if (typeof process !== "undefined" && process.exit) process.exit(r.failures ? 1 : 0);
} else if (typeof module !== "undefined" && module.exports) {
    module.exports = AnalogRackSelftest;
}
