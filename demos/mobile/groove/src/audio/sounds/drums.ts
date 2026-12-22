/*
    The eight drum voices, synthesized: no sample is loaded. |params| is what the knobs of the track
    set, |kit| the character the pattern asks for.
*/
import type { Kit, TrackSound } from "../../data/types.ts";
import { TAU, bandPass, finish, highPass, lowPass, rng } from "./dsp.ts";

export type DrumParams = Pick<TrackSound, "tune" | "decay" | "tone">;
type Recipe = (p: DrumParams, kit: Kit, sr: number) => Float32Array;

const RECIPES: readonly Recipe[] = [
    /* Kick */
    (p, kit, sr) => {
        const style = kit.kick;
        const base = (style === "808" ? 41 : style === "deep" ? 45 : style === "soft" ? 52 : 50) * Math.pow(2, p.tune / 12);
        const decay = (style === "808" ? 0.34 : style === "soft" ? 0.14 : 0.2) * (0.4 + p.decay * 1.4);
        const len = Math.min(sr * 1.1, Math.ceil(sr * decay * 4));
        const out = new Float32Array(len), noise = rng(11), click = highPass(1800, sr);
        let ph = 0;
        const drive = 1 + p.tone * 3.5;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const f = base + (style === "808" ? 90 : 170) * Math.exp(-t / 0.028) + 420 * p.tone * Math.exp(-t / 0.004);
            ph += f / sr;
            let x = Math.sin(TAU * ph) * Math.exp(-t / decay) * Math.min(1, t * 2500);
            x = Math.tanh(x * drive);
            x += click(noise()) * Math.exp(-t / 0.003) * (0.15 + p.tone * 0.35);
            out[i] = x;
        }
        return finish(out, 0.95);
    },
    /* Snare */
    (p, kit, sr) => {
        const style = kit.snare;
        const tune = Math.pow(2, p.tune / 12);
        const decay = (style === "gated" ? 0.22 : style === "soft" ? 0.09 : 0.11) * (0.5 + p.decay * 1.2);
        const len = Math.ceil(sr * (style === "gated" ? decay * 1.7 : decay * 4));
        const out = new Float32Array(len), noise = rng(23);
        const h = highPass(style === "soft" ? 900 : 1400, sr), l = lowPass(3500 + p.tone * 9000, sr), body = bandPass(2400 * tune, 1.1, sr);
        let p1 = 0, p2 = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            p1 += (186 * tune + 60 * Math.exp(-t / 0.01)) / sr;
            p2 += 331 * tune / sr;
            const tone = (Math.sin(TAU * p1) + 0.6 * Math.sin(TAU * p2)) * Math.exp(-t / 0.055);
            const n = noise();
            let e = Math.exp(-t / decay);
            if (style === "gated") e = t < decay ? 0.75 : Math.max(0, 0.75 * (1 - (t - decay) / (decay * 0.6)));
            out[i] = tone * 0.55 + (l(h(n)) * 0.8 + body(n) * 0.7) * e * (0.6 + p.tone * 0.6);
        }
        return finish(out, 0.85);
    },
    /* Clap */
    (p, kit, sr) => {
        const decay = 0.09 * (0.5 + p.decay * 1.6), len = Math.ceil(sr * (0.03 + decay * 4));
        const out = new Float32Array(len), noise = rng(37);
        const band = bandPass(1100 * Math.pow(2, p.tune / 12) + p.tone * 900, 1.3, sr), h = highPass(600, sr);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let e = 0;
            for (let k = 0; k < 3; k++) { const d = t - k * 0.011; if (d >= 0 && d < 0.011) e = Math.max(e, Math.exp(-d / 0.0035)); }
            if (t > 0.033) e = Math.max(e, 0.8 * Math.exp(-(t - 0.033) / decay));
            out[i] = h(band(noise())) * e;
        }
        return finish(out, 0.82);
    },
    /* Hats, closed then open */
    (p, kit, sr) => hat(p, sr, 0.022 * (0.5 + p.decay * 1.8), 0.55, 41),
    (p, kit, sr) => hat(p, sr, 0.14 * (0.4 + p.decay * 1.6), 0.6, 43),
    /* Tom */
    (p, kit, sr) => {
        const base = 98 * Math.pow(2, p.tune / 12), decay = 0.14 * (0.5 + p.decay * 1.4);
        const len = Math.ceil(sr * decay * 4), out = new Float32Array(len), noise = rng(51), l = lowPass(1200 + p.tone * 3000, sr);
        let ph = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            ph += base * (1 + 0.6 * Math.exp(-t / 0.04)) / sr;
            out[i] = (Math.sin(TAU * ph) + l(noise()) * 0.25 * Math.exp(-t / 0.02)) * Math.exp(-t / decay) * Math.min(1, t * 1500);
        }
        return finish(out, 0.8);
    },
    /* Rim */
    (p, kit, sr) => {
        const tune = Math.pow(2, p.tune / 12), len = Math.ceil(sr * (0.03 + p.decay * 0.12));
        const out = new Float32Array(len), noise = rng(61), a = bandPass(1750 * tune, 14, sr), b = bandPass(470 * tune, 9, sr);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const x = i < 40 ? noise() : noise() * 0.04 * p.tone;
            out[i] = (a(x) * (1 + p.tone) + b(x)) * Math.exp(-t / (0.008 + p.decay * 0.03));
        }
        return finish(out, 0.75);
    },
    /* Perc */
    (p, kit, sr) => {
        const tune = Math.pow(2, p.tune / 12);
        if (kit.perc === "cowbell") {
            const decay = 0.07 * (0.5 + p.decay * 2), len = Math.ceil(sr * decay * 4), out = new Float32Array(len);
            const band = bandPass(900 * tune, 2.2, sr);
            let a = 0, b = 0;
            for (let i = 0; i < len; i++) {
                const t = i / sr;
                a = (a + 562 * tune / sr) % 1; b = (b + 845 * tune / sr) % 1;
                out[i] = band((a < 0.5 ? 1 : -1) + (b < 0.5 ? 1 : -1)) * Math.exp(-t / decay) * (1 + Math.exp(-t / 0.008));
            }
            return finish(out, 0.55);
        }
        const decay = 0.035 * (0.5 + p.decay * 2), len = Math.ceil(sr * (0.02 + decay * 5)), out = new Float32Array(len);
        const noise = rng(71), h = highPass((4200 + p.tone * 4000) * tune, sr);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const e = t < 0.014 ? t / 0.014 : Math.exp(-(t - 0.014) / decay);
            out[i] = h(noise()) * e * e;
        }
        return finish(out, 0.5);
    }
];

function hat(p: DrumParams, sr: number, decay: number, noiseMix: number, seed: number): Float32Array {
    const len = Math.ceil(sr * Math.min(1.2, decay * 4.5)), out = new Float32Array(len), noise = rng(seed);
    const freqs = [205.3, 304.4, 369.6, 522.7, 540, 800], ph = [0, 0, 0, 0, 0, 0];
    const tune = Math.pow(2, p.tune / 12) * (1.6 + p.tone * 0.9);
    const band = bandPass(9000, 0.9, sr), h = highPass(6800 + p.tone * 2200, sr);
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        let m = 0;
        for (let k = 0; k < 6; k++) { ph[k] = (ph[k] + freqs[k] * tune / sr) % 1; m += ph[k] < 0.5 ? 1 : -1; }
        out[i] = h(band(m / 6) * 2 + noise() * noiseMix) * Math.exp(-t / decay);
    }
    return finish(out, 0.55);
}

export function drumHit(index: number, params: DrumParams, kit: Kit, sr: number): Float32Array {
    return RECIPES[index](params, kit, sr);
}
