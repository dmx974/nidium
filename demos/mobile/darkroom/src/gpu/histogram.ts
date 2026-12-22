/* Counts the picture on the GPU and reads the 1024 bins back, one read in flight at a time. */
import type { Pipelines } from "./pipelines.ts";

export const BINS = 1024;

export class Histogram {
    private readonly bins: GPUBuffer;
    private readonly read: GPUBuffer;
    private busy = false;

    constructor(private readonly pipelines: Pipelines) {
        const gpu = pipelines.gpu;
        this.bins = gpu.createBuffer({ size: BINS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.read = gpu.createBuffer({ size: BINS * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    }

    get ready(): boolean { return !this.busy; }

    /* Counts `view` (width x height, sampled every few pixels) and gives the bins */
    async count(view: GPUTextureView, width: number, height: number): Promise<Uint32Array> {
        const p = this.pipelines, gpu = p.gpu;
        this.busy = true;
        const encoder = gpu.createCommandEncoder();
        encoder.clearBuffer(this.bins);
        const step = Math.max(1, Math.floor(Math.max(width, height) / 512));
        const pass = encoder.beginComputePass();
        pass.setPipeline(p.histogram);
        pass.setBindGroup(0, gpu.createBindGroup({ layout: p.histogramLayout, entries: [{ binding: 0, resource: view }, { binding: 1, resource: { buffer: this.bins } }] }));
        pass.dispatchWorkgroups(Math.ceil(width / step / 8), Math.ceil(height / step / 8));
        pass.end();
        encoder.copyBufferToBuffer(this.bins, 0, this.read, 0, BINS * 4);
        gpu.queue.submit([encoder.finish()]);
        await this.read.mapAsync(GPUMapMode.READ);
        const bins = new Uint32Array(this.read.getMappedRange().slice(0));
        this.read.unmap();
        this.busy = false;
        return bins;
    }
}
