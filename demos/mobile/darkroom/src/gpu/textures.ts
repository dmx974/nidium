/* Pictures in and out of the GPU: sources with their mipmaps, and pixels read back. */
import { textureUsage, WORKING } from "./device.ts";
import type { Pipelines } from "./pipelines.ts";

/* A picture the pipeline reads: sRGB bytes, sampled in linear light */
export interface Source {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly texture: GPUTexture;
    readonly view: GPUTextureView;
}

export function texture(gpu: GPUDevice, width: number, height: number, format: GPUTextureFormat = WORKING): GPUTexture {
    return gpu.createTexture({ size: [width, height], format, usage: textureUsage() });
}

export function createSource(gpu: GPUDevice, id: string, width: number, height: number): Source {
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const t = gpu.createTexture({
        size: [width, height], format: "rgba8unorm", mipLevelCount: levels, viewFormats: ["rgba8unorm-srgb"], usage: textureUsage()
    });
    return { id, width, height, texture: t, view: t.createView({ format: "rgba8unorm-srgb" }) };
}

export function mipmaps(pipelines: Pipelines, source: Source): void {
    const gpu = pipelines.gpu, encoder = gpu.createCommandEncoder();
    const level = (i: number) => source.texture.createView({ format: "rgba8unorm-srgb", baseMipLevel: i, mipLevelCount: 1 });
    for (let i = 1; i < source.texture.mipLevelCount; i++) {
        pipelines.pass(encoder, pipelines.mipmap, pipelines.bind(pipelines.mipmap, { 0: pipelines.linear, 1: level(i - 1) }), level(i));
    }
    gpu.queue.submit([encoder.finish()]);
}

export interface Pixels {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8Array;
}

/* The bytes of an rgba8unorm texture */
export async function readPixels(gpu: GPUDevice, t: GPUTexture): Promise<Pixels> {
    const { width, height } = t;
    const row = Math.ceil(width * 4 / 256) * 256;
    const buffer = gpu.createBuffer({ size: row * height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = gpu.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: t }, { buffer, bytesPerRow: row }, [width, height]);
    gpu.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(buffer.getMappedRange());
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) data.set(mapped.subarray(y * row, y * row + width * 4), y * width * 4);
    buffer.unmap();
    buffer.destroy();
    return { width, height, data };
}

/* A working texture, encoded to bytes by a copy pass, then read */
export async function readView(pipelines: Pipelines, view: GPUTextureView, width: number, height: number): Promise<Pixels> {
    const gpu = pipelines.gpu;
    const t = texture(gpu, width, height, "rgba8unorm");
    const encoder = gpu.createCommandEncoder();
    pipelines.pass(encoder, pipelines.copy8, pipelines.bind(pipelines.copy8, { 0: pipelines.linear, 1: view }), t.createView());
    gpu.queue.submit([encoder.finish()]);
    const pixels = await readPixels(gpu, t);
    t.destroy();
    return pixels;
}

/* An off screen 2D canvas with these pixels, what elements draw and what encodes a PNG */
export function toCanvas({ width, height, data }: Pixels): Canvas {
    const canvas = new Canvas(8, 8);
    canvas.setSurfaceSize(width, height);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(width, height);
    image.data.set(data);
    ctx.putImageData(image, 0, 0);
    return canvas;
}
