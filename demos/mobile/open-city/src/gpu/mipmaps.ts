/*
 * The smaller levels of a texture, each one drawn from the one before.
 */
import { HDR } from "./gpu.ts";
import type { Gpu } from "./gpu.ts";
import { WGSL_QUAD } from "./shaders/screen.ts";

const SHRINK = WGSL_QUAD + `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@fragment fn fs(i: QOut) -> @location(0) vec4f { return textureSampleLevel(src, smp, i.uv, 0.0); }`;

/* What has smaller levels here */
const FORMATS: readonly GPUTextureFormat[] = [HDR, "rgba8unorm", "rgba8unorm-srgb"];

export class Mipmaps {
    private readonly pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();

    private constructor(private readonly gpu: Gpu, private readonly layout: GPUBindGroupLayout) {}

    static async create(gpu: Gpu): Promise<Mipmaps> {
        const layout = gpu.layout("mipmaps", GPUShaderStage.FRAGMENT, ["texture", "sampler"]), mipmaps = new Mipmaps(gpu, layout), module = gpu.module(SHRINK, "mipmaps");
        await Promise.all(FORMATS.map(async (format) => {
            mipmaps.pipelines.set(format, await gpu.count(gpu.device.createRenderPipelineAsync({
                label: "mipmaps", layout: gpu.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
                vertex: { module, entryPoint: "quad" }, fragment: { module, entryPoint: "fs", targets: [{ format }] }
            })));
        }));
        return mipmaps;
    }

    /* The passes for one layer, made once: a face of the environment asks for them at each frame */
    prepare(texture: GPUTexture, layer = 0): (encoder: GPUCommandEncoder) => void {
        const pipeline = this.pipelines.get(texture.format)!, passes: { group: GPUBindGroup; view: GPUTextureView }[] = [];
        const view = (level: number): GPUTextureView =>
            texture.createView({ dimension: "2d", baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
        for (let level = 1; level < texture.mipLevelCount; level++) {
            passes.push({ group: this.gpu.group("mipmap", this.layout, [view(level - 1), this.gpu.linear]), view: view(level) });
        }
        return (encoder) => {
            for (const p of passes) {
                const pass = encoder.beginRenderPass({ label: "mipmap", colorAttachments: [{ view: p.view, loadOp: "clear", storeOp: "store" }] });
                pass.setPipeline(pipeline);
                pass.setBindGroup(0, p.group);
                pass.draw(3);
                pass.end();
            }
        };
    }
}

export const mipLevels = (size: number): number => 1 + Math.floor(Math.log2(size));
