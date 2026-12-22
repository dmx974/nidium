/* The mono bass: a wavetable through a resonant low pass with its envelope, slides included */
import type { TrackSound } from "../../data/types.ts";
import type { Bus } from "./bus.ts";

export function createBass(bus: Bus) {
    const CHUNK = 64, T = 8;
    const sr = bus.sr;
    const scratch = new Float32Array(16384);
    const v = { ph: 0, inc: 0, target: 0, env: 0, fenv: 0, gate: 0, vel: 0, ic1: 0, ic2: 0, on: false, id: 0, sliding: false };

    function start(midi: number, vel: number, frames: number, slide: boolean, id: number): void {
        const inc = 440 * Math.pow(2, (midi - 69) / 12) / sr;
        if (slide && v.env > 0.05) {
            v.target = inc;
        } else {
            v.target = v.inc = inc;
            v.fenv = 1;
        }
        v.gate = frames; v.vel = vel; v.on = true; v.id = id; v.sliding = slide;
    }

    function release(id: number): void {
        if (v.id === id) v.gate = 0;
    }

    function stop(): void {
        v.gate = 0;
    }

    function render(from: number, to: number, s: TrackSound, wave: Float32Array[] | undefined): void {
        if (!wave || (!v.on && v.env < 0.0005)) return;
        const gain = bus.level(T);
        const glide = v.sliding ? 1 - Math.exp(-CHUNK / (sr * (0.015 + s.glide * 0.09))) : 1;
        const decay = 0.05 + s.decay * 0.7;
        const q = 0.7 + s.res * 9, k = 1 / q;
        const table = wave[Math.max(0, Math.min(7, Math.floor(Math.log2(v.target * sr / 32.7))))];
        const duck = bus.duck;
        for (let a = from; a < to; a += CHUNK) {
            const b = Math.min(to, a + CHUNK), n = b - a;
            v.inc += (v.target - v.inc) * glide;
            v.gate -= n;
            if (v.gate <= 0) v.on = false;
            const want = v.on ? (s.decay > 0.9 ? 1 : 0.55 + 0.45 * v.fenv) : 0;
            const e0 = v.env;
            const e1 = e0 + (want - e0) * (1 - Math.exp(-n / (sr * (want > e0 ? 0.003 : v.on ? decay : 0.035))));
            v.env = e1;
            v.fenv *= Math.exp(-n / (sr * decay * 0.5));
            const cut = Math.min(0.42 * sr, 60 * Math.pow(2, s.cut * 6.5 + s.envmod * 4 * v.fenv * v.vel));
            const g = Math.tan(Math.PI * cut / sr), a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
            let ph = v.ph * 2048, ic1 = v.ic1, ic2 = v.ic2, amp = e0 * v.vel;
            const inc = v.inc * 2048, da = (e1 * v.vel - amp) / n, drive = 1 + s.drive * 3;
            for (let i = a; i < b; i++) {
                ph = (ph + inc) % 2048;
                const x = table[ph | 0] * drive;
                const v3 = x - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
                ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
                /* A soft clip, a cubic: cheaper than tanh and as warm here */
                const y = v2 > 1.5 ? 1 : v2 < -1.5 ? -1 : v2 - v2 * v2 * v2 * 0.148;
                amp += da;
                scratch[i] = y * amp * duck[i] * 0.55;
            }
            v.ph = ph / 2048; v.ic1 = ic1; v.ic2 = ic2;
        }
        if (gain) bus.add(scratch, from, to, T, gain, bus.panL(T), bus.panR(T));
    }

    return { start, release, stop, render, get level(): number { return v.env; } };
}
