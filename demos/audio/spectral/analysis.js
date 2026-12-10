/*
 * Spectral: the analysis of a sound, on the main thread, before it's played. A short-time Fourier transform
 * (2048 samples under a Hann window, every 512), then for each frame and each bin:
 *   lnA  the level of the bin (ln). The sum of the bins of a frame, each one a cosine of that level at its
 *        phase, is the sample in the middle of the frame
 *   lnF  its frequency (ln of the ratio to the root): not the one of the bin, the one found from how far its
 *        phase went since the frame before (the phase vocoder), so a partial that turns at this frequency from
 *        the phase of the frame before arrives at the phase of this one. The bins around a peak of the spectrum
 *        take the frequency of the peak: they are the same sine
 *   amp, ratio  the same two, not as logarithms
 *   ph   its phase in the middle of the frame (turns), and peak, the bin of its peak
 *   lnE  the level of the spectrum around it (ln): its formants, without its harmonics
 * The engine reads these frames at any speed: each bin is a partial of a voice.
 *
 * Also here: the sounds of the demo (a sung phrase, a bell, a drum loop), computed, and the reader of WAV files.
 */
"use strict";

const SpectralAnalysis = {
    SIZE: 2048, HOP: 512, ROOT: 261.6256,

    // In place, forward
    fft(re, im) {
        const n = re.length;
        let t = this.tables && this.tables.n == n ? this.tables : null;
        if (!t) {
            t = this.tables = { n, cos: new Float32Array(n / 2), sin: new Float32Array(n / 2), rev: new Uint32Array(n) };
            const bits = Math.round(Math.log2(n));
            for (let i = 0; i < n / 2; i++) { t.cos[i] = Math.cos(2 * Math.PI * i / n); t.sin[i] = -Math.sin(2 * Math.PI * i / n); }
            for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); t.rev[i] = r; }
        }
        for (let i = 0; i < n; i++) { const j = t.rev[i]; if (j > i) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; } }
        for (let size = 2; size <= n; size <<= 1) {
            const half = size >> 1, step = n / size;
            for (let i = 0; i < n; i += size) {
                for (let j = 0, k = 0; j < half; j++, k += step) {
                    const c = t.cos[k], s = t.sin[k], a = i + j, b = a + half, xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
                    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                }
            }
        }
    },

    /*
     * The first half of the analysis, the one that is arithmetic: for each frame and each bin, its level, its phase
     * in the middle of the frame (turns) and its frequency (Hz). gpu.js computes the same three arrays on the GPU.
     */
    stft(pcm, rate, N, hop) {
        const K = N / 2, frames = Math.max(2, Math.floor((pcm.length - N) / hop) + 1);
        const amp = new Float32Array(frames * K), ph = new Float32Array(frames * K), fq = new Float32Array(frames * K);
        const win = new Float32Array(N), re = new Float32Array(N), im = new Float32Array(N), last = new Float32Array(K);
        for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
        const binHz = rate / N, turn = hop / N;
        for (let f = 0; f < frames; f++) {
            const at = f * hop, o = f * K;
            for (let i = 0; i < N; i++) { re[i] = (pcm[at + i] || 0) * win[i]; im[i] = 0; }
            this.fft(re, im);
            for (let k = 0; k < K; k++) {
                // The phase in the middle of the frame: half a turn per bin from the one at its start
                const sign = k & 1 ? -1 : 1, p = Math.atan2(im[k] * sign, re[k] * sign) / (2 * Math.PI);
                amp[o + k] = 2 * Math.hypot(re[k], im[k]) / N;
                // How far the phase went since the last frame, less what the bin itself turns: its true frequency
                let d = p - last[k] - k * turn;
                d -= Math.round(d);
                fq[o + k] = f ? Math.max(k - 1, Math.min(k + 1, k + d / turn)) * binHz : k * binHz;
                last[k] = p;
                ph[o + k] = p - Math.floor(p);
            }
        }
        return { frames, bins: K, amp, ph, fq };
    },
    // The second half: which peak each bin belongs to, the envelope, and the logarithms the engine morphs with
    finish(st, root) {
        const { frames, bins: K, amp, ph, fq } = st, FLOOR = 1e-7;
        const ratio = new Float32Array(frames * K), lnA = new Float32Array(frames * K), lnF = new Float32Array(frames * K), lnE = new Float32Array(frames * K), peak = new Uint16Array(frames * K);
        const tmp = new Float32Array(K + 1);
        for (let f = 0; f < frames; f++) {
            const o = f * K;
            // The peaks, and for each bin the peak it belongs to: up to the lowest bin between two peaks
            let prev = -1, valley = 0;
            for (let k = 1; k < K; k++) {
                const m = amp[o + k];
                if (prev >= 0 && m < amp[o + valley]) valley = k;
                if (m > amp[o + k - 1] && m >= (k + 1 < K ? amp[o + k + 1] : 0) && m > FLOOR * 10) {
                    if (prev < 0) for (let i = 0; i < k; i++) peak[o + i] = k;
                    else { for (let i = prev; i <= valley; i++) peak[o + i] = prev; for (let i = valley + 1; i < k; i++) peak[o + i] = k; }
                    prev = k; valley = k + 1 < K ? k + 1 : k;
                }
            }
            if (prev < 0) for (let i = 0; i < K; i++) peak[o + i] = i; else for (let i = prev; i < K; i++) peak[o + i] = prev;
            // The envelope: the highest of 7 bins, then the mean power of 13
            for (let k = 0; k < K; k++) { let m = 0; for (let i = Math.max(0, k - 3); i <= Math.min(K - 1, k + 3); i++) if (amp[o + i] > m) m = amp[o + i]; tmp[k] = m * m; }
            let sum = 0, n = 0;
            for (let k = 0; k <= 6; k++) { sum += tmp[k]; n++; }
            for (let k = 0; k < K; k++) {
                lnE[o + k] = 0.5 * Math.log(Math.max(FLOOR * FLOOR, sum / n));
                if (k + 7 < K) { sum += tmp[k + 7]; n++; }
                if (k - 6 >= 0) { sum -= tmp[k - 6]; n--; }
            }
            for (let k = 0; k < K; k++) {
                const fr = Math.max(1, fq[o + peak[o + k]]) / root;
                ratio[o + k] = fr;
                lnA[o + k] = Math.log(Math.max(FLOOR, amp[o + k]));
                lnF[o + k] = Math.log(fr);
            }
        }
        // The first frame has nothing before it: it takes the frequencies of the second
        for (let k = 0; k < K; k++) { lnF[k] = lnF[K + k]; ratio[k] = ratio[K + k]; }
        return { op: "sound", slot: 0, frames, bins: K, amp, ratio, lnA, lnF, lnE, ph, peak, root };
    },
    // pcm: Float32Array (one channel), rate: its sample rate. Returns what the "sound" command of the engine takes.
    // options: { size, hop, root }, and { stft: fn } to compute the first half elsewhere (the GPU)
    analyze(pcm, rate, options) {
        options = options || {};
        const N = options.size || this.SIZE, hop = options.hop || N / 4, t0 = performance.now();
        const st = (options.stft && options.stft(pcm, rate, N, hop)) || this.stft(pcm, rate, N, hop), t1 = performance.now();
        const out = this.finish(st, options.root || this.ROOT);
        out.rate = rate / hop; out.seconds = pcm.length / rate;
        out.ms = performance.now() - t0; out.msStft = t1 - t0;
        return out;
    },

    // A WAV file (ArrayBuffer): { pcm: Float32Array (the mean of its channels), rate }, or null
    wav(buffer) {
        const d = new DataView(buffer), tag = (o) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
        if (buffer.byteLength < 44 || tag(0) != "RIFF" || tag(8) != "WAVE") return null;
        let format = 1, channels = 1, rate = 44100, bits = 16, pcm = null;
        for (let o = 12; o + 8 <= buffer.byteLength; ) {
            const id = tag(o), size = d.getUint32(o + 4, true), at = o + 8;
            if (id == "fmt ") {
                format = d.getUint16(at, true); channels = d.getUint16(at + 2, true); rate = d.getUint32(at + 4, true); bits = d.getUint16(at + 14, true);
                // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of its GUID
                if (format == 0xfffe && size >= 26) format = d.getUint16(at + 24, true);
            } else if (id == "data") {
                const bytes = bits / 8, count = Math.floor(Math.min(size, buffer.byteLength - at) / (bytes * channels));
                if ((format != 1 && format != 3) || !count || !channels) return null;
                pcm = new Float32Array(count);
                for (let i = 0, p = at; i < count; i++) {
                    let s = 0;
                    for (let c = 0; c < channels; c++, p += bytes) {
                        if (format == 3) s += bits == 64 ? d.getFloat64(p, true) : d.getFloat32(p, true);
                        else if (bits == 8) s += (d.getUint8(p) - 128) / 128;
                        else if (bits == 16) s += d.getInt16(p, true) / 32768;
                        else if (bits == 24) s += ((d.getInt8(p + 2) << 16) | d.getUint16(p, true)) / 8388608;
                        else s += d.getInt32(p, true) / 2147483648;
                    }
                    pcm[i] = s / channels;
                }
                break;
            }
            o = at + size + (size & 1);
        }
        return pcm ? { pcm, rate } : null;
    },

    /* ------------------------------------------------------------------------------------------- The sounds */
    // A sung phrase: a pulse through five formants, a e i o u on five notes, with a vibrato and some breath
    phrase(rate) {
        const V = [[650, 1080, 2650, 2900, 3250], [400, 1700, 2600, 3200, 3580], [290, 1870, 2800, 3250, 3540], [400, 800, 2600, 2800, 3000], [350, 600, 2700, 2900, 3300]];
        const G = [[1, 0.5, 0.45, 0.4, 0.08], [1, 0.2, 0.25, 0.2, 0.1], [1, 0.18, 0.13, 0.1, 0.03], [1, 0.32, 0.25, 0.25, 0.05], [1, 0.1, 0.14, 0.2, 0.05]];
        const notes = [57, 60, 64, 62, 57], dur = 0.9, n = Math.round(rate * dur * notes.length), out = new Float32Array(n);
        const z = new Float64Array(20);
        let phase = 0, lp = 0, seed = 3, f0 = 220, nz = 0;
        for (let i = 0; i < n; i++) {
            const t = i / rate, at = Math.min(notes.length - 1, Math.floor(t / dur)), u = t / dur - at;
            const target = 440 * Math.pow(2, (notes[at] - 69) / 12);
            f0 += (target - f0) * 0.0006;
            const f = f0 * (1 + 0.012 * Math.min(1, u * 3) * Math.sin(2 * Math.PI * 5.4 * t));
            phase += f / rate;
            if (phase >= 1) phase -= 1;
            // A sawtooth with its step smoothed, then a low pass: the slope of a voice
            const dt = f / rate;
            let saw = 2 * phase - 1;
            if (phase < dt) { const x = phase / dt; saw -= x + x - x * x - 1; } else if (phase > 1 - dt) { const x = (phase - 1) / dt; saw -= x * x + x + x + 1; }
            lp += (saw - lp) * 0.16;
            seed = Math.imul(seed, 1664525) + 1013904223 | 0;
            nz += ((seed >>> 0) / 2147483648 - 1 - nz) * 0.5;
            const src = lp + nz * 0.025 * (1 + saw);
            // From one vowel to the next in the last third of a note
            const w = Math.max(0, Math.min(1, (u - 0.7) / 0.3)), a = V[at], b = V[Math.min(4, at + 1)], ga = G[at], gb = G[Math.min(4, at + 1)];
            let s = 0;
            for (let k = 0; k < 5; k++) {
                const fc = a[k] + (b[k] - a[k]) * w, g = ga[k] + (gb[k] - ga[k]) * w, bw = 70 + k * 22;
                // A resonator of two poles
                const r = Math.exp(-Math.PI * bw / rate), c1 = 2 * r * Math.cos(2 * Math.PI * fc / rate), c2 = -r * r;
                const y = src * (1 - r) + c1 * z[k * 2] + c2 * z[k * 2 + 1];
                z[k * 2 + 1] = z[k * 2]; z[k * 2] = y;
                s += y * g;
            }
            const env = Math.min(1, t * 25) * Math.min(1, (n - i) / (rate * 0.25)) * (0.75 + 0.25 * Math.min(1, u * 6));
            out[i] = s * env * 1.6;
        }
        return out;
    },
    // A bell struck once: 24 modes that decay, the high ones first, each a pair that beats
    bell(rate) {
        const R = [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166, 5.433, 6.796, 8.215], n = Math.round(rate * 5), out = new Float32Array(n);
        let seed = 11;
        const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
        for (let m = 0; m < 24; m++) {
            const r = m < 12 ? R[m] : 8.215 * Math.pow(1.13, m - 11) * (0.98 + 0.04 * rnd()), f = 196 * r;
            if (f > rate * 0.45) break;
            const a = (m < 12 ? [0.55, 1, 0.8, 0.45, 0.9, 0.4, 0.35, 0.5, 0.32, 0.24, 0.18, 0.14][m] : 0.14 * Math.pow(0.8, m - 11)) * 0.16, tau = 1 / (0.25 + 0.5 * Math.pow(r, 1.15));
            for (const d of [-1, 1]) {
                const w = 2 * Math.PI * f * (1 + d * 0.0012 * (0.4 + rnd())) / rate, p = rnd() * 6.28, k = Math.exp(-1 / (tau * rate));
                for (let i = 0, e = a; i < n; i++, e *= k) out[i] += e * Math.sin(w * i + p);
            }
        }
        for (let i = 0; i < 64; i++) out[i] *= i / 64;
        return out;
    },
    // Two bars of drums at 120: what a spectrum full of noise and of attacks does to the engine
    drums(rate) {
        const n = rate * 4, out = new Float32Array(n);
        let seed = 5;
        const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 2147483648 - 1;
        const hit = (t0, fn, len) => { const a = Math.round(t0 * rate), m = Math.round(len * rate); for (let i = 0; i < m && a + i < n; i++) out[a + i] += fn(i / rate, i); };
        for (let beat = 0; beat < 8; beat++) {
            const t = beat * 0.5;
            if (beat % 2 == 0 || beat == 5) hit(t + (beat == 5 ? 0.25 : 0), (x) => Math.sin(2 * Math.PI * (48 * x + 9 * (1 - Math.exp(-x * 28)))) * Math.exp(-x * 7) * 0.8, 0.5);
            if (beat % 2 == 1) { let lp = 0; hit(t, (x) => { lp += (rnd() - lp) * 0.6; return (lp * 0.5 + Math.sin(2 * Math.PI * 190 * x) * 0.35 * Math.exp(-x * 20)) * Math.exp(-x * 14); }, 0.3); }
            for (let h = 0; h < 4; h++) { let last = 0; hit(t + h * 0.125, (x) => { const r = rnd(), y = r - last; last = r; return y * 0.12 * Math.exp(-x * (h == 2 ? 18 : 60)); }, 0.2); }
        }
        return out;
    },
    names: ["phrase", "bell", "drums"],
    // One of them by its name, at half the full scale
    sound(name, rate) {
        const pcm = this[name](rate);
        let peak = 0;
        for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > peak) peak = Math.abs(pcm[i]);
        for (let i = 0; i < pcm.length; i++) pcm[i] *= 0.5 / peak;
        return pcm;
    }
};
