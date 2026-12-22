/*
 * The cars, parked and moving, culled by the GPU as the city is: a draw per type and level of detail, then the glass of
 * the near ones over the picture.
 */
import { CAR_TYPES } from "../physics/car-types.ts";
import type { Gpu } from "./gpu.ts";
import type { Horizon } from "./horizon.ts";
import { CarLibrary, LEVELS, MADE, WHOLE } from "./car-library.ts";
import { INSTANCE } from "./city-pass.ts";
import { CAR_FLOATS, MAX_CARS } from "./limits.ts";
import { Target, scenePipeline } from "./pipelines.ts";
import type { Scene } from "./scene.ts";
import type { SceneGroup } from "./scene-group.ts";
import { WGSL_CARS, WGSL_CARS_DEPTH } from "./shaders/cars.ts";
import { WGSL_CULL_CARS } from "./shaders/cull.ts";
import { SOLID_VERTEX } from "./solid/mesher.ts";
import { CULL_BYTES, EYE, ENVIRONMENT, VIEWS } from "./views.ts";
import type { Views } from "./views.ts";

const ARGS = 5, TYPES = CAR_TYPES.length, LISTS = TYPES * LEVELS;
const GLASS = TYPES * WHOLE;
/* Cars of one type a view shows at most at a level; storage buffers are bound by steps of 256 bytes */
const ROOM = 256;
/*
 * The eye: a car is drawn with a level as long as a meter of it has more pixels than this, for each level but the last;
 * under the last number it isn't there. A triangle then has a few pixels at any distance and in any picture, and a
 * zoom gets what it shows
 */
const PIXELS: readonly (readonly number[])[] = [
    [1e9, 1e9, 72, 36, 17, 8.5, 4], [500, 170, 62, 31, 14.5, 7.2, 3.6], [330, 110, 50, 25, 12, 6, 3]
];
/* Over how much of its distance a level replaces another */
const FADE = 0.15;
/* The cascades: until how many meters each level goes, then where a car has no shadow. The view right around the player has the limits of the first one */
const SHADOWS: readonly (readonly (readonly number[])[])[] = [
    [[0, 0, 0, 3, 14, 60, 60], [0, 0, 0, 0, 0, 90, 110], [0, 0, 0, 0, 0, 0, 150]],
    [[0, 0, 8, 25, 60, 60, 60], [0, 0, 0, 0, 30, 90, 130], [0, 0, 0, 0, 0, 0, 280]],
    [[0, 7, 25, 60, 60, 60, 60], [0, 0, 0, 20, 60, 130, 130], [0, 0, 0, 0, 0, 0, 280]]
];

/* The vertices of the people */
export const ACTOR: GPUVertexBufferLayout = {
    arrayStride: 24, attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "snorm8x4" },
        { shaderLocation: 2, offset: 16, format: "float32x2" }
    ]
};

interface Drawn { readonly eye: GPURenderPipeline; readonly far: GPURenderPipeline; readonly shadow: GPURenderPipeline; readonly nearShadow: GPURenderPipeline; readonly glass: GPURenderPipeline; readonly cull: GPUComputePipeline }

export class CarPass {
    readonly cars: GPUBuffer;
    private readonly args: GPUBuffer;
    private readonly emptyArgs: GPUBuffer;
    private readonly visible: GPUBuffer;
    private readonly views: GPUBuffer;
    private readonly limits: GPUBuffer;
    private readonly cullLayout: GPUBindGroupLayout;
    private readonly culling: GPUBindGroup;
    private readonly layout: GPUBindGroupLayout;
    private group!: GPUBindGroup;
    private library!: CarLibrary;
    private pipelines!: Drawn;

    private detail = -1;
    private readonly near = new Float32Array(LEVELS + 1);

    constructor(private readonly gpu: Gpu, horizon: Horizon) {
        const storage = GPUBufferUsage.STORAGE, bytes = VIEWS * (LISTS + GLASS) * ARGS * 4;
        this.cars = gpu.buffer("cars", MAX_CARS * CAR_FLOATS * 4, storage);
        this.emptyArgs = gpu.buffer("no cars", bytes, GPUBufferUsage.COPY_SRC);
        this.args = gpu.buffer("car draws", bytes, storage | GPUBufferUsage.INDIRECT);
        this.visible = gpu.buffer("visible cars", VIEWS * LISTS * ROOM * 4, storage | GPUBufferUsage.VERTEX);
        this.views = gpu.uniform("culling of the cars", VIEWS * CULL_BYTES / 4);
        this.limits = gpu.uniform("limits of the cars", VIEWS * 64);
        this.cullLayout = gpu.layout("culling of the cars", GPUShaderStage.COMPUTE, ["read", "write", "write", "view", "view", "uniform", "uniform", "read"]);
        this.culling = gpu.group("culling of the cars", this.cullLayout, [
            { buffer: this.cars }, { buffer: this.args }, { buffer: this.visible }, { buffer: this.views, size: CULL_BYTES }, { buffer: this.limits, size: 32 },
            { buffer: this.views, size: CULL_BYTES }, { buffer: horizon.look }, { buffer: horizon.rays }
        ]);
        this.layout = gpu.layout("cars", GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, ["read", "read"]);
        this.setDetail(1);
    }

    async prepare(scene: SceneGroup): Promise<void> {
        const { gpu, layout } = this, buffers = [SOLID_VERTEX, INSTANCE];
        const [library, eye, far, shadow, nearShadow, glass, cull] = await Promise.all([
            CarLibrary.open(gpu),
            scenePipeline(gpu, { label: "cars", code: WGSL_CARS, target: Target.Eye, layouts: [scene.layout, layout], buffers }),
            /* From further they are closed (tools/cars/arches.ts): what looks away, half of them, would be worked out for nothing */
            scenePipeline(gpu, { label: "far cars", code: WGSL_CARS, target: Target.Eye, layouts: [scene.layout, layout], buffers, cull: "back" }),
            scenePipeline(gpu, { label: "shadows of the cars", code: WGSL_CARS_DEPTH, target: Target.Shadow, layouts: [scene.depthLayout, layout], buffers }),
            scenePipeline(gpu, { label: "shadows of the near cars", code: WGSL_CARS_DEPTH, target: Target.Shadow, layouts: [scene.depthLayout, layout], buffers, fragment: "fsNear" }),
            scenePipeline(gpu, { label: "glass of the cars", code: WGSL_CARS, target: Target.Blend, layouts: [scene.layout, layout], buffers, fragment: "fsGlass" }),
            gpu.compute("culling of the cars", WGSL_CULL_CARS, this.cullLayout)
        ]);
        this.library = library;
        this.group = gpu.group("cars", layout, [{ buffer: this.cars }, { buffer: library.shapes }]);
        this.pipelines = { eye, far, shadow, nearShadow, glass, cull };
        this.sendDraws();
        this.setDetail(this.detail);
    }

    /* What each list draws, for no car yet */
    private sendDraws(): void {
        const empty = new Uint32Array(VIEWS * (LISTS + GLASS) * ARGS), { types, made } = this.library;
        for (let v = 0; v < VIEWS; v++) types.forEach(({ base, levels }, type) => {
            [...(made ? made[type].ranges : []), ...levels].forEach((r, i, { length }) => {
                const level = LEVELS - length + i, start = level < MADE ? 0 : base;
                empty.set([r.count, 0, r.first, start], (v * LISTS + type * LEVELS + level) * ARGS);
                /* The glass follows what is opaque; it's drawn as often as its level */
                if (level < WHOLE) empty.set([r.glass, 0, r.first + r.count, start], (VIEWS * LISTS + v * GLASS + type * WHOLE + level) * ARGS);
            });
        });
        this.gpu.device.queue.writeBuffer(this.emptyArgs, 0, empty);
    }

    /* 0 for a phone, 2 for a machine that can do more */
    setDetail(detail: number): void {
        if (detail > 0 && this.library) void this.library.refine(() => this.sendDraws());
        if (detail == this.detail) return;
        this.detail = detail;
        const limits = new Float32Array(VIEWS * 64), shadows = SHADOWS[detail];
        for (let v = 0; v < VIEWS; v++) if (v != EYE) limits.set(shadows[v - 1] || shadows[0], v * 64);
        this.gpu.device.queue.writeBuffer(this.limits, 0, limits);
    }

    /* How far each level goes for the eye, in a picture that is so many pixels high */
    look(scene: Scene, height: number): void {
        const { near } = this, pixels = PIXELS[this.detail], focal = height / 2 / Math.tan(scene.fov / 2);
        for (let k = 0; k < LEVELS; k++) near[k] = k < MADE && !this.library.made ? 0 : focal / pixels[k];
        near[LEVELS] = FADE;
        this.gpu.device.queue.writeBuffer(this.limits, 0, near);
    }

    send(scene: Scene): void {
        const { queue } = this.gpu.device;
        /* All of them once, the places no car ever had too: a place that isn't sent is a car of the first type in the middle of the map */
        const count = scene.parkedChanged ? scene.carCount : scene.movingCars;
        scene.parkedChanged = false;
        if (count) queue.writeBuffer(this.cars, 0, scene.cars, 0, count * CAR_FLOATS);
    }

    findVisible(encoder: GPUCommandEncoder, views: Views, count: number, wanted: (view: number) => boolean): void {
        views.sendCulling(this.views, count, TYPES, ROOM);
        encoder.copyBufferToBuffer(this.emptyArgs, 0, this.args, 0, this.args.size);
        const pass = encoder.beginComputePass({ label: "culling of the cars" });
        pass.setPipeline(this.pipelines.cull);
        for (let v = 0; v < VIEWS; v++) {
            if (v == ENVIRONMENT || !wanted(v)) continue;
            pass.setBindGroup(0, this.culling, [v * CULL_BYTES, v * 256]);
            pass.dispatchWorkgroups(Math.ceil(count / 64));
        }
        pass.end();
    }

    draw(pass: GPURenderPassEncoder, view: number): void {
        const eye = view == EYE, { pipelines } = this, shadows = SHADOWS[this.detail], limits = shadows[view - 1] || shadows[0];
        pass.setBindGroup(1, this.group);
        for (let level = this.library.made ? 0 : MADE; level < LEVELS; level++) {
            /* A list that is always empty is no draw */
            if (!eye && !(limits[level] > (level ? limits[level - 1] : 0))) continue;
            pass.setPipeline(eye ? level < WHOLE ? pipelines.eye : pipelines.far : level < WHOLE ? pipelines.nearShadow : pipelines.shadow);
            for (let type = 0; type < TYPES; type++) {
                this.bind(pass, type, level);
                this.drawList(pass, view, type * LEVELS + level, view * LISTS + type * LEVELS + level);
            }
        }
    }

    /* Over the picture: the windows and the lenses of the near ones */
    drawGlass(pass: GPURenderPassEncoder): void {
        pass.setBindGroup(1, this.group);
        pass.setPipeline(this.pipelines.glass);
        for (let level = this.library.made ? 0 : MADE; level < WHOLE; level++) for (let type = 0; type < TYPES; type++) {
            this.bind(pass, type, level);
            this.drawList(pass, EYE, type * LEVELS + level, VIEWS * LISTS + EYE * GLASS + type * WHOLE + level);
        }
    }

    /* The levels of the file are in the same buffers for all the types */
    private bind(pass: GPURenderPassEncoder, type: number, level: number): void {
        const { made, vertices, indices } = this.library;
        if (level >= MADE) {
            if (type) return;
            pass.setVertexBuffer(0, vertices);
            pass.setIndexBuffer(indices, "uint16");
            return;
        }
        pass.setVertexBuffer(0, made![type].vertices);
        pass.setIndexBuffer(made![type].indices, "uint32");
    }

    private drawList(pass: GPURenderPassEncoder, view: number, list: number, args: number): void {
        pass.setVertexBuffer(1, this.visible, (view * LISTS + list) * ROOM * 4, ROOM * 4);
        pass.drawIndexedIndirect(this.args, args * ARGS * 4);
    }
}
