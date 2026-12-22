/* Every pipeline, made once. */
import { WORKING } from "./device.ts";
import type { Device } from "./device.ts";
import { BRUSH } from "./shaders/brush.ts";
import { DENOISE } from "./shaders/denoise.ts";
import { DEVELOP } from "./shaders/develop.ts";
import { FOCUS_BLUR, FOCUS_MIX } from "./shaders/focus.ts";
import { COPY, ENCODE, GEOMETRY } from "./shaders/geometry.ts";
import { HISTOGRAM } from "./shaders/histogram.ts";
import { SCREEN } from "./shaders/screen.ts";
import { STATS } from "./shaders/stats.ts";

export class Pipelines {
    readonly gpu: GPUDevice;
    readonly linear: GPUSampler;
    readonly geometry: GPURenderPipeline;
    readonly mipmap: GPURenderPipeline;
    readonly copy8: GPURenderPipeline;
    readonly encode: GPURenderPipeline;
    readonly denoise: GPURenderPipeline;
    readonly stats: GPURenderPipeline;
    readonly develop: GPURenderPipeline;
    readonly focusBlur: GPURenderPipeline;
    readonly focusMix: GPURenderPipeline;
    readonly screen: GPURenderPipeline;
    readonly brushLayout: GPUBindGroupLayout;
    /* By channel of the mask texture, then painting or erasing */
    readonly brush: GPURenderPipeline[][];
    readonly histogramLayout: GPUBindGroupLayout;
    readonly histogram: GPUComputePipeline;

    constructor(context: Device) {
        const d = this.gpu = context.device;
        this.linear = d.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
        const pass = (label: string, code: string, format: GPUTextureFormat): GPURenderPipeline => {
            const module = d.createShaderModule({ label, code });
            return d.createRenderPipeline({ label, layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format }] } });
        };
        this.geometry = pass("geometry", GEOMETRY, WORKING);
        this.mipmap = pass("mipmap", COPY, "rgba8unorm-srgb");
        this.copy8 = pass("copy", COPY, "rgba8unorm");
        this.encode = pass("before", ENCODE, "rgba8unorm");
        this.denoise = pass("denoise", DENOISE, WORKING);
        this.stats = pass("stats", STATS, WORKING);
        this.develop = pass("develop", DEVELOP, WORKING);
        this.focusBlur = pass("focus blur", FOCUS_BLUR, WORKING);
        this.focusMix = pass("focus mix", FOCUS_MIX, WORKING);
        this.screen = pass("screen", SCREEN, context.format);

        this.brushLayout = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
        const layout = d.createPipelineLayout({ bindGroupLayouts: [this.brushLayout] });
        const module = d.createShaderModule({ label: "brush", code: BRUSH });
        const brush = (channel: number, erase: boolean): GPURenderPipeline => {
            const blend: GPUBlendComponent = { srcFactor: erase ? "zero" : "one", dstFactor: "one-minus-src-alpha" };
            return d.createRenderPipeline({
                label: "brush", layout,
                vertex: { module, entryPoint: "vs", buffers: [{ arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }] },
                fragment: { module, entryPoint: "fs", targets: [{ format: "rgba8unorm", writeMask: 1 << channel, blend: { color: blend, alpha: blend } }] }
            });
        };
        this.brush = [0, 1, 2, 3].map((channel) => [brush(channel, false), brush(channel, true)]);

        this.histogramLayout = d.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: "float" } },
            { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } }
        ] });
        this.histogram = d.createComputePipeline({
            layout: d.createPipelineLayout({ bindGroupLayouts: [this.histogramLayout] }),
            compute: { module: d.createShaderModule({ label: "histogram", code: HISTOGRAM }), entryPoint: "count" }
        });
    }

    buffer(size: number, usage = GPUBufferUsage.UNIFORM): GPUBuffer {
        return this.gpu.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    }

    /* A bind group, its bindings numbered as in the shader */
    bind(pipeline: GPURenderPipeline, entries: Record<number, GPUBindingResource>): GPUBindGroup {
        return this.gpu.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: Object.entries(entries).map(([binding, resource]) => ({ binding: +binding, resource }))
        });
    }

    /* One full screen pass */
    pass(encoder: GPUCommandEncoder, pipeline: GPURenderPipeline, group: GPUBindGroup, view: GPUTextureView): void {
        const p = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
        p.setPipeline(pipeline);
        p.setBindGroup(0, group);
        p.draw(3);
        p.end();
    }
}
