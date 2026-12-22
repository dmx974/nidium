/*
    Renders the sample pictures: in tiles and a few at a time, so the interface stays alive while a full size
    picture is made. A thumbnail is the same scene, smaller, with fewer samples.
*/
import { texture } from "../gpu/textures.ts";
import type { Pipelines } from "../gpu/pipelines.ts";
import type { Scene } from "./scene.ts";
import { HEAD, RESOLVE, TAIL } from "./wgsl.ts";

const TILE = 400;

export class Sampler {
    private readonly scenes = new Map<string, GPURenderPipeline>();
    private resolvePipeline: GPURenderPipeline | null = null;

    constructor(private readonly pipelines: Pipelines) {}

    private pipeline(label: string, code: string, format: GPUTextureFormat, blend?: GPUBlendState): GPURenderPipeline {
        const gpu = this.pipelines.gpu;
        const module = gpu.createShaderModule({ label, code });
        return gpu.createRenderPipeline({ label, layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format, blend }] } });
    }

    /* Renders a scene at width x height into the first level of `target` (rgba8unorm), calling `progress` with 0..1 */
    async render(scene: Scene, width: number, height: number, samples: number, target: GPUTexture, progress?: (done: number) => void): Promise<void> {
        const p = this.pipelines, gpu = p.gpu;
        let pipeline = this.scenes.get(scene.id);
        if (!pipeline) {
            const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
            pipeline = this.pipeline(scene.id, HEAD + scene.code + TAIL, "rgba16float", { color: add, alpha: add });
            this.scenes.set(scene.id, pipeline);
        }
        const accumulation = texture(gpu, width, height);
        const view = accumulation.createView();
        const buffers: GPUBuffer[] = [];
        const uniform = (values: number[]): GPUBindingResource => {
            const buffer = p.buffer(16);
            gpu.queue.writeBuffer(buffer, 0, new Float32Array(values));
            buffers.push(buffer);
            return { buffer };
        };
        /* One uniform per sample, all written before the first submit */
        const groups = Array.from({ length: samples }, (_, i) => p.bind(pipeline, { 0: uniform([width, height, i, width / height]) }));
        const tiles: number[][] = [];
        for (let y = 0; y < height; y += TILE) {
            for (let x = 0; x < width; x += TILE) tiles.push([x, y, Math.min(TILE, width - x), Math.min(TILE, height - y)]);
        }
        const total = tiles.length * samples;
        for (let done = 0, batch = 1; done < total;) {
            const start = performance.now();
            const encoder = gpu.createCommandEncoder();
            const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: done ? "load" : "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
            pass.setPipeline(pipeline);
            for (let n = 0; n < batch && done < total; n++, done++) {
                const [x, y, w, h] = tiles[done % tiles.length];
                pass.setScissorRect(x, y, w, h);
                pass.setBindGroup(0, groups[Math.floor(done / tiles.length)]);
                pass.draw(3);
            }
            pass.end();
            gpu.queue.submit([encoder.finish()]);
            await gpu.queue.onSubmittedWorkDone();
            /* As much per submit as keeps the window answering */
            const spent = performance.now() - start;
            batch = Math.max(1, Math.min(64, spent < 14 ? batch * 2 : spent > 40 ? Math.ceil(batch / 2) : batch));
            progress?.(done / total);
        }
        const resolve = this.resolvePipeline ??= this.pipeline("resolve", RESOLVE, "rgba8unorm");
        const encoder = gpu.createCommandEncoder();
        p.pass(encoder, resolve, p.bind(resolve, {
            0: uniform([width, height, 0, width / height]), 1: view, 2: uniform([scene.look[0], scene.look[1], scene.look[2], 0])
        }), target.createView({ baseMipLevel: 0, mipLevelCount: 1 }));
        gpu.queue.submit([encoder.finish()]);
        await gpu.queue.onSubmittedWorkDone();
        accumulation.destroy();
        for (const b of buffers) b.destroy();
    }
}
