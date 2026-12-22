/*
 * What doesn't move. The GPU finds what each view sees and fills the draws: a call per mesh, whatever the city has.
 */
import type { Instances } from "../world/instances.ts";
import type { Gpu } from "./gpu.ts";
import { VERTEX_BYTES, Views as Seen } from "./meshes/builder.ts";
import type { Catalog, MeshName } from "./meshes/catalog.ts";
import { STUFF_SLOTS, stuffResources } from "./materials.ts";
import type { Materials } from "./materials.ts";
import { Target, scenePipeline } from "./pipelines.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_STATIC, WGSL_STATIC_DEPTH } from "./shaders/buildings.ts";
import { WGSL_CULL } from "./shaders/cull.ts";
import { WGSL_SLAB } from "./shaders/ground.ts";
import { CLOSE, CULL_BYTES, VIEWS } from "./views.ts";
import type { Views } from "./views.ts";

const SLABS: readonly MeshName[] = ["strip", "block"];
/* The camera goes through them */
const LEAVES: readonly MeshName[] = ["palm", "palmMiddle", "palmFar", "palmLow", "tree", "treeMiddle", "treeFar", "treeLow", "bush", "bushMiddle", "bushFar", "agave"];
/* What has only one side, or is seen from both */
const THIN: readonly MeshName[] = ["parasol", "parasolFar", "table", "tableFar", "lounger", "boat"];
const ARGS = 5;
/* On a phone, whose picture has fewer pixels, the lighter versions of a mesh come at this part of their distance */
const SOONER = 0.5;
const INFO = 8, INFO_LOD = 3;

interface Draw { readonly mesh: number; readonly offset: number; readonly views: number; readonly kind: "solid" | "slab" | "thin" | "glass" | "leaves" }

const VERTICES: GPUVertexBufferLayout = {
    arrayStride: VERTEX_BYTES, attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "snorm8x4" },
        { shaderLocation: 2, offset: 16, format: "unorm8x4" }
    ]
};
/* The number of the instance */
export const INSTANCE: GPUVertexBufferLayout = { arrayStride: 4, stepMode: "instance", attributes: [{ shaderLocation: 3, offset: 0, format: "uint32" }] };

/*
 * A fragment shader that can discard keeps the GPU from skipping what is hidden behind: only the glass and the leaves
 * have one, and they're drawn last.
 */
const ENTRIES: Record<Draw["kind"], string> = { solid: "fs", slab: "fs", thin: "fs", glass: "fsGlass", leaves: "fsLeaves" };
const ORDER: Record<Draw["kind"], number> = { solid: 0, slab: 1, thin: 2, glass: 3, leaves: 4 };
const kindOf = (name: MeshName): Draw["kind"] => SLABS.includes(name) ? "slab" : LEAVES.includes(name) ? "leaves" : THIN.includes(name) ? "thin" : name == "pane" ? "glass" : "solid";

/* What of the city is drawn: what hides all that is behind it, or what the light goes through (glass, leaves) */
export enum Part { All, Solid, Cut }
const partOf = (kind: Draw["kind"]): Part => kind == "glass" || kind == "leaves" ? Part.Cut : Part.Solid;

type Kinds = Record<Draw["kind"], GPURenderPipeline>;

export class CityPass {
    private readonly vertices: GPUBuffer;
    private readonly indices: GPUBuffer;
    private readonly args: GPUBuffer;
    private readonly emptyArgs: GPUBuffer;
    private readonly visible: GPUBuffer;
    private readonly views: GPUBuffer;
    private readonly culling: { group: GPUBindGroup; layout: GPUBindGroupLayout };
    private readonly group: GPUBindGroup;
    private readonly layout: GPUBindGroupLayout;
    private readonly draws: Draw[] = [];
    private readonly meshCount: number;
    private readonly room: number;
    private readonly infos: Float32Array<ArrayBuffer>;
    private readonly info: GPUBuffer;
    private sooner = 1;
    private readonly count: number;
    private cull!: GPUComputePipeline;
    private pipelines!: Record<Target.Eye | Target.Environment | Target.Shadow, Kinds>;

    constructor(private readonly gpu: Gpu, catalog: Catalog, instances: Instances, materials: Materials) {
        const { builder } = catalog, { meshes } = builder, storage = GPUBufferUsage.STORAGE;
        this.count = instances.count;
        this.meshCount = meshes.length;
        /* The most there can be of each mesh, its far version included */
        const most = new Array<number>(meshes.length).fill(0);
        for (let i = 0; i < this.count; i++) most[instances.meshes[i]]++;
        for (const m of meshes) if (m.next >= 0) most[m.next] += most[m.id];
        const infos = this.infos = new Float32Array(meshes.length * INFO), empty = new Uint32Array(VIEWS * meshes.length * ARGS);
        let base = 0;
        for (const m of meshes) {
            infos.set([m.center, m.radius, m.next, m.lodDistance, m.far, m.views, base, 1], m.id * INFO);
            for (let v = 0; v < VIEWS; v++) empty.set([m.count, 0, m.first, 0, 0], (v * meshes.length + m.id) * ARGS);
            this.draws.push({ mesh: m.id, offset: base, views: m.views, kind: kindOf(m.name as MeshName) });
            base += most[m.id];
        }
        this.room = base;
        this.draws.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);

        this.vertices = gpu.buffer("city vertices", builder.vertices.byteLength, GPUBufferUsage.VERTEX, builder.vertices);
        const indices = new Uint32Array(builder.indices);
        this.indices = gpu.buffer("city indices", indices.byteLength, GPUBufferUsage.INDEX, indices);
        const data = instances.data.subarray(0, this.count * 16), ids = instances.meshes.subarray(0, this.count);
        const list = gpu.buffer("instances", data.byteLength, storage, data), kinds = gpu.buffer("meshes", ids.byteLength, storage, ids);
        const info = this.info = gpu.buffer("mesh sizes", infos.byteLength, storage, infos);
        this.args = gpu.buffer("city draws", empty.byteLength, storage | GPUBufferUsage.INDIRECT);
        this.emptyArgs = gpu.buffer("no draws", empty.byteLength, GPUBufferUsage.COPY_SRC, empty);
        this.visible = gpu.buffer("visible instances", VIEWS * base * 4, storage | GPUBufferUsage.VERTEX);
        this.views = gpu.uniform("culling of the city", VIEWS * CULL_BYTES / 4);
        const layout = gpu.layout("culling", GPUShaderStage.COMPUTE, ["read", "read", "read", "write", "write", "view"]);
        this.culling = {
            layout, group: gpu.group("culling", layout, [
                { buffer: list }, { buffer: kinds }, { buffer: info }, { buffer: this.args }, { buffer: this.visible }, { buffer: this.views, size: CULL_BYTES }
            ])
        };
        this.layout = gpu.layout("instances", GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, ["read", ...STUFF_SLOTS]);
        this.group = gpu.group("instances", this.layout, [{ buffer: list }, ...stuffResources(materials)]);
    }

    async prepare(scene: SceneGroup): Promise<void> {
        const { gpu } = this, buffers = [VERTICES, INSTANCE];
        const make = (target: Target, kind: Draw["kind"]): Promise<GPURenderPipeline> => scenePipeline(gpu, {
            label: "city " + kind, target, buffers, cull: kind == "thin" || kind == "leaves" ? "none" : "back", fragment: target == Target.Eye ? ENTRIES[kind] : undefined,
            code: target == Target.Shadow ? WGSL_STATIC_DEPTH : kind == "slab" ? WGSL_SLAB : WGSL_STATIC,
            layouts: [target == Target.Shadow ? scene.depthLayout : scene.layout, this.layout]
        });
        const all = async (target: Target): Promise<Kinds> => {
            const [solid, slab, thin, glass, leaves] = await Promise.all([make(target, "solid"), make(target, "slab"), make(target, "thin"), make(target, "glass"), make(target, "leaves")]);
            return { solid, slab, thin, glass, leaves };
        };
        const [eye, environment, shadow, cull] = await Promise.all([
            all(Target.Eye), all(Target.Environment), all(Target.Shadow), gpu.compute("culling", WGSL_CULL, this.culling.layout)
        ]);
        this.pipelines = { [Target.Eye]: eye, [Target.Environment]: environment, [Target.Shadow]: shadow };
        this.cull = cull;
    }

    /* How far the details are drawn, when the quality changes */
    private reach(sooner: number): void {
        if (sooner == this.sooner) return;
        for (let o = INFO_LOD; o < this.infos.length; o += INFO) this.infos[o] *= sooner / this.sooner;
        this.sooner = sooner;
        this.gpu.device.queue.writeBuffer(this.info, 0, this.infos);
    }

    findVisible(encoder: GPUCommandEncoder, views: Views, wanted: (view: number) => boolean): void {
        this.reach(views.detail == 0 ? SOONER : 1);
        views.sendCulling(this.views, this.count, this.meshCount, this.room);
        encoder.copyBufferToBuffer(this.emptyArgs, 0, this.args, 0, this.args.size);
        const pass = encoder.beginComputePass({ label: "culling" });
        pass.setPipeline(this.cull);
        for (let v = 0; v < VIEWS; v++) {
            if (!wanted(v)) continue;
            pass.setBindGroup(0, this.culling.group, [v * CULL_BYTES]);
            pass.dispatchWorkgroups(Math.ceil(this.count / 64));
        }
        pass.end();
    }

    draw(pass: GPURenderPassEncoder, view: number, target: Target.Eye | Target.Environment | Target.Shadow, part = Part.All): void {
        const pipelines = this.pipelines[target];
        let current: GPURenderPipeline | null = null;
        pass.setBindGroup(1, this.group);
        pass.setVertexBuffer(0, this.vertices);
        pass.setIndexBuffer(this.indices, "uint32");
        for (const d of this.draws) {
            if (!(d.views & (Seen.Eye << (view == CLOSE ? 1 : view)))) continue;
            if (part != Part.All && part != partOf(d.kind)) continue;
            const pipeline = pipelines[d.kind];
            if (pipeline != current) pass.setPipeline(current = pipeline);
            pass.setVertexBuffer(1, this.visible, (view * this.room + d.offset) * 4);
            pass.drawIndexedIndirect(this.args, (view * this.meshCount + d.mesh) * ARGS * 4);
        }
    }
}
