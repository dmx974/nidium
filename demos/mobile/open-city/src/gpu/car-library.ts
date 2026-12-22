/*
 * The meshes of the cars, made by the GPU when the game starts: five levels of detail for each type.
 */
import { CAR_TYPES } from "../physics/car-types.ts";
import type { Gpu } from "./gpu.ts";
import { packShapes } from "./meshes/cars/looks.ts";
import { levelsOf } from "./meshes/cars/volumes.ts";
import { WGSL_CRAFTS } from "./shaders/vehicles/crafts.ts";
import { WGSL_CAR_SOLIDS, WGSL_PARTS } from "./shaders/vehicles/parts.ts";
import { WGSL_SHAPE } from "./shaders/vehicles/shape.ts";
import { SolidMesher } from "./solid/mesher.ts";
import type { SolidMesh } from "./solid/mesher.ts";

export const LEVELS = 5;
/* The first ones have all of their parts: their glass is drawn apart, and the sun goes through it */
export const WHOLE = 3;

export interface CarLibrary {
    readonly shapes: GPUBuffer;
    /* For each type, its levels are the ranges of its mesh */
    readonly meshes: readonly SolidMesh[];
}

/* fine: 1, or how many times bigger the cells are for a small GPU */
export async function makeCars(gpu: Gpu, fine: number): Promise<CarLibrary> {
    const packed = packShapes(), shapes = gpu.buffer("shapes of the cars", packed.byteLength, GPUBufferUsage.STORAGE, packed);
    const mesher = await SolidMesher.create(gpu), steps = await mesher.compile("cars", WGSL_SHAPE + WGSL_PARTS + WGSL_CRAFTS + WGSL_CAR_SOLIDS), meshes: SolidMesh[] = [];
    for (let i = 0; i < CAR_TYPES.length; i++) {
        const type = CAR_TYPES[i];
        meshes.push(await mesher.make(type.name, steps, shapes, levelsOf(type, i, fine)));
    }
    mesher.destroy();
    return { shapes, meshes };
}
