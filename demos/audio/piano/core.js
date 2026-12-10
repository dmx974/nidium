/*
    PianoCore: a grand piano computed from its physics. No sample, no table of recorded sound.

    One function, with no dependency and no free variable: its source is what is given to the audio thread
    (a function crosses threads as its text), and the same code renders offline with node
    (tools/analyze.js), which is how it is tested.

        const piano = PianoCore(48000);
        piano.cmd({ op: "on", key: 39, vel: 0.7 });     // keys are 0 (A0) to 87 (C8)
        piano.process(left, right, frames);             // two Float32Array

    What is computed, for each key that sounds:

    - The strings. Each one is a wave that goes round a loop: from the bridge to the agraffe and back. A
      loop is a delay line, a filter for what the string loses at each trip (more in the high partials), a
      cascade of allpass filters that makes the high partials go round faster than the low ones (the
      stiffness of steel: the partials of a piano are sharp, f_n = n f0 sqrt(1 + B n^2)), and one allpass
      for the fraction of a sample the tuning needs. The cascade is designed for each key from the delay
      each frequency needs (Abel and Smith: one second order section for each turn of phase the string
      asks for, its poles in the middle of the band where that turn happens).
    - The bridge. The 2 or 3 strings of a key end on the same bridge, which moves a little: what moves it
      is the sum of the strings. Strings that move together lose their energy to the soundboard fast (the
      attack of a piano note); as they are not tuned exactly alike they drift apart, and what is left moves
      the bridge much less and lasts (the aftersound). Nothing here is an envelope: the two slopes and the
      slow beating come out of the junction. The lowest keys have one string: its second "string" is the
      same one moving sideways, which the bridge hardly resists.
      The keys shake each other too (a key held down rings when another one is struck). They are computed
      one after the other, a block at a time, so what a bridge gives the others reaches them 256 samples
      later; a sum of delayed copies can feed itself (it did, with fifty keys down and the coupling at its
      maximum). So it is built as a thing that cannot: each bridge has a port, a wave leaves by it, crosses
      a delay, meets the waves of the other keys in one junction and comes back from it scaled by the
      number of keys. Each part gives back at most the energy it gets, whatever the setting and the chord.
    - The hammer. A mass with a felt that gets harder as it is compressed, F = K x^p (1 + mu dx/dt)
      (Hunt and Crossley), thrown at the string at the speed of the key. The force is solved at each
      sample while it touches the string, with the waves that come back from the agraffe: a hard blow is
      a shorter contact, and a brighter sound.
    - The dampers, as a loss that depends on how far the pedal lifts them (half pedal), and the strings
      nobody plays: with the pedal down they are all free, and the bridge shakes them (88 light strings
      here; the top 20 keys have no damper at all, as on the instrument).
    - The soundboard: 96 modes of a plate driven where each part of the bridge stands and read at two
      points, a direct path, and above them a sparse echo of 45 ms (velvet noise) for the many modes
      nobody can tell apart.

    process() allocates nothing. The work is done in chunks that end where the next event starts, so
    notes and pedals are sample accurate. Random numbers come from a seeded generator: the same commands
    give the same samples.
*/

function PianoCore(sampleRate, options) {
    "use strict";
    options = options || {};
    const SR = sampleRate, T = 1 / SR, TAU = 2 * Math.PI;
    const KEYS = 88, ZONES = 6, RING = 256, MAXCHUNK = 256, MAXN = 12;
    const NO_DAMPER = 68;                       // from this key up, the strings have no damper
    const clock = options.clock || null;         // () => milliseconds, to measure what a block costs

    /* {{{ Parameters */
    const P = {
        a4: 440,            // Hz
        stretch: 1,         // 0: the octaves of the equal temperament, 1: the ones the stiffness of the strings asks for
        temperament: 0,     // index in TEMPERAMENTS
        unison: 1,          // how far apart the strings of a key are tuned (1: a piano tuned a week ago)
        hardness: 0.5,      // of the felt, 0 to 1
        lid: 1,             // 0 closed, 1 open
        mic: 0.3,           // 0 over the strings, 1 across the room
        perspective: 0,     // 0 the player (bass on the left), 1 the audience
        width: 1,           // of the stereo picture
        sympathetic: 1,     // how much the strings shake each other through the bridge
        noise: 1,           // hammer, key, damper and pedal noises
        decay: 1,           // scales how long the strings ring
        volume: 0.8,
        curve: 0,           // of the velocity: 0 linear, 1 soft, 2 hard, 3 fixed
        polyphony: 88,
        duplex: 1,          // the lengths of string behind the bridge
        body: 1,            // how much the modes of the soundboard color the sound
        air: 1              // and the echo of its high modes
    };
    // Cents from the equal temperament for C, C#, ... B (made relative to A below)
    const TEMPERAMENTS = [
        { name: "Equal", c: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        { name: "Werckmeister III", c: [0, -9.775, -7.82, -5.865, -9.775, -1.955, -11.73, -3.91, -7.82, -11.73, -3.91, -7.82] },
        { name: "Kirnberger III", c: [0, -9.775, -6.843, -5.865, -13.686, -1.955, -9.775, -3.422, -7.82, -10.264, -3.91, -11.731] },
        { name: "Vallotti", c: [5.865, 0, 1.955, 3.91, -1.955, 7.82, -1.955, 3.91, 1.955, 0, 5.865, -3.91] },
        { name: "Meantone 1/4", c: [0, -24.04, -6.843, 10.265, -13.686, 3.422, -20.529, -3.422, -27.373, -10.265, 6.843, -17.108] },
        { name: "Pythagorean", c: [0, 13.685, 3.91, -5.865, 7.82, -1.955, 11.73, 1.955, 15.64, 5.865, -3.91, 9.775] },
        { name: "Just (C)", c: [0, 11.731, 3.91, 15.641, -13.686, -1.955, -9.776, 1.955, 13.686, -15.641, 17.596, -11.731] }
    ];
    /* }}} */

    /* {{{ Small tools */
    let seed = (options.seed | 0) || 0x1e3779b9;
    const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296); };
    const hashK = (k, salt) => { const x = Math.sin(k * 127.1 + salt * 311.7) * 43758.5453; return x - Math.floor(x); };
    const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
    const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
    // How much an allpass (a + z^-1) / (1 + a z^-1) turns the phase back at w (radians per sample)
    const lagAP = (a, w) => w - 2 * Math.atan2(a * Math.sin(w), 1 + a * Math.cos(w));
    // The same for the loss filter b / (1 + a z^-1)
    const lagLP = (a, w) => Math.atan2(-a * Math.sin(w), 1 + a * Math.cos(w));
    // The allpass that delays by d samples exactly at w
    const apFor = (d, w) => Math.sin((1 - d) * w / 2) / Math.sin((1 + d) * w / 2);
    // The same for a second order allpass (a2 + a1 z^-1 + z^-2) / (1 + a1 z^-1 + a2 z^-2)
    const lagBQ = (a1, a2, w) => 2 * w + 2 * Math.atan2(-a1 * Math.sin(w) - a2 * Math.sin(2 * w), 1 + a1 * Math.cos(w) + a2 * Math.cos(2 * w));
    /* }}} */

    /* {{{ The instrument: what each key is made of */
    // How stiff the strings are: wound in the bass (less and less as they get longer), plain steel above
    const inharmonicity = (k) => Math.exp(-8.1 - 0.075 * k) + Math.exp(-10.2 + 0.0925 * (k - 20));
    const stringsOf = (k) => k < 10 ? 1 : k < 30 ? 2 : 3;
    const tune = { cents: new Float64Array(KEYS), stretch: new Float64Array(KEYS) };

    /* The octaves a tuner makes: a partial of a key against the partial of the key an octave up that
       should be the same note. The second against the first in the treble (2:1), the fourth against the
       second in the middle (4:2), the sixth against the third in the bass (6:3) */
    {
        const oct = (j) => {
            const lo = clamp(j - 6, 0, KEYS - 13), b1 = inharmonicity(lo), b2 = inharmonicity(lo + 12);
            const kind = (n) => 1200 * Math.log2(Math.sqrt((1 + 4 * n * n * b1) / (1 + b1)) / Math.sqrt((1 + n * n * b2) / (1 + b2)));
            const mid = smooth(14, 26, lo), high = smooth(34, 46, lo);
            return kind(3) * (1 - mid) + kind(2) * mid * (1 - high) + kind(1) * high;
        };
        // (a semitone takes a twelfth of the stretch of the octave around it)
        tune.stretch[48] = 0;
        for (let k = 49; k < KEYS; k++) tune.stretch[k] = tune.stretch[k - 1] + oct(k) / 12;
        for (let k = 47; k >= 0; k--) tune.stretch[k] = tune.stretch[k + 1] - oct(k + 1) / 12;
    }
    const centsOf = (k) => {
        const t = TEMPERAMENTS[P.temperament | 0].c, pc = (k + 9) % 12;
        return (k - 48) * 100 + (t[pc] - t[9]) + tune.stretch[k] * P.stretch;
    };

    /* The filter of the stiffness, for a string of first partial f1. A partial is where the phase of the loop
       is a whole number of turns: the string asks for n(w) turns at the frequency w, with
       w = n w0 sqrt(1 + B n^2), so the delay it needs falls as the frequency rises. A plain delay gives the
       delay needed at the top of the band (fc), and N second order allpass sections the rest: each one is
       worth one turn, and has its poles in the middle of the band where the string asks for that turn,
       as close to the circle as the band is narrow. Above fc the partials are no longer stretched: the
       sections are counted, and fc comes down until N of them are enough. */
    const dispersionFor = (f1, B, maxN, fcap) => {
        const w0 = TAU * f1 / Math.sqrt(1 + B) / SR;
        const turns = (w) => { const x = w / w0; return Math.sqrt((-1 + Math.sqrt(1 + 4 * B * x * x)) / (2 * B)); };
        const delay = (w) => { const n = turns(w), q = B * n * n; return TAU / w0 * Math.sqrt(1 + q) / (1 + 2 * q); };
        const top = Math.min(0.9 * Math.PI, TAU * fcap / SR);
        const area = (wc) => TAU * turns(wc) - delay(wc) * wc;
        let wc = top, N = Math.ceil(area(wc) / TAU);
        if (N > maxN) {
            let lo = w0, hi = top;
            for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (area(mid) / TAU > maxN) hi = mid; else lo = mid; }
            wc = lo; N = maxN;
        }
        if (N < 1) N = 1;
        // The plain delay, a little under what the top of the band needs, so that the sections are worth N turns exactly
        const tc = delay(wc), flat = tc - (TAU * N - area(wc)) / Math.PI;
        if (flat < 2.5) return { N: 0, a1: [], a2: [], fc: 0 };
        const phase = (w) => w <= wc ? TAU * turns(w) - flat * w : TAU * turns(wc) - flat * wc + (tc - flat) * (w - wc);
        const a1 = [], a2 = [];
        let edge = 0, w = 0;
        const G = 6000, beta = 0.85;
        for (let k = 1; k <= N; k++) {
            // where the string has asked for k turns
            let next = Math.PI;
            if (k < N) { while (w < Math.PI && phase(w) < TAU * k) w += Math.PI / G; const wb = w - Math.PI / G, pa = phase(wb), pb = phase(w); next = wb + (w - wb) * (TAU * k - pa) / Math.max(1e-12, pb - pa); }
            const mid = (edge + next) / 2, half = (next - edge) / 2;
            const eta = (1 - beta * Math.cos(half)) / (1 - beta), rho = eta - Math.sqrt(eta * eta - 1);
            a1.push(-2 * rho * Math.cos(mid)); a2.push(rho * rho);
            edge = next;
        }
        return { N, a1, a2, fc: wc * SR / TAU };
    };
    /* With a few sections only (the upper half of the keyboard), where each one covers a wide band, the
       poles are then moved, one after the other and by smaller and smaller steps, to where the partials
       the ear follows (the first 8 and under 5 kHz, less and less the ones above) are closest to those of the string */
    const refine = (f1, B, d, la) => {
        const N = d.N, w0 = TAU * f1 / Math.sqrt(1 + B) / SR, w1 = TAU * f1 / SR, top = Math.min(0.42 * SR, 12000);
        const W = [], C1 = [], S1 = [], C2 = [], S2 = [], WT = [], TG = [], LP = [], NN = [];
        for (let n = 2; n <= 40; n++) {
            const q = B * n * n, w = n * w0 * Math.sqrt(1 + q);
            if (w * SR / TAU > top) break;
            W.push(w); C1.push(Math.cos(w)); S1.push(Math.sin(w)); C2.push(Math.cos(2 * w)); S2.push(Math.sin(2 * w));
            { const hz = w * SR / TAU, far = hz < 5000 ? 1 : 5000 / hz; WT.push((n <= 8 ? 1 : 64 / (n * n)) * far * far * far); } TG.push(TAU / w0 * Math.sqrt(1 + q) / (1 + 2 * q)); LP.push(lagLP(la, w)); NN.push(n);
        }
        if (!W.length || !N) return d;
        const th = [], gap = [], a1 = d.a1.slice(), a2 = d.a2.slice();
        for (let j = 0; j < N; j++) { const rho = Math.sqrt(a2[j]); th.push(Math.acos(clamp(-a1[j] / (2 * rho), -1, 1))); gap.push(1 - rho); }
        const cost = () => {
            let lag1 = 0;
            for (let j = 0; j < N; j++) { const rho = 1 - gap[j]; a1[j] = -2 * rho * Math.cos(th[j]); a2[j] = rho * rho; lag1 += lagBQ(a1[j], a2[j], w1); }
            const rest = (TAU - lag1 - lagLP(la, w1)) / w1;
            if (rest < 2.2) return 1e12;
            const D = Math.floor(rest - 0.5), at = apFor(rest - D, w1);
            let sum = 0;
            for (let i = 0; i < W.length; i++) {
                let ph = W[i] * D + lagAP(at, W[i]) + LP[i];
                for (let j = 0; j < N; j++) ph += 2 * W[i] + 2 * Math.atan2(-a1[j] * S1[i] - a2[j] * S2[i], 1 + a1[j] * C1[i] + a2[j] * C2[i]);
                const cents = 1200 * Math.log2(Math.max(0.5, 1 + (TAU * NN[i] - ph) / (TG[i] * W[i])));
                sum += WT[i] * cents * cents;
            }
            return sum;
        };
        const search = () => {
            let best = cost();
            for (let step = 0.3; step > 0.004; step *= 0.6) {
                for (let pass = 0; pass < 3; pass++) {
                    let moved = false;
                    for (let j = 0; j < N; j++) for (let which = 0; which < 2; which++) for (let dir = -1; dir <= 1; dir += 2) {
                        const arr = which ? gap : th, was = arr[j];
                        arr[j] = which ? clamp(was * (1 + dir * step), 0.004, 0.97) : clamp(was * (1 + dir * step), 1e-4, Math.PI - 1e-3);
                        const c = cost();
                        if (c < best) { best = c; moved = true; } else arr[j] = was;
                    }
                    if (!moved) break;
                }
            }
            return best;
        };
        let best = search(), keepT = th.slice(), keepG = gap.slice();
        // (with a few sections the search is started from several places, until one is within a cent or so)
        const good = 1.5 * W.length;
        if (N <= 4) for (const t0 of [0.03, 0.1, 0.3, 0.7, 1.3]) for (const g0 of [0.15, 0.4, 0.7, 0.9]) {
            if (best < good) break;
            for (let j = 0; j < N; j++) { th[j] = Math.min(3, t0 * (1 + 0.7 * j)); gap[j] = g0; }
            const c = search();
            if (c < best) { best = c; keepT = th.slice(); keepG = gap.slice(); }
        }
        for (let j = 0; j < N; j++) { th[j] = keepT[j]; gap[j] = keepG[j]; }
        cost();
        return { N, a1, a2, fc: d.fc };
    };
    const lagOf = (d, w) => { let x = 0; for (let j = 0; j < d.N; j++) x += lagBQ(d.a1[j], d.a2[j], w); return x; };
    // What is left for the delay line and the tuning allpass, for a string of first partial f1
    const loopFor = (f1, d, la) => {
        const w1 = TAU * f1 / SR;
        const rest = (TAU - lagOf(d, w1) - lagLP(la, w1)) / w1;
        if (rest < 2.2) return null;
        const D = Math.floor(rest - 0.5), at = apFor(rest - D, w1);
        return { D, at };
    };
    // How far the partials are from where the stiffness puts them, in cents (the worst of the first n, under 8 kHz)
    const partialError = (f1, B, d, la, lp, count) => {
        const f0 = f1 / Math.sqrt(1 + B);
        let worst = 0;
        for (let n = 2; n <= count; n++) {
            const f = n * f0 * Math.sqrt(1 + B * n * n);
            if (f > 8000) break;
            const w = TAU * f / SR, e = 1e-4;
            const ph = (x) => x * lp.D + lagOf(d, x) + lagAP(lp.at, x) + lagLP(la, x);
            const cents = 1200 * Math.log2(1 + (TAU * n - ph(w)) / ((ph(w + e) - ph(w - e)) / (2 * e)) / w);
            if (Math.abs(cents) > Math.abs(worst)) worst = cents;
        }
        return worst;
    };

    const nextPow2 = (n) => { let p = 16; while (p < n) p *= 2; return p; };

    /* A key: its strings, its hammer, and what they are worth now */
    const keys = [];
    const makeKey = (k) => {
        const n = stringsOf(k), ns = n === 1 ? 2 : n;
        const v = {
            k, ns, n,
            // the loops
            buf: [], mask: 0, w: 0, D: new Int32Array(3), at: new Float64Array(3), ts: new Float64Array(3),
            lp: new Float64Array(3), st: new Float64Array(3 * MAXN * 4), N: 0, disp: null, la: 0, lb: 0,
            wt: new Float64Array(3), struck: new Float64Array(3), c: 0, og: 0, sumW2: 1,
            hist: new Float32Array(RING),
            // the state of the key
            active: false, down: false, latched: false, gd: 1, gdOn: 1, level: 0, quiet: 0, kill: false,
            f1: 0, f0: 0, B: 0, fs0: 0, err10: 0, err20: 0, err40: 0, fc: 0, dirty: true, designF1: 0,
            // the hammer
            ham: { on: false, yh: 0, vh: 0, ys: 0, xp: 0, F: 0, n: 0, K: 0, p: 0, mu: 0, m: 0, Z: 0, peak: 0, time: 0 },
            DA: 1, Dab: 2,
            // where it is on the bridge
            za: 0, zb: 0, wa: 1, wb: 0
        };
        const longest = Math.ceil(SR / (27.5 * Math.pow(2, (k - 1.5) / 12))) + 8;
        const size = nextPow2(longest);
        for (let s = 0; s < ns; s++) v.buf.push(new Float32Array(size));
        v.mask = size - 1;
        const u = k / (KEYS - 1) * (ZONES - 1);
        v.za = Math.min(ZONES - 2, Math.floor(u)); v.zb = v.za + 1; v.wb = u - v.za; v.wa = 1 - v.wb;
        return v;
    };

    /* The voicing: how loud each key is given to the soundboard, in dB, from A0 to C8. A tuner evens out a
       keyboard hammer by hammer; these come from the level of each key measured without the color of the
       board (tools/voice.js), the bass 3 dB and the top 5 dB under the middle */
    const VOICING = [19.0, 18.8, 18.1, 17.9, 17.0, 17.0, 15.8, 16.2, 15.9, 15.7, 16.2, 16.2,
        15.6, 16.0, 15.7, 14.0, 14.6, 14.9, 14.7, 14.4, 13.9, 13.9, 13.6, 13.6,
        12.3, 12.0, 12.2, 11.6, 12.2, 12.3, 12.7, 12.1, 12.1, 11.2, 12.2, 11.8,
        11.4, 11.4, 10.8, 10.5, 9.8, 10.5, 10.5, 9.5, 9.7, 8.9, 9.5, 9.1,
        8.5, 8.9, 9.2, 9.0, 7.9, 7.7, 7.7, 7.4, 8.4, 8.2, 6.7, 8.0,
        7.7, 7.7, 7.1, 8.4, 7.2, 8.3, 7.9, 6.7, 7.8, 8.3, 5.4, 6.6,
        6.9, 6.3, 5.2, 5.6, 6.9, 8.3, 9.3, 9.8, 9.6, 10.5, 10.5, 10.9,
        10.1, 10.9, 13.1, 14.6];
    const gainOf = (k) => 0.05 * Math.pow(10, VOICING[k] / 20);

    /* Computes what the loops of a key need from the parameters (tuning, decay). Done when the key is at
       rest: changing the length of a loop that sounds would click */
    const designKey = (v) => {
        const k = v.k;
        const f1 = P.a4 * Math.pow(2, centsOf(k) / 1200), B = inharmonicity(k), f0 = f1 / Math.sqrt(1 + B);
        v.f1 = f1; v.B = B; v.f0 = f0;
        // How long it rings: the first slope (the strings together) and the second (what is left)
        const t60p = clamp(21 * Math.exp(-0.034 * k), 0.5, 24) * P.decay;
        const t60a = t60p * (3.6 - 1.4 * smooth(40, 87, k));
        const ga = Math.pow(10, -3 / (t60a * f0)), gp = Math.pow(10, -3 / (t60p * f0));
        // The high partials die faster: the loss filter, a one pole low pass
        const fq = Math.min(9000, 1100 * Math.pow(2, k / 30)), fh = Math.min(2 * fq, 0.42 * SR);
        const t60h = t60a / (1 + (fh / fq) * (fh / fq));
        const r = Math.pow(10, -3 / (t60h * f0)) / ga, wh = TAU * fh / SR, w1 = TAU * f1 / SR;
        const A = 1 - r * r, Bq = 1 - r * r * Math.cos(wh);
        let la = A > 1e-9 ? (-Bq + Math.sqrt(Math.max(0, Bq * Bq - A * A))) / A : 0;
        la = clamp(la, -0.95, 0);
        let lb = ga * Math.sqrt(1 + 2 * la * Math.cos(w1) + la * la);
        lb = Math.min(lb, 0.99995 * (1 + la));
        v.la = la; v.lb = lb;
        // The stiffness (designed once: a few cents of tuning leave it as it is)
        if (!v.disp || Math.abs(v.designF1 / f1 - 1) > 0.08) {
            const maxN = k < 12 ? 12 : k < 24 ? 10 : k < 36 ? 8 : k < 48 ? 6 : k < 60 ? 4 : k < 76 ? 3 : k < 84 ? 2 : 1;
            v.disp = dispersionFor(f1, B, maxN, 10000);
            // (the top keys always get their sections: the search finds where they are worth something)
            if (v.disp.N < maxN && k >= 48) {
                const a1 = v.disp.a1.slice(), a2 = v.disp.a2.slice();
                while (a1.length < maxN) { a1.push(-2 * 0.5 * Math.cos(0.2 * a1.length + 0.1)); a2.push(0.25); }
                v.disp = { N: maxN, a1, a2, fc: v.disp.fc };
            }
            if (v.disp.N <= 6) v.disp = refine(f1, B, v.disp, la);
            v.designF1 = f1;
        }
        const d = v.disp;
        v.N = d.N; v.fc = d.fc;
        // The strings of the key, a few tenths of a cent apart
        const spread = (0.35 + 0.9 * hashK(k, 1)) * P.unison;
        const offs = v.n === 3 ? [-spread, spread * (0.15 + 0.3 * hashK(k, 2)), spread * (0.7 + 0.3 * hashK(k, 3))]
            : v.n === 2 ? [-spread * 0.6, spread * 0.6] : [0, (0.35 + 0.5 * hashK(k, 4)) * P.unison];
        let dmin = 1e9, sum = 0;
        for (let s = 0; s < v.ns; s++) {
            const fs = f1 * Math.pow(2, offs[s] / 1200);
            const lp = loopFor(fs, d, la);
            v.D[s] = lp.D; v.at[s] = lp.at;
            if (s === 0) v.fs0 = fs;
            // (the sections of each string: a1, a2 and two numbers they remember)
            for (let j = 0; j < d.N; j++) { v.st[(s * MAXN + j) * 4] = d.a1[j]; v.st[(s * MAXN + j) * 4 + 1] = d.a2[j]; }
            if (lp.D < dmin) dmin = lp.D;
            // (the sideways motion of a single string: the bridge hardly gives way to it)
            v.wt[s] = v.n === 1 && s === 1 ? 0.3 : 1;
            sum += v.wt[s] * v.wt[s];
        }
        v.sumW2 = sum;
        v.c = (1 - gp / ga) / sum;
        v.og = gainOf(k) / (v.c * sum);
        /* Where the hammer strikes: an eighth of the string, closer to the end in the top octaves. The way
           to the agraffe and back is a part of the period (the filters of the loop are at the bridge end) */
        const beta = 0.122 - 0.05 * smooth(50, 87, k), period = SR / f1;
        // (in samples and fractions of one: the top strings are a dozen samples long)
        v.Dab = clamp(beta * period, 1, dmin - 4);
        v.DA = clamp((1 - beta) * period / 2, 1, dmin - 3 - v.Dab);
        // What stops it: the damper, a felt on the strings (the long ones take longer)
        const t60d = 0.07 + 0.32 * Math.exp(-k / 26);
        v.gdOn = Math.pow(10, -3 / (t60d * f0));
        v.dirty = false;
    };
    for (let k = 0; k < KEYS; k++) keys.push(makeKey(k));
    for (let k = 0; k < KEYS; k++) designKey(keys[k]);
    const active = [];                           // the keys that sound
    /* }}} */

    /* {{{ The strings nobody plays (the pedal lifts their dampers) */
    const bank = [];
    for (let k = 0; k < KEYS; k++) {
        const size = nextPow2(Math.ceil(SR / (27.5 * Math.pow(2, (k - 1.5) / 12))) + 8);
        bank.push({ k, buf: new Float32Array(size), mask: size - 1, w: 0, D: 2, at: 0, ts: 0, lp: 0, la: 0, lb: 0, energy: 0, gdOn: 1, zone: 0, og: 0, on: false, f1: 0 });
    }
    const designBank = (b) => {
        const v = keys[b.k], f1 = v.f1, w1 = TAU * f1 / SR;
        b.la = v.la; b.lb = v.lb * 0.9997; b.gdOn = v.gdOn; b.f1 = f1;
        const rest = (TAU - lagLP(b.la, w1)) / w1;
        b.D = Math.max(1, Math.floor(rest - 0.5)); b.at = apFor(rest - b.D, w1);
        b.zone = Math.round(b.k / (KEYS - 1) * (ZONES - 1));
        b.og = gainOf(b.k) * 0.5;
    };
    for (let k = 0; k < KEYS; k++) designBank(bank[k]);
    /* }}} */

    /* {{{ The soundboard */
    const MODES = 96;
    const sb = {
        a1: new Float64Array(MODES), a2: new Float64Array(MODES), b: new Float64Array(MODES),
        y1: new Float64Array(MODES), y2: new Float64Array(MODES), f: new Float64Array(MODES),
        gin: new Float64Array(MODES * 3), gl: new Float64Array(MODES), gr: new Float64Array(MODES),
        mx: new Int32Array(MODES), my: new Int32Array(MODES)
    };
    const BOARD = { lx: 1.45, ly: 1.0 };
    {
        // The modes of a plate held by its edge, stiffer along the grain; the lowest ones first
        const list = [];
        for (let m = 1; m <= 24; m++) for (let n = 1; n <= 24; n++) {
            const x = m / BOARD.lx, y = n / BOARD.ly;
            list.push({ m, n, f: Math.sqrt(x * x * x * x + 0.55 * y * y * y * y + 0.9 * x * x * y * y) });
        }
        list.sort((a, b) => a.f - b.f);
        const scale = 52 / list[0].f;
        // where the three parts of the bridge stand on the board (the bass bridge, the long bridge)
        const bridge = [[0.78, 0.70], [0.52, 0.46], [0.22, 0.24]];
        for (let i = 0; i < MODES; i++) {
            const md = list[i], f = md.f * scale * (1 + 0.03 * (hashK(i, 7) - 0.5));
            // (the board loses more in its high modes, and the strings load the low ones)
            const t60 = clamp(2.2 / ((0.035 + 0.02 * hashK(i, 8)) * f), 0.03, 0.6);
            const R = Math.pow(10, -3 / (t60 * SR)), th = TAU * f / SR;
            sb.f[i] = f; sb.a1[i] = 2 * R * Math.cos(th); sb.a2[i] = -R * R; sb.b[i] = (1 - R) * 2 * Math.sin(th);
            sb.mx[i] = md.m; sb.my[i] = md.n;
            for (let z = 0; z < 3; z++)
                sb.gin[i * 3 + z] = Math.sin(Math.PI * md.m * bridge[z][0]) * Math.sin(Math.PI * md.n * bridge[z][1]);
        }
    }
    /* The duplex scale: behind the bridge, the strings of the upper half go on to their pins over a short
       length that nothing damps and that the maker cuts to ring with the string (an octave, a twelfth or two
       octaves above it, never exactly). The bridge shakes these lengths: a shimmer over the treble that
       stays a moment after the note */
    const DUPLEX = 30, DUP_FROM = 40;
    const dup = {
        a1: new Float64Array(DUPLEX), a2: new Float64Array(DUPLEX), b: new Float64Array(DUPLEX), f: new Float64Array(DUPLEX),
        y1: new Float64Array(DUPLEX), y2: new Float64Array(DUPLEX), zone: new Int32Array(DUPLEX), pan: new Float64Array(DUPLEX)
    };
    const designDuplex = () => {
        for (let i = 0; i < DUPLEX; i++) {
            const k = DUP_FROM + Math.round(i * (KEYS - 1 - DUP_FROM) / (DUPLEX - 1));
            const f1 = P.a4 * Math.pow(2, centsOf(k) / 1200);
            // (the highest ratio that stays under 10 kHz, a few cents off)
            let ratio = [4, 3, 2][i % 3];
            while (ratio > 1 && f1 * ratio > 10000) ratio--;
            const f = Math.min(0.45 * SR, f1 * (ratio === 1 ? 2 : ratio) * Math.pow(2, (hashK(i, 21) - 0.5) * 30 / 1200));
            const t60 = 0.35 + 0.5 * hashK(i, 22), R = Math.pow(10, -3 / (t60 * SR)), th = TAU * f / SR;
            dup.f[i] = f; dup.a1[i] = 2 * R * Math.cos(th); dup.a2[i] = -R * R; dup.b[i] = (1 - R) * 2 * Math.sin(th);
            dup.zone[i] = Math.round(k / (KEYS - 1) * (ZONES - 1)); dup.pan[i] = k / (KEYS - 1);
        }
    };
    designDuplex();
    // Two microphones over the board (close) or what the room gets from it (far)
    const placeMics = () => {
        const far = P.mic, side = P.perspective > 0.5 ? -1 : 1;
        const xl = 0.5 - side * (0.27 - 0.12 * far), xr = 0.5 + side * (0.27 - 0.12 * far), y = 0.42 + 0.1 * far;
        for (let i = 0; i < MODES; i++) {
            // (a high mode sends less to a far microphone: its parts cancel each other)
            // (and above 1 kHz the modes overlap: each one counts for less)
            const rad = 1 / (1 + far * 0.5 * (sb.mx[i] + sb.my[i] - 2) * 0.25) / Math.sqrt(1 + (sb.f[i] / 1000) * (sb.f[i] / 1000));
            const tilt = 0.75 + 0.5 * hashK(i, 9);
            sb.gl[i] = Math.sin(Math.PI * sb.mx[i] * xl) * Math.sin(Math.PI * sb.my[i] * y) * rad * tilt;
            sb.gr[i] = Math.sin(Math.PI * sb.mx[i] * xr) * Math.sin(Math.PI * sb.my[i] * (y + 0.06)) * rad * tilt;
        }
    };
    // The many modes above: a sparse echo, a different one for each ear
    const VSIZE = 4096, VTAPS = 44;
    const velvet = {
        accL: new Float32Array(VSIZE), accR: new Float32Array(VSIZE), pos: 0,
        dl: new Int32Array(VTAPS), dr: new Int32Array(VTAPS), gl: new Float64Array(VTAPS), gr: new Float64Array(VTAPS),
        hpL: 0, hpR: 0
    };
    {
        let s = 0x2545f491;
        const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
        const span = 0.045 * SR, first = 0.0006 * SR;
        let el = 0, er = 0;
        for (let i = 0; i < VTAPS; i++) {
            const t0 = first + (span - first) * Math.pow(i / VTAPS, 1.5), t1 = first + (span - first) * Math.pow((i + 1) / VTAPS, 1.5);
            velvet.dl[i] = Math.floor(t0 + r() * (t1 - t0)); velvet.dr[i] = Math.floor(t0 + r() * (t1 - t0));
            const env = Math.exp(-(t0 / SR) / 0.011);
            velvet.gl[i] = (r() < 0.5 ? -1 : 1) * env; velvet.gr[i] = (r() < 0.5 ? -1 : 1) * env;
            el += velvet.gl[i] * velvet.gl[i]; er += velvet.gr[i] * velvet.gr[i];
        }
        for (let i = 0; i < VTAPS; i++) { velvet.gl[i] /= Math.sqrt(el); velvet.gr[i] /= Math.sqrt(er); }
    }
    /* }}} */

    /* {{{ Buses and the state of the instrument */
    const zone = [];
    for (let z = 0; z < ZONES; z++) zone.push(new Float32Array(MAXCHUNK));
    const tmp = new Float32Array(MAXCHUNK), mono = new Float32Array(MAXCHUNK), ext = new Float32Array(MAXCHUNK), port = new Float32Array(MAXCHUNK);
    const mb0 = new Float32Array(MAXCHUNK), mb1 = new Float32Array(MAXCHUNK), mb2 = new Float32Array(MAXCHUNK);
    const preL = new Float32Array(MAXCHUNK), preR = new Float32Array(MAXCHUNK);
    const outL = new Float64Array(MAXCHUNK), outR = new Float64Array(MAXCHUNK);
    const ring = new Float32Array(RING);         // what the bridge did, 256 samples ago, for the other keys
    const panL = new Float64Array(ZONES), panR = new Float64Array(ZONES);
    const S = {
        time: 0,                                 // samples since the start
        pedal: 0, pedalS: 0, sost: 0, soft: 0,
        engage: 1,                               // how much the dampers press on the strings (1: pedal up)
        lidL: 0, lidR: 0, lim: 1, peakL: 0, peakR: 0,
        whoosh: 0, tilt: new Float64Array(ZONES),
        cpu: 0, cpuMax: 0, cpuN: 0, blocks: 0
    };
    // The noises: a few bursts of filtered noise at a time (a key, a damper)
    const BURSTS = 24;
    const burst = { g: new Float64Array(BURSTS), k: new Float64Array(BURSTS), lp: new Float64Array(BURSTS), c: new Float64Array(BURSTS), z: new Int32Array(BURSTS), hp: new Float64Array(BURSTS) };
    let nseed = 0x9e3779b1;
    const LOOK = 48;                             // samples the limiter sees ahead
    const lookL = new Float32Array(64), lookR = new Float32Array(64);
    let lookPos = 0, limEnv = 0;

    const setPans = () => {
        const side = P.perspective > 0.5 ? -0.6 : 1, w = P.width * (1 - 0.55 * P.mic) * side;
        for (let z = 0; z < ZONES; z++) {
            const pos = clamp((z / (ZONES - 1) * 2 - 1) * 0.85 * w, -1, 1);
            panL[z] = Math.cos((pos + 1) * Math.PI / 4); panR[z] = Math.sin((pos + 1) * Math.PI / 4);
        }
    };
    setPans(); placeMics();
    /* }}} */

    /* {{{ Events */
    const QN = 2048;
    const queue = { t: new Float64Array(QN), op: new Int32Array(QN), a: new Float64Array(QN), b: new Float64Array(QN), head: 0, tail: 0 };
    const OP = { on: 1, off: 2, pedal: 3, sost: 4, soft: 5, panic: 6, hold: 7 };
    const push = (t, op, a, b) => {
        // (kept in order: an event with a time goes before the later ones)
        let i = queue.tail;
        queue.tail = (queue.tail + 1) % QN;
        while (i !== queue.head) {
            const j = (i + QN - 1) % QN;
            if (queue.t[j] <= t) break;
            queue.t[i] = queue.t[j]; queue.op[i] = queue.op[j]; queue.a[i] = queue.a[j]; queue.b[i] = queue.b[j];
            i = j;
        }
        queue.t[i] = t; queue.op[i] = op; queue.a[i] = a; queue.b[i] = b;
    };
    // A piece: rows of (seconds, op, a, b), played from the sample it is started at
    const seq = { rows: null, n: 0, pos: 0, t0: 0, on: false };

    const velocityOf = (vel) => {
        const x = clamp(vel, 0, 1), c = P.curve | 0;
        const y = c === 1 ? Math.pow(x, 0.6) : c === 2 ? Math.pow(x, 1.7) : c === 3 ? 0.62 : x;
        return 0.3 * Math.pow(5.4 / 0.3, y);     // m/s: from a pianissimo to what an arm can do
    };

    const addBurst = (gain, seconds, cutoff, z, high) => {
        let slot = 0, least = 1e9;
        for (let i = 0; i < BURSTS; i++) if (burst.g[i] < least) { least = burst.g[i]; slot = i; }
        burst.g[slot] = gain; burst.k[slot] = Math.exp(-1 / (seconds * SR));
        burst.c[slot] = 1 - Math.exp(-TAU * cutoff / SR); burst.z[slot] = z; burst.lp[slot] = 0; burst.hp[slot] = high ? 1 : 0;
    };

    const strike = (k, vel) => {
        const v = keys[k];
        if (!v.active) {
            if (v.dirty) designKey(v);
            v.active = true; v.born = S.time; active.push(v);
            if (active.length > P.polyphony) {
                // too many: the quietest key nobody holds is stopped
                let q = null;
                for (let i = 0; i < active.length; i++) { const o = active[i]; if (!o.down && o !== v && !o.kill && (!q || o.level < q.level)) q = o; }
                if (q) q.kill = true;
            }
        }
        v.down = true; v.kill = false; v.quiet = 0;
        const h = v.ham, hard = P.hardness, soft = S.soft;
        h.on = true; h.yh = 0; h.ys = 0; h.xp = 0; h.F = 0; h.n = 0; h.peak = 0; h.time = 0;
        h.vh = velocityOf(vel);
        h.m = 5.9e-3 * Math.exp(-0.0131 * k);
        const p0 = clamp(2.3 + 0.7 * (k - 15) / 60, 2.2, 3.1);
        h.p = p0 + 0.5 * (hard - 0.5) - 0.15 * soft;
        /* The felt: stiffer in the treble. The knob changes how stiff it is and how fast it stiffens (the
           force at 1 mm of compression is kept when the exponent changes), and the left pedal brings a
           softer part of it under the strings */
        h.K = Math.pow(10, (k <= 39 ? 8.6 + 0.044 * (k - 15) : 9.65 + 0.065 * (k - 39)) + 1.5 * (hard - 0.5) - 0.45 * soft + (h.p - p0) * 3);
        h.mu = 0.1;
        // With the left pedal the hammers move aside: one string of three is not struck
        for (let s = 0; s < v.ns; s++) v.struck[s] = v.n === 1 && s === 1 ? 0.12 : 1;
        if (soft > 0.5 && v.n === 3) v.struck[2] = 0;
        /* What resists the hammer: the strings it meets, side by side (each one sqrt(tension x mass per
           length), 2 N.s/m for the plain steel ones, more for the wound ones of the bass) */
        h.Z = (2.0 + 9.5 * Math.exp(-k / 6.5)) * (v.n === 1 ? 1 : soft > 0.5 && v.n === 3 ? 2 : v.n);
        // The key reaching its bed, and the hammer on the strings: a knock in the board
        const n = P.noise;
        if (n > 0) {
            const g = n * (0.0035 + 0.02 * vel * vel) * (1.3 - 0.6 * P.mic);
            addBurst(g * 0.9, 0.012, 320 + 6 * k, v.za, false);
            addBurst(g * 0.22, 0.004, 3200, v.zb, true);
        }
    };
    // A key pressed so slowly that its hammer never reaches the strings: its damper is up, that is all
    const hold = (k) => {
        const v = keys[k];
        if (!v.active) { if (v.dirty) designKey(v); v.active = true; v.born = S.time; active.push(v); }
        v.down = true; v.kill = false; v.quiet = 0;
    };
    const release = (k) => {
        const v = keys[k];
        if (!v.down) return;
        v.down = false;
        if (!v.active) return;
        // The damper falls on strings that move: a soft noise, and the key coming back up
        if (!v.latched && S.engage > 0.5 && k < NO_DAMPER && P.noise > 0)
            addBurst(P.noise * Math.min(0.02, 0.004 + 0.3 * v.level) * (1.2 - 0.5 * P.mic), 0.03, 700 + 10 * k, v.za, false);
    };
    const setPedal = (x) => {
        x = clamp(x, 0, 1);
        const was = S.pedal;
        S.pedal = x;
        if (P.noise > 0) {
            // The dampers leave all the strings at once (they ring a little), or fall back on them
            if (was < 0.3 && x >= 0.3) { S.whoosh = P.noise * 0.012 * (0.5 + x); addBurst(P.noise * 0.01, 0.05, 160, 1, false); }
            if (was > 0.3 && x <= 0.3) addBurst(P.noise * 0.014, 0.06, 130, 1, false);
        }
    };
    const setSost = (x) => {
        const on = x > 0.5, was = S.sost > 0.5;
        S.sost = x;
        // The middle pedal holds up the dampers that are up when it goes down, and no other
        if (on && !was) for (let k = 0; k < KEYS; k++) keys[k].latched = keys[k].down;
        if (!on && was) for (let k = 0; k < KEYS; k++) keys[k].latched = false;
    };
    const panic = () => {
        for (let i = 0; i < active.length; i++) { const v = active[i]; v.down = false; v.latched = false; v.kill = true; }
        S.pedal = 0; S.sost = 0; queue.head = queue.tail = 0; seq.on = false;
    };
    const run = (op, a, b) => {
        if (op === OP.on) { if (a >= 0 && a < KEYS) { if (b > 0) strike(a | 0, b); else release(a | 0); } }
        else if (op === OP.off) { if (a >= 0 && a < KEYS) release(a | 0); }
        else if (op === OP.pedal) setPedal(a);
        else if (op === OP.sost) setSost(a);
        else if (op === OP.soft) S.soft = clamp(a, 0, 1);
        else if (op === OP.panic) panic();
        else if (op === OP.hold) { if (a >= 0 && a < KEYS) hold(a | 0); }
    };
    /* }}} */

    /* {{{ One sample of a hammer on its strings, before the strings move on */
    const hammerStep = (v) => {
        // The two waves that reach the point of the string under the hammer, between two samples of the loop
        const h = v.ham, mask = v.mask, ia = Math.floor(v.DA), fa = v.DA - ia, ib = Math.floor(v.DA + v.Dab), fb = v.DA + v.Dab - ib;
        const pa = v.w - ia, pb = v.w - ib;
        let vf = 0, n = 0;
        for (let s = 0; s < v.ns; s++) if (v.struck[s] > 0.5) {
            const b = v.buf[s];
            vf += (1 - fa) * b[pa & mask] + fa * b[(pa - 1) & mask] - (1 - fb) * b[pb & mask] - fb * b[(pb - 1) & mask];
            n++;
        }
        vf /= n;
        // Where the felt would be without any force, then the force that agrees with where it ends up
        const x0 = h.yh + T * h.vh - h.ys - T * vf, al = T * T / h.m + T / (2 * h.Z);
        let F = 0;
        if (x0 > 0) {
            F = Math.min(h.F, x0 / al * 0.999);
            for (let it = 0; it < 6; it++) {
                const x = x0 - al * F;
                const xp = Math.pow(x, h.p), fac = Math.max(0, 1 + h.mu * (x - h.xp) / T);
                const g = F - h.K * xp * fac;
                const dg = 1 + al * h.K * (h.p * xp / Math.max(x, 1e-12) * fac + xp * h.mu / T);
                const next = clamp(F - g / dg, 0, x0 / al * 0.9999);
                if (Math.abs(next - F) < 1e-9 * (1 + F)) { F = next; break; }
                F = next;
            }
        }
        const dv = F / (2 * h.Z);
        for (let s = 0; s < v.ns; s++) {
            const g = v.struck[s];
            if (g > 0) {
                const b = v.buf[s], x = dv * g;
                b[pa & mask] += (1 - fa) * x; b[(pa - 1) & mask] += fa * x; b[pb & mask] -= (1 - fb) * x; b[(pb - 1) & mask] -= fb * x;
            }
        }
        h.vh -= T * F / h.m; h.yh += T * h.vh; h.ys += T * (vf + dv);
        h.xp = h.yh - h.ys; h.F = F; h.n++;
        if (F > h.peak) h.peak = F;
        if (F > 0) h.time = h.n;
        if ((h.xp < 0 && h.vh < 0 && h.n > 3) || h.n > 0.03 * SR) h.on = false;
    };
    /* }}} */

    /* {{{ The strings of a key, m samples: what they give the bridge goes to tmp[off...] */
    const runStrings = (v, off, m) => {
        const b0 = v.buf[0], b1 = v.buf[1], b2 = v.ns === 3 ? v.buf[2] : null, mask = v.mask;
        const D0 = v.D[0], D1 = v.D[1], D2 = v.D[2], st = v.st, e0 = v.N * 4, o1 = MAXN * 4, e1 = o1 + e0, o2 = MAXN * 8, e2 = o2 + e0;
        const at0 = v.at[0], at1 = v.at[1], at2 = v.at[2], la = v.la, lb = v.lb;
        const w0 = v.wt[0], w1 = v.wt[1], w2 = v.wt[2], c = v.c, gd = v.gd, hist = v.hist;
        /* The port of the bridge to the other keys: cp = 2 Zp / (all that loads the bridge), which leaves a
           bridge that still takes energy as long as cp < 2 - c (w0² + w1² + w2²); c is under 0.02. A key
           only listens once the junction knows it (the waves it gets left 256 samples ago). */
        const cp = S.time + off - v.born >= RING ? 0.95 * P.sympathetic : 0, back = cp - 1, share = S.share;
        let ts0 = v.ts[0], ts1 = v.ts[1], ts2 = v.ts[2], lp0 = v.lp[0], lp1 = v.lp[1], lp2 = v.lp[2];
        let w = v.w, e = 0, t = S.time + off;
        if (b2) {
            for (let i = 0; i < m; i++) {
                let x0 = -b0[(w - D0) & mask], x1 = -b1[(w - D1) & mask], x2 = -b2[(w - D2) & mask], y;
                for (let j = 0; j < e0; j += 4) { const a1 = st[j], a2 = st[j + 1]; y = a2 * x0 + st[j + 2]; st[j + 2] = a1 * (x0 - y) + st[j + 3]; st[j + 3] = x0 - a2 * y; x0 = y; }
                for (let j = o1; j < e1; j += 4) { const a1 = st[j], a2 = st[j + 1]; y = a2 * x1 + st[j + 2]; st[j + 2] = a1 * (x1 - y) + st[j + 3]; st[j + 3] = x1 - a2 * y; x1 = y; }
                for (let j = o2; j < e2; j += 4) { const a1 = st[j], a2 = st[j + 1]; y = a2 * x2 + st[j + 2]; st[j + 2] = a1 * (x2 - y) + st[j + 3]; st[j + 3] = x2 - a2 * y; x2 = y; }
                y = at0 * x0 + ts0; ts0 = x0 - at0 * y; lp0 = lb * y - la * lp0;
                y = at1 * x1 + ts1; ts1 = x1 - at1 * y; lp1 = lb * y - la * lp1;
                y = at2 * x2 + ts2; ts2 = x2 - at2 * y; lp2 = lb * y - la * lp2;
                // The bridge: moved by its strings, and by the other keys a moment ago
                const own = c * (w0 * lp0 + w1 * lp1 + w2 * lp2), h = t & 255;
                const inc = ext[off + i] - hist[h], vb = own + cp * inc, out = (own + back * inc) * share;
                hist[h] = out; port[off + i] += out;
                b0[w & mask] = (w0 * vb - lp0) * gd; b1[w & mask] = (w1 * vb - lp1) * gd; b2[w & mask] = (w2 * vb - lp2) * gd;
                tmp[off + i] = own;
                e += lp0 * lp0 + lp2 * lp2;
                w++; t++;
            }
        } else {
            for (let i = 0; i < m; i++) {
                let x0 = -b0[(w - D0) & mask], x1 = -b1[(w - D1) & mask], y;
                for (let j = 0; j < e0; j += 4) { const a1 = st[j], a2 = st[j + 1]; y = a2 * x0 + st[j + 2]; st[j + 2] = a1 * (x0 - y) + st[j + 3]; st[j + 3] = x0 - a2 * y; x0 = y; }
                for (let j = o1; j < e1; j += 4) { const a1 = st[j], a2 = st[j + 1]; y = a2 * x1 + st[j + 2]; st[j + 2] = a1 * (x1 - y) + st[j + 3]; st[j + 3] = x1 - a2 * y; x1 = y; }
                y = at0 * x0 + ts0; ts0 = x0 - at0 * y; lp0 = lb * y - la * lp0;
                y = at1 * x1 + ts1; ts1 = x1 - at1 * y; lp1 = lb * y - la * lp1;
                const own = c * (w0 * lp0 + w1 * lp1), h = t & 255;
                const inc = ext[off + i] - hist[h], vb = own + cp * inc, out = (own + back * inc) * share;
                hist[h] = out; port[off + i] += out;
                b0[w & mask] = (w0 * vb - lp0) * gd; b1[w & mask] = (w1 * vb - lp1) * gd;
                tmp[off + i] = own;
                e += lp0 * lp0 + lp1 * lp1;
                w++; t++;
            }
        }
        v.ts[0] = ts0; v.ts[1] = ts1; v.ts[2] = ts2; v.lp[0] = lp0; v.lp[1] = lp1; v.lp[2] = lp2; v.w = w;
        return e;
    };

    const silence = (v) => {
        for (let s = 0; s < v.ns; s++) v.buf[s].fill(0);
        v.ts.fill(0); v.lp.fill(0); for (let j = 2; j < v.st.length; j += 4) { v.st[j] = 0; v.st[j + 1] = 0; } v.hist.fill(0);
        v.active = false; v.kill = false; v.level = 0; v.ham.on = false; v.quiet = 0;
    };
    /* }}} */

    /* {{{ A chunk of m samples (at most MAXCHUNK), written at off in the output */
    const chunk = (L, R, off, m) => {
        for (let z = 0; z < ZONES; z++) zone[z].fill(0, 0, m);
        mono.fill(0, 0, m); port.fill(0, 0, m);
        // What the junction of the bridges got 256 samples ago, already divided by the number of keys it had
        for (let i = 0; i < m; i++) ext[i] = ring[(S.time + i) & 255];
        S.share = 1 / Math.max(1, active.length);

        // The dampers follow the pedal: between a quarter and three quarters of its travel they only brush the strings
        const ps = S.pedalS + (S.pedal - S.pedalS) * Math.min(1, m / (0.012 * SR));
        S.pedalS = ps;
        const engage = 1 - smooth(0.22, 0.72, ps);
        S.engage = engage;

        /* The keys that sound */
        for (let a = active.length - 1; a >= 0; a--) {
            const v = active[a], k = v.k;
            const held = v.down || v.latched || k >= NO_DAMPER;
            const e = held ? 0 : engage;
            v.gd = v.kill ? Math.pow(v.gdOn, 6) * 0.9 : e > 0 ? Math.pow(v.gdOn, e * e) : 1;
            let energy = 0;
            if (v.ham.on) {
                let i = 0;
                for (; i < m && v.ham.on; i++) { hammerStep(v); energy += runStrings(v, i, 1); }
                if (i < m) energy += runStrings(v, i, m - i);
            } else energy = runStrings(v, 0, m);
            const za = zone[v.za], zb = zone[v.zb], ga = v.og * v.wa, gb = v.og * v.wb;
            for (let i = 0; i < m; i++) { const x = tmp[i]; za[i] += ga * x; zb[i] += gb * x; mono[i] += x; }
            v.level = Math.sqrt(energy / (2 * m));
            // Nothing left of it, and nobody holds it: the key is at rest
            if (v.level < 3e-6 && !v.ham.on) {
                v.quiet += m;
                if ((!v.down && !v.latched && v.quiet > 0.1 * SR) || v.kill) { silence(v); active[a] = active[active.length - 1]; active.pop(); }
                // (a key held for minutes: numbers too small to compute with are zeros)
                else if (v.level < 1e-12 && v.level > 0) { for (let s = 0; s < v.ns; s++) v.buf[s].fill(0); v.ts.fill(0); v.lp.fill(0); for (let j = 2; j < v.st.length; j += 4) { v.st[j] = 0; v.st[j + 1] = 0; } }
            } else v.quiet = 0;
        }

        /* The noises of the mechanism, into the board */
        for (let b = 0; b < BURSTS; b++) {
            let g = burst.g[b];
            if (g < 1e-6) { burst.g[b] = 0; continue; }
            const kk = burst.k[b], c = burst.c[b], z = zone[burst.z[b]], hp = burst.hp[b];
            let lp = burst.lp[b];
            for (let i = 0; i < m; i++) {
                nseed = (Math.imul(nseed, 1664525) + 1013904223) | 0;
                const x = nseed / 2147483648;
                lp += c * (x - lp);
                z[i] += g * (hp ? x - lp : lp);
                g *= kk;
            }
            burst.g[b] = g; burst.lp[b] = lp;
        }

        /* The strings nobody plays */
        const chiB = 0.1 * P.sympathetic, driven = active.length > 0 || S.whoosh > 0;
        let whoosh = S.whoosh;
        for (let k = 0; k < KEYS; k++) {
            const b = bank[k], free = k >= NO_DAMPER ? 1 : 1 - engage;
            if (keys[k].active) { if (b.on) { b.buf.fill(0); b.ts = 0; b.lp = 0; b.on = false; b.energy = 0; } continue; }
            if (!b.on && (free <= 0 || !driven)) continue;
            if (!b.on) { if (keys[k].dirty) { designKey(keys[k]); } if (b.f1 !== keys[k].f1) designBank(b); }
            const gd = free >= 1 ? 1 : Math.pow(b.gdOn, (1 - free) * (1 - free));
            const buf = b.buf, mask = b.mask, D = b.D, at = b.at, la = b.la, lb = b.lb, z = zone[b.zone], og = b.og;
            let w = b.w, ts = b.ts, lp = b.lp, e = 0, wn = whoosh * free;
            for (let i = 0; i < m; i++) {
                const x = buf[(w - D) & mask], y = at * x + ts;
                ts = x - at * y; lp = lb * y - la * lp;
                let inj = chiB * mono[i];
                if (wn > 0) { nseed = (Math.imul(nseed, 1664525) + 1013904223) | 0; inj += wn * (nseed / 2147483648); }
                buf[w & mask] = lp * gd + inj;
                z[i] += og * lp;
                e += lp * lp;
                w++;
            }
            b.w = w; b.ts = ts; b.lp = lp; b.energy = e / m; b.on = true;
            if (b.energy < 1e-13 && (free <= 0 || !driven)) { buf.fill(0); b.ts = 0; b.lp = 0; b.on = false; }
        }
        S.whoosh = whoosh > 1e-5 ? whoosh * Math.exp(-m / (0.035 * SR)) : 0;

        /* What the bridges sent to their junction, for the keys in 256 samples */
        for (let i = 0; i < m; i++) ring[(S.time + i) & 255] = port[i];

        /* The soundboard. What the bridge gives it is a speed; what the air gets from a board grows with the
           frequency until the waves in the wood are as long as the ones in the air (around 1.5 kHz): 6 dB
           per octave from 250 Hz to there */
        {
            const c = 1 - Math.exp(-TAU * 1500 / SR);
            for (let z = 0; z < ZONES; z++) {
                const b = zone[z];
                let lp = S.tilt[z];
                for (let i = 0; i < m; i++) { const x = b[i]; lp += c * (x - lp); b[i] = x + 5 * (x - lp); }
                S.tilt[z] = lp + 1e-20;
            }
        }
        const z0 = zone[0], z1 = zone[1], z2 = zone[2], z3 = zone[3], z4 = zone[4], z5 = zone[5];
        for (let i = 0; i < m; i++) {
            mb0[i] = z0[i] + z1[i]; mb1[i] = z2[i] + z3[i]; mb2[i] = z4[i] + z5[i];
            preL[i] = panL[0] * z0[i] + panL[1] * z1[i] + panL[2] * z2[i] + panL[3] * z3[i] + panL[4] * z4[i] + panL[5] * z5[i];
            preR[i] = panR[0] * z0[i] + panR[1] * z1[i] + panR[2] * z2[i] + panR[3] * z3[i] + panR[4] * z4[i] + panR[5] * z5[i];
        }
        const direct = 0.62 - 0.22 * P.mic, modal = (0.5 + 0.25 * P.mic) * P.body, air = (0.17 + 0.14 * P.mic) * (0.55 + 0.45 * P.lid) * P.air;
        for (let i = 0; i < m; i++) { outL[i] = direct * preL[i]; outR[i] = direct * preR[i]; }
        for (let j = 0; j < MODES; j++) {
            const a1 = sb.a1[j], a2 = sb.a2[j], bb = sb.b[j] * modal, g0 = sb.gin[j * 3], g1 = sb.gin[j * 3 + 1], g2 = sb.gin[j * 3 + 2];
            const gl = sb.gl[j], gr = sb.gr[j];
            let y1 = sb.y1[j], y2 = sb.y2[j];
            for (let i = 0; i < m; i++) {
                const y = bb * (g0 * mb0[i] + g1 * mb1[i] + g2 * mb2[i]) + a1 * y1 + a2 * y2 + 1e-20;
                y2 = y1; y1 = y;
                outL[i] += gl * y; outR[i] += gr * y;
            }
            sb.y1[j] = y1; sb.y2[j] = y2;
        }
        // (the duplex lengths, each one where its strings are)
        if (P.duplex > 0) {
            const dg = 1.5 * P.duplex * (0.7 + 0.3 * P.lid);
            for (let j = 0; j < DUPLEX; j++) {
                const a1 = dup.a1[j], a2 = dup.a2[j], bb = dup.b[j] * dg, zb = zone[dup.zone[j]];
                const gl = panL[dup.zone[j]], gr = panR[dup.zone[j]];
                let y1 = dup.y1[j], y2 = dup.y2[j];
                for (let i = 0; i < m; i++) {
                    const y = bb * zb[i] + a1 * y1 + a2 * y2 + 1e-20;
                    y2 = y1; y1 = y;
                    outL[i] += gl * y; outR[i] += gr * y;
                }
                dup.y1[j] = y1; dup.y2[j] = y2;
            }
        }
        // (the echo of the high modes: each tap adds the chunk further in a ring)
        {
            const vm = VSIZE - 1, pos = velvet.pos, aL = velvet.accL, aR = velvet.accR;
            let hl = velvet.hpL, hr = velvet.hpR;
            const hc = 1 - Math.exp(-TAU * 900 / SR);
            for (let i = 0; i < m; i++) { hl += hc * (preL[i] - hl); hr += hc * (preR[i] - hr); preL[i] -= hl; preR[i] -= hr; }
            velvet.hpL = hl; velvet.hpR = hr;
            for (let t = 0; t < VTAPS; t++) {
                const dl = pos + velvet.dl[t], dr = pos + velvet.dr[t], gl = velvet.gl[t] * air, gr = velvet.gr[t] * air;
                for (let i = 0; i < m; i++) { aL[(dl + i) & vm] += gl * preL[i]; aR[(dr + i) & vm] += gr * preR[i]; }
            }
            for (let i = 0; i < m; i++) {
                const p = (pos + i) & vm;
                outL[i] += aL[p]; outR[i] += aR[p]; aL[p] = 0; aR[p] = 0;
            }
            velvet.pos = (pos + m) & vm;
        }

        /* The lid (closed, it keeps the high frequencies in the case), the volume, and a limiter that
           sees 1 ms ahead */
        const q = (1 - P.lid) * 0.72 + 0.12 * P.mic, lc = 1 - Math.exp(-TAU * (1500 + 1400 * P.lid) / SR), vol = P.volume;
        let ll = S.lidL, lr = S.lidR, pl = S.peakL, pr = S.peakR;
        const rel = Math.exp(-1 / (0.12 * SR)), att = 1 - Math.exp(-1 / (LOOK / 4));
        for (let i = 0; i < m; i++) {
            let l = outL[i], r = outR[i];
            ll += lc * (l - ll); lr += lc * (r - lr);
            l = (l + q * (ll - l)) * vol; r = (r + q * (lr - r)) * vol;
            const pk = Math.max(Math.abs(l), Math.abs(r));
            limEnv = pk > limEnv ? pk : limEnv * rel;
            const want = limEnv > 0.89 ? 0.89 / limEnv : 1;
            S.lim += (want - S.lim) * (want < S.lim ? att : 0.0005);
            const dl = lookL[lookPos], dr = lookR[lookPos];
            lookL[lookPos] = l; lookR[lookPos] = r; lookPos = (lookPos + 1) % LOOK;
            l = clamp(dl * S.lim, -0.98, 0.98); r = clamp(dr * S.lim, -0.98, 0.98);
            L[off + i] = l; R[off + i] = r;
            if (l > pl) pl = l; else if (-l > pl) pl = -l;
            if (r > pr) pr = r; else if (-r > pr) pr = -r;
        }
        S.lidL = ll; S.lidR = lr; S.peakL = pl; S.peakR = pr;
        S.time += m;
    };
    /* }}} */

    /* {{{ The interface */
    const E = {
        sampleRate: SR, keys: KEYS, latency: LOOK, temperaments: TEMPERAMENTS.map((t) => t.name), params: P, OP,

        /* Fills two Float32Array with n samples */
        process(L, R, n) {
            const t0 = clock ? clock() : 0;
            let off = 0;
            while (off < n) {
                // The events due now
                for (;;) {
                    let t = 1e18, src = 0;
                    if (queue.head !== queue.tail) t = queue.t[queue.head], src = 1;
                    if (seq.on && seq.pos < seq.n) { const ts = seq.t0 + Math.round(seq.rows[seq.pos * 4] * SR); if (ts < t) { t = ts; src = 2; } }
                    if (!src || t > S.time) break;
                    if (src === 1) { const h = queue.head; queue.head = (h + 1) % QN; run(queue.op[h], queue.a[h], queue.b[h]); }
                    else { const p = seq.pos++ * 4; run(seq.rows[p + 1], seq.rows[p + 2], seq.rows[p + 3]); if (seq.pos >= seq.n) seq.on = false; }
                }
                // Up to the next one
                let m = Math.min(n - off, MAXCHUNK);
                if (queue.head !== queue.tail) m = Math.min(m, Math.max(1, queue.t[queue.head] - S.time));
                if (seq.on && seq.pos < seq.n) m = Math.min(m, Math.max(1, seq.t0 + Math.round(seq.rows[seq.pos * 4] * SR) - S.time));
                chunk(L, R, off, m);
                off += m;
            }
            if (clock) { const d = clock() - t0; S.cpu += d; S.cpuN++; if (d > S.cpuMax) S.cpuMax = d; }
            S.blocks++;
        },

        /* A command: { op: "on", key, vel, at } (at: a time in samples, or nothing for now), "off", "hold"
           (the key goes down without a sound),
           "pedal" / "sost" / "soft" with value, "set" with name and value, "score" with rows, "play", "stop",
           "panic" */
        cmd(c) {
            const at = c.at > S.time ? c.at : S.time;
            switch (c.op) {
                case "on": push(at, OP.on, c.key, c.vel === undefined ? 0.6 : c.vel); break;
                case "off": push(at, OP.off, c.key, 0); break;
                case "hold": push(at, OP.hold, c.key, 0); break;
                case "pedal": push(at, OP.pedal, c.value, 0); break;
                case "sost": push(at, OP.sost, c.value, 0); break;
                case "soft": push(at, OP.soft, c.value, 0); break;
                case "panic": panic(); break;       // (now, with what was waiting: a piece started after it plays)
                case "set": E.set(c.name, c.value); break;
                case "score": seq.rows = c.rows instanceof Float64Array ? c.rows : new Float64Array(c.rows); seq.n = seq.rows.length / 4 | 0; seq.pos = 0; seq.on = false; break;
                case "play": if (seq.rows) { seq.pos = 0; seq.t0 = S.time + (c.delay ? Math.round(c.delay * SR) : 0); seq.on = true; } break;
                case "stop": seq.on = false; panic(); break;
            }
        },

        /* Back to the instrument nobody touched yet: every string at rest, the time at 0 (the parameters stay) */
        reset() {
            for (let k = 0; k < KEYS; k++) {
                const v = keys[k], b = bank[k];
                silence(v); v.down = false; v.latched = false; v.ham.peak = 0; v.ham.time = 0;
                b.buf.fill(0); b.ts = 0; b.lp = 0; b.energy = 0; b.on = false;
            }
            active.length = 0;
            sb.y1.fill(0); sb.y2.fill(0); dup.y1.fill(0); dup.y2.fill(0);
            velvet.accL.fill(0); velvet.accR.fill(0); velvet.hpL = 0; velvet.hpR = 0;
            burst.g.fill(0); burst.lp.fill(0); burst.hp.fill(0);
            ring.fill(0); lookL.fill(0); lookR.fill(0); limEnv = 0; nseed = 0x9e3779b1;
            S.time = 0; S.pedal = 0; S.pedalS = 0; S.sost = 0; S.soft = 0; S.engage = 1; S.lidL = 0; S.lidR = 0; S.lim = 1;
            S.peakL = 0; S.peakR = 0; S.whoosh = 0; S.tilt.fill(0); S.cpu = 0; S.cpuMax = 0; S.cpuN = 0; S.blocks = 0;
            queue.head = queue.tail = 0; seq.on = false; seq.pos = 0;
        },
        /* Plays a little of everything into nothing, then reset(): an engine compiles a loop once it ran
           for a while, and until then a block costs several times more. Done before the first note, the
           first note is on time. Returns the number of blocks it ran */
        warm(blocks) {
            const n = 256, l = new Float32Array(n), r = new Float32Array(n), count = blocks || 260;
            E.reset();
            const at = (b) => b * n;
            push(at(1), OP.pedal, 1, 0);
            // (keys of one, two and three strings, with and without a damper)
            [2, 8, 14, 22, 33, 41, 52, 60, 71, 80, 86].forEach((k, i) => { push(at(3 + i), OP.on, k, 0.4 + 0.05 * i); push(at(60 + i), OP.off, k, 0); });
            push(at(80), OP.pedal, 0.5, 0); push(at(90), OP.pedal, 0, 0); push(at(95), OP.soft, 1, 0);
            [5, 18, 30, 44, 57, 66, 77].forEach((k, i) => { push(at(100 + i), OP.on, k, 0.9); push(at(130 + i), OP.off, k, 0); });
            push(at(110), OP.sost, 1, 0); push(at(140), OP.hold, 27, 0); push(at(150), OP.on, 39, 0.8); push(at(160), OP.off, 39, 0);
            push(at(170), OP.sost, 0, 0); push(at(171), OP.soft, 0, 0); push(at(180), OP.off, 27, 0);
            for (let k = 0; k < KEYS; k += 3) { push(at(185) + k, OP.on, k, 0.6); push(at(230), OP.off, k, 0); }
            for (let i = 0; i < count; i++) E.process(l, r, n);
            E.reset();
            return count;
        },
        /* A MIDI message, |offset| samples after the start of the next block: notes (A0 is 21), the three
           pedals (controllers 64, continuous, 66 and 67), all notes off (120, 123) */
        midi(status, d1, d2, offset) {
            const at = S.time + (offset > 0 ? offset | 0 : 0), type = status & 0xf0;
            if (type === 0x90 && d2 > 0) { if (d1 >= 21 && d1 <= 108) push(at, OP.on, d1 - 21, d2 / 127); }
            else if (type === 0x80 || type === 0x90) { if (d1 >= 21 && d1 <= 108) push(at, OP.off, d1 - 21, 0); }
            else if (type === 0xb0) {
                if (d1 === 64) push(at, OP.pedal, d2 / 127, 0);
                else if (d1 === 66) push(at, OP.sost, d2 >= 64 ? 1 : 0, 0);
                else if (d1 === 67) push(at, OP.soft, d2 >= 64 ? 1 : 0, 0);
                else if (d1 === 120 || d1 === 123) push(at, OP.panic, 0, 0);
            }
        },
        set(name, value) {
            if (!(name in P) || typeof value !== "number" || value !== value) return;
            P[name] = value;
            if (name === "a4" || name === "stretch" || name === "temperament" || name === "unison" || name === "decay") {
                // The keys at rest are tuned now, the others when they next are
                for (let k = 0; k < KEYS; k++) { const v = keys[k]; if (v.active) v.dirty = true; else { designKey(v); } }
                for (let k = 0; k < KEYS; k++) if (!bank[k].on && !keys[k].dirty) designBank(bank[k]);
                if (name !== "unison" && name !== "decay") designDuplex();
            } else if (name === "mic" || name === "perspective" || name === "width") { setPans(); placeMics(); }
        },

        /* What the display needs, and what the tests read. levels: how much each key moves (88 values) */
        meter(levels) {
            const out = {
                time: S.time, voices: active.length, peakL: S.peakL, peakR: S.peakR, limiter: S.lim, pedal: S.pedalS,
                cpu: S.cpuN ? S.cpu / S.cpuN : 0, cpuMax: S.cpuMax, blocks: S.blocks, playing: seq.on, row: seq.pos,
                seconds: seq.on ? (S.time - seq.t0) / SR : 0, soft: S.soft, sost: S.sost ? 1 : 0, resonators: 0
            };
            for (let k = 0; k < KEYS; k++) if (bank[k].on) out.resonators++;
            if (levels) for (let k = 0; k < KEYS; k++) levels[k] = keys[k].active ? keys[k].level : bank[k].on ? Math.sqrt(bank[k].energy) : 0;
            S.peakL = 0; S.peakR = 0; S.cpu = 0; S.cpuN = 0; S.cpuMax = 0;
            return out;
        },

        /* What a key is made of (tests, and the display) */
        describe(k) {
            const v = keys[k], h = v.ham;
            if (v.dirty && !v.active) designKey(v);
            {
                // (how far the partials of the first string are from the ones of a stiff string, in cents)
                const fs = v.fs0, lp = { D: v.D[0], at: v.at[0] };
                v.err10 = partialError(fs, v.B, v.disp, v.la, lp, 10); v.err20 = partialError(fs, v.B, v.disp, v.la, lp, 20); v.err40 = partialError(fs, v.B, v.disp, v.la, lp, 40);
            }
            return {
                key: k, f1: v.f1, f0: v.f0, B: v.B, strings: v.n, loops: v.ns, sections: v.N, fc: v.fc, fit: [v.err10, v.err20, v.err40], D: Array.from(v.D).slice(0, v.ns),
                c: v.c, la: v.la, lb: v.lb, cents: centsOf(k), strike: [v.DA, v.Dab],
                hammer: { peak: h.peak, contact: h.time / SR, mass: h.m, K: h.K, p: h.p }
            };
        }
    };
    return E;
    /* }}} */
}

if (typeof module !== "undefined") module.exports = PianoCore;
