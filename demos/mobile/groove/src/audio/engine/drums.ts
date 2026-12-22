/* The eight drum voices: one shot buffers, computed on the main thread (sounds/drums.ts) */
import type { Bus } from "./bus.ts";

interface Voice {
    buf: Float32Array | null;
    p: number;
    g: number;
    choke: boolean;
}

export function createDrums(bus: Bus) {
    const samples: Float32Array[] = [];
    const voices: Voice[][] = [];
    for (let d = 0; d < 8; d++) voices.push([0, 1, 2].map(() => ({ buf: null, p: 0, g: 0, choke: false })));
    const next = new Uint8Array(8);
    const scratch = new Float32Array(16384);

    function trigger(d: number, vel: number): void {
        const buf = samples[d];
        if (!buf) return;
        /* The kick has two voices, the others three */
        const v = voices[d][next[d] = (next[d] + 1) % (d === 0 ? 2 : 3)];
        v.buf = buf; v.p = 0; v.g = vel * vel * 0.9 + vel * 0.1; v.choke = false;
        /* A closed hat cuts the open one */
        if (d === 3) for (const o of voices[4]) o.choke = true;
        if (d === 0) bus.kick();
    }

    function render(from: number, to: number): void {
        for (let d = 0; d < 8; d++) {
            const gain = bus.level(d);
            let used = false;
            for (const v of voices[d]) {
                const b = v.buf;
                if (!b) continue;
                if (!used) { scratch.fill(0, from, to); used = true; }
                let p = v.p, g = v.g;
                const n = Math.min(to - from, b.length - p);
                if (v.choke) {
                    for (let i = 0; i < n; i++) { g *= 0.995; scratch[from + i] += b[p + i] * g; }
                    v.g = g;
                    if (g < 0.01) v.buf = null;
                } else {
                    for (let i = 0; i < n; i++) scratch[from + i] += b[p + i] * g;
                }
                v.p = p + n;
                if (v.p >= b.length) v.buf = null;
            }
            if (used && gain) bus.add(scratch, from, to, d, gain, bus.panL(d), bus.panR(d));
        }
    }

    return { samples, trigger, render };
}
