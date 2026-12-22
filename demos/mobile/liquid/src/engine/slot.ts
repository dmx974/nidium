/*
 * The place of a world on the stage: how it was set, whether it's made or not. The world itself goes with the GPU
 * device; its preset and its values stay, and the next one gets them.
 */
import type { Gpu } from "../gpu/device.ts";
import type { Level, View, World, WorldKind } from "../worlds/world.ts";

export class Slot {
    world: World | null = null;
    private building: Promise<void> | null = null;
    private preset = 0;
    private level: Level = 0;
    private readonly values: Record<string, number> = {};

    constructor(readonly kind: WorldKind) {}

    /** Makes the pipelines and the memory of the world, once per device. |view| is asked once they are there */
    prepare(gpu: Gpu, level: Level, view: () => View | null): Promise<void> {
        return this.building ??= this.build(gpu, level, view);
    }

    private async build(gpu: Gpu, level: Level, view: () => View | null): Promise<void> {
        this.level = level;
        const world = await this.kind.create(gpu, level).catch((error: Error) => {
            if (!gpu.lost) {
                throw error;
            }
            return null;
        });
        const size = view();
        if (gpu.lost || !world) {
            return;
        }
        world.setPreset(this.preset, true);
        for (const key in this.values) {
            world.set(key, this.values[key]);
        }
        if (size) {
            world.resize(size, 0);
        }
        this.world = world;
    }

    /** Its device is gone, and all it had there */
    forget(): void {
        this.world = this.building = null;
    }

    setPreset(preset: number): void {
        this.preset = preset;
        this.world?.setPreset(preset, false);
    }

    setValue(key: string, value: number): void {
        this.values[key] = value;
        this.world?.set(key, value);
    }

    setLevel(level: Level): void {
        if (level != this.level) {
            this.level = level;
            this.world?.setLevel(level);
        }
    }
}
