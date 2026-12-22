/* Ink: a fluid in two dimensions (water.wgsl.ts) that carries colors, finer than itself (shade.wgsl.ts shows them). */
import { Counter } from "../../gpu/counter.ts";
import { destroy, run, type Gpu } from "../../gpu/device.ts";
import { approach, pace, put } from "../../gpu/numbers.ts";
import type { Look } from "../../gpu/post.ts";
import { Transfer } from "../../gpu/transfer.ts";
import { initialValues, type FrameContext, type Level, type Turn, type View, type World, type WorldKind } from "../world.ts";
import { INK_INFO, pack, PRESETS } from "./presets.ts";
import { SHADE } from "./shade.wgsl.ts";
import { PARAMS } from "./shared.wgsl.ts";
import { CARRY, INK, RELAX, RELEASE, SQUEEZE } from "./water.wgsl.ts";

const LONGEST = 1 / 60;             // seconds of a step

/** Cells of the water on the short side, pixels of the ink there, and how many times the pressure is worked out */
const DETAILS = [
    { water: 144, ink: 480, rounds: 14 },
    { water: 176, ink: 640, rounds: 18 },
    { water: 224, ink: 840, rounds: 22 },
    { water: 256, ink: 1080, rounds: 26 }
] as const;

type Pipelines = Awaited<ReturnType<typeof compile>>;

async function compile(gpu: Gpu) {
    const [carry, squeeze, relax, release, color, shade, transfer] = await Promise.all([
        gpu.compute(gpu.module("ink carry", CARRY), "carry"),
        gpu.compute(gpu.module("ink squeeze", SQUEEZE), "squeeze"),
        gpu.compute(gpu.module("ink relax", RELAX), "relax"),
        gpu.compute(gpu.module("ink release", RELEASE), "release"),
        gpu.compute(gpu.module("ink color", INK), "color"),
        gpu.render(gpu.module("ink shade", SHADE), "shade", { format: "rgba16float" }),
        Transfer.create(gpu)
    ]);
    return { carry, squeeze, relax, release, color, shade, transfer };
}

interface Groups {
    /** By which of the two inks is the last one */
    readonly carry: GPUBindGroup[];
    readonly color: GPUBindGroup[];
    readonly shade: GPUBindGroup[];
    readonly relax: GPUBindGroup[];
    readonly squeeze: GPUBindGroup;
    readonly release: GPUBindGroup;
}

export class InkWorld implements World {
    readonly counter: Counter;
    speed = 0;
    lost = 0;

    private preset = PRESETS[0];
    private goal = pack(PRESETS[0]);
    private readonly matter = pack(PRESETS[0]);
    private readonly values = initialValues(INK_INFO);
    private readonly numbers = new Float32Array(PARAMS.count);
    private readonly params: GPUBuffer;
    /** Two of each: one is read while the other one is written */
    private water: GPUTexture[] = [];
    private pressure: GPUTexture[] = [];
    private inks: GPUTexture[] = [];
    private groups!: Groups;
    private scene!: GPURenderPassDescriptor;
    private now = 0;                // which ink is the last one
    private counted = 0;
    private fresh: 0 | 1 | 2 = 2;    // 1: a clean sheet, 2: with something drawn

    static async create(gpu: Gpu, level: Level): Promise<InkWorld> {
        return new InkWorld(gpu, level, await compile(gpu));
    }

    private constructor(private readonly gpu: Gpu, private level: Level, private readonly pipes: Pipelines) {
        this.params = gpu.uniform("ink", PARAMS.count);
        this.counter = new Counter(gpu, (words) => this.count(words));
    }

    get look(): Look { return this.preset.look; }
    get detail(): string { return `${this.inks[0].width} x ${this.inks[0].height} pixels of ink`; }

    /* ---- What changes ---- */

    resize(view: View, turn: Turn): void {
        const { gpu, pipes } = this, detail = DETAILS[this.level], small = Math.min(view.width, view.height);
        const size = (side: number): [number, number] => [Math.round(view.width / small * side), Math.round(view.height / small * side)];
        const [width, height] = size(detail.water), [inkWidth, inkHeight] = size(detail.ink);
        const { water, inks, pressure } = this;
        if (!inks[0] || inks[0].width != inkWidth || inks[0].height != inkHeight) {
            this.water = [0, 1].map(() => gpu.texture("water", width, height, "rgba16float", "both"));
            this.pressure = [0, 1].map(() => gpu.texture("pressure", width, height, "rgba32float", "storage"));
            this.inks = [0, 1].map(() => gpu.texture("ink", inkWidth, inkHeight, "rgba16float", "both"));
            if (inks[0]) {
                const encoder = gpu.device.createCommandEncoder();
                pipes.transfer.move(encoder, water[0], this.water[0], turn, true);
                pipes.transfer.move(encoder, inks[this.now], this.inks[0], turn);
                gpu.queue.submit([encoder.finish()]);
            }
            this.now = 0;
            destroy(...water, ...pressure, ...inks);
        }
        this.scene = gpu.target(view.scene);
        this.bind();
    }

    setLevel(level: Level): void {
        this.level = level;         // resize() comes after
    }

    setPreset(index: number, now: boolean): void {
        /* Ink takes light on paper and gives some elsewhere: what is there can't be both */
        if ((this.preset.seen[0] > 0) != (PRESETS[index].seen[0] > 0)) {
            this.fresh = 2;
        }
        this.preset = PRESETS[index];
        this.goal = pack(this.preset);
        if (this.fresh || now) {
            this.matter.set(this.goal);
        }
    }

    set(key: string, value: number): void {
        this.values[key] = value;
    }

    reset(): void {
        this.fresh = 1;
    }

    private bind(): void {
        const { gpu, pipes, params, water, pressure, inks } = this, { frame, linear } = gpu;
        this.groups = {
            carry: inks.map((ink) => gpu.bind(pipes.carry, { 0: params, 1: frame, 2: linear, 3: water[0], 4: water[1], 5: ink })),
            squeeze: gpu.bind(pipes.squeeze, { 0: params, 1: water[1], 2: pressure[0], 3: pressure[1] }),
            relax: [1, 0].map((from) => gpu.bind(pipes.relax, { 0: params, 1: pressure[from], 2: pressure[1 - from] })),
            release: gpu.bind(pipes.release, { 0: params, 1: water[1], 2: pressure[0], 3: water[0], 4: this.counter.buffer }),
            color: inks.map((ink, i) => gpu.bind(pipes.color, { 0: params, 1: frame, 2: linear, 3: water[0], 4: ink, 5: inks[1 - i] })),
            shade: inks.map((ink) => gpu.bind(pipes.shade, { 0: params, 1: frame, 2: linear, 3: ink }))
        };
    }

    /* ---- A frame ---- */

    frame(encoder: GPUCommandEncoder, frame: FrameContext): void {
        const steps = Math.min(2, Math.ceil(frame.dt / LONGEST - 0.1));
        this.write(frame, Math.min(LONGEST, frame.dt / steps));
        for (let i = 0; i < steps; i++) {
            const pass = encoder.beginComputePass();
            this.step(pass);
            pass.end();
        }
        this.counted += steps;
        this.fresh = 0;
        this.gpu.fill(encoder, this.scene, this.pipes.shade, this.groups.shade[this.now]);
    }

    private step(pass: GPUComputePassEncoder): void {
        const { pipes, groups } = this, [water] = this.water, [ink] = this.inks;
        const across = Math.ceil(water.width / 8), down = Math.ceil(water.height / 8);
        run(pass, pipes.carry, groups.carry[this.now], across, down);
        run(pass, pipes.squeeze, groups.squeeze, across, down);
        /* From the second pressure to the first one and back: an odd number ends in the first one */
        for (let i = 0; i <= DETAILS[this.level].rounds; i++) {
            run(pass, pipes.relax, groups.relax[i % 2], across, down);
        }
        run(pass, pipes.release, groups.release, across, down);
        run(pass, pipes.color, groups.color[this.now], Math.ceil(ink.width / 8), Math.ceil(ink.height / 8));
        this.now = 1 - this.now;
    }

    private write(frame: FrameContext, step: number): void {
        const { numbers, values, water: [water], inks: [ink] } = this;
        approach(this.matter, this.goal, pace(frame.dt, 3));
        numbers.set(this.matter);
        put(numbers, PARAMS.size, water.width, water.height, ink.width, ink.height);
        numbers[PARAMS.flow] = step;
        numbers[PARAMS.flow + 2] *= 0.2 + 1.8 * values.swirl;
        numbers[PARAMS.touch] = 0.018 + 0.075 * values.brush;
        numbers[PARAMS.touch + 3] = this.fresh;
        numbers[PARAMS.dye + 1] = (values.sideways - 0.5) * 1.6;
        numbers[PARAMS.dye + 2] = (0.5 - values.upward) * 1.6;
        put(numbers, PARAMS.light,
            -0.45 + frame.leanX * 0.7 + 0.25 * Math.sin(frame.time * 0.23),
            -0.55 - frame.leanY * 0.7 + 0.2 * Math.sin(frame.time * 0.31 + 1), 0.4 + 1.2 * values.light, 0);
        this.gpu.queue.writeBuffer(this.params, 0, numbers);
    }

    private count(words: Uint32Array): void {
        const [water] = this.water;
        const mean = words[0] / 256 / (water.width * water.height / 64) / Math.max(1, this.counted);
        this.counted = 0;
        this.speed += (Math.min(1, mean * 2.2) - this.speed) * 0.35;
        this.lost += words[1];
    }
}

export const Ink: WorldKind = { info: INK_INFO, create: InkWorld.create };
