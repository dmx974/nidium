/*
 * A few numbers a world counts on the GPU (the speed of its matter, the particles that were caught not being
 * numbers), read a few frames later without ever waiting: the sound follows them.
 */
import type { Gpu } from "./device.ts";

interface Copy { readonly buffer: GPUBuffer; free: boolean }

const WORDS = 4;

export class Counter {
    readonly buffer: GPUBuffer;
    private readonly copies: Copy[];
    private asked: Copy | undefined;

    constructor(gpu: Gpu, private readonly counted: (words: Uint32Array) => void) {
        this.buffer = gpu.storage("counter", WORDS * 4);
        this.copies = [0, 1, 2].map(() => ({
            buffer: gpu.buffer("counter copy", WORDS * 4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST), free: true
        }));
    }

    /** At the end of the commands of a frame. The count starts again from zero */
    copy(encoder: GPUCommandEncoder): void {
        this.asked = this.copies.find((copy) => copy.free);
        if (this.asked) {
            encoder.copyBufferToBuffer(this.buffer, 0, this.asked.buffer, 0, WORDS * 4);
            encoder.clearBuffer(this.buffer);
        }
    }

    /** Once they were submitted */
    read(): void {
        const copy = this.asked;
        if (!copy) {
            return;
        }
        this.asked = undefined;
        copy.free = false;
        copy.buffer.mapAsync(GPUMapMode.READ).then(() => {
            this.counted(new Uint32Array(copy.buffer.getMappedRange()));
            copy.buffer.unmap();
            copy.free = true;
        }, () => { /* The device is gone, and this with it */ });
    }
}
