/*
 * The meshes of the vehicles. Their levels are read from assets/cars.bin (tools/cars makes it); the two finest, for the
 * ones next to the eye of a bigger picture, are made by the GPU once the game runs.
 */
import { CAR_TYPES } from "../physics/car-types.ts";
import { readFile } from "./read-file.ts";
import type { Gpu } from "./gpu.ts";
import { KEPT, readCars } from "./meshes/cars/car-file.ts";
import type { KeptType } from "./meshes/cars/car-file.ts";
import { packShapes } from "./meshes/cars/looks.ts";
import { nearLevels } from "./meshes/cars/volumes.ts";
import { WGSL_CRAFTS } from "./shaders/vehicles/crafts.ts";
import { WGSL_CAR_SOLIDS, WGSL_PARTS } from "./shaders/vehicles/parts.ts";
import { WGSL_SHAPE } from "./shaders/vehicles/shape.ts";
import { SolidMesher } from "./solid/mesher.ts";
import type { SolidMesh } from "./solid/mesher.ts";

/* The ones made here, then the ones of the file */
export const MADE = 2, LEVELS = MADE + KEPT;
/* The first ones have all of their parts: their glass is drawn apart, and the sun goes through it */
export const WHOLE = MADE + 1;

/* What describes the solids to the mesher */
export const WGSL_VEHICLES = WGSL_SHAPE + WGSL_PARTS + WGSL_CRAFTS + WGSL_CAR_SOLIDS;

export class CarLibrary {
    readonly shapes: GPUBuffer;
    readonly types: readonly KeptType[];
    readonly vertices: GPUBuffer;
    readonly indices: GPUBuffer;
    /* For each type, once they are there */
    made: readonly SolidMesh[] | null = null;
    private making = false;

    private constructor(private readonly gpu: Gpu, file: ArrayBuffer) {
        const packed = packShapes(), { types, vertices, indices } = readCars(file);
        this.shapes = gpu.buffer("shapes of the cars", packed.byteLength, GPUBufferUsage.STORAGE, packed);
        this.types = types;
        this.vertices = gpu.buffer("cars", vertices.byteLength, GPUBufferUsage.VERTEX, vertices);
        this.indices = gpu.buffer("cars", indices.byteLength, GPUBufferUsage.INDEX, new Uint8Array(indices.buffer, indices.byteOffset, Math.ceil(indices.byteLength / 4) * 4));
    }

    static async open(gpu: Gpu): Promise<CarLibrary> {
        return new CarLibrary(gpu, await readFile("assets/cars.bin"));
    }

    /* Makes the finest ones, a type at a time between the frames; then calls done */
    async refine(done: () => void): Promise<void> {
        if (this.making) return;
        this.making = true;
        const { mesher, steps } = await SolidMesher.create(this.gpu, "cars", WGSL_VEHICLES), made: SolidMesh[] = [];
        for (let i = 0; i < CAR_TYPES.length; i++) made.push(await mesher.make(CAR_TYPES[i].name, steps, this.shapes, nearLevels(CAR_TYPES[i], i)));
        mesher.destroy();
        this.made = made;
        done();
    }
}
