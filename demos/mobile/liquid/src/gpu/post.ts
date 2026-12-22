/*
 * From the light of a world (a picture with more than white in it) to the window: glow, film curve, grain. It also
 * keeps the still picture of the world that leaves, for the time a wave takes it away.
 */
import { ADD, destroy, type Gpu } from "./device.ts";
import { GLOW, GRADE } from "./post.wgsl.ts";

/** The light of a preset. Numbers only: two looks are mixed one by one */
export interface Look {
    exposure: number;
    glow: number;
    saturation: number;
    /** 0: a film, 1: the colors as they are (paper) */
    plain: number;
    vignette: number;
    grain: number;
}

type GlowPass = readonly [GPURenderPassDescriptor, GPURenderPipeline, GPUBindGroup];
type Pipelines = Awaited<ReturnType<typeof compile>>;

const HDR: GPUTextureFormat = "rgba16float";
const GLOW_LEVELS = 5;

async function compile(gpu: Gpu) {
    const glow = gpu.module("glow", GLOW), grade = gpu.module("grade", GRADE);
    const [first, down, up, last, still] = await Promise.all([
        gpu.render(glow, "glow_first", { format: HDR }),
        gpu.render(glow, "glow_down", { format: HDR }),
        gpu.render(glow, "glow_up", { format: HDR, blend: ADD }),
        gpu.render(grade, "grade", { format: gpu.format }),
        gpu.render(grade, "grade_still", { format: "rgba8unorm" })
    ]);
    return { first, down, up, last, still };
}

export class Post {
    /** Where the wave between two worlds is: its place (0 to 1), its side (1: from the right), whether there is one */
    readonly wave = { on: false, at: 0, side: 1 };
    /** 1: nothing is seen. The first picture comes out of the dark */
    black = 1;

    private readonly uniforms: GPUBuffer;
    private readonly numbers = new Float32Array(12);
    private scene?: GPUTexture;
    private glow?: GPUTexture;
    private still?: GPUTexture;
    private passes: GlowPass[] = [];
    private lastGroup!: GPUBindGroup;
    private stillGroup!: GPUBindGroup;
    private stillTarget!: GPURenderPassDescriptor;

    static async create(gpu: Gpu, context: GPUCanvasContext): Promise<Post> {
        return new Post(gpu, context, await compile(gpu));
    }

    private constructor(private readonly gpu: Gpu, private readonly context: GPUCanvasContext, private readonly pipes: Pipelines) {
        this.uniforms = gpu.uniform("look", 12);
        context.configure({ device: gpu.device, format: gpu.format, alphaMode: "opaque" });
    }

    /** The picture the worlds draw in: |scale| pixels per point */
    resize(width: number, height: number, scale: number): GPUTexture {
        const gpu = this.gpu, w = Math.round(width * scale), h = Math.round(height * scale);
        if (this.scene && this.scene.width == w && this.scene.height == h) {
            return this.scene;
        }
        destroy(this.scene, this.glow, this.still);
        const scene = this.scene = gpu.texture("scene", w, h, HDR, "both");
        this.still = gpu.texture("still", w, h, "rgba8unorm", "target");
        this.stillTarget = gpu.target(this.still);
        const glow = this.prepareGlow(scene, Math.max(32, Math.round(width / 2)), Math.max(32, Math.round(height / 2)));

        const { last, still } = this.pipes;
        this.lastGroup = gpu.bind(last, { 0: gpu.frame, 1: this.uniforms, 2: gpu.linear, 3: scene, 4: glow, 5: this.still });
        this.stillGroup = gpu.bind(still, { 0: gpu.frame, 1: this.uniforms, 2: gpu.linear, 3: scene, 4: glow });
        return scene;
    }

    /** Smaller and smaller pictures, then back up: each adds a wider glow */
    private prepareGlow(scene: GPUTexture, width: number, height: number): GPUTextureView {
        const { gpu } = this, { first, down, up } = this.pipes;
        const glow = this.glow = gpu.texture("glow", width, height, HDR, "target", GLOW_LEVELS);
        const views = Array.from({ length: GLOW_LEVELS }, (_, level) => glow.createView({ baseMipLevel: level, mipLevelCount: 1 }));

        /* The first pass asks the size of what it draws in to the level under it: it can't read its own */
        this.passes = [[gpu.target(views[0]), first, gpu.bind(first, { 0: scene, 1: gpu.linear, 2: views[1] })]];
        for (let i = 1; i < GLOW_LEVELS; i++) {
            this.passes.push([gpu.target(views[i]), down, gpu.bind(down, { 0: views[i - 1], 1: gpu.linear })]);
        }
        for (let i = GLOW_LEVELS - 2; i >= 0; i--) {
            this.passes.push([gpu.target(views[i], "load"), up, gpu.bind(up, { 0: views[i + 1], 1: gpu.linear })]);
        }
        return views[0];
    }

    /** Keeps what is shown now */
    keep(look: Look, sharpness: number): void {
        this.write(look, sharpness);
        const encoder = this.gpu.device.createCommandEncoder();
        this.gpu.fill(encoder, this.stillTarget, this.pipes.still, this.stillGroup);
        this.gpu.queue.submit([encoder.finish()]);
    }

    frame(encoder: GPUCommandEncoder, look: Look, sharpness: number): void {
        this.write(look, sharpness);
        for (const [target, pipeline, group] of this.passes) {
            this.gpu.fill(encoder, target, pipeline, group);
        }
        this.gpu.fill(encoder, this.gpu.target(this.context.getCurrentTexture()), this.pipes.last, this.lastGroup);
    }

    private write(look: Look, sharpness: number): void {
        const { numbers: n, wave } = this;
        n[0] = look.exposure; n[1] = look.glow; n[2] = look.saturation; n[3] = look.plain;
        n[4] = look.vignette; n[5] = look.grain; n[6] = sharpness; n[7] = this.black;
        n[8] = wave.at; n[9] = wave.side; n[10] = wave.on ? 1 : 0;
        this.gpu.queue.writeBuffer(this.uniforms, 0, n);
    }
}
