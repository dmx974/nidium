/*
 * What is behind the city: the ground, the sea and the sky, drawn after it, where nothing hides them.
 */
import type { Gpu } from "./gpu.ts";
import { STUFF_SLOTS, stuffResources } from "./materials.ts";
import type { Materials } from "./materials.ts";
import { buildGround, buildSea, buildSurf } from "./meshes/terrain.ts";
import type { FlatMesh } from "./meshes/terrain.ts";
import { Target, scenePipeline } from "./pipelines.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_GROUND } from "./shaders/ground.ts";
import { WGSL_SKY } from "./shaders/sky.ts";
import { WGSL_WATER } from "./shaders/water.ts";

interface Surface { readonly vertices: GPUBuffer; readonly indices: GPUBuffer; readonly count: number }

const POINTS: GPUVertexBufferLayout = { arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] };

export class TerrainPass {
    private readonly ground: Surface;
    private readonly sea: Surface;
    private readonly surf: Surface;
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
        this.surf = upload("surf", buildSurf());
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

    draw(pass: GPURenderPassEncoder, target: Target.Eye | Target.Environment): void {
        const eye = target == Target.Eye, p = this.pipelines;
        pass.setBindGroup(1, this.stuff);
        this.surface(pass, eye ? p.ground : p.groundAround, this.ground);
        if (eye) {
            pass.setBindGroup(1, this.waves);
            this.surface(pass, p.sea, this.surf);
            this.surface(pass, p.sea, this.sea);
        }
        pass.setPipeline(eye ? p.sky : p.skyAround);
        pass.draw(3);
    }

    private surface(pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, surface: Surface): void {
        pass.setPipeline(pipeline);
        pass.setVertexBuffer(0, surface.vertices);
        pass.setIndexBuffer(surface.indices, "uint32");
        pass.drawIndexed(surface.count);
    }
}
