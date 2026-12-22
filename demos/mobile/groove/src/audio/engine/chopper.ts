/* The sampler: it plays and slices the two seconds of texture of the pattern */
import type { TrackSound } from "../../data/types.ts";
import type { Bus } from "./bus.ts";

export function createChopper(bus: Bus) {
    const CHUNK = 64, T = 10;
    const sr = bus.sr;
    const scratch = new Float32Array(16384);
    const voices = [0, 1, 2, 3].map(() => ({ p: 0, rate: 1, env: 0, gate: 0, vel: 0, loop: false, id: 0, stage: 0, z: 0 }));
    let buffer: Float32Array | null = null;

    function start(semitones: number, vel: number, frames: number, slice: number, id: number, s: TrackSound): void {
        if (!buffer) return;
        const v = voices.find((o) => o.stage === 0) || voices[0];
        v.rate = Math.pow(2, (semitones + Math.round(s.tune)) / 12);
        v.p = (slice % 16) / 16 * buffer.length;
        v.stage = 1; v.gate = frames; v.vel = vel; v.id = id; v.env = v.env > 0.01 ? v.env : 0;
    }

    function release(id: number): void {
        for (const v of voices) if (v.id === id && v.stage) v.gate = 0;
    }

    function stop(): void {
        for (const v of voices) v.gate = 0;
    }

    function render(from: number, to: number, s: TrackSound): void {
        const tb = buffer;
        if (!tb) return;
        let used = false;
        const k = 1 - Math.exp(-2 * Math.PI * Math.min(0.4 * sr, 250 * Math.pow(2, s.cut * 6.3)) / sr);
        for (const v of voices) {
            if (!v.stage) continue;
            if (!used) { scratch.fill(0, from, to); used = true; }
            for (let a = from; a < to && v.stage; a += CHUNK) {
                const b = Math.min(to, a + CHUNK), n = b - a;
                v.gate -= n;
                if (v.gate <= 0 && v.stage === 1) v.stage = 3;
                const e0 = v.env;
                const e1 = v.stage === 1 ? Math.min(1, e0 + n / (sr * (0.002 + s.attack * 0.5))) : Math.max(0, e0 - n / (sr * (0.02 + s.release * 0.8)));
                v.env = e1;
                if (v.stage === 3 && e1 <= 0) v.stage = 0;
                let p = v.p, amp = e0 * v.vel, z = v.z;
                const da = (e1 * v.vel - amp) / n, rate = v.rate, len = tb.length;
                for (let i = a; i < b; i++) {
                    if (p >= len) p -= len;
                    z += (tb[p | 0] - z) * k;
                    p += rate;
                    amp += da;
                    scratch[i] += z * amp;
                }
                v.p = p % len; v.z = z;
            }
        }
        const gain = used ? bus.level(T) : 0;
        if (!gain) return;
        const duck = bus.duck;
        for (let i = from; i < to; i++) scratch[i] *= duck[i];
        bus.add(scratch, from, to, T, gain, bus.panL(T), bus.panR(T));
    }

    return { start, release, stop, render, setBuffer(b: Float32Array): void { buffer = b; } };
}
