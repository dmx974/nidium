/* Noise, filters and normalization for the recipes of this folder */

export const TAU = Math.PI * 2;

/* A repeatable noise from -1 to 1 */
export function rng(seed: number): () => number {
    let s = seed | 0 || 0x2545f491;
    return () => {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        return (s >>> 0) / 4294967296 * 2 - 1;
    };
}

export type Filter = (x: number) => number;

/* One pole low pass and high pass, and a two pole band pass */
export function lowPass(cut: number, sr: number): Filter {
    const k = 1 - Math.exp(-TAU * cut / sr);
    let z = 0;
    return (x) => (z += (x - z) * k);
}

export function highPass(cut: number, sr: number): Filter {
    const low = lowPass(cut, sr);
    return (x) => x - low(x);
}

export function bandPass(cut: number, q: number, sr: number): Filter {
    const g = Math.tan(Math.PI * Math.min(cut, sr * 0.45) / sr), k = 1 / q;
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    let ic1 = 0, ic2 = 0;
    return (x) => {
        const v3 = x - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
        ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
        return v1 * k;
    };
}

/* Peak at |peak|, with a short fade at the end so that nothing clicks */
export function finish(buf: Float32Array, peak: number): Float32Array {
    let m = 0;
    for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
    const g = m > 0 ? peak / m : 0, tail = Math.min(buf.length, 200);
    for (let i = 0; i < buf.length; i++) buf[i] *= g;
    for (let i = 0; i < tail; i++) buf[buf.length - 1 - i] *= i / tail;
    return buf;
}
