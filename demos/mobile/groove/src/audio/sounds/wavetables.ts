/* Single cycle tables of 2048 samples, one per octave of the pitch so that nothing aliases much */
import type { WaveName } from "../../data/types.ts";
import type { Waves } from "../engine/protocol.ts";
import { TAU } from "./dsp.ts";

const SIZE = 2048, OCTAVES = 8;
const SINE = new Float32Array(SIZE);
for (let i = 0; i < SIZE; i++) SINE[i] = Math.sin(TAU * i / SIZE);

/* Amplitude of the harmonic h of each wave */
const HARMONICS: Record<WaveName, (h: number) => number> = {
    saw: (h) => 1 / h,
    square: (h) => h & 1 ? 1 / h : 0,
    sine: (h) => h === 1 ? 1 : h === 2 ? 0.14 : 0,
    /* A warm pad: a soft saw with the even harmonics lowered */
    pad: (h) => (h & 1 ? 1 : 0.55) / Math.pow(h, 1.35),
    /* An electric piano: a few strong partials and a bell of tine */
    keys: (h) => [0, 1, 0.42, 0.1, 0.16, 0.03, 0.04, 0, 0.05][h] || (h === 14 ? 0.05 : 0),
    /* A voice on "ah": the harmonics near the formants are louder */
    choir: (h) => (Math.exp(-Math.pow((h - 3) / 2, 2)) + 0.6 * Math.exp(-Math.pow((h - 6) / 1.6, 2)) + 0.25 * Math.exp(-Math.pow((h - 13) / 2.5, 2)) + 0.3 / h) / Math.sqrt(h),
    organ: (h) => [0, 1, 0.7, 0.5, 0.35, 0, 0.25, 0, 0.2][h] || 0
};

export function wavetable(name: WaveName): Float32Array[] {
    const amp = HARMONICS[name], set: Float32Array[] = [];
    for (let oct = 0; oct < OCTAVES; oct++) {
        const top = 32.7 * Math.pow(2, oct + 1);
        const count = Math.max(1, Math.min(48, Math.floor(9000 / top)));
        const t = new Float32Array(SIZE);
        for (let h = 1; h <= count; h++) {
            const a = amp(h);
            if (!a) continue;
            for (let i = 0, j = 0; i < SIZE; i++, j = (j + h) & (SIZE - 1)) t[i] += a * SINE[j];
        }
        finishCycle(t);
        set.push(t);
    }
    return set;
}
function finishCycle(t: Float32Array): void {
    let m = 0;
    for (let i = 0; i < t.length; i++) m = Math.max(m, Math.abs(t[i]));
    if (m > 0) for (let i = 0; i < t.length; i++) t[i] /= m;
}

export function allWaves(): Waves {
    const waves = {} as Waves;
    for (const name of Object.keys(HARMONICS) as WaveName[]) waves[name] = wavetable(name);
    return waves;
}
