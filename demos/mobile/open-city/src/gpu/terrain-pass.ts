/*
 * What is behind the city: the ground, the sea and the sky, drawn after it, where nothing hides them.
 */
import type { Gpu } from "./gpu.ts";
import { STUFF_SLOTS, stuffResources } from "./materials.ts";
import type { Materials } from "./materials.ts";
import { buildGround, buildSea, buildSurf } from "./meshes/terrain.ts";
import { Part } from "./city-pass.ts";
import type { FlatMesh } from "./meshes/terrain.ts";
import { Target, scenePipeline } from "./pipelines.ts";
import type { Scene } from "./scene.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_GROUND } from "./shaders/ground.ts";
import { WGSL_SKY } from "./shaders/sky.ts";
import { WGSL_WATER } from "./shaders/water.ts";

interface Surface { readonly vertices: GPUBuffer; readonly indices: GPUBuffer; readonly count: number }
interface Surf extends Surface { readonly rows: Float32Array; readonly perRow: number }

/* Where the surf is along x, in the shader of the water: from the open sea to the beach */
const SURF_X0 = -147, SURF_X1 = -69;

const POINTS: GPUVertexBufferLayout = { arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] };

export class TerrainPass {
    private readonly ground: Surface;
    private readonly sea: Surface;
    /* For a phone, then for the others */
    private readonly surfs: readonly Surf[];
    private surf: Surf;
    /* The part of its indices that is seen */
    private surfFirst = 0;
    private surfCount: number;
    private readonly waves: GPUBindGroup;
    private readonly waveLayout: GPUBindGroupLayout;
    private readonly stuff: GPUBindGroup;
    private readonly stuffLayout: GPUBindGroupLayout;
    private pipelines!: Record<"ground" | "sea" | "sky" | "groundAround" | "skyAround", GPURenderPipeline>;

    constructor(private readonly gpu: Gpu, waves: GPUTexture, materials: Materials) {
        const upload = (label: string, mesh: FlatMesh): Surface => ({
            vertices: gpu.buffer(label, mesh.points.byteLength, GPUBufferUsage.VERTEX, mesh.points),
            indices: gpu.buffer(label, mesh.indices.byteLength, GPUBufferUsage.INDEX, mesh.indices),
            count: mesh.indices.length
        });
        this.ground = upload("ground", buildGround());
        this.sea = upload("sea", buildSea());
        this.surfs = [2.4, 1].map((fine) => {
            const mesh = buildSurf(fine);
            return { ...upload("surf", mesh), rows: mesh.rows, perRow: mesh.indices.length / (mesh.rows.length - 1) };
        });
        this.surf = this.surfs[1];
        this.surfCount = this.surf.count;
        this.waveLayout = gpu.layout("waves", GPUShaderStage.FRAGMENT, ["texture", ...STUFF_SLOTS]);
        this.waves = gpu.group("waves", this.waveLayout, [waves.createView(), ...stuffResources(materials)]);
        this.stuffLayout = gpu.layout("materials of the ground", GPUShaderStage.FRAGMENT, STUFF_SLOTS);
        this.stuff = gpu.group("materials of the ground", this.stuffLayout, stuffResources(materials));
    }

    async prepare(scene: SceneGroup): Promise<void> {
        const { gpu } = this, layouts = [scene.layout], buffers = [POINTS];
        const [ground, sea, sky, groundAround, skyAround] = await Promise.all([
            scenePipeline(gpu, { label: "ground", code: WGSL_GROUND, target: Target.Eye, layouts: [scene.layout, this.stuffLayout], buffers }),
            scenePipeline(gpu, { label: "sea", code: WGSL_WATER, target: Target.Eye, layouts: [scene.layout, this.waveLayout], buffers }),
            scenePipeline(gpu, { label: "sky", code: WGSL_SKY, target: Target.Eye, layouts, behind: true }),
            scenePipeline(gpu, { label: "ground", code: WGSL_GROUND, target: Target.Environment, layouts: [scene.layout, this.stuffLayout], buffers }),
            scenePipeline(gpu, { label: "sky", code: WGSL_SKY, target: Target.Environment, layouts, behind: true })
        ]);
        this.pipelines = { ground, sea, sky, groundAround, skyAround };
    }

    /* Before a frame: which rows of the surf the eye has in its picture, whose width is aspect times its height */
    look(scene: Scene, aspect: number, detail: number): void {
        const { eye, forward, fov } = scene, surf = this.surf = this.surfs[Math.min(detail, 1)], { rows } = surf;
        /* From above or below the sides of the picture say little: everything is drawn then */
        const flat = Math.hypot(forward.x, forward.z), tall = Math.tan(fov / 2);
        /* A picture that looks down or up is wider at one of its ends */
        const half = Math.min(1.5, Math.atan(tall * aspect / Math.max(0.2, flat - Math.abs(forward.y) * tall)) + 0.10);
        let first = 0, last = rows.length - 1;
        if (flat > 0.8) {
            const x = forward.x / flat, z = forward.z / flat, s = Math.sin(half), c = Math.cos(half), a = SURF_X0 - eye.x, b = SURF_X1 - eye.x;
            /* Outside of the left side, or of the right one, with both ends */
            const hidden = (d: number): boolean => {
                const l = d * (z * s - x * c), r = d * (z * s + x * c), lx = x * s + z * c, rx = x * s - z * c;
                return Math.max(a * lx, b * lx) + l < 0 || Math.max(a * rx, b * rx) + r < 0;
            };
            while (first < last && hidden(rows[first])) first++;
            while (last > first && hidden(rows[last])) last--;
            if (first < last) { first = Math.max(0, first - 1); last = Math.min(rows.length - 1, last + 1); }
        }
        this.surfFirst = first * surf.perRow;
        this.surfCount = (last - first) * surf.perRow;
    }

    /* Solid: the ground. Cut: the sea, that lets the sand through at its edge, and the sky */
    draw(pass: GPURenderPassEncoder, target: Target.Eye | Target.Environment, part = Part.All): void {
        const eye = target == Target.Eye, p = this.pipelines;
        if (part != Part.Cut) {
            pass.setBindGroup(1, this.stuff);
            this.surface(pass, eye ? p.ground : p.groundAround, this.ground);
        }
        if (part == Part.Solid) return;
        if (eye) {
            pass.setBindGroup(1, this.waves);
            if (this.surfCount) this.surface(pass, p.sea, this.surf, this.surfFirst, this.surfCount);
            this.surface(pass, p.sea, this.sea);
        }
        pass.setPipeline(eye ? p.sky : p.skyAround);
        pass.draw(3);
    }

    private surface(pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, surface: Surface, first = 0, count = surface.count): void {
        pass.setPipeline(pipeline);
        pass.setVertexBuffer(0, surface.vertices);
        pass.setIndexBuffer(surface.indices, "uint32");
        pass.drawIndexed(count, 1, first);
    }
}
