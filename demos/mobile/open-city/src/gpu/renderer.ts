/*
 * Draws a scene (src/gpu/scene.ts) in the canvas. The order of a frame: the sky, what each view sees, the shadows, a face
 * of the environment, the scene, then the picture made of it.
 */
import type { City } from "../world/city.ts";
import { CarPass } from "./car-pass.ts";
import { CityPass, Part } from "./city-pass.ts";
import { EffectsPass } from "./effects-pass.ts";
import { ENVIRONMENT_SIZE, Environment } from "./environment.ts";
import { DEPTH, Gpu } from "./gpu.ts";
import type { Catalog } from "./meshes/catalog.ts";
import { Mipmaps } from "./mipmaps.ts";
import { PeoplePass } from "./people-pass.ts";
import { makePictures } from "./pictures.ts";
import { Target } from "./pipelines.ts";
import type { Shown } from "./composite.ts";
import { Post } from "./post.ts";
import { Probes } from "./probes.ts";
import { DEFAULT_RECONSTRUCTION, networkOf, QualityControl, Reconstruction } from "./quality.ts";
import type { Quality } from "./quality.ts";
import type { Scene } from "./scene.ts";
import { SceneGroup } from "./scene-group.ts";
import { Sky } from "./sky.ts";
import { destroyTargets, outputTargets, sceneTargets } from "./targets.ts";
import type { OutputTargets, SceneTargets } from "./targets.ts";
import { TerrainPass } from "./terrain-pass.ts";
import { Timings } from "./timings.ts";
import { CASCADES, CLOSE, ENVIRONMENT, EYE, Views, VIEWS, cascadeView } from "./views.ts";

const SHADOW_SIZE = 1536;

interface Passes { readonly city: CityPass; readonly terrain: TerrainPass; readonly cars: CarPass; readonly people: PeoplePass; readonly effects: EffectsPass }

/* A picture as it was shown, RGBA */
/* About as many as a start asks for (they come in waves): what the progress is told from */
const PIPELINES = 72;

export interface Picture { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }

export interface Inside {
    readonly gpu: Gpu; readonly post: Post; readonly targets: SceneTargets; readonly output: OutputTargets;
    /* Where the last frame looked in its pixels, in uv */
    readonly jitter: readonly [number, number];
    /* x, y: where in the pixel, -0.5 to 0.5. What it returns is to be submitted */
    drawAgain(targets: SceneTargets, scene: Scene, x: number, y: number, turn: number): GPUCommandEncoder;
}

/* The pixels of a point: 2 at most, a phone with 3 would have to fill more than twice as many for what nobody sees */
const pixelRatio = (): number => Math.min(2, window.devicePixelRatio || 1);

/* How many frames each map of the shadows is kept for: views.ts says when they are drawn */
const WAITS = [1, 2, 6, 1] as const, BRISK_WAITS = [1, 4, 16, 1] as const;

export class Renderer {
    readonly quality = new QualityControl();
    /* Left of it (0 to 1 of the width) the picture shows what was drawn, right of it what is made of it; -1 without */
    split = -1;
    private reconstruction = DEFAULT_RECONSTRUCTION;
    private wantedPicture: ((picture: Picture) => void) | null = null;
    private readonly shadows: GPUTextureView[];
    private targets: SceneTargets | null = null;
    private output: OutputTargets | null = null;
    private readonly spotNumbers = new Float32Array(4);
    private readonly shown: Shown = { pixelRatio: 1, minimap: true, sharpen: 0, split: -1 };

    static async create(canvas: Canvas, catalog: Catalog, city: City, progress: (done: number) => void): Promise<Renderer> {
        const gpu = await Gpu.open(), context = canvas.getContext("webgpu", { pixelRatio: pixelRatio() }), format = gpu.canvasFormat;
        context.configure({ device: gpu.device, format });
        gpu.onMade = (made, asked) => progress(made / Math.max(asked, PIPELINES));
        const made = Mipmaps.create(gpu), views = new Views(gpu, SHADOW_SIZE, ENVIRONMENT_SIZE), group = new SceneGroup(gpu, views), timings = new Timings(gpu);
        const [mipmaps, sky, environment, pictures, probes] = await Promise.all([
            made, Sky.create(gpu), Environment.create(gpu, made), makePictures(gpu, made, city), Probes.create(gpu, city)
        ]);
        const shadows = gpu.texture("shadows", SHADOW_SIZE, SHADOW_SIZE, DEPTH, { layers: CASCADES, usage: GPUTextureUsage.RENDER_ATTACHMENT });
        group.fill(sky, environment, shadows, pictures, city.lamps, probes);
        const buildings = new CityPass(gpu, catalog, city.instances, pictures.materials, city.occluders);
        const cars = new CarPass(gpu, buildings.horizon), people = new PeoplePass(gpu, mipmaps);
        const passes: Passes = {
            city: buildings, terrain: new TerrainPass(gpu, pictures.waves, pictures.materials), cars,
            people, effects: new EffectsPass(gpu, cars.cars, people.people)
        };
        const [post] = await Promise.all([Post.create(gpu, group, format, pictures.map, timings), ...Object.values(passes).map((pass) => pass.prepare(group))]);
        gpu.onMade = null;
        return new Renderer(gpu, context, views, group, sky, environment, probes, shadows, passes, post, timings);
    }

    private constructor(
        private readonly gpu: Gpu, private readonly context: GPUCanvasContext, private readonly views: Views,
        private readonly group: SceneGroup, private readonly sky: Sky, private readonly environment: Environment,
        private readonly probes: Probes, shadows: GPUTexture, private readonly passes: Passes, private readonly post: Post, private readonly clock: Timings
    ) {
        this.shadows = Array.from({ length: CASCADES }, (_, i) => shadows.createView({ dimension: "2d", baseArrayLayer: i, arrayLayerCount: 1 }));
    }

    setQuality(level: Quality): void {
        this.quality.level = level;
        this.forgetTargets();
        this.chooseNetwork();
    }

    private chooseNetwork(): void {
        void this.post.useNetwork(this.reconstruction == Reconstruction.Neural ? networkOf(this.quality.level) : null);
    }

    setReconstruction(reconstruction: Reconstruction): void {
        this.reconstruction = reconstruction;
        this.chooseNetwork();
        this.quality.settle();
    }

    /* Measures how long the GPU spends in each pass, told by timings */
    measureTimes(on: boolean): void {
        this.clock.on = on;
        this.clock.forget();
    }

    get timings(): string[] {
        return this.clock.lines;
    }

    /* The next picture as it's shown, without the minimap */
    capture(): Promise<Picture> {
        return new Promise((resolve) => { this.wantedPicture = resolve; });
    }

    /* The size the scene is drawn in, for who wants to know */
    get resolution(): string {
        return this.targets ? `${this.targets.width} x ${this.targets.height}` : "";
    }

    render(scene: Scene, milliseconds: number): void {
        const { gpu, views, passes, sky, post, clock } = this, picture = this.context.getCurrentTexture();
        if (this.quality.measure(milliseconds)) this.forgetTargets();
        const targets = this.fitTargets(picture.width, picture.height, scene);
        const encoder = gpu.device.createCommandEncoder({ label: "frame" });
        clock.begin();
        views.detail = this.quality.detail;
        passes.cars.setDetail(this.quality.detail); passes.cars.look(scene, targets.height);
        passes.terrain.look(scene, targets.width / targets.height, this.quality.detail);
        views.alone = this.reconstruction == Reconstruction.Off;
        views.brisk = this.quality.pace.period < 10;
        passes.city.horizon.turn(scene, targets.width, targets.height, views.brisk ? BRISK_WAITS : WAITS, milliseconds);

        sky.update(encoder, scene, clock);
        views.update(scene, targets.width, targets.height, sky.cloudTime);
        if (views.probesDue) this.probes.update(encoder, scene, sky.cloudTime, clock, this.quality.detail == 0 && !views.brisk ? 0.5 : 1);
        this.sendSpots(scene);
        passes.cars.send(scene);
        passes.people.send(scene, targets.width / targets.height);
        passes.effects.send(scene);

        const wanted = (view: number): boolean => view == EYE || (view == ENVIRONMENT && views.faceDue) || view == CLOSE || views.due[view - 1];
        passes.city.findVisible(encoder, views, wanted);
        passes.cars.findVisible(encoder, views, scene.carCount, wanted);
        this.drawShadows(encoder);
        if (views.faceDue) this.environment.draw(encoder, views.face, clock, (pass) => {
            pass.setBindGroup(0, this.group.environment, [views.offset(ENVIRONMENT)]);
            passes.city.draw(pass, ENVIRONMENT, Target.Environment);
            passes.terrain.draw(pass, Target.Environment);
        });
        this.drawScene(encoder, targets);
        post.combine(encoder, this.quality.reflections, (pass) => this.drawEffects(pass, scene));
        post.reconstruct(encoder, scene);
        const { shown } = this, taken = this.wantedPicture != null;
        shown.pixelRatio = pixelRatio(); shown.minimap = !taken; shown.split = taken ? -1 : this.split;
        shown.sharpen = this.reconstruction == Reconstruction.Off ? 0 : post.hasNetwork ? 0.15 : 0.45;
        post.prepareShow(scene, shown);
        const given = taken ? this.takePicture(encoder, picture.width, picture.height) : null;
        post.show(encoder, picture.createView());
        clock.end(encoder);
        gpu.device.queue.submit([encoder.finish()]);
        clock.collect();
        given?.();
        scene.cut = scene.sky.jump = false;
    }

    /* What the tools that train the network need: the last frame drawn once more in targets of any size (see tools/) */
    get inside(): Inside {
        const { gpu, post } = this;
        return { gpu, post, targets: this.targets!, output: this.output!, jitter: this.views.jitter, drawAgain: (targets, scene, x, y, turn) => {
            const encoder = gpu.device.createCommandEncoder({ label: "once more" });
            this.views.again(targets.width, targets.height, x, y, turn);
            this.drawScene(encoder, targets);
            post.combine(encoder, true, (pass) => this.drawEffects(pass, scene));
            return encoder;
        } };
    }

    private drawShadows(encoder: GPUCommandEncoder): void {
        const { views, passes, group } = this;
        for (let i = 0; i < CASCADES; i++) {
            if (!views.due[i]) continue;
            const view = cascadeView(i), pass = encoder.beginRenderPass({
                ...this.clock.of("shadows"), colorAttachments: [],
                depthStencilAttachment: { view: this.shadows[i], depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" }
            });
            pass.setBindGroup(0, group.depth, [views.offset(view)]);
            if (view < VIEWS) {
                passes.city.draw(pass, view, Target.Shadow);
                passes.cars.draw(pass, view);
            }
            if (i != 2) passes.people.draw(pass, true, i);
            pass.end();
        }
    }

    private drawScene(encoder: GPUCommandEncoder, targets: SceneTargets): void {
        const { passes } = this, color = (texture: GPUTexture): GPURenderPassColorAttachment => ({ view: texture.createView(), loadOp: "clear", storeOp: "store" });
        const pass = encoder.beginRenderPass({
            ...this.clock.of("scene"), colorAttachments: [color(targets.color), color(targets.normals), color(targets.velocity), color(targets.base)],
            depthStencilAttachment: { view: targets.depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" }
        });
        pass.setBindGroup(0, this.group.main, [0]);
        /* What can leave pixels out is shaded before it's known to be hidden: after what hides it */
        passes.city.draw(pass, EYE, Target.Eye, Part.Solid);
        passes.terrain.draw(pass, Target.Eye, Part.Solid);
        passes.cars.draw(pass, EYE);
        passes.people.draw(pass, false);
        passes.city.draw(pass, EYE, Target.Eye, Part.Cut);
        passes.terrain.draw(pass, Target.Eye, Part.Cut);
        pass.end();
    }

    private drawEffects(pass: GPURenderPassEncoder, scene: Scene): void {
        pass.setBindGroup(0, this.group.main, [0]);
        this.passes.cars.drawGlass(pass);
        this.passes.effects.draw(pass, scene);
    }

    /* Draws the picture once more in a texture that can be read: what it gives reads it once the frame was submitted */
    private takePicture(encoder: GPUCommandEncoder, width: number, height: number): () => void {
        const { gpu, wantedPicture } = this, row = Math.ceil(width * 4 / 256) * 256;
        const texture = gpu.texture("photograph", width, height, gpu.canvasFormat, { usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
        const buffer = gpu.device.createBuffer({ label: "photograph", size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        this.wantedPicture = null;
        this.post.show(encoder, texture.createView());
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
        return () => void buffer.mapAsync(GPUMapMode.READ).then(() => {
            const from = new Uint8Array(buffer.getMappedRange()), data = new Uint8ClampedArray(width * height * 4), swapped = gpu.canvasFormat == "bgra8unorm";
            for (let y = 0; y < height; y++) data.set(from.subarray(y * row, y * row + width * 4), y * width * 4);
            if (swapped) for (let i = 0; i < data.length; i += 4) { const b = data[i]; data[i] = data[i + 2]; data[i + 2] = b; }
            texture.destroy();
            buffer.destroy();
            wantedPicture?.({ width, height, data });
        });
    }

    private sendSpots(scene: Scene): void {
        const { queue } = this.gpu.device;
        this.spotNumbers[0] = scene.spotCount;
        queue.writeBuffer(this.group.spots, 0, this.spotNumbers);
        if (scene.spotCount) queue.writeBuffer(this.group.spots, 16, scene.spots, 0, scene.spotCount * 12);
    }

    private forgetTargets(): void {
        if (this.targets) destroyTargets(this.targets);
        this.targets = null;
    }

    private fitTargets(width: number, height: number, scene: Scene): SceneTargets {
        const size = this.quality.sceneSize(width, height), shown = { width: size.width * 2, height: size.height * 2 };
        const { targets, output } = this;
        if (targets && output && targets.width == size.width && targets.height == size.height && output.width == shown.width && output.height == shown.height) return targets;
        if (targets) destroyTargets(targets);
        const made = this.targets = sceneTargets(this.gpu, size.width, size.height);
        if (!output || output.width != shown.width || output.height != shown.height) {
            if (output) destroyTargets(output);
            this.output = outputTargets(this.gpu, shown.width, shown.height);
            scene.cut = true;
        }
        this.post.resize(made, this.output!);
        return made;
    }
}

