/*
 * What is blended over the scene: the shade under cars and people, tire marks, the pillars of the missions, smoke, rain.
 */
import { CAR_TYPES } from "../physics/car-types.ts";
import type { Gpu } from "./gpu.ts";
import { BEACONS, MARKS, PARTICLES, RAINDROPS } from "./limits.ts";
import { Target, scenePipeline } from "./pipelines.ts";
import { MARK_FLOATS, PARTICLE_FLOATS } from "./scene.ts";
import type { Ring, Scene } from "./scene.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_BEACONS, WGSL_CONTACT_PEOPLE, WGSL_MARKS, WGSL_PARTICLES, WGSL_RAIN, contactOfCars } from "./shaders/effects.ts";

const BEACON_VERTICES = 6 * 32;

export class EffectsPass {
    private readonly marks: GPUBuffer;
    private readonly particles: GPUBuffer;
    private readonly beacons: GPUBuffer;
    private readonly list: GPUBindGroupLayout;
    private readonly uniform: GPUBindGroupLayout;
    private readonly groups: { marks: GPUBindGroup; particles: GPUBindGroup; beacons: GPUBindGroup; cars: GPUBindGroup; people: GPUBindGroup };
    private pipelines!: Record<"marks" | "particles" | "beacons" | "rain" | "underCars" | "underPeople", GPURenderPipeline>;

    constructor(private readonly gpu: Gpu, cars: GPUBuffer, people: GPUBuffer) {
        this.marks = gpu.buffer("tire marks", MARKS * MARK_FLOATS * 4, GPUBufferUsage.STORAGE);
        this.particles = gpu.buffer("particles", PARTICLES * PARTICLE_FLOATS * 4, GPUBufferUsage.STORAGE);
        this.beacons = gpu.uniform("beacons", BEACONS * 8);
        this.list = gpu.layout("effects", GPUShaderStage.VERTEX, ["read"]);
        this.uniform = gpu.layout("beacons", GPUShaderStage.VERTEX, ["uniform"]);
        this.groups = {
            marks: gpu.group("tire marks", this.list, [{ buffer: this.marks }]),
            particles: gpu.group("particles", this.list, [{ buffer: this.particles }]),
            beacons: gpu.group("beacons", this.uniform, [{ buffer: this.beacons }]),
            cars: gpu.group("under the cars", this.list, [{ buffer: cars }]),
            people: gpu.group("under the people", this.list, [{ buffer: people }])
        };
    }

    async prepare(scene: SceneGroup): Promise<void> {
        const make = (label: string, code: string, own: GPUBindGroupLayout[], strip = true): Promise<GPURenderPipeline> =>
            scenePipeline(this.gpu, { label, code, target: Target.Blend, layouts: [scene.layout, ...own], strip });
        const [marks, particles, beacons, rain, underCars, underPeople] = await Promise.all([
            make("tire marks", WGSL_MARKS, [this.list]), make("particles", WGSL_PARTICLES, [this.list]),
            make("beacons", WGSL_BEACONS, [this.uniform], false), make("rain", WGSL_RAIN, []),
            make("under the cars", contactOfCars(CAR_TYPES), [this.list]), make("under the people", WGSL_CONTACT_PEOPLE, [this.list])
        ]);
        this.pipelines = { marks, particles, beacons, rain, underCars, underPeople };
    }

    send(scene: Scene): void {
        this.sendRing(this.marks, scene.marks, MARKS, MARK_FLOATS);
        this.sendRing(this.particles, scene.particles, PARTICLES, PARTICLE_FLOATS);
        if (scene.beaconCount) this.gpu.device.queue.writeBuffer(this.beacons, 0, scene.beacons);
    }

    draw(pass: GPURenderPassEncoder, scene: Scene): void {
        const p = this.pipelines, g = this.groups;
        pass.setPipeline(p.underCars);
        pass.setBindGroup(1, g.cars);
        pass.draw(4, scene.carCount);
        pass.setPipeline(p.underPeople);
        pass.setBindGroup(1, g.people);
        pass.draw(4, scene.peopleCount);
        pass.setPipeline(p.marks);
        pass.setBindGroup(1, g.marks);
        pass.draw(4, MARKS);
        if (scene.beaconCount) {
            pass.setPipeline(p.beacons);
            pass.setBindGroup(1, g.beacons);
            pass.draw(BEACON_VERTICES, scene.beaconCount);
        }
        pass.setPipeline(p.particles);
        pass.setBindGroup(1, g.particles);
        pass.draw(4, PARTICLES);
        if (scene.sky.rain > 0.02) {
            pass.setPipeline(p.rain);
            pass.draw(4, Math.ceil(RAINDROPS * scene.sky.rain));
        }
    }

    private sendRing(buffer: GPUBuffer, ring: Ring, size: number, floats: number): void {
        if (!ring.count) return;
        const n = Math.min(ring.count, size), first = Math.min(n, size - ring.from), { queue } = this.gpu.device;
        queue.writeBuffer(buffer, ring.from * floats * 4, ring.data, ring.from * floats, first * floats);
        if (n > first) queue.writeBuffer(buffer, 0, ring.data, 0, (n - first) * floats);
        ring.from = (ring.from + n) % size;
        ring.count = 0;
    }
}
