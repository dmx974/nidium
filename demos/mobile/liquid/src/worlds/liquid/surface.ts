/*
 * The picture of the liquid: its particles as balls, their heights smoothed into one surface, the light that goes
 * through it to the floor, then the tray and the liquid seen through the glass.
 */
import { ADD, destroy, run, type Gpu } from "../../gpu/device.ts";
import type { View } from "../world.ts";
import { SHADE } from "./shade.wgsl.ts";
import { BALLS, CAUSTICS, NORMALS, SMOOTH } from "./surface.wgsl.ts";

type Pipelines = Awaited<ReturnType<typeof compile>>;

/** Keeps the highest point, the most foam, and adds the thicknesses */
const HIGHEST: GPUBlendState = {
    color: { operation: "max", srcFactor: "one", dstFactor: "one" },
    alpha: { operation: "add", srcFactor: "one", dstFactor: "one" }
};

async function compile(gpu: Gpu) {
    const smooth = gpu.module("liquid smooth", SMOOTH);
    const [balls, across, down, again, normals, shade] = await Promise.all([
        gpu.render(gpu.module("liquid balls", BALLS), "ball_color", { format: "rgba16float", blend: HIGHEST }, { vertex: "ball", topology: "triangle-strip" }),
        gpu.compute(smooth, "smooth_heights", { DX: 1, DY: 0, FIRST: 1 }),
        gpu.compute(smooth, "smooth_heights", { DX: 0, DY: 1, FIRST: 0 }),
        gpu.compute(smooth, "smooth_heights", { DX: 1, DY: 0, FIRST: 0 }),
        gpu.compute(gpu.module("liquid normals", NORMALS), "normals_of"),
        gpu.render(gpu.module("liquid shade", SHADE), "shade", { format: "rgba16float" })
    ]);
    return { balls, across, down, again, normals, shade, caustics: gpu.module("liquid caustics", CAUSTICS) };
}

export class Surface {
    private balls?: GPUTexture;
    private heights: GPUTexture[] = [];
    private normals?: GPUTexture;
    private extra?: GPUTexture;
    private caustics?: GPUTexture;
    private view?: View;
    private sheet?: GPURenderPipeline;
    private rays = 0;
    private size: readonly [number, number] = [0, 0];
    private targets!: Record<"balls" | "caustics" | "scene", GPURenderPassDescriptor>;
    private groups!: { smooth: GPUBindGroup[]; normals: GPUBindGroup; caustics: GPUBindGroup; shade: GPUBindGroup };
    private ballGroup!: GPUBindGroup;

    static async create(gpu: Gpu, params: GPUBuffer, rays: readonly [number, number]): Promise<Surface> {
        const surface = new Surface(gpu, params, await compile(gpu));
        await surface.setRays(rays);
        return surface;
    }

    private constructor(private readonly gpu: Gpu, private readonly params: GPUBuffer, private readonly pipes: Pipelines) {}

    /** How fine the sheet of light is, across and up. The one before is used until the new one is compiled */
    async setRays(rays: readonly [number, number]): Promise<void> {
        const [NX, NY] = rays;
        this.sheet = await this.gpu.render(this.pipes.caustics, "sheet_color", { format: "r16float", blend: ADD }, { vertex: "sheet", constants: { NX, NY } });
        this.rays = NX * NY;
        this.bind();
    }

    /** The particles are in another buffer */
    setParticles(drawn: GPUBuffer): void {
        this.ballGroup = this.gpu.bind(this.pipes.balls, { 0: this.params, 1: drawn });
    }

    /** |detail|: pixels of the surface per point of the window */
    resize(view: View, detail: number): void {
        const { gpu } = this;
        const width = Math.round(view.width * detail), height = Math.round(view.height * detail);
        if (!this.balls || this.balls.width != width || this.balls.height != height) {
            destroy(this.balls, ...this.heights, this.normals, this.extra);
            this.balls = gpu.texture("balls", width, height, "rgba16float", "target");
            this.heights = [0, 1].map(() => gpu.texture("heights", width, height, "rgba32float", "storage"));
            this.normals = gpu.texture("normals", width, height, "rgba16float", "storage");
            this.extra = gpu.texture("extra", width, height, "rgba16float", "storage");
            this.size = [Math.ceil(width / 8), Math.ceil(height / 8)];
        }
        const upright = view.width < view.height;
        if (!this.caustics || (this.caustics.width == 256) != upright) {
            destroy(this.caustics);
            this.caustics = gpu.texture("caustics", upright ? 256 : 512, upright ? 512 : 256, "r16float", "target");
        }
        this.view = view;
        this.targets = { balls: gpu.target(this.balls), caustics: gpu.target(this.caustics), scene: gpu.target(view.scene) };
        this.bind();
    }

    draw(encoder: GPUCommandEncoder, particles: number): void {
        const { pipes, groups, targets, size } = this;
        const balls = encoder.beginRenderPass(targets.balls);
        balls.setPipeline(pipes.balls);
        balls.setBindGroup(0, this.ballGroup);
        balls.draw(4, particles);
        balls.end();

        const pass = encoder.beginComputePass();
        run(pass, pipes.across, groups.smooth[0], size[0], size[1]);
        run(pass, pipes.down, groups.smooth[1], size[0], size[1]);
        run(pass, pipes.again, groups.smooth[2], size[0], size[1]);
        run(pass, pipes.down, groups.smooth[1], size[0], size[1]);
        run(pass, pipes.normals, groups.normals, size[0], size[1]);
        pass.end();

        const light = encoder.beginRenderPass(targets.caustics);
        light.setPipeline(this.sheet!);
        light.setBindGroup(0, groups.caustics);
        light.draw(this.rays * 6);
        light.end();

        this.gpu.fill(encoder, targets.scene, pipes.shade, groups.shade);
    }

    private bind(): void {
        if (!this.view || !this.sheet) {
            return;
        }
        const { gpu, params, pipes } = this, [a, b] = this.heights;
        const normals = this.normals!, extra = this.extra!, caustics = this.caustics!;
        this.groups = {
            smooth: [
                gpu.bind(pipes.across, { 0: params, 1: this.balls!, 2: a }),
                gpu.bind(pipes.down, { 0: params, 1: a, 2: b }),
                gpu.bind(pipes.again, { 0: params, 1: b, 2: a })
            ],
            normals: gpu.bind(pipes.normals, { 0: params, 1: b, 2: normals, 3: extra }),
            caustics: gpu.bind(this.sheet, { 0: params, 1: normals }),
            shade: gpu.bind(pipes.shade, { 0: params, 1: gpu.frame, 2: normals, 3: extra, 4: caustics, 5: gpu.linear })
        };
    }
}
