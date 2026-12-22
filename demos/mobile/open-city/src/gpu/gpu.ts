/*
 * The device, and the few shapes of buffers, textures and layouts the renderer makes: what WebGPU asks for in twenty
 * lines, in one.
 */

/* What a shader reads at each number of a group */
export type Slot = "uniform" | "view" | "read" | "write" | "texture" | "depth" | "array" | "cube" | "depth-array" | "volume"
    | "sampler" | "comparison" | "store" | "store-array" | "store-volume";

export interface TextureOptions {
    layers?: number;
    mips?: number;
    dimension?: GPUTextureDimension;
    /* Added to what every texture has: read by the shaders */
    usage?: number;
}

export const HDR: GPUTextureFormat = "rgba16float";
export const DEPTH: GPUTextureFormat = "depth32float";

/* What is used when it's there: numbers of 16 bits for the network, the clock of the GPU */
const WANTED: readonly GPUFeatureName[] = ["shader-f16", "timestamp-query"];

/* Every module: the shaders read their textures under conditions, with coordinates that are smooth anyway */
const PRELUDE = "diagnostic(off, derivative_uniformity);\n";

export class Gpu {
    readonly linear: GPUSampler;
    readonly tiling: GPUSampler;
    readonly shadow: GPUSampler;
    /* Told each time a pipeline is made: how many are, how many were asked for */
    onMade: ((made: number, asked: number) => void) | null = null;
    private readonly modules = new Map<string, GPUShaderModule>();
    private made = 0;
    private asked = 0;

    private constructor(readonly device: GPUDevice, readonly canvasFormat: GPUTextureFormat) {
        this.linear = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
        this.tiling = device.createSampler({
            magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat",
            addressModeW: "repeat", maxAnisotropy: 8
        });
        this.shadow = device.createSampler({ magFilter: "linear", minFilter: "linear", compare: "less" });
    }

    static async open(): Promise<Gpu> {
        const gpu = __nidium__.gpu, adapter = gpu && await gpu.requestAdapter({ powerPreference: "high-performance" });
        if (!gpu || !adapter) throw new Error("This machine has no WebGPU");
        const device = await adapter.requestDevice({ requiredFeatures: WANTED.filter((feature) => adapter.features.has(feature)) });
        device.addEventListener("uncapturederror", (e) => console.error("[gpu] " + (e as GPUUncapturedErrorEvent).error.message));
        return new Gpu(device, gpu.getPreferredCanvasFormat());
    }

    /* Pipelines are most of the wait of a first launch: who shows how far it is counts them */
    count<T>(pipeline: Promise<T>): Promise<T> {
        this.asked++;
        void pipeline.then(() => this.onMade?.(++this.made, this.asked), () => {});
        return pipeline;
    }

    module(code: string, label: string): GPUShaderModule {
        let module = this.modules.get(code);
        if (!module) this.modules.set(code, module = this.device.createShaderModule({ code: PRELUDE + code, label }));
        return module;
    }

    buffer(label: string, size: number, usage: number, data?: ArrayBufferView<ArrayBuffer> | ArrayBuffer): GPUBuffer {
        const buffer = this.device.createBuffer({ label, size: Math.ceil(size / 4) * 4, usage: usage | GPUBufferUsage.COPY_DST });
        if (data) this.device.queue.writeBuffer(buffer, 0, data);
        return buffer;
    }

    uniform(label: string, floats: number): GPUBuffer {
        return this.buffer(label, floats * 4, GPUBufferUsage.UNIFORM);
    }

    texture(label: string, width: number, height: number, format: GPUTextureFormat, options: TextureOptions = {}): GPUTexture {
        return this.device.createTexture({
            label, size: [width, height, options.layers || 1], format, dimension: options.dimension || "2d", mipLevelCount: options.mips || 1,
            usage: GPUTextureUsage.TEXTURE_BINDING | (options.usage || 0)
        });
    }

    target(label: string, width: number, height: number, format: GPUTextureFormat = HDR): GPUTexture {
        return this.texture(label, width, height, format, { usage: GPUTextureUsage.RENDER_ATTACHMENT });
    }

    /* A layout whose slots are numbered in their order */
    layout(label: string, visibility: number, slots: readonly Slot[]): GPUBindGroupLayout {
        return this.device.createBindGroupLayout({ label, entries: slots.map((slot, binding) => ({ binding, visibility, ...describe(slot) })) });
    }

    group(label: string, layout: GPUBindGroupLayout, resources: readonly GPUBindingResource[]): GPUBindGroup {
        return this.device.createBindGroup({ label, layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
    }

    compute(label: string, code: string, layout?: GPUBindGroupLayout): Promise<GPUComputePipeline> {
        return this.count(this.device.createComputePipelineAsync({
            label, compute: { module: this.module(code, label), entryPoint: "main" },
            layout: layout ? this.device.createPipelineLayout({ bindGroupLayouts: [layout] }) : "auto"
        }));
    }
}

function describe(slot: Slot): Partial<GPUBindGroupLayoutEntry> {
    switch (slot) {
        case "uniform": return { buffer: { type: "uniform" } };
        case "view": return { buffer: { type: "uniform", hasDynamicOffset: true } };
        case "read": return { buffer: { type: "read-only-storage" } };
        case "write": return { buffer: { type: "storage" } };
        case "texture": return { texture: {} };
        case "depth": return { texture: { sampleType: "depth" } };
        case "array": return { texture: { viewDimension: "2d-array" } };
        case "cube": return { texture: { viewDimension: "cube" } };
        case "depth-array": return { texture: { sampleType: "depth", viewDimension: "2d-array" } };
        case "volume": return { texture: { viewDimension: "3d" } };
        case "sampler": return { sampler: {} };
        case "comparison": return { sampler: { type: "comparison" } };
        case "store": return { storageTexture: { format: HDR } };
        case "store-array": return { storageTexture: { format: HDR, viewDimension: "2d-array" } };
        case "store-volume": return { storageTexture: { format: "rgba8unorm", viewDimension: "3d" } };
    }
}
