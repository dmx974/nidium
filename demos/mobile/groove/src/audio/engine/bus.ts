/*
    What the voices write to: six channels (the dry mix, the sends of the delay and of the reverb),
    the mixer, the side chain and the meters. Sent to the audio thread as text, like all of engine/:
    each factory uses nothing outside itself.
*/
import type { Mix } from "./protocol.ts";

export function createBus(sr: number, tracks: number) {
    const MAX = 16384, CHUNK = 64;
    const out = {
        dl: new Float32Array(MAX), dr: new Float32Array(MAX), el: new Float32Array(MAX),
        er: new Float32Array(MAX), rl: new Float32Array(MAX), rr: new Float32Array(MAX)
    };
    const mix: Mix[] = [];
    for (let t = 0; t < tracks; t++) mix.push({ level: 0.8, pan: 0, dly: 0, rev: 0, mute: false, solo: false });
    const duck = new Float32Array(MAX);
    const peaks = new Float32Array(tracks);
    const send = { echo: 0, space: 0 };
    let duckPos = 1e9, duckAmount = 0.5;

    /* The level of a track, mute and solo counted */
    function level(t: number): number {
        const m = mix[t];
        if (m.mute || (!m.solo && mix.some((o) => o.solo))) return 0;
        return m.level * m.level * 1.3;
    }

    function add(src: Float32Array, from: number, to: number, t: number, gain: number, panL: number, panR: number): void {
        const m = mix[t];
        const l = gain * panL, r = gain * panR;
        const e = m.dly + send.echo, v = m.rev + send.space;
        const dl = out.dl, dr = out.dr, el = out.el, er = out.er, rl = out.rl, rr = out.rr;
        if (e > 0.001 && v > 0.001) {
            for (let i = from; i < to; i++) {
                const x = src[i], a = x * l, b = x * r;
                dl[i] += a; dr[i] += b; el[i] += a * e; er[i] += b * e; rl[i] += a * v; rr[i] += b * v;
            }
        } else if (v > 0.001) {
            for (let i = from; i < to; i++) {
                const x = src[i], a = x * l, b = x * r;
                dl[i] += a; dr[i] += b; rl[i] += a * v; rr[i] += b * v;
            }
        } else if (e > 0.001) {
            for (let i = from; i < to; i++) {
                const x = src[i], a = x * l, b = x * r;
                dl[i] += a; dr[i] += b; el[i] += a * e; er[i] += b * e;
            }
        } else {
            for (let i = from; i < to; i++) { const x = src[i]; dl[i] += x * l; dr[i] += x * r; }
        }
        let p = peaks[t];
        for (let i = from; i < to; i += 8) {
            const s = Math.abs(src[i] * gain);
            if (s > p) p = s;
        }
        peaks[t] = p;
    }

    return {
        sr, out, mix, duck, peaks, send, level, add,
        panL: (t: number) => Math.min(1, 1 - mix[t].pan),
        panR: (t: number) => Math.min(1, 1 + mix[t].pan),
        /* The kick starts the side chain */
        kick(): void { duckPos = 0; },
        setDuck(amount: number): void { duckAmount = amount; },
        /* The gain the side chain leaves, ramped every 64 samples */
        renderDuck(from: number, to: number, stepLen: number): void {
            const len = stepLen * 2.6;
            for (let a = from; a < to; a += CHUNK) {
                const b = Math.min(to, a + CHUNK);
                const u = Math.min(1, duckPos / len), v = Math.min(1, (duckPos + b - a) / len);
                let g = 1 - duckAmount * (1 - u) * (1 - u);
                const d = (1 - duckAmount * (1 - v) * (1 - v) - g) / (b - a);
                for (let i = a; i < b; i++) { duck[i] = g; g += d; }
                duckPos += b - a;
            }
        }
    };
}

export type Bus = ReturnType<typeof createBus>;
