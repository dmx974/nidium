/*
 * The reconstruction by a network that learned it: from a frame drawn with a quarter of the pixels, the picture before
 * and what the network keeps for itself, the picture. It's trained by tools/neural (see the README there), and what is
 * here does exactly what network.py does.
 */
import type { Gpu } from "../gpu.ts";
import { HDR } from "../gpu.ts";
import type { SceneGroup } from "../scene-group.ts";
import type { OutputTargets, SceneTargets } from "../targets.ts";
import type { Timings } from "../timings.ts";
import { wgslAddUp } from "./add-up.ts";
import { CHANNELS, TELLS_VECTORS, isUniform, layersOf, numbersOf, wgslAround, wgslEnter, wgslUp } from "./layers.ts";
import type { Layer, Size } from "./layers.ts";
import { readWeights } from "./weights.ts";

/* A layer to run: what it reads, what it writes, what it adds to; the level of what it makes */
type Name = "a" | "a2" | "b" | "b2" | "c" | "c2" | "c3" | "told";
interface Made { readonly pipeline: GPUComputePipeline; readonly weights: GPUBuffer }
interface Step extends Made { readonly reads: Name; readonly writes: Name; readonly level: number; readonly adds?: Name }

export class Neural {
    private readonly dimensions: GPUBuffer;
    private buffers: GPUBuffer[] = [];
    /* What was drawn as the network counts it, with its depth */
    private toned: GPUTexture | null = null;
    private enter: GPUBindGroup[] = [];
    private groups: GPUBindGroup[][] = [];
    private addUp: GPUBindGroup[] = [];
    private width = 0;
    private height = 0;

    /* Null without the file of its weights */
    static async create(gpu: Gpu, scene: SceneGroup, size: Size): Promise<Neural | null> {
        const { device } = gpu, half = device.features.has("shader-f16"), numbers = readWeights(size, half);
        if (!numbers) return null;
        const layers = layersOf(size), of = (name: string): Layer => layers.find((l) => l.name == name)!;
        /* The numbers of these layers, that follow each other in the file */
        const weights = (...names: readonly string[]): GPUBuffer => {
            const from = layers.slice(0, layers.findIndex((l) => l.name == names[0])).reduce((sum, l) => sum + numbersOf(l), 0);
            const part = numbers.slice(from, from + names.reduce((sum, name) => sum + numbersOf(of(name)), 0));
            return gpu.buffer(`network, ${names[0]}`, part.byteLength, isUniform(part.length, half) ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE, part);
        };
        const around = async (name: string, level: number, stride: 1 | 2, then?: string): Promise<Made> => ({
            pipeline: await gpu.compute(`network, ${name}`, wgslAround(of(name), level, stride, half, then ? of(then) : undefined)),
            weights: then ? weights(name, then) : weights(name)
        });
        const up = async (name: string, level: number): Promise<Made> => ({
            pipeline: await gpu.compute(`network, ${name}`, wgslUp(of(name), level, half)), weights: weights(name)
        });
        const enterLayout = gpu.layout("network, enter", GPUShaderStage.COMPUTE, [isUniform(numbersOf(of("enter")), half) ? "uniform" : "read", "read", "write", "write", "read", "texture", "texture", "depth", "texture", "sampler", "store"]);
        const addLayout = gpu.layout("network, picture", GPUShaderStage.FRAGMENT, ["read", "read", "read", "texture", "texture", "sampler"]);
        const module = gpu.module(wgslAddUp(half), "network, picture"), bindGroupLayouts = [scene.depthLayout, addLayout];
        const [enter, picture, ...made] = await Promise.all([
            device.createComputePipelineAsync({
                label: "network, enter", layout: device.createPipelineLayout({ bindGroupLayouts: [scene.depthLayout, enterLayout] }),
                compute: { module: gpu.module(wgslEnter(of("enter"), half), "network, enter"), entryPoint: "main" }
            }),
            device.createRenderPipelineAsync({
                label: "network, picture", layout: device.createPipelineLayout({ bindGroupLayouts }),
                vertex: { module, entryPoint: "quad" }, fragment: { module, entryPoint: "fs", targets: [{ format: HDR }] }
            }),
            around("a0", 0, 1), around("down1", 0, 2), around("a1", 1, 1), around("down2", 1, 2), around("a2", 2, 1), around("b2", 2, 1),
            up("up1", 1), around("b1", 1, 1), up("up0", 0), around("b0", 0, 1, "leave")
        ] as const);
        const flow: [Name, Name, number, Name?][] = [
            ["a", "a2", 0], ["a2", "b", 1], ["b", "b2", 1], ["b2", "c", 2], ["c", "c2", 2], ["c2", "c3", 2], ["c3", "b", 1, "b2"], ["b", "b2", 1], ["b2", "a", 0, "a2"], ["a", "told", 0]
        ];
        const steps = flow.map(([reads, writes, level, adds], k): Step => ({ ...made[k], reads, writes, level, adds }));
        return new Neural(gpu, scene, size, weights("enter"), half ? 8 : 16, enter, enterLayout, picture, addLayout, steps);
    }

    private constructor(
        private readonly gpu: Gpu, private readonly scene: SceneGroup, private readonly size: Size, private readonly entering: GPUBuffer, private readonly bytes: number,
        private readonly enterPipeline: GPUComputePipeline, private readonly enterLayout: GPUBindGroupLayout,
        private readonly picture: GPURenderPipeline, private readonly addLayout: GPUBindGroupLayout, private readonly steps: readonly Step[]
    ) {
        this.dimensions = gpu.uniform("network", 4);
    }

    /* The buffers have the size of what is drawn, the groups name the textures */
    resize(targets: SceneTargets, output: OutputTargets, exposure: GPUBuffer): void {
        const { gpu, bytes } = this, { width, height } = targets, [a, b, c] = CHANNELS[this.size], w = width >> 1, h = height >> 1;
        for (const buffer of this.buffers) buffer.destroy();
        this.toned?.destroy();
        const toned = this.toned = gpu.texture("toned", width, height, HDR, { usage: GPUTextureUsage.STORAGE_BINDING });
        this.width = width; this.height = height;
        gpu.device.queue.writeBuffer(this.dimensions, 0, new Int32Array([w, h, 0, 0]));
        const make = (level: number, channels: number): GPUBuffer => gpu.buffer("network", (w >> level) * (h >> level) * channels / 4 * bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
        const told = [make(0, TELLS_VECTORS * 4), make(0, TELLS_VECTORS * 4)], moves = gpu.buffer("movements", width * height * 8, GPUBufferUsage.STORAGE);
        const kept: Record<Exclude<Name, "told">, GPUBuffer> = { a: make(0, a), a2: make(0, a), b: make(1, b), b2: make(1, b), c: make(2, c), c2: make(2, c), c3: make(2, c) };
        this.buffers = [...told, moves, ...Object.values(kept)];
        const of = (name: Name, k: number): GPUBuffer => (name == "told" ? told[k] : kept[name]), view = (t: GPUTexture): GPUTextureView => t.createView(), { linear } = gpu;
        /* k: which of the two pictures is being made; the other one is the one before */
        this.enter = [0, 1].map((k) => gpu.group("network, enter", this.enterLayout, [
            { buffer: this.entering }, { buffer: told[1 - k] }, { buffer: kept.a }, { buffer: moves }, { buffer: exposure },
            view(targets.combined), view(targets.velocity), view(targets.depth), view(output.history[1 - k]), linear, view(toned)
        ]));
        this.groups = [0, 1].map((k) => this.steps.map(({ pipeline, weights, reads, writes, adds }) => gpu.group("network", pipeline.getBindGroupLayout(0), [
            { buffer: weights }, { buffer: of(reads, k) }, { buffer: of(writes, k) }, { buffer: this.dimensions }, ...(adds ? [{ buffer: of(adds, k) }] : [])
        ])));
        this.addUp = [0, 1].map((k) => gpu.group("network, picture", this.addLayout, [
            { buffer: told[k] }, { buffer: moves }, { buffer: exposure }, view(toned), view(output.history[1 - k]), linear
        ]));
    }

    draw(encoder: GPUCommandEncoder, target: GPUTexture, k: 0 | 1, timings: Timings): void {
        const { width, height } = this, pass = encoder.beginComputePass(timings.of("network"));
        pass.setPipeline(this.enterPipeline);
        pass.setBindGroup(0, this.scene.depth, [0]);
        pass.setBindGroup(1, this.enter[k]);
        pass.dispatchWorkgroups(Math.ceil(width / 16), Math.ceil(height / 16));
        this.steps.forEach(({ pipeline, level }, i) => {
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, this.groups[k][i]);
            pass.dispatchWorkgroups(Math.ceil((width >> 1 + level) / 8), Math.ceil((height >> 1 + level) / 8));
        });
        pass.end();
        const last = encoder.beginRenderPass({ ...timings.of("network, picture"), colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "store" }] });
        last.setPipeline(this.picture);
        last.setBindGroup(0, this.scene.depth, [0]);
        last.setBindGroup(1, this.addUp[k]);
        last.draw(3);
        last.end();
    }
}
