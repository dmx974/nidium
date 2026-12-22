/*
 * Writes the meshes the levels of the vehicles are folded from, as the GPU makes them. Run by tools/cars/bake.cjs in a
 * nidium of its own, never by the game.
 */
import type { Gpu } from "../../src/gpu/gpu.ts";
import { WGSL_VEHICLES } from "../../src/gpu/car-library.ts";
import { packShapes } from "../../src/gpu/meshes/cars/looks.ts";
import { sources } from "../../src/gpu/meshes/cars/volumes.ts";
import { SolidMesher } from "../../src/gpu/solid/mesher.ts";
import { CAR_TYPES } from "../../src/physics/car-types.ts";

async function read({ device }: Gpu, buffer: GPUBuffer): Promise<ArrayBuffer> {
    const copy = device.createBuffer({ size: buffer.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, copy, 0, buffer.size);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const data = copy.getMappedRange().slice(0);
    copy.destroy();
    return data;
}

function write(path: string, data: ArrayBuffer | string): void {
    const file = new File(path);
    file.openSync("w");
    file.writeSync(data);
    file.closeSync();
}

export async function capture(gpu: Gpu, out: string): Promise<void> {
    const packed = packShapes(), shapes = gpu.buffer("shapes of the cars", packed.byteLength, GPUBufferUsage.STORAGE, packed), { mesher, steps } = await SolidMesher.create(gpu, "cars", WGSL_VEHICLES), list = [];
    for (let i = 0; i < CAR_TYPES.length; i++) {
        const mesh = await mesher.make(CAR_TYPES[i].name, steps, shapes, sources(CAR_TYPES[i], i));
        write(`${out}/${i}.vertices`, await read(gpu, mesh.vertices));
        write(`${out}/${i}.indices`, await read(gpu, mesh.indices));
        list.push({ name: CAR_TYPES[i].name, ranges: mesh.ranges });
    }
    write(`${out}/list.json`, JSON.stringify(list));
    console.log("[cars] done");
}
