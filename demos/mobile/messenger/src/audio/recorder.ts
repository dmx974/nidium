/*
    Records a voice. The microphone is only opened by start(), which the press of the button calls, and closed when it's
    released: nothing listens the rest of the time.
*/

import { RATE, VoiceEncoder } from "./adpcm.ts";
import { connect } from "./wires.ts";

export interface Recording {
    file: ArrayBuffer;
    seconds: number;
    wave: string;
}

/* The tests give "virtual", a microphone without hardware */
export type Device = "default" | "virtual";

/*
    Runs on the audio thread, which knows nothing outside of this function: brings the sound to one channel at the rate
    of the voices (the mean of the samples between two), and sends it by blocks.
*/
function capture(this: AudioNode & { sum: number; count: number; phase: number; block: number[] }, frames: AudioProcessFrames, scope: AudioThreadScope): void {
    const step = this.get("ratio") as number;
    const left = frames.data[0], right = frames.data[1] || left;
    this.block = this.block || [];
    this.sum = this.sum || 0;
    this.count = this.count || 0;
    this.phase = this.phase || 0;
    for (let i = 0; i < frames.size; i++) {
        this.sum += (left[i] + right[i]) / 2;
        this.count++;
        this.phase += step;
        if (this.phase >= 1) {
            this.phase -= 1;
            this.block.push(this.sum / this.count);
            this.sum = this.count = 0;
        }
    }
    if (this.block.length >= 800) {
        this.send(this.block);
        this.block = [];
    }
}

export class Recorder {
    /* How loud it is now, 0 to 1: for the drawing */
    level = 0;
    private encoder = new VoiceEncoder();
    private microphone: AudioNode | null = null;
    private unplug: () => void = () => {};

    /* Throws when there is no microphone, or when the system refuses it. Returns it, for the tests */
    start(device: Device = "default"): AudioNode {
        const context = Audio.getContext();
        const microphone = context.createNode("input", 0, 2);
        microphone.open(device);

        const tap = context.createNode("custom", 2, 2);
        const silence = context.createNode("gain", 2, 2);
        const target = context.createNode("target", 2, 0);
        const encoder = new VoiceEncoder();
        this.encoder = encoder;
        tap.assignProcessor(capture as AudioProcessor);
        tap.set("ratio", RATE / context.sampleRate);
        tap.on("message", ({ data }: { data: number[] }) => {
            const samples = Float32Array.from(data);
            encoder.push(samples);
            this.level = samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
        });
        /* A node only runs when it leads to the output: this one leads there without a sound */
        silence.set("gain", 0);
        this.unplug = connect(context, [0, 1].flatMap((channel) => [
            [microphone.output[channel], tap.input[channel]],
            [tap.output[channel], silence.input[channel]],
            [silence.output[channel], target.input[channel]]
        ]));
        this.microphone = microphone;
        return microphone;
    }

    get seconds(): number {
        return this.encoder.duration;
    }

    get wave(): string {
        return this.encoder.wave();
    }

    stop(): Recording {
        this.unplug();
        this.microphone?.close();
        this.microphone = null;
        this.level = 0;
        const { encoder } = this;
        return { seconds: encoder.duration, wave: encoder.wave(), file: encoder.finish() };
    }
}

type AudioProcessor = Parameters<AudioNode["assignProcessor"]>[0];
