/* Galaxy: a million stars (stars.wgsl.ts) and their light, added up frame after frame (light.wgsl.ts). */
import { Counter } from "../../gpu/counter.ts";
import { ADD, destroy, run, type Gpu } from "../../gpu/device.ts";
import { approach, pace, put } from "../../gpu/numbers.ts";
import type { Look } from "../../gpu/post.ts";
import { initialValues, type FrameContext, type Level, type View, type World, type WorldKind } from "../world.ts";
import { DISCS, GAS, GATHER, SKY, SPLAT } from "./light.wgsl.ts";
import { EYE, GALAXY, pack, PRESETS } from "./presets.ts";
import { MOVE, PARAMS, PLAN } from "./stars.wgsl.ts";

const STARS = [262144, 524288, 1048576, 2097152] as const;
const DISCS_EACH = 512;             // one star out of so many is drawn as a disc when it isn't sharp
const MOST_PIXELS = 5e6;            // three numbers each, in one buffer
const HDR = { format: "rgba16float" } as const;

type Pipelines = Awaited<ReturnType<typeof compile>>;

async function compile(gpu: Gpu) {
    const gas = gpu.module("galaxy gas", GAS);
    const [plan, move, splat, gather, shrink, across, down, sky, discs] = await Promise.all([
        gpu.compute(gpu.module("galaxy plan", PLAN), "plan"),
        gpu.compute(gpu.module("galaxy move", MOVE), "move_star"),
        gpu.compute(gpu.module("galaxy splat", SPLAT), "splat"),
        gpu.compute(gpu.module("galaxy gather", GATHER), "gather_light"),
        gpu.render(gas, "shrink", HDR),
        gpu.render(gas, "blur", HDR, { constants: { DX: 1 } }),
        gpu.render(gas, "blur", HDR, { constants: { DY: 1 } }),
        gpu.render(gpu.module("galaxy sky", SKY), "sky", HDR),
        gpu.render(gpu.module("galaxy discs", DISCS), "disc_color", { ...HDR, blend: ADD }, { vertex: "disc", topology: "triangle-strip" })
    ]);
    return { plan, move, splat, gather, shrink, across, down, sky, discs };
}

/** What depends on which of the two pictures is the last one */
interface Side { readonly gather: GPUBindGroup; readonly shrink: GPUBindGroup; readonly sky: GPUBindGroup }

export class GalaxyWorld implements World {
    readonly counter: Counter;
    speed = 0;
    lost = 0;

    private preset = PRESETS[0];
    private goal = pack(PRESETS[0]);
    private readonly matter = pack(PRESETS[0]);
    private readonly values = initialValues(GALAXY);
    private readonly numbers = new Float32Array(PARAMS.count);
    private readonly params: GPUBuffer;
    private homes!: GPUBuffer;
    private stars!: GPUBuffer;
    private light?: GPUBuffer;
    private pictures: GPUTexture[] = [];
    private gas: GPUTexture[] = [];
    private sides: Side[] = [];
    private groups!: Record<"plan" | "move" | "splat" | "across" | "down" | "discs", GPUBindGroup>;
    private targets!: Record<"gas" | "blurred" | "scene" | "over", GPURenderPassDescriptor>;
    private size: readonly [number, number] = [0, 0];
    private scale = 1;
    private now = 0;
    private time = 30;
    private planned = false;
    private fresh = true;

    static async create(gpu: Gpu, level: Level): Promise<GalaxyWorld> {
        return new GalaxyWorld(gpu, level, await compile(gpu));
    }

    private constructor(private readonly gpu: Gpu, private level: Level, private readonly pipes: Pipelines) {
        this.params = gpu.uniform("galaxy", PARAMS.count);
        this.counter = new Counter(gpu, (words) => this.count(words));
        this.makeStars();
    }

    get look(): Look { return this.preset.look; }
    get detail(): string { return STARS[this.level].toLocaleString("en-US") + " stars"; }

    /* ---- What changes ---- */

    private makeStars(): void {
        const { gpu } = this, count = STARS[this.level], before = this.stars;
        this.homes = gpu.storage("homes", count * 16);
        this.stars = gpu.storage("stars", count * 32);
        if (before) {
            /* The ones that were there stay, the new ones start from the middle of the picture */
            const encoder = gpu.device.createCommandEncoder();
            encoder.copyBufferToBuffer(before, 0, this.stars, 0, Math.min(before.size, this.stars.size));
            gpu.queue.submit([encoder.finish()]);
        }
        this.planned = false;
    }

    resize(view: View): void {
        const { gpu } = this, less = Math.min(1, Math.sqrt(MOST_PIXELS / (view.scene.width * view.scene.height)));
        const width = Math.floor(view.scene.width * less), height = Math.floor(view.scene.height * less);
        this.scale = view.scale * less;
        if (this.size[0] != width || this.size[1] != height) {
            destroy(this.light, ...this.pictures, ...this.gas);
            this.size = [width, height];
            this.light = gpu.storage("light", width * height * 12);
            this.pictures = [0, 1].map(() => gpu.texture("stars", width, height, "rgba16float", "storage"));
            this.gas = [0, 1].map(() => gpu.texture("gas", Math.ceil(width / 8), Math.ceil(height / 8), "rgba16float", "target"));
        }
        this.targets = {
            gas: gpu.target(this.gas[0]), blurred: gpu.target(this.gas[1]),
            scene: gpu.target(view.scene), over: gpu.target(view.scene, "load")
        };
        this.bind();
    }

    setLevel(level: Level): void {
        const old = [this.homes, this.stars];
        this.level = level;
        this.makeStars();
        destroy(...old);            // resize() comes after, and binds the new ones
    }

    setPreset(index: number, now: boolean): void {
        this.planned &&= PRESETS[index] === this.preset;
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
        const { gpu, pipes, params, homes, stars, pictures, gas } = this, light = this.light!, { frame, linear } = gpu;
        this.groups = {
            plan: gpu.bind(pipes.plan, { 0: params, 1: homes }),
            move: gpu.bind(pipes.move, { 0: params, 1: frame, 2: homes, 3: stars, 4: this.counter.buffer }),
            splat: gpu.bind(pipes.splat, { 0: params, 1: stars, 2: light }),
            across: gpu.bind(pipes.across, { 0: gas[0], 1: linear }),
            down: gpu.bind(pipes.down, { 0: gas[1], 1: linear }),
            discs: gpu.bind(pipes.discs, { 0: params, 1: stars })
        };
        this.sides = pictures.map((picture, i) => ({
            gather: gpu.bind(pipes.gather, { 0: params, 1: light, 2: pictures[1 - i], 3: picture }),
            shrink: gpu.bind(pipes.shrink, { 0: picture, 1: linear }),
            sky: gpu.bind(pipes.sky, { 0: params, 1: frame, 2: linear, 3: picture, 4: gas[0] })
        }));
    }

    /* ---- A frame ---- */

    frame(encoder: GPUCommandEncoder, frame: FrameContext): void {
        const { gpu, pipes, groups, targets, size: [width, height] } = this;
        const groupsOfStars = Math.ceil(STARS[this.level] / 64), side = this.sides[this.now];
        this.write(frame);

        const pass = encoder.beginComputePass();
        if (!this.planned) {
            run(pass, pipes.plan, groups.plan, groupsOfStars);
        }
        run(pass, pipes.move, groups.move, groupsOfStars);
        run(pass, pipes.splat, groups.splat, groupsOfStars);
        run(pass, pipes.gather, side.gather, Math.ceil(width / 8), Math.ceil(height / 8));
        pass.end();

        gpu.fill(encoder, targets.gas, pipes.shrink, side.shrink);
        gpu.fill(encoder, targets.blurred, pipes.across, groups.across);
        gpu.fill(encoder, targets.gas, pipes.down, groups.down);
        gpu.fill(encoder, targets.scene, pipes.sky, side.sky);

        const discs = encoder.beginRenderPass(targets.over);
        discs.setPipeline(pipes.discs);
        discs.setBindGroup(0, groups.discs);
        discs.draw(4, STARS[this.level] / DISCS_EACH);
        discs.end();
        this.now = 1 - this.now;
        this.planned = true;
        this.fresh = false;
    }

    private write(frame: FrameContext): void {
        const { numbers, matter, values, size: [width, height] } = this;
        const step = Math.min(frame.dt, 1 / 30);
        this.time += step;
        approach(matter, this.goal, pace(frame.dt, 2.2));
        const [far, roll, pitch] = [matter[EYE], matter[EYE + 1], matter[EYE + 2]];
        numbers.set(matter.subarray(0, EYE), PARAMS.look);

        /* As bright whatever the number of stars and of pixels */
        const share = (1048576 / STARS[this.level]) * (width * height / 1.4e6);
        const light = numbers[PARAMS.look + 2] * share * 0.30;
        put(numbers, PARAMS.size, width, height, STARS[this.level], this.scale);
        this.writeEye(frame, far, roll, pitch);
        put(numbers, PARAMS.lens, far * 0.97, (2 + 58 * values.blur * values.blur) * this.scale, light, 0.62);
        put(numbers, PARAMS.motion, this.time, step, 2.4, this.fresh ? 1 : 0);
        put(numbers, PARAMS.well, 0.08 + 1.0 * values.pull, 0.42, 1.5, Math.random());
        numbers[PARAMS.look + 3] = 0.45 + 1.1 * values.light;
        this.gpu.queue.writeBuffer(this.params, 0, numbers);
    }

    /** Three axes: around the shape, above it, then turned so that it goes along the longer side of the window */
    private writeEye(frame: FrameContext, far: number, lying: number, above: number): void {
        const { numbers, values, size: [width, height] } = this;
        const yaw = (values.yaw - 0.5) * 6 + 0.6 + 0.5 * Math.sin(this.time * 0.05) + frame.leanX * 0.35;
        const pitch = above + (0.5 - values.pitch) * 2.4 - frame.leanY * 0.25 + 0.06 * Math.sin(this.time * 0.11);
        const roll = width < height ? lying : lying * 0.25;
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
        const ux = -sy * cp, uy = cy * cp, uz = sp;             // up, before it's turned
        put(numbers, PARAMS.right, cy * cr + ux * sr, sy * cr + uy * sr, uz * sr, far);
        put(numbers, PARAMS.up, ux * cr - cy * sr, uy * cr - sy * sr, uz * cr, Math.min(width, height) * 0.62 + Math.max(width, height) * 0.30);
        /* What is ahead is what is neither right nor up */
        const n = numbers, r = PARAMS.right, u = PARAMS.up, a = PARAMS.ahead;
        n[a] = n[u + 1] * n[r + 2] - n[u + 2] * n[r + 1];
        n[a + 1] = n[u + 2] * n[r] - n[u] * n[r + 2];
        n[a + 2] = n[u] * n[r + 1] - n[u + 1] * n[r];
        n[a + 3] = this.preset.shape;
    }

    /** How the stars go apart from their homes: one out of 64 was asked */
    private count(words: Uint32Array): void {
        const mean = words[0] / 256 / (STARS[this.level] / 64);
        this.speed += (Math.min(1, mean * 1.4) - this.speed) * 0.2;
        this.lost += words[1];
    }
}

export const Galaxy: WorldKind = { info: GALAXY, create: GalaxyWorld.create };
