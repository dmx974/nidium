/*
 * From what was drawn to the picture: occlusion, reflections and air (at a part of the size), the reconstruction that
 * also makes it bigger, bloom, exposure, focus, then what the camera does with it.
 */
import { DEPTH, HDR } from "./gpu.ts";
import type { Gpu, Slot } from "./gpu.ts";
import { Composite } from "./composite.ts";
import { horizonLift, sunExposure } from "./grade.ts";
import type { Shown } from "./composite.ts";
import { Neural } from "./neural/neural.ts";
import type { Size } from "./neural/layers.ts";
import type { Scene } from "./scene.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_BLOOM_DOWN, WGSL_BLOOM_FIRST, WGSL_BLOOM_UP, WGSL_EXPOSURE } from "./shaders/bloom.ts";
import { WGSL_COMPOSITE } from "./shaders/final.ts";
import { WGSL_FOCUS } from "./shaders/lens.ts";
import { WGSL_AIR, WGSL_AO, WGSL_COMBINE, WGSL_SSR } from "./shaders/screen.ts";
import { WGSL_TAA } from "./shaders/taa.ts";
import type { OutputTargets, SceneTargets } from "./targets.ts";
import type { Timings } from "./timings.ts";

interface Step { readonly pipeline: GPURenderPipeline; readonly layout: GPUBindGroupLayout }
type StepName = "occlusion" | "reflections" | "air" | "combine" | "antialias" | "focus" | "composite";
type BloomName = "first" | "down" | "up";
/* A level of the bloom: what makes it, of what, and how many groups of 8 by 8 pixels it has */
interface Level { readonly name: BloomName; readonly group: GPUBindGroup; readonly across: number; readonly along: number }
type Pair = readonly [GPUBindGroup, GPUBindGroup];
type Groups = Record<"occlusion" | "reflections" | "air" | "combine", GPUBindGroup> & Record<"antialias" | "focus" | "composite", Pair>;

/* The level of the bloom whose average is what the eye gets used to: small, and still more than 16 pixels wide */
const METERED = 3;

export class Post {
    private readonly exposure: GPUBuffer;
    private readonly exposureUniform: GPUBuffer;
    private readonly focusUniform: GPUBuffer;
    private readonly numbers = new Float32Array(4);
    private groups!: Groups;
    /* The levels of the bloom in their order, from each of the two pictures */
    private bloom: readonly [readonly Level[], readonly Level[]] = [[], []];
    private meter!: GPUBindGroup;
    private scene!: SceneTargets;
    private output!: OutputTargets;
    private current: 0 | 1 = 0;
    /* Something was drawn in the reflections: they have to be cleared once when they're turned off */
    private mirrored = false;
    /* The networks that were asked for: made the first time, null when they can't be */
    private readonly networks = new Map<Size, Neural | null>();
    private network: Neural | null = null;
    private wanted: Size | null = null;

    static async create(gpu: Gpu, scene: SceneGroup, format: GPUTextureFormat, map: GPUTexture, timings: Timings): Promise<Post> {
        const { device } = gpu;
        const step = async (label: string, code: string, entry: string, slots: readonly Slot[], target: GPUTextureFormat, over = false): Promise<Step> => {
            const layout = gpu.layout(label, GPUShaderStage.FRAGMENT, slots), shader = gpu.module(code, label);
            const pipeline = await gpu.count(device.createRenderPipelineAsync({
                label, layout: device.createPipelineLayout({ bindGroupLayouts: [scene.layout, layout] }),
                vertex: { module: shader, entryPoint: "quad" }, fragment: { module: shader, entryPoint: entry, targets: [{ format: target }] },
                /* What is transparent is drawn over it in the same pass, which has the depth of the scene */
                depthStencil: over ? { format: DEPTH, depthWriteEnabled: false, depthCompare: "always" } : undefined
            }));
            return { pipeline, layout };
        };
        const buffers: Slot[] = ["depth", "texture", "texture"];
        const bloom = gpu.layout("bloom", GPUShaderStage.COMPUTE, ["texture", "sampler", "store"]);
        const [occlusion, reflections, air, combine, antialias, focus, composite, exposure, first, down, up] = await Promise.all([
            step("occlusion", WGSL_AO, "fs", buffers, HDR),
            step("reflections", WGSL_SSR, "fs", buffers, HDR),
            step("air", WGSL_AIR, "fs", ["depth"], HDR),
            step("combine", WGSL_COMBINE, "fs", [...buffers, "texture", "texture", "texture", "texture", "sampler"], HDR, true),
            step("antialiasing", WGSL_TAA, "fs", ["texture", "texture", "depth", "texture", "sampler", "read"], HDR),
            step("focus", WGSL_FOCUS, "fs", ["texture", "depth", "sampler", "uniform", "read"], HDR),
            step("composite", WGSL_COMPOSITE, "fs", ["texture", "texture", "texture", "sampler", "read", "uniform", "texture", "texture", "texture"], format),
            gpu.compute("exposure", WGSL_EXPOSURE), gpu.compute("bloom", WGSL_BLOOM_FIRST, bloom), gpu.compute("bloom", WGSL_BLOOM_DOWN, bloom), gpu.compute("bloom", WGSL_BLOOM_UP, bloom)
        ]);
        return new Post(gpu, scene, map, timings, exposure, { occlusion, reflections, air, combine, antialias, focus, composite }, { first, down, up });
    }

    private readonly composite: Composite;

    private constructor(
        private readonly gpu: Gpu, private readonly sceneGroup: SceneGroup, private readonly map: GPUTexture, private readonly timings: Timings,
        private readonly exposurePipeline: GPUComputePipeline, private readonly steps: Record<StepName, Step>,
        private readonly bloomSteps: Record<BloomName, GPUComputePipeline>
    ) {
        this.exposure = gpu.buffer("exposure", 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
        this.exposureUniform = gpu.uniform("exposure", 4);
        this.focusUniform = gpu.uniform("focus", 4);
        this.composite = new Composite(gpu);
    }

    /* For the tools: the exposure of the next frame, and the last picture before the camera had its say */
    get exposureBuffer(): GPUBuffer { return this.exposure; }
    get picture(): GPUTexture { return this.output.history[this.current]; }

    /* The groups name the textures: made again with them */
    resize(scene: SceneTargets, output: OutputTargets): void {
        const { gpu, steps } = this, view = (t: GPUTexture): GPUTextureView => t.createView(), { linear } = gpu;
        const both = (make: (k: 0 | 1) => GPUBindGroup): Pair => [make(0), make(1)], exposure = { buffer: this.exposure };
        this.scene = scene;
        this.output = output;
        this.mirrored = false;
        this.network?.resize(scene, output, this.exposure);
        const buffers = [view(scene.depth), view(scene.normals), view(scene.color)];
        this.groups = {
            occlusion: gpu.group("occlusion", steps.occlusion.layout, buffers),
            reflections: gpu.group("reflections", steps.reflections.layout, buffers),
            air: gpu.group("air", steps.air.layout, [view(scene.depth)]),
            combine: gpu.group("combine", steps.combine.layout, [
                ...buffers, view(scene.occlusion), view(scene.reflections), view(scene.air), view(scene.base), linear
            ]),
            /* Each one reads the picture the other wrote */
            antialias: both((k) => gpu.group("antialiasing", steps.antialias.layout, [
                view(scene.combined), view(scene.velocity), view(scene.depth), view(output.history[1 - k]), linear, exposure
            ])),
            focus: both((k) => gpu.group("focus", steps.focus.layout, [view(output.history[k]), view(scene.depth), linear, { buffer: this.focusUniform }, exposure])),
            composite: both((k) => gpu.group("composite", steps.composite.layout, [
                view(output.history[k]), view(output.up[0]), view(scene.velocity), linear, exposure, { buffer: this.composite.uniform },
                view(this.map), view(output.blurred), view(scene.combined)
            ]))
        };
        const { down, up } = output;
        const level = (name: BloomName, from: GPUTexture, to: GPUTexture): Level => ({
            name, across: Math.ceil(to.width / 8), along: Math.ceil(to.height / 8),
            group: gpu.group("bloom", this.bloomSteps[name].getBindGroupLayout(0), [view(from), linear, view(to)])
        });
        const others = [
            ...down.slice(1).map((to, k) => level("down", down[k], to)),
            ...up.map((to, k) => level("up", k + 1 < up.length ? up[k + 1] : down[k + 1], to)).reverse()
        ];
        this.bloom = [[level("first", output.history[0], down[0]), ...others], [level("first", output.history[1], down[0]), ...others]];
        this.meter = gpu.group("exposure", this.exposurePipeline.getBindGroupLayout(0), [
            exposure, view(down[Math.min(METERED, down.length - 1)]), { buffer: this.exposureUniform }
        ]);
    }

    /* The network that makes the picture, or none: until it's there, and when it can't be, it's made without */
    async useNetwork(size: Size | null): Promise<void> {
        const { networks } = this;
        this.wanted = size;
        if (size && !networks.has(size)) {
            networks.set(size, null);
            networks.set(size, await Neural.create(this.gpu, this.sceneGroup, size).catch((error: unknown) => { console.log(`[neural] ${error}`); return null; }));
        }
        const network = this.wanted && networks.get(this.wanted) || null;
        if (network == this.network) return;
        this.network = network;
        if (network && this.scene) network.resize(this.scene, this.output, this.exposure);
    }

    get hasNetwork(): boolean { return this.network != null; }

    /* From the opaque scene to one color. over: draws what is transparent, in the same pass: a picture that is stored to be
     * loaded again at once is time lost on a phone */
    combine(encoder: GPUCommandEncoder, reflections: boolean, over: (pass: GPURenderPassEncoder) => void): void {
        const { scene, groups } = this;
        this.draw(encoder, "occlusion", scene.occlusion, groups.occlusion);
        if (reflections || this.mirrored) this.draw(encoder, "reflections", scene.reflections, reflections ? groups.reflections : null);
        this.mirrored = reflections;
        this.draw(encoder, "air", scene.air, groups.air);
        const pass = encoder.beginRenderPass({
            ...this.timings.of("combine"), colorAttachments: [{ view: scene.combined.createView(), loadOp: "clear", storeOp: "store" }],
            depthStencilAttachment: { view: scene.depth.createView(), depthReadOnly: true }
        });
        pass.setPipeline(this.steps.combine.pipeline);
        pass.setBindGroup(0, this.sceneGroup.main, [0]);
        pass.setBindGroup(1, groups.combine);
        pass.draw(3);
        over(pass);
        pass.end();
    }

    /* The picture as the camera has it, before what is made of it to be shown */
    reconstruct(encoder: GPUCommandEncoder, frame: Scene): void {
        const { output, groups } = this, k = this.current = this.current ? 0 : 1;
        if (this.network) this.network.draw(encoder, output.history[k], k, this.timings);
        else this.draw(encoder, "antialias", output.history[k], groups.antialias[k]);
        this.spread(encoder, frame, k);
        if (frame.lens.aperture > 0) {
            this.send(this.focusUniform, Math.max(0.3, frame.lens.focus), frame.lens.aperture, 0);
            this.draw(encoder, "focus", output.blurred, groups.focus[k]);
        }
    }

    prepareShow(frame: Scene, shown: Shown): void {
        this.composite.send(frame, this.output.width / this.output.height, shown);
    }

    show(encoder: GPUCommandEncoder, target: GPUTextureView): void {
        const pass = encoder.beginRenderPass({ ...this.timings.of("composite"), colorAttachments: [{ view: target, loadOp: "clear", storeOp: "store" }] });
        pass.setPipeline(this.steps.composite.pipeline);
        pass.setBindGroup(0, this.sceneGroup.main, [0]);
        pass.setBindGroup(1, this.groups.composite[this.current]);
        pass.draw(3);
        pass.end();
    }

    /* Without a group nothing is drawn: black */
    private draw(encoder: GPUCommandEncoder, name: StepName, target: GPUTexture, group: GPUBindGroup | null): void {
        const pass = encoder.beginRenderPass({ ...this.timings.of(name), colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "store" }] });
        if (group) {
            pass.setPipeline(this.steps[name].pipeline);
            pass.setBindGroup(0, this.sceneGroup.main, [0]);
            pass.setBindGroup(1, group);
            pass.draw(3);
        }
        pass.end();
    }

    /* The light that spreads in the lens, then the exposure, which is measured on one of its levels */
    private spread(encoder: GPUCommandEncoder, frame: Scene, k: 0 | 1): void {
        this.send(this.exposureUniform, frame.dt, frame.exposure * horizonLift(frame.sky), frame.cut || frame.sky.jump ? 1 : 0, sunExposure(frame.sky));
        const pass = encoder.beginComputePass(this.timings.of("bloom"));
        for (const level of this.bloom[k]) {
            pass.setPipeline(this.bloomSteps[level.name]);
            pass.setBindGroup(0, level.group);
            pass.dispatchWorkgroups(level.across, level.along);
        }
        pass.setPipeline(this.exposurePipeline);
        pass.setBindGroup(0, this.meter);
        pass.dispatchWorkgroups(1);
        pass.end();
    }

    private send(buffer: GPUBuffer, x: number, y: number, z: number, w = 0): void {
        const n = this.numbers;
        n[0] = x; n[1] = y; n[2] = z; n[3] = w;
        this.gpu.device.queue.writeBuffer(buffer, 0, n);
    }
}
