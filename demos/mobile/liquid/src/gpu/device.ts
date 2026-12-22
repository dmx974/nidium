/*
 * The GPU: its device, and short ways to make its objects. A world describes its shaders and its passes with these,
 * and never waits: pipelines are compiled aside.
 */
import { COMMON, FRAME_FLOATS, FULLSCREEN } from "./common.wgsl.ts";

type Constants = Record<string, number>;

export interface RenderOptions {
    readonly vertex?: string;
    readonly topology?: "triangle-list" | "triangle-strip";
    readonly constants?: Constants;
}

/** What is drawn is added to what is there, as light does */
export const ADD: GPUBlendState = {
    color: { srcFactor: "one", dstFactor: "one" },
    alpha: { srcFactor: "one", dstFactor: "one" }
};

export class Gpu {
    readonly queue: GPUQueue;
    /** What every shader knows of the frame */
    readonly frame: GPUBuffer;
    readonly linear: GPUSampler;
    readonly repeat: GPUSampler;
    private errors = 0;

    /** null where there is no WebGPU, or no adapter */
    static async open(): Promise<Gpu | null> {
        const api = window.__nidium__?.gpu;
        const adapter = api && await api.requestAdapter({ powerPreference: "high-performance" });
        if (!api || !adapter) {
            return null;
        }
        /* The limits every device has are enough: no buffer is over 128 MB, no shader reads more than 8 of them */
        return new Gpu(await adapter.requestDevice(), api.getPreferredCanvasFormat());
    }

    /** The device is gone: what is still being made on it is for nothing */
    lost = false;

    private constructor(readonly device: GPUDevice, readonly format: GPUTextureFormat) {
        this.queue = device.queue;
        device.lost.then(() => { this.lost = true; });
        device.addEventListener("uncapturederror", (event) => {
            event.preventDefault();
            this.errors++;
            /* What was asked of a device that is gone says so, once for each call */
            if (this.errors <= 12 && !event.error.message.includes("is lost")) {
                console.log("[liquid] WebGPU: " + event.error.message);
            }
        });
        this.frame = this.uniform("frame", FRAME_FLOATS);
        this.linear = device.createSampler({ magFilter: "linear", minFilter: "linear" });
        this.repeat = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
    }

    /** How many commands the GPU refused since it was opened: none, or a test fails */
    get errorCount(): number {
        return this.errors;
    }

    /* ---- Pipelines ---- */

    module(label: string, code: string): GPUShaderModule {
        return this.device.createShaderModule({ label, code: COMMON + (code.includes("Screen") ? FULLSCREEN : "") + code });
    }

    compute(module: GPUShaderModule, entryPoint: string, constants?: Constants): Promise<GPUComputePipeline> {
        return this.device.createComputePipelineAsync({ label: entryPoint, layout: "auto", compute: { module, entryPoint, constants } });
    }

    /** A pass over every pixel, or over the vertices |options.vertex| gives */
    render(module: GPUShaderModule, entryPoint: string, target: GPUColorTargetState, options: RenderOptions = {}): Promise<GPURenderPipeline> {
        const { vertex = "screen", topology = "triangle-list", constants } = options;
        return this.device.createRenderPipelineAsync({
            label: entryPoint, layout: "auto",
            vertex: { module, entryPoint: vertex, constants },
            fragment: { module, entryPoint, targets: [target], constants },
            primitive: { topology }
        });
    }

    /* ---- Memory ---- */

    buffer(label: string, size: number, usage: number): GPUBuffer {
        return this.device.createBuffer({ label, size: Math.ceil(size / 16) * 16, usage });
    }

    storage(label: string, size: number): GPUBuffer {
        return this.buffer(label, size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    }

    uniform(label: string, floats: number): GPUBuffer {
        return this.buffer(label, floats * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    }

    /** Written by a compute shader ("storage"), drawn in ("target"), or both */
    texture(label: string, width: number, height: number, format: GPUTextureFormat, use: "storage" | "target" | "both", mipLevelCount = 1): GPUTexture {
        const written = use == "target" ? 0 : GPUTextureUsage.STORAGE_BINDING;
        const drawn = use == "storage" ? 0 : GPUTextureUsage.RENDER_ATTACHMENT;
        return this.device.createTexture({
            label, format, mipLevelCount,
            size: [Math.max(1, width), Math.max(1, height)],
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | written | drawn
        });
    }

    /* ---- Passes ---- */

    /** The resources of a pipeline, by the number of their binding: { 0: buffer, 2: texture, 3: sampler } */
    bind(pipeline: GPUComputePipeline | GPURenderPipeline, resources: Readonly<Record<number, GPUBindingResource>>): GPUBindGroup {
        return this.device.createBindGroup({
            label: pipeline.label,
            layout: pipeline.getBindGroupLayout(0),
            entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource }))
        });
    }

    /** The description of a pass that draws in |view|. Made once, used at each frame */
    target(view: GPUTexture | GPUTextureView, loadOp: GPULoadOp = "clear"): GPURenderPassDescriptor {
        return { colorAttachments: [{ view, loadOp, storeOp: "store", clearValue: [0, 0, 0, 0] }] };
    }

    /** A pass over every pixel of |target| */
    fill(encoder: GPUCommandEncoder, target: GPURenderPassDescriptor, pipeline: GPURenderPipeline, group: GPUBindGroup): void {
        const pass = encoder.beginRenderPass(target);
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
    }

    /** What a buffer has. It waits for the GPU: for the tests, and for what is made once */
    async read(buffer: GPUBuffer, size = buffer.size): Promise<ArrayBuffer> {
        const copy = this.buffer("read", size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
        const encoder = this.device.createCommandEncoder();
        encoder.copyBufferToBuffer(buffer, 0, copy, 0, size);
        this.queue.submit([encoder.finish()]);
        await copy.mapAsync(GPUMapMode.READ);
        const data = copy.getMappedRange().slice(0);
        copy.unmap();
        copy.destroy();
        return data;
    }
}

/** One dispatch in a compute pass */
export function run(pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, group: GPUBindGroup, x: number, y = 1): void {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(x, y);
}

/** What isn't used anymore */
export function destroy(...objects: (GPUBuffer | GPUTexture | undefined)[]): void {
    for (const object of objects) {
        object?.destroy();
    }
}
