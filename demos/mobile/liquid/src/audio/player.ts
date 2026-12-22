/*
 * What runs on the audio thread: it mixes the notes that sound and the pad of the world, both worked out before by
 * the GPU. The functions are copied there as source code, so they see nothing of this module. Nothing is allocated
 * once a world is loaded.
 */
import type { Samples } from "./synth.ts";

/** A note, and how loud it is on each side */
export type Hit = readonly [note: number, left: number, right: number];

interface Voice { samples: Samples | null; at: number; end: number; left: number; right: number }
interface Pad { samples: Samples | null; at: number; gain: number }

interface Player {
    readonly voices: Voice[];
    /** The pad that sounds, and the one of the world before, which goes */
    readonly pads: Pad[];
    /** How loud the pad should be */
    level: number;
    load(samples: Samples): void;
    hit(hit: Hit): void;
    render(data: Float32Array[], size: number): void;
}

/** |node| has two channels of notes, then two of pad */
export function installPlayer(node: AudioNode): void {
    node.assignInit(function (scope) {
        const player: Player = {
            voices: Array.from({ length: 8 }, () => ({ samples: null, at: 0, end: 0, left: 0, right: 0 })),
            pads: [{ samples: null, at: 0, gain: 0 }, { samples: null, at: 0, gain: 0 }],
            level: 0,

            load(samples) {
                this.pads.reverse();
                this.pads[0].samples = samples;
                this.pads[0].at = this.pads[0].gain = 0;
            },

            hit([note, left, right]) {
                const samples = this.pads[0].samples;
                if (!samples) {
                    return;
                }
                /* A free voice, else the one that is the closest to its end */
                let best = this.voices[0];
                for (const voice of this.voices) {
                    if (voice.end - voice.at < best.end - best.at) {
                        best = voice;
                    }
                }
                best.samples = samples;
                best.at = note * samples.note;
                best.end = best.at + samples.note;
                best.left = left;
                best.right = right;
            },

            render(data, size) {
                const [left, right, padLeft, padRight] = data;
                for (const channel of data) {
                    channel.fill(0);
                }
                for (const voice of this.voices) {
                    const count = Math.min(size, voice.end - voice.at);
                    if (count <= 0 || !voice.samples) {
                        continue;
                    }
                    const from = voice.samples.data, at = voice.at, l = voice.left, r = voice.right;
                    for (let i = 0; i < count; i++) {
                        const s = from[at + i];
                        left[i] += s * l;
                        right[i] += s * r;
                    }
                    voice.at += count;
                }
                for (const pad of this.pads) {
                    const goal = pad === this.pads[0] ? this.level : 0;
                    const samples = pad.samples, next = pad.gain + (goal - pad.gain) * Math.min(1, size / 40000);
                    if (!samples || next < 0.0005) {
                        pad.gain = next;
                        continue;
                    }
                    const from = samples.data, loop = samples.pad, start = from.length - loop * 2, slope = (next - pad.gain) / size;
                    let at = pad.at, gain = pad.gain;
                    for (let i = 0; i < size; i++) {
                        padLeft[i] += from[start + at] * gain;
                        padRight[i] += from[start + loop + at] * gain;
                        gain += slope;
                        if (++at == loop) {
                            at = 0;
                        }
                    }
                    pad.at = at;
                    pad.gain = next;
                }
            }
        };
        scope.player = player;
    });
    node.assignSetter(function (key, value, scope) {
        const player = scope.player as Player;
        if (key == "samples") {
            player.load(value);
        } else if (key == "hit") {
            player.hit(value);
        } else if (key == "level") {
            player.level = value;
        }
    });
    node.assignProcessor(function (frames, scope) {
        (scope.player as Player).render(frames.data, frames.size);
    });
}
