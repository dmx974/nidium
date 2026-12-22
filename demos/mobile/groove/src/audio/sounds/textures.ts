/* What the sampler track plays: two seconds of texture, synthesized, that the steps slice */
import type { TextureKind } from "../../data/types.ts";
import { TAU, bandPass, finish, highPass, lowPass, rng, type Filter } from "./dsp.ts";

export function texture(kind: TextureKind, sr: number, rootMidi: number): Float32Array {
    const len = Math.round(sr * 2), out = new Float32Array(len), noise = rng(91);
    const root = 440 * Math.pow(2, (rootMidi + 24 - 69) / 12);
    if (kind === "vinyl") {
        const h = highPass(1500, sr), l = lowPass(400, sr);
        for (let i = 0; i < len; i++) {
            const n = noise();
            const tick = Math.abs(noise()) > 0.9993 ? noise() * 1.6 : 0;
            out[i] = h(n) * 0.06 + l(n) * 0.25 + tick;
        }
    } else if (kind === "rain") {
        const band = bandPass(5200, 0.8, sr), l = lowPass(900, sr);
        let drop = 0;
        for (let i = 0; i < len; i++) {
            const n = noise();
            if (Math.abs(noise()) > 0.9990) drop = 0.9;
            drop *= 0.992;
            out[i] = band(n) * 0.35 + l(n) * 0.3 + drop * noise() * 0.5;
        }
    } else if (kind === "choir") {
        const voices = [1, 1.0047, 1.5, 1.4947, 2, 2.0091], ph = [0, 0.2, 0.4, 0.6, 0.8, 0.1];
        const f1 = bandPass(720, 5, sr), f2 = bandPass(1150, 6, sr), f3 = bandPass(2700, 8, sr);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let s = 0;
            for (let k = 0; k < voices.length; k++) {
                ph[k] = (ph[k] + root * voices[k] * (1 + 0.004 * Math.sin(TAU * (4.6 + k * 0.3) * t)) / sr) % 1;
                s += ph[k] * 2 - 1;
            }
            s /= voices.length;
            out[i] = (f1(s) + 0.7 * f2(s) + 0.35 * f3(s) + noise() * 0.01) * Math.min(1, t * 6) * Math.min(1, (2 - t) * 5);
        }
    } else if (kind === "riser") {
        let ph = 0;
        const h = highPass(300, sr);
        for (let i = 0; i < len; i++) {
            const t = i / sr, u = t / 2;
            ph += root * (1 + u * u * 3) / sr;
            const l = Math.sin(TAU * ph) * 0.35 + Math.sin(TAU * ph * 1.007) * 0.35;
            out[i] = (h(noise()) * u * u * 0.8 + l * u) * Math.min(1, (2 - t) * 30);
        }
    } else if (kind === "ping") {
        const partials = [1, 2.01, 3.03, 4.97];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const slot = Math.floor(t * 8), dt = t - slot / 8;
            const f = root * [2, 3, 2.67, 4, 3, 2, 1.5, 3][slot % 8];
            let s = 0;
            for (let k = 0; k < partials.length; k++) s += Math.sin(TAU * f * partials[k] * dt) * Math.exp(-dt * (14 + k * 10)) / (k + 1);
            out[i] = s * Math.min(1, dt * 2000);
        }
    } else {
        /* "stab": a vocal like chop, a slice for each eighth of a second */
        const bands = [[650, 1100], [350, 2000], [400, 800], [280, 2300]];
        let ph = 0, filters: Filter[] | null = null;
        for (let i = 0; i < len; i++) {
            const t = i / sr, slot = Math.floor(t * 8), dt = t - slot / 8;
            if (!filters || dt * sr < 1) filters = bands[slot % 4].map((f) => bandPass(f, 6, sr));
            ph = (ph + root * [1, 1, 1.189, 1.335][slot % 4] / sr) % 1;
            const s = ph * 2 - 1;
            out[i] = (filters[0](s) + filters[1](s) * 0.7) * Math.min(1, dt * 400) * Math.exp(-dt * 16);
        }
    }
    return finish(out, 0.6);
}
