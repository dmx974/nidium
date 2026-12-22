/* The painted masks: one channel each, their strokes drawn again when they or the crop change. */
import type { Layout } from "../model/geometry.ts";
import type { Mask } from "../model/settings.ts";
import type { Pipelines } from "./pipelines.ts";

export const MAX_DABS = 4096;

export class BrushLayer {
    private readonly uniform: GPUBuffer;
    private readonly dabs: GPUBuffer;
    private readonly group: GPUBindGroup;
    private readonly data = new Float32Array(MAX_DABS * 4);
    private key = "";

    constructor(private readonly pipelines: Pipelines, private readonly target: GPUTexture, private readonly view: GPUTextureView) {
        const gpu = pipelines.gpu;
        this.uniform = pipelines.buffer(64);
        this.dabs = gpu.createBuffer({ size: this.data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        this.group = gpu.createBindGroup({ layout: pipelines.brushLayout, entries: [{ binding: 0, resource: { buffer: this.uniform } }] });
        /* Cleared once, so that nothing painted is zero */
        const encoder = gpu.createCommandEncoder();
        this.clear(encoder).end();
        gpu.queue.submit([encoder.finish()]);
    }

    private clear(encoder: GPUCommandEncoder): GPURenderPassEncoder {
        return encoder.beginRenderPass({ colorAttachments: [{ view: this.view, loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
    }

    paint(encoder: GPUCommandEncoder, masks: Mask[], sourceLong: number, layout: Layout): void {
        const key = masks.map((m) => m.type == "brush" ? m.strokes.length + ":" + (m.strokes.at(-1)?.p.length || 0) : "-").join(";") + layout.matrix.join(",");
        if (key == this.key) return;
        this.key = key;
        const { gpu } = this.pipelines;
        const m = layout.inverse;
        const w = this.target.width, h = this.target.height;
        gpu.queue.writeBuffer(this.uniform, 0, new Float32Array([m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0, w, h, 0, 0]));
        /* A dab's size is a fraction of the long side of the source */
        const scale = sourceLong / layout.width * w / Math.max(w, h);
        let count = 0;
        const runs: [number, number, number, number][] = [];
        masks.forEach((mask, channel) => {
            if (mask.type != "brush") return;
            for (const stroke of mask.strokes) {
                const first = count;
                for (let j = 0; j < stroke.p.length && count < MAX_DABS; j += 2, count++) {
                    this.data.set([stroke.p[j], stroke.p[j + 1], stroke.size * scale, 0.45], count * 4);
                }
                if (count > first) runs.push([channel, stroke.erase ? 1 : 0, first, count - first]);
            }
        });
        if (count) gpu.queue.writeBuffer(this.dabs, 0, this.data, 0, count * 4);
        const pass = this.clear(encoder);
        for (const [channel, erase, first, n] of runs) {
            pass.setPipeline(this.pipelines.brush[channel][erase]);
            pass.setBindGroup(0, this.group);
            pass.setVertexBuffer(0, this.dabs);
            pass.draw(6, n, 0, first);
        }
        pass.end();
    }

    destroy(): void {
        this.uniform.destroy();
        this.dabs.destroy();
    }
}
