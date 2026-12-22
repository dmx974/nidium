/*
 * Runs the shaders that move everybody (src/gpu/shaders/people-motion.ts) and keeps what they need: the clips, what each
 * person was doing at the frame before, and the matrices of their bones, for this frame and for the one before.
 */
import { MAX_PEOPLE, PERSON_FLOATS } from "../gpu/limits.ts";
import type { Gpu } from "../gpu/gpu.ts";
import type { Scene } from "../gpu/scene.ts";
import { MODEL_VECTORS, SEARCH_RUN, STATE_VECTORS, WGSL_MOTION_PLAN, WGSL_MOTION_POSE, WGSL_MOTION_SEARCH } from "../gpu/shaders/people-motion.ts";
import { BONES } from "./skeleton.ts";
import type { MotionLibrary } from "./library.ts";

const { STORAGE } = GPUBufferUsage;
/* Where each part of the tables starts, in numbers; the most clips and manners they have room for */
const At = { now: 0, turn: 4, acts: 8, stances: 72, manners: 88, mean: 120, scale: 148, clips: 176 }, CLIPS = 96, MANNERS = 8;
/* Longer than this, nothing is followed anymore: everybody starts again where it is */
const LONG = 0.5;

interface Step { readonly pipeline: GPUComputePipeline; readonly group: GPUBindGroup }

export class MotionPass {
    /* Two halves, written in turn: 89 matrices of 3 x 4 for each person */
    readonly bones: GPUBuffer;
    /* The half of this frame */
    half = 0;
    private readonly tables: GPUBuffer;
    private readonly floats = new Float32Array(At.clips + CLIPS * 4);
    private readonly words = new Uint32Array(this.floats.buffer);
    private plan!: Step; private search!: Step; private pose!: Step;
    private runs = 0;
    private frame = 0;
    private again = true;

    constructor(private readonly gpu: Gpu, private readonly people: GPUBuffer) {
        this.bones = gpu.buffer("bones of the people", MAX_PEOPLE * BONES * 48 * 2, STORAGE);
        this.tables = gpu.uniform("tables of the clips", this.floats.length);
    }

    async prepare({ head, poses, features }: MotionLibrary, models: Float32Array<ArrayBuffer>): Promise<void> {
        const { gpu, floats, words, people, bones, tables } = this, signed = new Int32Array(floats.buffer);
        if (head.clips.length > CLIPS || head.manners.length > MANNERS || head.searched > 0xffff) throw new Error("There are more clips than the tables hold");
        signed.set(head.acts, At.acts); signed.set(head.stances, At.stances);
        head.manners.forEach((manner, i) => words.set([manner.first, manner.count], At.manners + i * 4));
        floats.set(head.mean, At.mean); floats.set(head.scale, At.scale);
        head.clips.forEach((clip, i) => { floats.set([clip.first, clip.count], At.clips + i * 4); words[At.clips + i * 4 + 2] = clip.flags; });
        this.runs = Math.ceil(Math.max(...head.manners.map((manner) => manner.count)) / SEARCH_RUN);
        words.set([0, 0, head.searched, MAX_PEOPLE], At.turn);

        const states = gpu.buffer("states of the people", MAX_PEOPLE * STATE_VECTORS * 16, STORAGE), frames = gpu.buffer("frames of the clips", poses.byteLength, STORAGE, poses);
        const numbers = gpu.buffer("features of the clips", features.byteLength, STORAGE, features), queries = gpu.buffer("what the people want", MAX_PEOPLE * 128, STORAGE);
        const best = gpu.buffer("frames that were found", MAX_PEOPLE * 4, STORAGE), measures = gpu.buffer("measures of the bodies", models.byteLength, STORAGE, models);
        if (models.length % (MODEL_VECTORS * 4)) throw new Error("The bodies haven't the bones of the clips");
        const step = async (label: string, code: string, slots: readonly ("read" | "write")[], own: readonly GPUBuffer[]): Promise<Step> => {
            const layout = gpu.layout(label, GPUShaderStage.COMPUTE, ["uniform", "read", "write", "read", "read", ...slots]);
            const group = gpu.group(label, layout, [tables, people, states, frames, numbers, ...own].map((buffer) => ({ buffer })));
            return { pipeline: await gpu.compute(label, code, layout), group };
        };
        [this.plan, this.search, this.pose] = await Promise.all([
            step("plan of the people", WGSL_MOTION_PLAN, ["write", "write"], [queries, best]),
            step("search of the clips", WGSL_MOTION_SEARCH, ["read", "write"], [queries, best]),
            step("poses of the people", WGSL_MOTION_POSE, ["read", "read", "write"], [best, measures, bones])
        ]);
    }

    run(encoder: GPUCommandEncoder, scene: Scene): void {
        const { floats, words, gpu } = this, { queue } = gpu.device, count = scene.peopleCount;
        this.half = 1 - this.half;
        if (scene.dt > LONG) this.again = true;
        floats[0] = Math.min(scene.dt, 0.1); floats[1] = scene.time; floats[2] = count; floats[3] = +this.again;
        words[At.turn] = this.half; words[At.turn + 1] = this.frame++;
        queue.writeBuffer(this.tables, 0, floats, 0, this.frame == 1 ? floats.length : At.acts);
        this.again = false;
        const pass = encoder.beginComputePass({ label: "people" }), run = ({ pipeline, group }: Step, x: number, y = 1): void => {
            pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(x, y);
        };
        run(this.plan, Math.ceil(count / 16));
        run(this.search, this.runs, count);
        run(this.pose, Math.ceil(count / 4));
        pass.end();
    }
}
if (PERSON_FLOATS != 40) throw new Error("The shaders read records of 40 numbers");
