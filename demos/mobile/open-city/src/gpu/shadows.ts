/*
 * The maps of the shadows, one per cascade of views.ts. Most of what the near one has never moves, and has the most triangles
 * (the leaves): it's drawn once in a few frames in a map of its own, which each frame starts from before the cars and the people.
 */
import type { CarPass } from "./car-pass.ts";
import type { CityPass } from "./city-pass.ts";
import { DEPTH } from "./gpu.ts";
import type { Gpu } from "./gpu.ts";
import type { PeoplePass } from "./people-pass.ts";
import { Target } from "./pipelines.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_KEPT } from "./shaders/shadows.ts";
import type { Timings } from "./timings.ts";
import { CASCADES, VIEWS, cascadeView } from "./views.ts";
import type { Views } from "./views.ts";

export const SHADOW_SIZE = 1536;

interface Casting { readonly city: CityPass; readonly cars: CarPass; readonly people: PeoplePass }

export class Shadows {
    readonly maps: GPUTexture;
    private readonly layers: readonly GPUTextureView[];
    private readonly kept: GPUTextureView;
    private readonly layout: GPUBindGroupLayout;
    private readonly group: GPUBindGroup;
    private copy!: GPURenderPipeline;

    constructor(private readonly gpu: Gpu) {
        this.maps = gpu.texture("shadows", SHADOW_SIZE, SHADOW_SIZE, DEPTH, { layers: CASCADES, usage: GPUTextureUsage.RENDER_ATTACHMENT });
        this.layers = Array.from({ length: CASCADES }, (_, i) => this.maps.createView({ dimension: "2d", baseArrayLayer: i, arrayLayerCount: 1 }));
        this.kept = gpu.target("shadows that stay", SHADOW_SIZE, SHADOW_SIZE, DEPTH).createView();
        this.layout = gpu.layout("shadows that stay", GPUShaderStage.FRAGMENT, ["depth"]);
        this.group = gpu.group("shadows that stay", this.layout, [this.kept]);
    }

    async prepare(): Promise<void> {
        const { gpu } = this, module = gpu.module(WGSL_KEPT, "shadows that stay");
        this.copy = await gpu.count(gpu.device.createRenderPipelineAsync({
            label: "shadows that stay", layout: gpu.device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
            vertex: { module, entryPoint: "quad" }, fragment: { module, entryPoint: "fs", targets: [] },
            depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: "always" }
        }));
    }

    draw(encoder: GPUCommandEncoder, views: Views, scene: SceneGroup, casting: Casting, timings: Timings): void {
        if (views.keeps && views.stillDue) {
            const pass = this.begin(encoder, this.kept, timings);
            this.look(pass, views, scene, 0);
            casting.city.draw(pass, cascadeView(0), Target.Shadow);
            pass.end();
        }
        for (let i = 0; i < CASCADES; i++) {
            if (!views.due[i]) continue;
            const view = cascadeView(i), kept = views.keeps && i == 0, pass = this.begin(encoder, this.layers[i], timings);
            if (kept) {
                /* Not a copy, which a phone would have to load again to draw over it */
                pass.setPipeline(this.copy);
                pass.setBindGroup(0, this.group);
                pass.draw(3);
            }
            this.look(pass, views, scene, i);
            if (view < VIEWS) {
                if (!kept) casting.city.draw(pass, view, Target.Shadow);
                casting.cars.draw(pass, view);
            }
            if (i != 2) casting.people.draw(pass, true, i);
            pass.end();
        }
    }

    private look(pass: GPURenderPassEncoder, views: Views, scene: SceneGroup, cascade: number): void {
        pass.setBindGroup(0, scene.depth, [views.offset(cascadeView(cascade))]);
    }

    private begin(encoder: GPUCommandEncoder, view: GPUTextureView, timings: Timings): GPURenderPassEncoder {
        return encoder.beginRenderPass({
            ...timings.of("shadows"), colorAttachments: [], depthStencilAttachment: { view, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" }
        });
    }
}
