/* What the bot Pico hums: a few seconds of a soft voice, sung over a scale at random */

import { RATE, VoiceEncoder } from "../audio/adpcm.ts";

export interface Tune {
    bytes: Uint8Array;
    dur: number;
    wave: string;
}

interface Note {
    freq: number;
    samples: number;
    loudness: number;
}

/* In semitones */
const SCALES = [[0, 4, 7, 9, 12], [0, 3, 5, 7, 10], [0, 2, 5, 7, 9]];

export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

function compose(): Note[] {
    const scale = pick(SCALES);
    const base = 220 * 2 ** (Math.floor(Math.random() * 5) / 12);
    return Array.from({ length: 6 + Math.floor(Math.random() * 3) }, () => ({
        freq: base * 2 ** (pick(scale) / 12),
        samples: Math.round(RATE * (0.24 + Math.random() * 0.3)),
        loudness: 0.12 + Math.random() * 0.24
    }));
}

/* Sung a tenth of a second at a time: an application without a JIT goes on drawing meanwhile */
export function hum(): Promise<Tune> {
    const notes = compose();
    const encoder = new VoiceEncoder();
    const buffer = new Float32Array(RATE / 10);
    let note = 0, at = 0, phase = 0, freq = notes[0].freq;

    function sing(): number {
        let n = 0;
        while (n < buffer.length && note < notes.length) {
            const { freq: target, samples, loudness } = notes[note];
            const t = at / samples;
            const vibrato = 1 + 0.006 * Math.sin(at / RATE * 34);
            freq += (target * vibrato - freq) * 0.004;
            phase += freq / RATE * 2 * Math.PI;

            /* Comes at once, and fades until the next one */
            const voice = loudness * Math.min(1, t * 12) * (1 - t) ** 0.8;
            buffer[n++] = voice * (Math.sin(phase) + 0.34 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase));
            if (++at >= samples) {
                at = 0;
                note++;
            }
        }
        return n;
    }

    return new Promise((done) => {
        const step = (): void => {
            encoder.push(buffer.subarray(0, sing()));
            if (note < notes.length) {
                setTimeout(step, 4);
            } else {
                done({ bytes: new Uint8Array(encoder.finish()), dur: encoder.duration, wave: encoder.wave() });
            }
        };
        step();
    });
}
