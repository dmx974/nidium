/*
 * What is around the player, as the cars and the windows mirror it: a cube drawn a face at each frame, then blurred
 * level by level for the surfaces that are rough.
 */
import { DEPTH, HDR } from "./gpu.ts";
import type { Gpu } from "./gpu.ts";
import { mipLevels } from "./mipmaps.ts";
import type { Mipmaps } from "./mipmaps.ts";
import type { Timings } from "./timings.ts";
import { WGSL_PREFILTER } from "./shaders/environment.ts";

/* Drawn twice as big as it's kept: a leaf or a wire then covers a part of a pixel, and no square shows on a hood */
export const ENVIRONMENT_SIZE = 512;
const KEPT = ENVIRONMENT_SIZE / 2;
/* The shaders read the level: roughness times 5 (mirrored(), src/gpu/shaders/light.ts) */
const LEVELS = 6, FACES = 6;

export class Environment {
    readonly filtered: GPUTexture;
    /* A black cube, for the shaders that draw the environment itself */
    readonly none: GPUTexture;
    private readonly depth: GPUTextureView;
    private readonly faces: GPUTextureView[] = [];
    private readonly shrink: ((encoder: GPUCommandEncoder) => void)[] = [];
    private readonly blurs: GPUBindGroup[][] = [];

    static async create(gpu: Gpu, mipmaps: Promise<Mipmaps>): Promise<Environment> {
        const [blur, made] = await Promise.all([gpu.compute("blur of the environment", WGSL_PREFILTER), mipmaps]);
        return new Environment(gpu, made, blur);
    }

    private constructor(gpu: Gpu, mipmaps: Mipmaps, private readonly blur: GPUComputePipeline) {
        const size = ENVIRONMENT_SIZE, attach = GPUTextureUsage.RENDER_ATTACHMENT, levels = mipLevels(size);
        const raw = gpu.texture("environment", size, size, HDR, { layers: FACES, mips: levels, usage: attach });
        this.filtered = gpu.texture("blurred environment", KEPT, KEPT, HDR, { layers: FACES, mips: LEVELS, usage: GPUTextureUsage.STORAGE_BINDING });
        this.none = gpu.texture("no environment", 1, 1, HDR, { layers: FACES });
        this.depth = gpu.texture("depth of the environment", size, size, DEPTH, { usage: attach }).createView();
        for (let face = 0; face < FACES; face++) {
            this.faces.push(raw.createView({ dimension: "2d", baseArrayLayer: face, arrayLayerCount: 1, mipLevelCount: 1 }));
            this.shrink.push(mipmaps.prepare(raw, face));
            this.blurs.push(Array.from({ length: LEVELS }, (_, level) => {
                const uniform = gpu.uniform("blur", 4);
                gpu.device.queue.writeBuffer(uniform, 0, new Float32Array([face, level / (LEVELS - 1), KEPT >> level, size]));
                return gpu.group("blur", blur.getBindGroupLayout(0), [
                    this.filtered.createView({ dimension: "2d", baseArrayLayer: face, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 }),
                    raw.createView({ dimension: "cube" }), gpu.linear, { buffer: uniform }
                ]);
            }));
        }
    }

    draw(encoder: GPUCommandEncoder, face: number, timings: Timings, drawScene: (pass: GPURenderPassEncoder) => void): void {
        const pass = encoder.beginRenderPass({
            ...timings.of("environment"), colorAttachments: [{ view: this.faces[face], loadOp: "clear", storeOp: "store" }],
            depthStencilAttachment: { view: this.depth, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "discard" }
        });
        drawScene(pass);
        pass.end();
        this.shrink[face](encoder);
        const compute = encoder.beginComputePass(timings.of("blur of the environment"));
        compute.setPipeline(this.blur);
        for (let level = 0; level < LEVELS; level++) {
            compute.setBindGroup(0, this.blurs[face][level]);
            const groups = Math.max(1, (KEPT >> level) / 8);
            compute.dispatchWorkgroups(groups, groups);
        }
        compute.end();
    }
}
