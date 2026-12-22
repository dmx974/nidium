/*
 * Growth: a million agents (growth.wgsl.ts) whose trails are a relief (shade.wgsl.ts). They walk 60 times a second
 * whatever the display.
 */
import { Counter } from "../../gpu/counter.ts";
import { destroy, run, type Gpu } from "../../gpu/device.ts";
import { approach, pace, put } from "../../gpu/numbers.ts";
import type { Look } from "../../gpu/post.ts";
import { Transfer } from "../../gpu/transfer.ts";
import { initialValues, type FrameContext, type Level, type Turn, type View, type World, type WorldKind } from "../world.ts";
import { AGENTS, PARAMS, TRAIL } from "./growth.wgsl.ts";
import { GROWTH, pack, PRESETS } from "./presets.ts";
import { SHADE } from "./shade.wgsl.ts";

const RATE = 60;                    // steps per second
const FIELD = 400;                  // cells across the field the distances of the presets were chosen for

/** Agents, and cells of the field per point */
const DETAILS = [
    { agents: 262144, cells: 0.8 },
    { agents: 524288, cells: 1 },
    { agents: 1048576, cells: 1.25 },
    { agents: 1048576, cells: 1.5 }
] as const;

type Pipelines = Awaited<ReturnType<typeof compile>>;

async function compile(gpu: Gpu) {
    const [walk, spread, shade, transfer] = await Promise.all([
        gpu.compute(gpu.module("growth agents", AGENTS), "walk"),
        gpu.compute(gpu.module("growth trail", TRAIL), "spread"),
        gpu.render(gpu.module("growth shade", SHADE), "shade", { format: "rgba16float" }),
        Transfer.create(gpu)
    ]);
    return { walk, spread, shade, transfer };
}

/** What reads one of the two trails, and writes the other */
interface Side { readonly walk: GPUBindGroup; readonly spread: GPUBindGroup; readonly shade: GPUBindGroup }

export class GrowthWorld implements World {
    readonly counter: Counter;
    speed = 0;
    lost = 0;

    private preset = PRESETS[0];
    private goal = pack(PRESETS[0]);
    private readonly matter = pack(PRESETS[0]);
    private readonly values = initialValues(GROWTH);
    private readonly numbers = new Float32Array(PARAMS.count);
    private readonly params: GPUBuffer;
    private readonly agents: GPUBuffer;
    private left?: GPUBuffer;
    private trails: GPUTexture[] = [];
    private sides: Side[] = [];
    private scene!: GPURenderPassDescriptor;
    private now = 0;                // which trail is the last one
    private owed = 0;
    private counted = 0;
    private fresh = true;
    private turned: Turn = 0;       // the agents turn with the phone, at their next step

    static async create(gpu: Gpu, level: Level): Promise<GrowthWorld> {
        return new GrowthWorld(gpu, level, await compile(gpu));
    }

    private constructor(private readonly gpu: Gpu, private level: Level, private readonly pipes: Pipelines) {
        this.params = gpu.uniform("growth", PARAMS.count);
        this.agents = gpu.storage("agents", DETAILS[3].agents * 16);
        this.counter = new Counter(gpu, (words) => this.count(words));
    }

    get look(): Look { return this.preset.look; }
    get detail(): string { return DETAILS[this.level].agents.toLocaleString("en-US") + " agents"; }

    /* ---- What changes ---- */

    resize(view: View, turn: Turn): void {
        const { gpu, pipes } = this, { cells } = DETAILS[this.level];
        const width = Math.round(view.width * cells), height = Math.round(view.height * cells);
        const before = this.trails[this.now];
        if (!before || before.width != width || before.height != height) {
            const old = this.trails;
            this.trails = [0, 1].map(() => gpu.texture("trail", width, height, "rgba16float", "both"));
            destroy(this.left);
            this.left = gpu.storage("left", width * height * 4);
            const encoder = gpu.device.createCommandEncoder();
            if (before) {
                pipes.transfer.move(encoder, before, this.trails[0], turn);
            }
            gpu.queue.submit([encoder.finish()]);
            this.now = 0;
            this.turned = turn || this.turned;
            destroy(...old);
        }
        this.scene = gpu.target(view.scene);
        this.bind();
    }

    setLevel(level: Level): void {
        this.level = level;         // resize() comes after
    }

    setPreset(index: number, now: boolean): void {
        this.preset = PRESETS[index];
        this.goal = pack(this.preset);
        if (now) {
            this.matter.set(this.goal);
        }
    }

    set(key: string, value: number): void {
        this.values[key] = value;
    }

    reset(): void {
        this.fresh = true;
    }

    private bind(): void {
        const { gpu, pipes, params, agents, trails } = this, left = this.left!;
        this.sides = trails.map((trail, i) => ({
            walk: gpu.bind(pipes.walk, { 0: params, 1: gpu.frame, 2: agents, 3: trail, 4: left, 5: this.counter.buffer }),
            spread: gpu.bind(pipes.spread, { 0: params, 1: trail, 2: left, 3: trails[1 - i], 4: this.counter.buffer }),
            shade: gpu.bind(pipes.shade, { 0: params, 1: gpu.frame, 2: trail, 3: gpu.linear })
        }));
    }

    /* ---- A frame ---- */

    frame(encoder: GPUCommandEncoder, frame: FrameContext): void {
        this.owed = Math.min(this.owed + frame.dt * RATE, 2);
        const steps = this.fresh ? 1 : Math.floor(this.owed + 0.02);
        this.owed = Math.max(0, this.owed - steps);
        this.write(frame);
        const { width, height } = this.trails[0];
        for (let i = 0; i < steps; i++) {
            const pass = encoder.beginComputePass(), side = this.sides[this.now];
            run(pass, this.pipes.walk, side.walk, Math.ceil(DETAILS[this.level].agents / 64));
            run(pass, this.pipes.spread, side.spread, Math.ceil(width / 8), Math.ceil(height / 8));
            pass.end();
            this.now = 1 - this.now;
        }
        if (steps) {
            this.fresh = false;
            this.turned = 0;
        }
        this.counted += steps;
        this.gpu.fill(encoder, this.scene, this.pipes.shade, this.sides[this.now].shade);
    }

    private write(frame: FrameContext): void {
        const { numbers, values } = this, { agents } = DETAILS[this.level], { width, height } = this.trails[0];
        const finer = Math.min(width, height) / FIELD;
        approach(this.matter, this.goal, pace(frame.dt, 4));
        numbers.set(this.matter);
        numbers[PARAMS.relief + 2] = this.preset.pattern;

        /* As much on each cell whatever their number */
        put(numbers, PARAMS.size, width, height, agents, 0.42 * width * height / agents);
        numbers[PARAMS.sense] *= finer * (0.45 + 1.4 * values.reach);
        numbers[PARAMS.sense + 3] *= finer;
        numbers[PARAMS.relief] *= finer;
        put(numbers, PARAMS.touch, 0.004 + 0.05 * values.seeds * values.seeds, 13 * finer, Math.random(), this.fresh ? 1 : 0);
        numbers[PARAMS.tip + 3] *= 1 + 0.8 * frame.level;
        put(numbers, PARAMS.light,
            (values.sunX - 0.5) * 3 + frame.leanX * 0.6 + frame.attract * 0.3 * Math.sin(frame.time * 0.3),
            (0.5 - values.sunY) * 3 - frame.leanY * 0.6, 0, 0.5 + values.light);
        numbers[PARAMS.relief + 3] = this.turned;
        this.gpu.queue.writeBuffer(this.params, 0, numbers);
    }

    private count(words: Uint32Array): void {
        const { width, height } = this.trails[0];
        const mean = words[0] / 64 / (width * height / 64) / Math.max(1, this.counted);
        this.counted = 0;
        this.speed += (Math.min(1, mean * 2.5) - this.speed) * 0.1;
        this.lost += words[1];
    }
}

export const Growth: WorldKind = { info: GROWTH, create: GrowthWorld.create };
