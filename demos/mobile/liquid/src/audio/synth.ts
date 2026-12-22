/* Has the GPU work out the notes and the pad of a world, and gives them as samples. */
import { destroy, run, type Gpu } from "../gpu/device.ts";
import { SYNTH } from "./synth.wgsl.ts";
import { frequency, NOTES, type Tuning } from "./tuning.ts";

const NOTE = 2.5, PAD = 8;          // seconds

/** Every note one after the other, then the left side of the pad, then its right side */
export interface Samples {
    readonly data: Float32Array;
    readonly note: number;
    readonly pad: number;
}

export async function synthesize(gpu: Gpu, tuning: Tuning, rate: number): Promise<Samples> {
    const module = gpu.module("synth", SYNTH);
    const [play, pad] = await Promise.all([gpu.compute(module, "play"), gpu.compute(module, "pad")]);
    const note = Math.round(NOTE * rate), loop = Math.round(PAD * rate), size = note * NOTES + loop * 2;

    const numbers = new Float32Array(8 + (NOTES + 1) * 4);
    new Uint32Array(numbers.buffer, 0, 4).set([note, NOTES, tuning.voice, loop]);
    numbers[4] = rate;
    for (let i = 0; i < NOTES; i++) {
        numbers[8 + i * 4] = frequency(tuning, i);
    }
    const params = gpu.uniform("sound", numbers.length), samples = gpu.storage("samples", size * 4);
    gpu.queue.writeBuffer(params, 0, numbers);

    const encoder = gpu.device.createCommandEncoder(), pass = encoder.beginComputePass();
    run(pass, play, gpu.bind(play, { 0: params, 1: samples }), Math.ceil(note * NOTES / 64));
    run(pass, pad, gpu.bind(pad, { 0: params, 1: samples }), Math.ceil(loop * 2 / 64));
    pass.end();
    gpu.queue.submit([encoder.finish()]);
    const data = new Float32Array(await gpu.read(samples, size * 4));
    destroy(params, samples);
    return { data, note, pad: loop };
}
