/*
 * The group every shader of the scene has: the view, and the light with what it reads. A view is chosen by the offset
 * in the first buffer. There are two, for the faces of the environment not to read the cube they are drawn in.
 */
import type { Environment } from "./environment.ts";
import type { Gpu } from "./gpu.ts";
import type { Pictures } from "./pictures.ts";
import type { Probes } from "./probes.ts";
import type { Sky } from "./sky.ts";
import { RECORD_BYTES } from "./views.ts";
import type { Views } from "./views.ts";
import type { Lamps } from "../world/lamps.ts";
import { SPOTS } from "./limits.ts";

export class SceneGroup {
    readonly layout: GPUBindGroupLayout;
    /* The shadows and the network only have the view */
    readonly depthLayout: GPUBindGroupLayout;
    readonly spots: GPUBuffer;
    readonly depth: GPUBindGroup;
    main!: GPUBindGroup;
    environment!: GPUBindGroup;

    constructor(private readonly gpu: Gpu, private readonly views: Views) {
        const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
        this.layout = gpu.layout("scene", both, [
            "view", "read", "texture", "array", "cube", "depth-array", "sampler", "sampler", "comparison", "texture", "texture", "read", "read", "uniform",
            "volume", "volume", "volume"
        ]);
        this.depthLayout = gpu.layout("scene (depth)", both | GPUShaderStage.COMPUTE, ["view"]);
        this.spots = gpu.uniform("spots", 4 + SPOTS * 12);
        this.depth = gpu.group("scene (depth)", this.depthLayout, [this.view()]);
    }

    fill(sky: Sky, environment: Environment, shadows: GPUTexture, pictures: Pictures, lamps: Lamps, probes: Probes): void {
        const { gpu } = this, storage = GPUBufferUsage.STORAGE, list = lamps.data(), grid = lamps.grid();
        const lampBuffer = gpu.buffer("lamps", list.byteLength, storage, list), gridBuffer = gpu.buffer("lamp grid", grid.byteLength, storage, grid);
        const shadowView = shadows.createView({ dimension: "2d-array" });
        const group = (cube: GPUTexture): GPUBindGroup => gpu.group("scene", this.layout, [
            this.view(), { buffer: sky.light }, sky.view.createView(), sky.clouds.createView(), cube.createView({ dimension: "cube" }), shadowView,
            gpu.linear, gpu.tiling, gpu.shadow, pictures.noise.createView(), pictures.signs.createView(), { buffer: lampBuffer }, { buffer: gridBuffer },
            { buffer: this.spots }, ...probes.volumes.map((v) => v.createView())
        ]);
        probes.fill(sky, lampBuffer, gridBuffer);
        this.main = group(environment.filtered);
        this.environment = group(environment.none);
    }

    private view(): GPUBufferBinding {
        return { buffer: this.views.uniforms, size: RECORD_BYTES };
    }
}
