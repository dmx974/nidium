/*
 * How long the GPU spends in each pass, for who wants to know: two times per pass, read back a few frames later. Nothing
 * is measured until it's asked for, nor on a GPU that has no clock.
 */
import type { Gpu } from "./gpu.ts";

const MOST = 48;

interface Stamps { querySet: GPUQuerySet; beginningOfPassWriteIndex: number; endOfPassWriteIndex: number }

export class Timings {
    on = false;
    private readonly queries: GPUQuerySet | null;
    private readonly resolved: GPUBuffer | null;
    private readonly read: GPUBuffer | null;
    private labels: string[] = [];
    private readonly averages = new Map<string, number>();
    private busy = false;
    private measuring = false;

    constructor(private readonly gpu: Gpu) {
        const { device } = gpu, there = device.features.has("timestamp-query");
        this.queries = there ? device.createQuerySet({ type: "timestamp", count: MOST * 2 }) : null;
        this.resolved = there ? device.createBuffer({ size: MOST * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) : null;
        this.read = there ? device.createBuffer({ size: MOST * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) : null;
    }

    begin(): void {
        this.measuring = this.on && this.queries != null && !this.busy;
        if (this.measuring) this.labels = [];
    }

    /* Spread in the description of a pass */
    of(label: string): { label: string; timestampWrites?: Stamps } {
        if (!this.measuring || !this.queries || this.labels.length == MOST) return { label };
        const k = this.labels.push(label) - 1;
        return { label, timestampWrites: { querySet: this.queries, beginningOfPassWriteIndex: k * 2, endOfPassWriteIndex: k * 2 + 1 } };
    }

    end(encoder: GPUCommandEncoder): void {
        if (!this.measuring || !this.queries || !this.resolved || !this.read || !this.labels.length) return;
        encoder.resolveQuerySet(this.queries, 0, this.labels.length * 2, this.resolved, 0);
        encoder.copyBufferToBuffer(this.resolved, 0, this.read, 0, this.labels.length * 16);
    }

    /* Once the frame was given to the GPU */
    collect(): void {
        const { read, labels } = this;
        if (!this.measuring || !read || !labels.length) return;
        this.busy = true;
        void read.mapAsync(GPUMapMode.READ).then(() => {
            const times = new BigUint64Array(read.getMappedRange()), sums = new Map<string, number>();
            /* A pass begins (its vertices) while the pixels of the ones before are still drawn: what is told is what it adds */
            let done = times[0], added = 0;
            labels.forEach((label, k) => {
                const from = times[k * 2] > done ? times[k * 2] : done, to = times[k * 2 + 1], ms = to > from ? Number(to - from) / 1e6 : 0;
                if (to > done) done = to;
                added += ms;
                sums.set(label, (sums.get(label) || 0) + ms);
            });
            sums.set("frame", added);
            read.unmap();
            for (const [label, ms] of sums) {
                const before = this.averages.get(label);
                this.averages.set(label, before === undefined ? ms : before + (ms - before) * 0.05);
            }
            this.busy = false;
        });
    }

    /* "scene 1.32": milliseconds of the GPU, averaged */
    get lines(): string[] {
        return [...this.averages].map(([label, ms]) => `${label} ${ms.toFixed(2)}`);
    }

    forget(): void {
        this.averages.clear();
    }
}
