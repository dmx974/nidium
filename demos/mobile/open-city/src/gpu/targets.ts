/*
 * The textures that follow the size of the picture: the ones the scene is drawn in, which change with the quality,
 * and the ones of the size of the output.
 */
import { DEPTH, HDR } from "./gpu.ts";
import type { Gpu } from "./gpu.ts";
import { BASE, NORMALS, VELOCITY } from "./pipelines.ts";

const BLOOM_LEVELS = 6;

/* What the scene is drawn in */
export interface SceneTargets {
    readonly width: number; readonly height: number;
    readonly color: GPUTexture; readonly normals: GPUTexture; readonly velocity: GPUTexture; readonly depth: GPUTexture;
    readonly base: GPUTexture; readonly air: GPUTexture;
    readonly occlusion: GPUTexture; readonly reflections: GPUTexture; readonly combined: GPUTexture;
}

/* What the antialiasing makes of it */
export interface OutputTargets {
    readonly width: number; readonly height: number;
    readonly history: readonly [GPUTexture, GPUTexture];
    /* What is out of focus, half the size */
    readonly blurred: GPUTexture;
    /* Each level is half the one before; the first one is half the output */
    readonly down: readonly GPUTexture[];
    readonly up: readonly GPUTexture[];
}

export function sceneTargets(gpu: Gpu, width: number, height: number): SceneTargets {
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    return {
        width, height, color: gpu.target("color", width, height), normals: gpu.target("normals", width, height, NORMALS),
        velocity: gpu.target("velocity", width, height, VELOCITY), depth: gpu.target("depth", width, height, DEPTH),
        base: gpu.target("base", width, height, BASE), air: gpu.target("air", Math.max(1, width >> 2), Math.max(1, height >> 2)),
        occlusion: gpu.target("occlusion", w, h), reflections: gpu.target("reflections", w, h), combined: gpu.target("combined", width, height)
    };
}

export function outputTargets(gpu: Gpu, width: number, height: number): OutputTargets {
    const down: GPUTexture[] = [], up: GPUTexture[] = [];
    const level = (label: string, w: number, h: number): GPUTexture => gpu.texture(label, w, h, HDR, { usage: GPUTextureUsage.STORAGE_BINDING });
    for (let k = 1; k <= BLOOM_LEVELS; k++) {
        const w = Math.max(1, width >> k), h = Math.max(1, height >> k);
        down.push(level("bloom, down", w, h));
        if (k < BLOOM_LEVELS) up.push(level("bloom, up", w, h));
    }
    return { width, height, history: [gpu.target("history", width, height), gpu.target("history", width, height)], blurred: gpu.target("blurred", Math.max(1, width >> 1), Math.max(1, height >> 1)), down, up };
}

export function destroyTargets(targets: SceneTargets | OutputTargets): void {
    for (const value of Object.values(targets)) {
        if (Array.isArray(value)) value.forEach((t: GPUTexture) => t.destroy());
        else if (typeof value == "object") (value as GPUTexture).destroy();
    }
}

