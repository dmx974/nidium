/* What depends on the size of the picture : the textures, what reads them, and the passes that write them */

import { HDR, SAMPLES, bindGroup, type Pipelines } from "./pipelines.ts";

const color = (view: GPUTextureView, loadOp: GPULoadOp = "clear", resolveTarget?: GPUTextureView): GPURenderPassDescriptor => ({
    colorAttachments: [{ view, resolveTarget, loadOp, storeOp: resolveTarget ? "discard" : "store", clearValue: [0, 0, 0, 0] }]
});

export interface Targets {
    textures: GPUTexture[];
    passes: {
        sky: GPURenderPassDescriptor;
        main: GPURenderPassDescriptor;
        occlusion: GPURenderPassDescriptor;
        rays: GPURenderPassDescriptor;
        down: GPURenderPassDescriptor[];
        up: GPURenderPassDescriptor[];
    };
    groups: {
        back: GPUBindGroup;
        down: GPUBindGroup[];
        up: GPUBindGroup[];
        occlusion: GPUBindGroup;
        rays: GPUBindGroup;
        composite: GPUBindGroup;
    };
}

export function createTargets(device: GPUDevice, p: Pipelines, linear: GPUSampler, post: GPUBuffer, w: number, h: number): Targets {
    const textures: GPUTexture[] = [];
    const view = (width: number, height: number, format: GPUTextureFormat, sampleCount = 1): GPUTextureView => {
        const texture = device.createTexture({
            size: [Math.max(1, width), Math.max(1, height)], format, sampleCount,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | (sampleCount === 1 ? GPUTextureUsage.TEXTURE_BINDING : 0)
        });
        textures.push(texture);
        return texture.createView();
    };
    const msaa = view(w, h, HDR, SAMPLES);
    const depth = view(w, h, "depth24plus", SAMPLES);
    const scene = view(w, h, HDR);
    const sky = view(w >> 1, h >> 1, HDR);
    const occlusion = view(w >> 1, h >> 1, "rgba8unorm");
    const rays = view(w >> 2, h >> 2, HDR);
    const mips = [1, 2, 3, 4].map((i) => view(w >> i, h >> i, HDR));

    const sampler: [number, GPUSampler] = [0, linear];
    const settings: [number, GPUBindingResource] = [2, { buffer: post }];
    const main = color(msaa, "clear", scene);
    main.depthStencilAttachment = { view: depth, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" };

    return {
        textures,
        passes: {
            sky: color(sky), main, occlusion: color(occlusion), rays: color(rays),
            down: mips.map((v) => color(v)),
            up: mips.slice(0, 3).map((v) => color(v, "load"))
        },
        groups: {
            back: bindGroup(device, p.back, [0, sky], [1, linear]),
            down: [scene, mips[0], mips[1], mips[2]].map((v) => bindGroup(device, p.down, sampler, [1, v])),
            up: mips.slice(1).map((v) => bindGroup(device, p.up, sampler, [1, v])),
            occlusion: bindGroup(device, p.occlusion, [1, scene], settings),
            rays: bindGroup(device, p.rays, sampler, [1, scene], settings),
            composite: bindGroup(device, p.composite, sampler, [1, scene], settings, [3, mips[0]], [4, occlusion], [5, rays], [6, mips[1]])
        }
    };
}
