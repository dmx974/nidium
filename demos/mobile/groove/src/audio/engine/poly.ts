/* The polyphonic synth of the chords: ten voices of two detuned oscillators, one on each side */
import type { TrackSound } from "../../data/types.ts";
import type { Bus } from "./bus.ts";
import type { Waves } from "./protocol.ts";

interface Voice {
    ph: number; ph2: number; inc: number; inc2: number; env: number; stage: number; gate: number;
    vel: number; table: Float32Array; id: number; age: number; z1: number; z2: number;
}

export function createPoly(bus: Bus) {
    const CHUNK = 64, T = 9;
    const sr = bus.sr;
    const left = new Float32Array(16384), right = new Float32Array(16384);
    const voices: Voice[] = [];
    const silent = new Float32Array(2048);
    for (let i = 0; i < 10; i++) voices.push({ ph: 0, ph2: 0.3, inc: 0, inc2: 0, env: 0, stage: 0, gate: 0, vel: 0, table: silent, id: 0, age: 0, z1: 0, z2: 0 });
    let age = 0;

    function start(midi: number, vel: number, frames: number, id: number, s: TrackSound, waves: Waves): void {
        const f = 440 * Math.pow(2, (midi + Math.round(s.tune) - 69) / 12);
        const wave = waves[s.wave] || waves.saw;
        if (!wave) return;
        let v = voices.find((o) => o.stage === 0);
        if (!v) v = voices.reduce((a, b) => (b.age < a.age ? b : a));
        const detune = 1 + 0.001 + s.detune * 0.009;
        v.table = wave[Math.max(0, Math.min(7, Math.floor(Math.log2(f / 32.7))))];
        v.inc = f / sr / detune * 2048; v.inc2 = f / sr * detune * 2048;
        v.stage = 1; v.gate = frames; v.vel = vel; v.id = id; v.age = ++age;
        if (v.env < 0.001) { v.env = 0; v.z1 = v.z2 = 0; }
    }

    function release(id: number): void {
        for (const v of voices) if (v.id === id && v.stage) v.gate = 0;
    }

    function stop(): void {
        for (const v of voices) v.gate = 0;
    }

    function render(from: number, to: number, s: TrackSound): void {
        let used = false;
        const attack = 0.004 + s.attack * s.attack * 1.2, release = 0.03 + s.release * s.release * 2;
        const sustain = s.sustain, decay = 0.08 + s.decay * 1.4;
        /* A two pole low pass, shared coefficient, its own state for each voice */
        const k = 1 - Math.exp(-2 * Math.PI * Math.min(0.4 * sr, 200 * Math.pow(2, s.cut * 6)) / sr);
        for (const v of voices) {
            if (!v.stage) continue;
            if (!used) { left.fill(0, from, to); right.fill(0, from, to); used = true; }
            const table = v.table;
            for (let a = from; a < to && v.stage; a += CHUNK) {
                const b = Math.min(to, a + CHUNK), n = b - a;
                const e0 = v.env;
                let e1: number;
                v.gate -= n;
                if (v.gate <= 0 && v.stage < 3) v.stage = 3;
                if (v.stage === 1) { e1 = e0 + n / (sr * attack); if (e1 >= 1) { e1 = 1; v.stage = 2; } }
                else if (v.stage === 2) e1 = e0 + (sustain - e0) * (1 - Math.exp(-n / (sr * decay)));
                else e1 = e0 * Math.exp(-n / (sr * release * 0.3));
                v.env = e1;
                if (v.stage === 3 && e1 < 0.001) { v.stage = 0; v.env = 0; e1 = 0; }
                let p = v.ph, p2 = v.ph2, z1 = v.z1, z2 = v.z2, amp = e0 * v.vel * 0.17;
                const inc = v.inc, inc2 = v.inc2, da = (e1 * v.vel * 0.17 - amp) / n;
                for (let i = a; i < b; i++) {
                    p = (p + inc) % 2048; p2 = (p2 + inc2) % 2048;
                    z1 += (table[p | 0] - z1) * k; z2 += (table[p2 | 0] - z2) * k;
                    amp += da;
                    left[i] += z1 * amp; right[i] += z2 * amp;
                }
                v.ph = p; v.ph2 = p2; v.z1 = z1; v.z2 = z2;
            }
        }
        const gain = used ? bus.level(T) : 0;
        if (!gain) return;
        const duck = bus.duck;
        for (let i = from; i < to; i++) { left[i] *= duck[i]; right[i] *= duck[i]; }
        bus.add(left, from, to, T, gain, bus.panL(T), bus.panR(T) * 0.45);
        bus.add(right, from, to, T, gain, bus.panL(T) * 0.45, bus.panR(T));
    }

    return { start, release, stop, render };
}
