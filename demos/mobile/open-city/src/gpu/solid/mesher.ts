/*
 * Turns the solids of a shader (src/gpu/shaders/solid.ts) into meshes, on the GPU, and brings them back in buffers of
 * their size. Nothing is worked out in JS but how much there is.
 */
import type { Gpu } from "../gpu.ts";
import { WGSL_GATHER, solidShaders } from "../shaders/solid.ts";

/* A box of space, cut in cells, where one solid is looked for */
export interface Volume {
    /* Which solid of the description it is, and of what type of thing */
    readonly kind: number;
    readonly type?: number;
    readonly from: readonly [number, number, number];
    readonly to: readonly [number, number, number];
    readonly cell: number;
    /* Also made on the other side of x = 0 */
    readonly mirror?: boolean;
    readonly coarse?: boolean;
    readonly more?: readonly [number, number, number, number];
}

/* The indices of what is opaque, then the ones of the glass */
export interface SolidRange { readonly first: number; readonly count: number; readonly glass: number }

export interface SolidMesh {
    readonly vertices: GPUBuffer;
    readonly indices: GPUBuffer;
    /* One for each list of volumes */
    readonly ranges: readonly SolidRange[];
    readonly vertexCount: number;
    readonly indexCount: number;
}

/*
 * A place in SOLID_REACH meters, 16 bits each way (a quarter of a millimeter); 16 bits for its part (4), its material (7)
 * and its occlusion (5); its normal in an octahedron
 */
export const SOLID_STRIDE = 12;
export const SOLID_VERTEX: GPUVertexBufferLayout = {
    arrayStride: SOLID_STRIDE, attributes: [
        { shaderLocation: 0, offset: 0, format: "snorm16x4" }, { shaderLocation: 1, offset: 8, format: "snorm16x2" },
        { shaderLocation: 2, offset: 4, format: "uint32" }
    ]
};

const CORNERS = 5_500_000, ROOM = 1_600_000, SLOTS = 80, RECORD = 256;

export class SolidMesher {
    private readonly field: GPUBuffer;
    private readonly cells: GPUBuffer;
    private readonly vertices: GPUBuffer;
    private readonly indices: GPUBuffer;
    private readonly counts: GPUBuffer;
    private readonly records: GPUBuffer;
    private readonly layout: GPUBindGroupLayout;
    private readonly moving: GPUBindGroupLayout;
    private mover!: GPUComputePipeline;

    private constructor(private readonly gpu: Gpu) {
        const storage = GPUBufferUsage.STORAGE, copy = storage | GPUBufferUsage.COPY_SRC;
        this.field = gpu.buffer("field of a solid", CORNERS * 4, storage);
        this.cells = gpu.buffer("cells of a solid", CORNERS * 4, storage);
        this.vertices = gpu.buffer("vertices of the solids", ROOM * SOLID_STRIDE, copy);
        this.indices = gpu.buffer("indices of the solids", ROOM * 6 * 4, copy);
        this.counts = gpu.buffer("counts of the solids", SLOTS * 16, copy);
        this.records = gpu.buffer("volumes", SLOTS * RECORD, GPUBufferUsage.UNIFORM);
        this.layout = gpu.layout("solids", GPUShaderStage.COMPUTE, ["view", "write", "write", "write", "write", "write", "read"]);
        this.moving = gpu.layout("moves", GPUShaderStage.COMPUTE, ["view", "read", "write"]);
    }

    /* With the three steps of a description, compiled */
    static async create(gpu: Gpu, label: string, description: string): Promise<{ mesher: SolidMesher; steps: GPUComputePipeline[] }> {
        const mesher = new SolidMesher(gpu), [mover, steps] = await Promise.all([gpu.compute("moves", WGSL_GATHER, mesher.moving), mesher.compile(label, description)]);
        mesher.mover = mover;
        return { mesher, steps };
    }

    private compile(label: string, description: string): Promise<GPUComputePipeline[]> {
        const code = solidShaders(description);
        return Promise.all([code.field, code.vertices, code.indices].map((step) => this.gpu.compute(label, step, this.layout)));
    }

    /* A mesh for each list of volumes, all in the same buffers. The description reads its own numbers in data (binding 6) */
    async make(label: string, steps: readonly GPUComputePipeline[], data: GPUBuffer, meshes: readonly (readonly Volume[])[]): Promise<SolidMesh> {
        const { device } = this.gpu, volumes = meshes.flat(), sizes = volumes.map(cellsOf);
        if (volumes.length > SLOTS) throw new Error("Too many volumes in " + label);
        const share = roomFor(volumes, sizes);
        this.send(volumes, sizes, share);
        const group = this.gpu.group("solids", this.layout, [
            { buffer: this.records, size: 96 }, { buffer: this.field }, { buffer: this.cells }, { buffer: this.vertices }, { buffer: this.indices }, { buffer: this.counts },
            { buffer: data }
        ]);
        const encoder = device.createCommandEncoder({ label });
        encoder.clearBuffer(this.counts);
        volumes.forEach((volume, slot) => {
            const [x, y, z] = sizes[slot], pass = encoder.beginComputePass({ label });
            pass.setBindGroup(0, group, [slot * RECORD]);
            for (const step of steps) {
                pass.setPipeline(step);
                pass.dispatchWorkgroups(Math.ceil((x + 1) / 4), Math.ceil((y + 1) / 4), Math.ceil((z + 1) / 4));
            }
            pass.end();
        });
        const back = device.createBuffer({ size: SLOTS * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        encoder.copyBufferToBuffer(this.counts, 0, back, 0, SLOTS * 16);
        device.queue.submit([encoder.finish()]);
        await back.mapAsync(GPUMapMode.READ);
        const counts = new Uint32Array(back.getMappedRange()).slice();
        back.destroy();
        return this.gather(label, meshes, share, counts);
    }

    destroy(): void {
        for (const buffer of [this.field, this.cells, this.vertices, this.indices, this.counts, this.records]) buffer.destroy();
    }

    /* Copies what was made in buffers of its size: for each mesh what is opaque, then its glass */
    private gather(label: string, meshes: readonly (readonly Volume[])[], share: readonly Share[], counts: Uint32Array): SolidMesh {
        const { device } = this.gpu, starts: number[] = [], moves: number[][] = [], ranges: SolidRange[] = [];
        let vertexCount = 0, index = 0, slot = 0;
        share.forEach((s, v) => {
            if (counts[v * 4] > s.room || counts[v * 4 + 1] + counts[v * 4 + 2] > s.room * 6) console.error(`[solid] ${label}: volume ${v} has no room for ${counts[v * 4]} vertices`);
            starts.push(vertexCount);
            vertexCount += Math.min(counts[v * 4], s.room);
        });
        for (const mesh of meshes) {
            const first = index, slots = mesh.map((_, i) => slot + i);
            for (const v of slots) {
                moves.push([share[v].index, index, counts[v * 4 + 1], starts[v]]);
                index += counts[v * 4 + 1];
            }
            const count = index - first;
            for (const v of slots) {
                const n = counts[v * 4 + 2];
                moves.push([share[v].index + share[v].room * 6 - n, index, n, starts[v]]);
                index += n;
            }
            ranges.push({ first, count, glass: index - first - count });
            slot += mesh.length;
        }
        const vertices = this.gpu.buffer(label, Math.max(SOLID_STRIDE, vertexCount * SOLID_STRIDE), GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_SRC);
        const indices = this.gpu.buffer(label, Math.max(4, index * 4), GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
        const encoder = device.createCommandEncoder({ label });
        share.forEach((s, v) => {
            const n = Math.min(counts[v * 4], s.room);
            if (n) encoder.copyBufferToBuffer(this.vertices, s.vertex * SOLID_STRIDE, vertices, starts[v] * SOLID_STRIDE, n * SOLID_STRIDE);
        });
        this.move(encoder, moves, indices);
        device.queue.submit([encoder.finish()]);
        return { vertices, indices, ranges, vertexCount, indexCount: index };
    }

    private move(encoder: GPUCommandEncoder, moves: readonly (readonly number[])[], into: GPUBuffer): void {
        const { gpu } = this, records = new Uint32Array(moves.length * 64);
        moves.forEach((move, i) => records.set(move, i * 64));
        const uniform = gpu.buffer("moves", records.byteLength, GPUBufferUsage.UNIFORM, records);
        const group = gpu.group("moves", this.moving, [{ buffer: uniform, size: 16 }, { buffer: this.indices }, { buffer: into }]);
        const pass = encoder.beginComputePass({ label: "moves" });
        pass.setPipeline(this.mover);
        moves.forEach(([, , count], i) => {
            if (!count) return;
            const groups = Math.ceil(count / 64);
            pass.setBindGroup(0, group, [i * 256]);
            pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
        });
        pass.end();
    }

    private send(volumes: readonly Volume[], sizes: readonly Size[], share: readonly Share[]): void {
        const bytes = new ArrayBuffer(SLOTS * RECORD), f = new Float32Array(bytes), u = new Uint32Array(bytes);
        volumes.forEach((v, slot) => {
            const o = slot * RECORD / 4, s = share[slot];
            f.set(v.from, o);
            f[o + 3] = v.cell;
            u.set(sizes[slot], o + 4);
            u.set([v.kind, s.vertex, s.room, s.index, s.room * 6, v.type || 0, v.mirror ? 1 : 0, slot, v.coarse ? 1 : 0], o + 7);
            f.set(v.more || [0, 0, 0, 0], o + 16);
        });
        this.gpu.device.queue.writeBuffer(this.records, 0, bytes);
    }
}

type Size = readonly [number, number, number];
interface Share { readonly vertex: number; readonly room: number; readonly index: number }

function cellsOf(v: Volume): Size {
    const n = (a: number): number => Math.max(2, Math.ceil((v.to[a] - v.from[a]) / v.cell));
    const size: Size = [n(0), n(1), n(2)];
    if ((size[0] + 1) * (size[1] + 1) * (size[2] + 1) > CORNERS) throw new Error("A volume has too many cells: " + size.join(" x "));
    return size;
}

/* The scratch buffers are shared after the area of the sides of each volume */
function roomFor(volumes: readonly Volume[], sizes: readonly Size[]): Share[] {
    const area = sizes.map(([x, y, z], i) => (x * y + y * z + z * x) * (volumes[i].mirror ? 2 : 1)), sum = area.reduce((a, b) => a + b, 0);
    let vertex = 0;
    return area.map((a) => {
        const room = Math.floor(Math.min(a * 12, ROOM * a / sum)), at = vertex;
        vertex += room;
        return { vertex: at, room, index: at * 6 };
    });
}
