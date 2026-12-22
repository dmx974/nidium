/*
 * The pictures the shaders read: the noises (made by the GPU), the signs and the map (drawn with the 2D canvas).
 */
import { drawMap } from "../world/map-picture.ts";
import { drawSigns } from "../world/signs.ts";
import type { City } from "../world/city.ts";
import type { Gpu } from "./gpu.ts";
import { makeMaterials } from "./materials.ts";
import type { Materials } from "./materials.ts";
import { mipLevels } from "./mipmaps.ts";
import type { Mipmaps } from "./mipmaps.ts";
import { WGSL_NOISE2, WGSL_WAVES } from "./shaders/noise.ts";

const SIZE = 512;

export interface Pictures { readonly noise: GPUTexture; readonly waves: GPUTexture; readonly signs: GPUTexture; readonly map: GPUTexture; readonly materials: Materials }

export async function makePictures(gpu: Gpu, making: Promise<Mipmaps>, city: City): Promise<Pictures> {
    const { device } = gpu;
    const computed = async (label: string, code: string): Promise<GPUTexture> => {
        const [pipeline, mipmaps] = await Promise.all([gpu.compute(label, code), making]);
        const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
        const texture = gpu.texture(label, SIZE, SIZE, "rgba8unorm", { usage, mips: mipLevels(SIZE) }), encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass({ label });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, gpu.group(label, pipeline.getBindGroupLayout(0), [texture.createView({ mipLevelCount: 1 })]));
        pass.dispatchWorkgroups(SIZE / 8, SIZE / 8);
        pass.end();
        mipmaps.prepare(texture)(encoder);
        device.queue.submit([encoder.finish()]);
        return texture;
    };
    const drawn = (mipmaps: Mipmaps, label: string, canvas: Canvas, width: number, height: number): GPUTexture => {
        const usage = GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
        const texture = gpu.texture(label, width, height, "rgba8unorm", { usage, mips: mipLevels(Math.max(width, height)) });
        device.queue.copyExternalImageToTexture({ source: canvas }, { texture }, [width, height]);
        const encoder = device.createCommandEncoder({ label });
        mipmaps.prepare(texture)(encoder);
        device.queue.submit([encoder.finish()]);
        return texture;
    };
    const [mipmaps, noise, waves, materials] = await Promise.all([making, computed("noise", WGSL_NOISE2), computed("waves", WGSL_WAVES), makeMaterials(gpu, making, city)]);
    return { noise, waves, materials, signs: drawn(mipmaps, "signs", drawSigns(), 1024, 2048), map: drawn(mipmaps, "map", drawMap(city), 1260, 1680) };
}
