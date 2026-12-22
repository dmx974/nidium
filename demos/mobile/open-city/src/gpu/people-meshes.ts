/*
 * The meshes of the people on the GPU: the ones of the file, and finer ones for who is near, made from them when the game
 * starts, a little in each frame (meshes/people/refine.ts). A look has four levels: the fine one, then the three of the file.
 */
import type { Gpu } from "./gpu.ts";
import { Material, VERTEX_BYTES } from "./meshes/people/body-file.ts";
import type { BodyFile, Level, Part } from "./meshes/people/body-file.ts";
import { refining } from "./meshes/people/refine.ts";
import type { Mesh, Refining } from "./meshes/people/refine.ts";
import type { PeopleList } from "./people-list.ts";
import { PeoplePictures, castsShadow } from "./people-pictures.ts";
import { Target, scenePipeline } from "./pipelines.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_PEOPLE_DEPTH, peopleShader } from "./shaders/people.ts";

const BUFFERS: readonly GPUVertexBufferLayout[] = [
    { arrayStride: VERTEX_BYTES, attributes: [{ shaderLocation: 3, offset: 0, format: "snorm16x4" }, { shaderLocation: 4, offset: 8, format: "snorm16x2" }, { shaderLocation: 0, offset: 12, format: "unorm16x2" }, { shaderLocation: 1, offset: 16, format: "uint8x4" }, { shaderLocation: 2, offset: 20, format: "unorm8x4" }] },
    { arrayStride: 4, stepMode: "instance", attributes: [{ shaderLocation: 5, offset: 0, format: "uint32" }] }
];
/* The edges that are cut, in meters: a face, hair, clothes; and closer for who is played */
const FINE: Partial<Record<Material, Refining>> = {
    [Material.Skin]: { longest: 0.0095, bend: 6, joint: 0.03, passes: 3 }, [Material.Eye]: { longest: 0.004, bend: 6, joint: 1, passes: 3 }, [Material.Hair]: { longest: 0.017, bend: 6, joint: 1, passes: 2 },
    [Material.Cloth]: { longest: 0.024, bend: 8, joint: 0.018, passes: 2 }, [Material.Gear]: { longest: 0.016, bend: 6, joint: 1, passes: 2 }
};
const FINEST: Partial<Record<Material, Refining>> = { ...FINE, [Material.Skin]: { longest: 0.007, bend: 5, joint: 0.02, passes: 3 }, [Material.Cloth]: { longest: 0.013, bend: 5, joint: 0.010, passes: 3 } };

/* A part, and its finest level once it's made */
interface Drawn { readonly part: Part; readonly picture: string; fine: { readonly vertices: GPUBuffer; readonly indices: GPUBuffer; readonly count: number } | null }

interface Waiting { readonly drawn: Drawn; readonly refining: Refining }

export class PeopleMeshes {
    triangles = 0;
    /* By the number of a look twice, and one more for its body: what list.keys has over the level */
    private readonly sides: readonly (readonly Drawn[])[];
    private readonly vertices: GPUBuffer; private readonly indices: GPUBuffer;
    private readonly materials: readonly Material[];
    private readonly color = new Map<Material, GPURenderPipeline>();
    private depth!: GPURenderPipeline;
    private readonly waiting: Waiting[] = [];
    private making: Generator<void, Mesh, void> | null = null;

    /* few: only who is played is made finer (a phone) */
    constructor(private readonly gpu: Gpu, private readonly file: BodyFile, private readonly pictures: PeoplePictures, private readonly few: boolean) {
        this.vertices = gpu.buffer("bodies", file.vertices.byteLength, GPUBufferUsage.VERTEX, file.vertices);
        this.indices = gpu.buffer("triangles of the bodies", file.indices.byteLength, GPUBufferUsage.INDEX, file.indices);
        this.sides = file.head.looks.flatMap(({ head, body }) => [head, body].map((parts) => parts.map((part) => ({ part, picture: part.picture, fine: null }))));
        /* Hair is the last: its shader leaves pixels out, and a GPU that shades only what is seen in the end (Apple) has to
           shade at once what was drawn under such a shader */
        this.materials = [...new Set(this.sides.flat().map(({ part }) => part.material))].sort((a, b) => +(a == Material.Hair) - +(b == Material.Hair));
    }

    /* first: the sides of who is played */
    async prepare(scene: SceneGroup, layout: GPUBindGroupLayout, first: readonly number[]): Promise<void> {
        const { gpu, materials, pictures, sides } = this;
        const [depth, ...colors] = await Promise.all([
            scenePipeline(gpu, { label: "people", code: WGSL_PEOPLE_DEPTH, target: Target.Shadow, layouts: [scene.depthLayout, layout], buffers: BUFFERS }),
            ...materials.map((material) => scenePipeline(gpu, { label: `people: ${Material[material]}`, code: peopleShader(material), target: Target.Eye, layouts: [scene.layout, layout, pictures.layout], buffers: BUFFERS }))
        ]);
        this.depth = depth;
        materials.forEach((material, i) => this.color.set(material, colors[i]));
        /* Who is played first; nothing waits for them: until then a look is seen as the file has it */
        const near = new Set(first), add = (side: number, how: Partial<Record<Material, Refining>>): void => { for (const drawn of sides[side]) { const refining = how[drawn.part.material]; if (refining) this.waiting.push({ drawn, refining }); } };
        for (const side of near) add(side, FINEST);
        if (!this.few) sides.forEach((_, side) => { if (!near.has(side)) add(side, FINE); });
    }

    /* Goes on with the finer levels, for about that many milliseconds: once a frame */
    work(milliseconds: number): void {
        const { waiting } = this, end = performance.now() + milliseconds;
        while (waiting.length && performance.now() < end) {
            this.making ??= this.start(waiting[0]);
            const { done, value } = this.making.next();
            if (!done) continue;
            this.keep(waiting.shift()!.drawn, value);
            this.making = null;
        }
    }

    draw(pass: GPURenderPassEncoder, list: PeopleList, shadow: boolean): void {
        const { sides, materials } = this;
        let fine = false;
        this.bind(pass, null);
        if (shadow) pass.setPipeline(this.depth);
        for (const material of materials) {
            if (shadow && !castsShadow(material)) continue;
            let set = shadow;
            for (let b = 0; b < list.batches; b++) {
                const key = list.keys[b], level = key & 3, side = sides[key >> 2];
                /* Nobody sees the eyes nor the glasses of who is far */
                if (level > 2 && (material == Material.Eye || material == Material.Glasses)) continue;
                for (let p = 0; p < side.length; p++) {
                    const drawn = side[p], { part } = drawn;
                    if (part.material != material) continue;
                    if (!set) { set = true; pass.setPipeline(this.color.get(material)!); }
                    if (!shadow) pass.setBindGroup(2, this.pictures.groupOf(drawn.picture));
                    if (!level && drawn.fine) {
                        this.bind(pass, drawn.fine); fine = true;
                        pass.drawIndexed(drawn.fine.count, list.counts[b], 0, 0, list.firsts[b]);
                        if (!shadow) this.triangles += drawn.fine.count / 3 * list.counts[b];
                        continue;
                    }
                    if (fine) { this.bind(pass, null); fine = false; }
                    const { levels } = part, triangles: Level = levels[Math.min(Math.max(level - 1, 0), levels.length - 1)];
                    pass.drawIndexed(triangles.count, list.counts[b], triangles.first, part.base, list.firsts[b]);
                    if (!shadow) this.triangles += triangles.count / 3 * list.counts[b];
                }
            }
        }
    }

    private bind(pass: GPURenderPassEncoder, fine: Drawn["fine"]): void {
        pass.setVertexBuffer(0, fine ? fine.vertices : this.vertices);
        pass.setIndexBuffer(fine ? fine.indices : this.indices, "uint16");
    }

    private start({ drawn: { part: { base, vertices, levels: [{ first, count }] } }, refining: how }: Waiting): Generator<void, Mesh, void> {
        const { file } = this;
        return refining({ vertices: file.vertices.slice(base * VERTEX_BYTES, (base + vertices) * VERTEX_BYTES), indices: file.indices.slice(first, first + count) }, how);
    }

    private keep(drawn: Drawn, mesh: Mesh): void {
        const { gpu } = this;
        drawn.fine = { vertices: gpu.buffer("a finer body", mesh.vertices.byteLength, GPUBufferUsage.VERTEX, mesh.vertices), indices: gpu.buffer("triangles of a finer body", mesh.indices.byteLength, GPUBufferUsage.INDEX, even(mesh.indices)), count: mesh.indices.length };
    }
}

/* The GPU takes four bytes at a time */
function even(list: Uint16Array<ArrayBuffer>): Uint16Array<ArrayBuffer> {
    if (!(list.length & 1)) return list;
    const out = new Uint16Array(list.length + 1);
    out.set(list);
    return out;
}
