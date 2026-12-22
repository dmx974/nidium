/*
 * The sky: the tables of the air (made once), the sky as the sun is now, the clouds (a slice of the dome at each frame,
 * one map ahead of the two that are blended) and the light they give together.
 */
import type { Gpu } from "./gpu.ts";
import type { Scene } from "./scene.ts";
import type { Timings } from "./timings.ts";
import { WGSL_AMBIENT, WGSL_MULTI, WGSL_SKYVIEW, WGSL_TRANSMITTANCE } from "./shaders/atmosphere.ts";
import { WGSL_CLOUDS } from "./shaders/clouds.ts";
import { WGSL_NOISE3 } from "./shaders/noise.ts";

const DOME = 1024, GROUP = 8, LAYERS = 3;
/* Seconds a map of the clouds lasts */
const PERIOD = 4;
/* Kilometers a second for a wind of 1 */
const DRIFT = 0.012;

interface Pipelines { readonly view: GPUComputePipeline; readonly clouds: GPUComputePipeline; readonly ambient: GPUComputePipeline }

export class Sky {
    readonly view: GPUTexture;
    readonly clouds: GPUTexture;
    readonly light: GPUBuffer;
    /* The maps of the clouds that are shown: this one and the next, blended by its decimals */
    cloudTime = 0;

    private readonly numbers = new Float32Array(16);
    private readonly viewUniform: GPUBuffer;
    private readonly ambientUniform: GPUBuffer;
    private readonly cloudUniforms: GPUBuffer[];
    private readonly viewGroup: GPUBindGroup;
    private readonly ambientGroup: GPUBindGroup;
    private readonly cloudGroups: GPUBindGroup[];
    private rows = 0;
    private lastSunX = 9;
    private lastSunY = 9;

    static async create(gpu: Gpu): Promise<Sky> {
        const [transmittance, multi, noise, view, clouds, ambient] = await Promise.all([
            gpu.compute("transmittance", WGSL_TRANSMITTANCE), gpu.compute("scattering", WGSL_MULTI), gpu.compute("noise of the clouds", WGSL_NOISE3),
            gpu.compute("sky", WGSL_SKYVIEW), gpu.compute("clouds", WGSL_CLOUDS), gpu.compute("ambient light", WGSL_AMBIENT)
        ]);
        const store = GPUTextureUsage.STORAGE_BINDING, { device, linear } = gpu;
        const trans = gpu.texture("transmittance", 256, 64, "rgba16float", { usage: store });
        const bounced = gpu.texture("scattering", 32, 32, "rgba16float", { usage: store });
        const volume = gpu.texture("noise of the clouds", 64, 64, "rgba8unorm", { usage: store, dimension: "3d", layers: 64 });
        const encoder = device.createCommandEncoder({ label: "tables of the sky" });
        const run = (pipeline: GPUComputePipeline, resources: GPUBindingResource[], x: number, y: number, z = 1): void => {
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, gpu.group("tables", pipeline.getBindGroupLayout(0), resources));
            pass.dispatchWorkgroups(x, y, z);
            pass.end();
        };
        run(transmittance, [trans.createView()], 32, 8);
        run(multi, [bounced.createView(), trans.createView(), linear], 4, 4);
        run(noise, [volume.createView()], 16, 16, 16);
        device.queue.submit([encoder.finish()]);
        return new Sky(gpu, { view, clouds, ambient }, trans, bounced, volume);
    }

    private constructor(private readonly gpu: Gpu, private readonly pipelines: Pipelines, trans: GPUTexture, bounced: GPUTexture, volume: GPUTexture) {
        const store = GPUTextureUsage.STORAGE_BINDING, { linear, tiling } = gpu;
        this.view = gpu.texture("sky", 192, 128, "rgba16float", { usage: store });
        this.clouds = gpu.texture("clouds", DOME, DOME, "rgba16float", { usage: store, layers: LAYERS });
        this.light = gpu.buffer("light", 13 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
        this.viewUniform = gpu.uniform("sun", 4);
        this.ambientUniform = gpu.uniform("ambient light", 12);
        this.cloudUniforms = [0, 1, 2].map(() => gpu.uniform("clouds", 16));
        this.viewGroup = gpu.group("sky", pipelines.view.getBindGroupLayout(0), [
            this.view.createView(), trans.createView(), linear, bounced.createView(), { buffer: this.viewUniform }
        ]);
        this.ambientGroup = gpu.group("ambient light", pipelines.ambient.getBindGroupLayout(0), [
            { buffer: this.light }, { buffer: this.ambientUniform }, trans.createView(), linear, this.view.createView(), this.clouds.createView()
        ]);
        /* A map is written while the shaders read the two others: a view for each */
        this.cloudGroups = [0, 1, 2].map((layer) => gpu.group("clouds", pipelines.clouds.getBindGroupLayout(0), [
            this.clouds.createView({ dimension: "2d-array", baseArrayLayer: layer, arrayLayerCount: 1 }), { buffer: this.cloudUniforms[layer] },
            volume.createView(), tiling, { buffer: this.light }, this.view.createView(), linear
        ]));
    }

    update(encoder: GPUCommandEncoder, scene: Scene, timings: Timings): void {
        const { sky } = scene, { queue } = this.gpu.device, n = this.numbers, before = Math.floor(this.cloudTime);
        this.cloudTime += scene.dt / PERIOD;
        const layer = Math.floor(this.cloudTime);
        if (layer != before) this.rows = 0;

        const pass = encoder.beginComputePass(timings.of("sky"));
        if (sky.jump || Math.abs(sky.sun.y - this.lastSunY) + Math.abs(sky.sun.x - this.lastSunX) > 2e-4) {
            this.lastSunX = sky.sun.x; this.lastSunY = sky.sun.y;
            n[0] = sky.sun.x; n[1] = sky.sun.y; n[2] = sky.sun.z; n[3] = 0;
            queue.writeBuffer(this.viewUniform, 0, n, 0, 4);
            pass.setPipeline(this.pipelines.view);
            pass.setBindGroup(0, this.viewGroup);
            pass.dispatchWorkgroups(24, 16);
        }
        this.lightUp(pass, scene, layer);
        if (sky.jump) {
            for (let k = 0; k < LAYERS; k++) this.marchClouds(pass, scene, layer + k, 0, DOME);
            this.rows = DOME;
            this.lightUp(pass, scene, layer);
        } else if (this.rows < DOME) {
            /* The next map is ready a little before it's needed */
            const wanted = Math.min(DOME, Math.ceil((this.cloudTime - layer) * 1.25 * DOME / GROUP) * GROUP);
            if (wanted > this.rows) this.marchClouds(pass, scene, layer + 2, this.rows, wanted - this.rows);
            this.rows = Math.max(this.rows, wanted);
        }
        pass.end();
    }

    private marchClouds(pass: GPUComputePassEncoder, scene: Scene, index: number, from: number, rows: number): void {
        const { sky } = scene, n = this.numbers, layer = index % LAYERS, drift = index * PERIOD * DRIFT;
        n[0] = sky.sun.x; n[1] = sky.sun.y; n[2] = sky.sun.z; n[3] = 0;
        n[4] = sky.key.x; n[5] = sky.key.y; n[6] = sky.key.z; n[7] = sky.keyIsSun ? 1 : 0;
        n[8] = -sky.windX * drift; n[9] = -sky.windZ * drift; n[10] = sky.clouds; n[11] = sky.storm;
        n[12] = from; n[13] = 0; n[14] = sky.night; n[15] = 0;
        this.gpu.device.queue.writeBuffer(this.cloudUniforms[layer], 0, n);
        pass.setPipeline(this.pipelines.clouds);
        pass.setBindGroup(0, this.cloudGroups[layer]);
        pass.dispatchWorkgroups(DOME / GROUP, Math.ceil(rows / GROUP));
    }

    private lightUp(pass: GPUComputePassEncoder, scene: Scene, layer: number): void {
        const { sky } = scene, n = this.numbers;
        n[0] = sky.sun.x; n[1] = sky.sun.y; n[2] = sky.sun.z; n[3] = 0;
        n[4] = sky.key.x; n[5] = sky.key.y; n[6] = sky.key.z; n[7] = sky.keyIsSun ? 1 : 0;
        n[8] = sky.night; n[9] = sky.clouds; n[10] = layer % LAYERS; n[11] = sky.flash;
        this.gpu.device.queue.writeBuffer(this.ambientUniform, 0, n, 0, 12);
        pass.setPipeline(this.pipelines.ambient);
        pass.setBindGroup(0, this.ambientGroup);
        pass.dispatchWorkgroups(1);
    }
}
