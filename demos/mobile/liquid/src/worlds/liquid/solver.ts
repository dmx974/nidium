/*
 * The particles of the liquid and the grid they move with. The tray can get another shape and the liquid another
 * number of particles at any time: the GPU moves them there, the liquid stays the same.
 */
import { destroy, run, type Gpu } from "../../gpu/device.ts";
import type { Turn } from "../world.ts";
import { GATHER, GRID, MOVE, SCATTER } from "./solver.wgsl.ts";

/** Width, height and depth of the tray, in cells */
export type Box = readonly [number, number, number];

type Pipelines = Awaited<ReturnType<typeof compile>>;

const PARTICLE = 80;                // bytes
const BORDER = 5;                   // cells around the tray

async function compile(gpu: Gpu) {
    const move = gpu.module("liquid move", MOVE);
    const [scatter, grid, gather, moveAll, moveBack] = await Promise.all([
        gpu.compute(gpu.module("liquid scatter", SCATTER), "scatter"),
        gpu.compute(gpu.module("liquid grid", GRID), "grid_step"),
        gpu.compute(gpu.module("liquid gather", GATHER), "gather"),
        gpu.compute(move, "move_all"),
        gpu.compute(move, "move_back")
    ]);
    return { scatter, grid, gather, moveAll, moveBack };
}

export class Solver {
    count = 0;
    box: Box = [0, 0, 0];
    /** Cells of the grid on each axis */
    dims: Box = [0, 0, 0];
    /** What the surface is made of: the place of each particle, its density and what it shows */
    drawn!: GPUBuffer;

    private particles?: GPUBuffer;
    private spare?: GPUBuffer;
    private grid?: GPUBuffer;
    private capacity = 0;
    private readonly moveParams: GPUBuffer;
    private groups!: { scatter: GPUBindGroup; grid: GPUBindGroup; gather: GPUBindGroup };

    static async create(gpu: Gpu, params: GPUBuffer, counter: GPUBuffer): Promise<Solver> {
        return new Solver(gpu, params, counter, await compile(gpu));
    }

    private constructor(private readonly gpu: Gpu, private readonly params: GPUBuffer, private readonly counter: GPUBuffer, private readonly pipes: Pipelines) {
        this.moveParams = gpu.uniform("liquid move", 12);
    }

    /** Another tray, or another number of particles. |fill|: they start again, from the top. False if nothing changed */
    arrange(box: Box, count: number, turn: Turn, fill = false): boolean {
        const same = this.count == count && this.box[0] == box[0] && this.box[1] == box[1];
        if (same && !fill) {
            return false;
        }
        const { gpu, pipes } = this, before = this.particles;
        this.reserve(box, count);
        this.writeMove(box, count, turn, fill || !before);

        const encoder = gpu.device.createCommandEncoder(), pass = encoder.beginComputePass();
        const from = before ?? gpu.storage("nothing", PARTICLE);
        run(pass, pipes.moveAll, gpu.bind(pipes.moveAll, { 0: this.moveParams, 1: from, 2: this.spare! }), Math.ceil(count / 64));
        run(pass, pipes.moveBack, gpu.bind(pipes.moveBack, { 0: this.moveParams, 3: this.particles!, 4: this.spare! }), Math.ceil(count / 64));
        pass.end();
        gpu.queue.submit([encoder.finish()]);
        if (from !== this.particles) {
            destroy(from);
        }
        this.count = count;
        this.box = box;
        this.dims = [Math.ceil(box[0]) + BORDER, Math.ceil(box[1]) + BORDER, Math.ceil(box[2]) + BORDER];
        this.bind();
        return true;
    }

    /** |steps| steps of the time of the simulation */
    step(encoder: GPUCommandEncoder, steps: number): void {
        const { pipes, groups, dims } = this;
        const cells = dims[0] * dims[1] * dims[2], particles = Math.ceil(this.count / 64);
        for (let i = 0; i < steps; i++) {
            encoder.clearBuffer(this.grid!, 0, cells * 16);
            const pass = encoder.beginComputePass();
            run(pass, pipes.scatter, groups.scatter, particles);
            run(pass, pipes.grid, groups.grid, Math.ceil(cells / 64));
            run(pass, pipes.gather, groups.gather, particles);
            pass.end();
        }
    }

    /** Where the particles are, for the tests: 4 numbers each, in cells from the corner of the tray */
    async positions(): Promise<Float32Array> {
        return new Float32Array(await this.gpu.read(this.drawn, this.count * 16));
    }

    private reserve(box: Box, count: number): void {
        const { gpu } = this;
        const cells = box.reduce((product, side) => product * (Math.ceil(side) + BORDER), 1);
        if (!this.grid || this.grid.size < cells * 16) {
            destroy(this.grid);
            this.grid = gpu.storage("liquid grid", Math.ceil(cells * 1.3) * 16);
        }
        if (this.capacity < count) {
            destroy(this.spare, this.drawn);
            this.capacity = count;
            this.particles = gpu.storage("particles", count * PARTICLE);
            this.spare = gpu.storage("particles moved", count * PARTICLE);
            this.drawn = gpu.storage("particles drawn", count * 16);
        }
    }

    private writeMove(box: Box, count: number, turn: Turn, fresh: boolean): void {
        const was = this.count ? this.box : box;
        const numbers = new Float32Array([...was, 0, ...box, 0, 0, 0, 0, 0]);
        new Uint32Array(numbers.buffer, 32, 4).set([this.count || count, count, turn, fresh ? 1 : 0]);
        this.gpu.queue.writeBuffer(this.moveParams, 0, numbers);
    }

    private bind(): void {
        const { gpu, pipes, params } = this, particles = this.particles!, grid = this.grid!;
        this.groups = {
            scatter: gpu.bind(pipes.scatter, { 0: params, 1: particles, 2: grid }),
            grid: gpu.bind(pipes.grid, { 0: params, 1: grid, 2: gpu.frame }),
            gather: gpu.bind(pipes.gather, { 0: params, 1: particles, 2: grid, 3: this.drawn, 4: gpu.frame, 5: this.counter })
        };
    }
}
