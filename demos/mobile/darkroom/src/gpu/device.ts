/* The GPU: one device for the preview, the thumbnails and the export. */

export interface Device {
    readonly device: GPUDevice;
    readonly format: GPUTextureFormat;
    readonly maxSize: number;
    /* What WebGPU refused, the self test wants none */
    readonly errors: string[];
}

export const WORKING: GPUTextureFormat = "rgba16float";

export const textureUsage = (): number =>
    GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;

export async function openDevice(): Promise<Device> {
    const gpu = __nidium__.gpu;
    if (!gpu) throw new Error("This build of nidium has no WebGPU");
    const adapter: GPUAdapter | null = await gpu.requestAdapter();
    if (!adapter) throw new Error("No GPU adapter");
    const device = await adapter.requestDevice({
        requiredLimits: { maxTextureDimension2D: adapter.limits.maxTextureDimension2D, maxBufferSize: adapter.limits.maxBufferSize }
    });
    const errors: string[] = [];
    device.addEventListener("uncapturederror", (event) => {
        errors.push(event.error.message);
        console.log("WebGPU: " + event.error.message);
    });
    return { device, errors, format: gpu.getPreferredCanvasFormat(), maxSize: device.limits.maxTextureDimension2D };
}

let opened: Promise<Device> | null = null;
export const sharedDevice = (): Promise<Device> => opened || (opened = openDevice());
