/*
 * The materials of the city: arrays of pictures the GPU makes when the game starts, and what stands on its ground.
 */
import type { City } from "../world/city.ts";
import { packFeet } from "../world/feet.ts";
import type { Gpu, Slot } from "./gpu.ts";
import { mipLevels } from "./mipmaps.ts";
import type { Mipmaps } from "./mipmaps.ts";
import { STUFFS, WGSL_SLOPES, WGSL_STUFFS } from "./shaders/materials/make.ts";

/* Pixels of a tile of one to three meters */
const SIZE = 1024;
/* What a pass adds to its group for stuffBindings() (src/gpu/shaders/materials/read.ts) */
export const STUFF_SLOTS: readonly Slot[] = ["array", "array", "read"];

export interface Materials { readonly looks: GPUTexture; readonly slopes: GPUTexture; readonly feet: GPUBuffer }

export const stuffResources = (m: Materials): GPUBindingResource[] => [m.looks.createView({ dimension: "2d-array" }), m.slopes.createView({ dimension: "2d-array" }), { buffer: m.feet }];

export async function makeMaterials(gpu: Gpu, making: Promise<Mipmaps>, city: City): Promise<Materials> {
    const [mipmaps, stuffs, slope] = await Promise.all([making, gpu.compute("materials", WGSL_STUFFS), gpu.compute("slopes of the materials", WGSL_SLOPES)]);
    const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT, mips = mipLevels(SIZE);
    const array = (label: string): GPUTexture => gpu.texture(label, SIZE, SIZE, "rgba8unorm", { layers: STUFFS, usage, mips });
    const looks = array("materials"), slopes = array("slopes of the materials");
    const first = gpu.texture("a material", SIZE, SIZE, "rgba8unorm", { usage: GPUTextureUsage.STORAGE_BINDING });
    const face = (texture: GPUTexture, layer: number): GPUTextureView => texture.createView({ dimension: "2d", baseMipLevel: 0, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
    for (let layer = 0; layer < STUFFS; layer++) {
        const encoder = gpu.device.createCommandEncoder({ label: "material" }), number = gpu.buffer("layer", 16, GPUBufferUsage.UNIFORM, new Uint32Array([layer, 0, 0, 0]));
        const run = (pipeline: GPUComputePipeline, resources: GPUBindingResource[]): void => {
            const pass = encoder.beginComputePass({ label: "material" });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, gpu.group("material", pipeline.getBindGroupLayout(0), resources));
            pass.dispatchWorkgroups(SIZE / 8, SIZE / 8);
            pass.end();
        };
        run(stuffs, [first.createView(), { buffer: number }]);
        run(slope, [first.createView(), face(looks, layer), face(slopes, layer)]);
        mipmaps.prepare(looks, layer)(encoder);
        mipmaps.prepare(slopes, layer)(encoder);
        gpu.device.queue.submit([encoder.finish()]);
    }
    const feet = packFeet(city);
    return { looks, slopes, feet: gpu.buffer("feet", feet.byteLength, GPUBufferUsage.STORAGE, feet) };
}
