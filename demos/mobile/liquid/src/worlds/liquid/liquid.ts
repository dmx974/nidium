/*
 * Liquid: up to 260 000 particles in a tray behind the glass. This file has what changes with the time and with the
 * controls; solver.ts moves the particles, surface.ts draws them.
 */
import { Counter } from "../../gpu/counter.ts";
import type { Gpu } from "../../gpu/device.ts";
import { approach, pace, put } from "../../gpu/numbers.ts";
import type { Look } from "../../gpu/post.ts";
import { initialValues, type FrameContext, type Level, type Turn, type View, type World, type WorldKind } from "../world.ts";
import { LIQUID, pack, PER_CELL, PRESETS } from "./presets.ts";
import { PARAMS } from "./shared.wgsl.ts";
import { Solver, type Box } from "./solver.ts";
import { Surface } from "./surface.ts";

const FILLED = 0.235;               // of the tray
const UNITS = 24;                   // of the time of the simulation in a second
const DEPTH = 0.46;                 // of the tray, for a width of 1
const CELLS = 48;                   // across the tray the numbers of the presets were chosen for

interface Detail {
    readonly particles: number;
    /** Steps per second, whatever the display: small cells need short ones */
    readonly steps: number;
    /** Pixels of the surface per point */
    readonly pixels: number;
    /** Of light, across and up */
    readonly rays: readonly [number, number];
}

const DETAILS: readonly Detail[] = [
    { particles: 60000, steps: 120, pixels: 0.75, rays: [64, 138] },
    { particles: 100000, steps: 120, pixels: 1, rays: [88, 190] },
    { particles: 160000, steps: 180, pixels: 1.25, rays: [112, 243] },
    { particles: 260000, steps: 240, pixels: 1.5, rays: [144, 312] }
];

/** The tray of a window: its shape changes, not its volume, so that the liquid keeps its own */
export function trayOf(width: number, height: number, particles: number): Box {
    const volume = particles / PER_CELL / FILLED;
    const ratio = Math.min(3, Math.max(width, height) / Math.min(width, height));
    const small = Math.cbrt(volume / (DEPTH * ratio));
    return width < height ? [small, small * ratio, DEPTH * small] : [small * ratio, small, DEPTH * small];
}

export class LiquidWorld implements World {
    readonly counter: Counter;
    speed = 0;
    lost = 0;

    private preset = PRESETS[0];
    private goal = pack(PRESETS[0]);
    private readonly matter = pack(PRESETS[0]);
    private readonly values = initialValues(LIQUID);
    private readonly numbers = new Float32Array(PARAMS.count);
    private readonly dims = new Uint32Array(this.numbers.buffer, PARAMS.dims * 4, 4);
    private readonly params: GPUBuffer;
    private solver!: Solver;
    private surface!: Surface;
    private view!: View;
    private owed = 0;               // steps
    private counted = 0;            // steps since the last count
    private swing = 0;              // seconds left of the push of a phone that was turned
    private floorWas = 0;
    private floorAt = 1;

    static async create(gpu: Gpu, level: Level): Promise<LiquidWorld> {
        const world = new LiquidWorld(gpu, level);
        [world.solver, world.surface] = await Promise.all([
            Solver.create(gpu, world.params, world.counter.buffer),
            Surface.create(gpu, world.params, DETAILS[level].rays)
        ]);
        return world;
    }

    private constructor(private readonly gpu: Gpu, private level: Level) {
        this.params = gpu.uniform("liquid", PARAMS.count);
        this.counter = new Counter(gpu, (words) => this.count(words));
    }

    get look(): Look { return this.preset.look; }
    get detail(): string { return DETAILS[this.level].particles.toLocaleString("en-US") + " particles"; }
    get tray(): Box { return this.solver.box; }

    /* ---- What changes ---- */

    resize(view: View, turn: Turn): void {
        this.view = view;
        this.arrange(turn);
        this.surface.resize(view, DETAILS[this.level].pixels);
        if (turn) {
            this.swing = 1.2;
        }
    }

    setLevel(level: Level): void {
        this.level = level;
        this.arrange(0);
        this.surface.setRays(DETAILS[level].rays);
    }

    setPreset(index: number, now: boolean): void {
        this.floorWas = this.preset.floor;
        this.preset = PRESETS[index];
        this.goal = pack(this.preset);
        this.floorAt = now || this.floorWas == this.preset.floor ? 1 : 0;
        if (now) {
            this.matter.set(this.goal);
        }
    }

    set(key: string, value: number): void {
        this.values[key] = value;
    }

    reset(): void {
        this.arrange(0, true);
    }

    /** Where the particles are, for the tests */
    positions(): Promise<Float32Array> {
        return this.solver.positions();
    }

    private arrange(turn: Turn, fill = false): void {
        const { particles } = DETAILS[this.level], { width, height } = this.view;
        if (this.solver.arrange(trayOf(width, height, particles), particles, turn, fill)) {
            this.surface.setParticles(this.solver.drawn);
        }
    }

    /* ---- A frame ---- */

    frame(encoder: GPUCommandEncoder, frame: FrameContext): void {
        const rate = DETAILS[this.level].steps;
        /* A frame that comes late isn't caught up: the liquid is slower for a moment, it never jumps */
        this.owed = Math.min(this.owed + frame.dt * rate, rate / 30);
        const steps = Math.floor(this.owed + 0.02);
        this.owed -= steps;
        this.counted += steps;
        this.writeMatter(frame);
        this.writeTray(frame);
        this.gpu.queue.writeBuffer(this.params, 0, this.numbers);
        this.solver.step(encoder, steps);
        this.surface.draw(encoder, this.solver.count);
    }

    /** What it's made of comes little by little: water thickens into honey */
    private writeMatter(frame: FrameContext): void {
        const { numbers, values } = this, across = Math.min(this.tray[0], this.tray[1]);
        approach(this.matter, this.goal, pace(frame.dt, 5));
        numbers.set(this.matter, PARAMS.matter);
        this.floorAt = Math.min(1, this.floorAt + frame.dt * 0.9);
        put(numbers, PARAMS.change, this.floorWas, this.floorAt, 0, 0);
        numbers[PARAMS.floorA + 3] = this.preset.floor;

        const thicker = values.thickness - 0.35, viscosity = numbers[PARAMS.matter + 2];
        numbers[PARAMS.matter + 2] = Math.min(1.5, viscosity * Math.exp(thicker * 3) + Math.max(0, thicker) * 0.8);
        numbers[PARAMS.touch + 2] = across * (0.07 + 0.14 * values.finger);

        /* As deep for the light whatever the number of cells */
        const deeper = CELLS / across, light = (0.72 + 0.56 * values.light) * (1 + 0.10 * frame.level);
        for (let i = 0; i < 3; i++) {
            numbers[PARAMS.absorb + i] *= deeper;
            numbers[PARAMS.key + i] *= light;
        }
        numbers[PARAMS.scatter + 3] *= deeper;
        if (numbers[PARAMS.look] < 0.02) {
            numbers[PARAMS.look] = 0;       // cold: the shaders leave the lava out
        }
    }

    /** The phone is held like one reads it: most of the weight goes to the back of the tray */
    private writeTray(frame: FrameContext): void {
        const { numbers, values, solver: { box, dims, count } } = this;
        const across = Math.min(box[0], box[1]), time = frame.time, calm = frame.attract;
        this.swing = Math.max(0, this.swing - frame.dt);
        const tilt = (0.5 - values.tilt) * 1.6 + 0.12 * calm * Math.sin(time * 0.9) + this.swing * 0.5;
        const roll = (values.roll - 0.5) * 2 + frame.leanX * 0.5 + calm * (0.40 * Math.sin(time * 0.53) + 0.16 * Math.sin(time * 1.27 + 1));
        const weight = this.preset.gravity * across / CELLS;
        put(numbers, PARAMS.gravity,
            Math.sin(roll) * weight * 0.8, -Math.sin(tilt) * weight, -Math.cos(tilt) * weight,
            UNITS / DETAILS[this.level].steps);
        put(numbers, PARAMS.box, box[0], box[1], box[2], across * 0.13);
        put(numbers, PARAMS.eye,
            (Math.sin(time * 0.21) * 0.16 + frame.leanX * 0.5) * across,
            (Math.sin(time * 0.17 + 2) * 0.12 - 0.12 + frame.leanY * 0.4) * across,
            2.7 * across, 0.72);
        for (let i = 0; i < 3; i++) {
            this.dims[i] = dims[i];
        }
        this.dims[3] = count;
    }

    /** The speeds of one particle out of 64, since the last time, and the ones that were caught */
    private count(words: Uint32Array): void {
        const mean = words[0] / 256 / (this.solver.count / 64) / Math.max(1, this.counted);
        this.counted = 0;
        this.speed += (Math.min(1, mean * 1.3) - this.speed) * 0.35;
        this.lost += words[1];
    }
}

export const Liquid: WorldKind = { info: LIQUID, create: LiquidWorld.create };
