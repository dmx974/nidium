/*
 * Keeps the light around each place of the city up to date, a part of the grid at each frame: the sun moves slowly. What
 * the shaders read is three volumes, one per color (src/gpu/shaders/probes.ts).
 */
import type { City } from "../world/city.ts";
import type { Gpu } from "./gpu.ts";
import type { Scene } from "./scene.ts";
import type { Sky } from "./sky.ts";
import type { Timings } from "./timings.ts";
import { HEIGHT_CELL, WGSL_PROBES } from "./shaders/probes.ts";
import { PROBES } from "./shaders/probe-space.ts";

const { GROUP, ACROSS, ALONG, LEVELS, CELL, X, Z } = PROBES;
const GROUPS = ACROSS / GROUP * (ALONG / GROUP);
/* Frames a whole round takes */
const ROUND = 90;

export class Probes {
    readonly volumes: readonly GPUTexture[];
    private readonly numbers = new Float32Array(16);
    private readonly uniform: GPUBuffer;
    private readonly heights: GPUTexture;
    private group!: GPUBindGroup;
    private next = 0;

    static async create(gpu: Gpu, city: City): Promise<Probes> {
        return new Probes(gpu, city, await gpu.compute("probes", WGSL_PROBES));
    }

    private constructor(private readonly gpu: Gpu, city: City, private readonly pipeline: GPUComputePipeline) {
        this.volumes = ["red", "green", "blue"].map((name) => gpu.texture("probes, " + name, ACROSS, ALONG, "rgba16float", {
            dimension: "3d", layers: LEVELS, usage: GPUTextureUsage.STORAGE_BINDING
        }));
        this.uniform = gpu.uniform("probes", 16);
        this.heights = heightMap(gpu, city);
    }

    fill(sky: Sky, lamps: GPUBuffer, grid: GPUBuffer): void {
        const { gpu } = this;
        this.group = gpu.group("probes", this.pipeline.getBindGroupLayout(0), [
            ...this.volumes.map((v) => v.createView()), { buffer: this.uniform }, { buffer: sky.light }, this.heights.createView(),
            sky.view.createView(), sky.clouds.createView(), gpu.linear, { buffer: lamps }, { buffer: grid }
        ]);
    }

    /* share: how much of what a round has in each of its frames */
    update(encoder: GPUCommandEncoder, scene: Scene, cloudTime: number, timings: Timings, share: number): void {
        const { sky } = scene, n = this.numbers, whole = sky.jump;
        const first = whole ? 0 : this.next, count = whole ? GROUPS : Math.min(GROUPS - first, Math.ceil(GROUPS * share / ROUND));
        this.next = (first + count) % GROUPS;
        n[0] = sky.sun.x; n[1] = sky.sun.y; n[2] = sky.sun.z;
        n[4] = sky.key.x; n[5] = sky.key.y; n[6] = sky.key.z;
        n[8] = sky.night; n[9] = Math.floor(cloudTime) % 3; n[10] = sky.lamps;
        n[12] = first;
        this.gpu.device.queue.writeBuffer(this.uniform, 0, n);
        const pass = encoder.beginComputePass(timings.of("probes"));
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.group);
        pass.dispatchWorkgroups(count);
        pass.end();
    }
}

/* The heights of the buildings, seen from above */
function heightMap(gpu: Gpu, city: City): GPUTexture {
    const width = ACROSS * CELL / HEIGHT_CELL, height = ALONG * CELL / HEIGHT_CELL, map = new Float32Array(width * height);
    for (const f of city.footprints) {
        const x0 = Math.round((f.x - f.w / 2 - X) / HEIGHT_CELL), x1 = Math.round((f.x + f.w / 2 - X) / HEIGHT_CELL);
        const z0 = Math.round((f.z - f.d / 2 - Z) / HEIGHT_CELL), z1 = Math.round((f.z + f.d / 2 - Z) / HEIGHT_CELL);
        for (let j = Math.max(0, z0); j < Math.min(height, z1); j++) {
            for (let i = Math.max(0, x0); i < Math.min(width, x1); i++) map[j * width + i] = Math.max(map[j * width + i], f.height);
        }
    }
    const texture = gpu.texture("heights of the city", width, height, "r32float", { usage: GPUTextureUsage.COPY_DST });
    gpu.device.queue.writeTexture({ texture }, map, { bytesPerRow: width * 4 }, [width, height]);
    return texture;
}
