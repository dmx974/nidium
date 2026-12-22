/*
 * The picture, with WebGPU : the shadow of the sun, the clouds at a quarter of the size, the scene with
 * four samples a pixel (the solids in one instanced draw, the marble that ray traces what it shows, the sky where
 * nothing hides it), then what is worked out on smaller copies of it : ambient occlusion, rays of light, bloom, depth of field and the grade of the world.
 */

import { roundedBox, sphere, octahedron, torus, type Mesh } from "./meshes.ts";
import { createPipelines, bindGroup, type Pipelines } from "./pipelines.ts";
import { createTargets, type Targets } from "./targets.ts";
import { Camera, MarbleUniform, writeSolid, SHADOW, SOLID_FLOATS } from "./uniforms.ts";
import { Effects, MAX_SPARKS } from "./effects.ts";
import { NOISE } from "./shaders/sky.ts";
import type { FrameView } from "./view.ts";
import type { Solid, World } from "../game/world.ts";

const MAX_SOLIDS = 1400, MOTES = 220;
const HALF = [0.6, 0.6, 0.6, 0.6];

interface GpuMesh { vb: GPUBuffer; ib: GPUBuffer | null; count: number }

export class Renderer {
    width = 0;
    height = 0;
    errors = 0;
    readonly effects = new Effects();
    readonly camera = new Camera();

    private device!: GPUDevice;
    private context!: GPUCanvasContext;
    private pipelines!: Pipelines;
    private targets: Targets | null = null;
    private readonly marble = new MarbleUniform();
    private readonly ghost = new MarbleUniform();
    private readonly solidData = new Float32Array(MAX_SOLIDS * SOLID_FLOATS);
    private solidCount = 0;
    private dynamic: Solid[] = [];
    private world: World | null = null;
    private buffers!: Record<"globals" | "marble" | "ghost" | "post" | "solids" | "crystals" | "rings" | "halos" | "sparks", GPUBuffer>;
    private meshes!: Record<"box" | "ball" | "gem" | "ring", GpuMesh>;
    private linear!: GPUSampler;
    private shadowView!: GPUTextureView;
    /* The last pass : straight to the canvas */
    private readonly screen: GPURenderPassColorAttachment = { view: null!, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] };
    private readonly output: GPURenderPassDescriptor = { colorAttachments: [this.screen] };
    private groups!: Record<"solid" | "solidShadow" | "marble" | "marbleShadow" | "ghost" | "gem" | "ring" | "halo" | "spark" | "mote" | "sky", GPUBindGroup>;

    constructor(private readonly canvas: Canvas) {}

    async init(): Promise<void> {
        const gpu = __nidium__.gpu;
        if (!gpu) throw new Error("This demo needs WebGPU");
        const adapter = await gpu.requestAdapter();
        if (!adapter) throw new Error("No graphics adapter for WebGPU");
        const device = this.device = await adapter.requestDevice();
        device.addEventListener("uncapturederror", (e) => {
            this.errors++;
            console.log("[marble] WebGPU: " + e.error.message);
        });
        const format = gpu.getPreferredCanvasFormat();
        this.context = this.canvas.getContext("webgpu", { pixelRatio: Math.min(2, window.devicePixelRatio || 1) });
        this.context.configure({ device, format });
        this.createBuffers();
        this.linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
        const shadow = device.createTexture({ size: [SHADOW, SHADOW], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
        this.shadowView = shadow.createView();
        this.pipelines = createPipelines(device, format);
        this.createGroups(this.bakeNoise());
    }

    private createBuffers(): void {
        const d = this.device, fx = this.effects;
        const buffer = (size: number, usage: number) => d.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
        const U = GPUBufferUsage.UNIFORM, V = GPUBufferUsage.VERTEX;
        this.buffers = {
            globals: buffer(this.camera.globals.byteLength, U),
            marble: buffer(this.marble.data.byteLength, U),
            ghost: buffer(this.marble.data.byteLength, U),
            post: buffer(this.camera.post.byteLength, U),
            solids: buffer(this.solidData.byteLength, V),
            crystals: buffer(fx.crystals.byteLength, V),
            rings: buffer(fx.rings.byteLength, V),
            halos: buffer(fx.halos.byteLength, V),
            sparks: buffer(fx.sparks.byteLength, V)
        };
        const mesh = (data: Mesh): GpuMesh => {
            const vb = buffer(data.vertices.byteLength, V);
            d.queue.writeBuffer(vb, 0, data.vertices);
            if (!data.indices) return { vb, ib: null, count: data.vertices.length / 3 };
            const ib = buffer((data.indices.byteLength + 3) & ~3, GPUBufferUsage.INDEX);
            const padded = new Uint16Array((data.indices.length + 1) & ~1);
            padded.set(data.indices);
            d.queue.writeBuffer(ib, 0, padded);
            return { vb, ib, count: data.indices.length };
        };
        this.meshes = { box: mesh(roundedBox()), ball: mesh(sphere()), gem: mesh(octahedron()), ring: mesh(torus()) };
    }

    /* The noise the clouds are made of, computed once by the GPU */
    private bakeNoise(): GPUTextureView {
        const d = this.device;
        const texture = d.createTexture({ size: [64, 64, 64], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
        const pipeline = d.createComputePipeline({ layout: "auto", compute: { module: d.createShaderModule({ code: NOISE }) } });
        const group = d.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: texture.createView() }] });
        const encoder = d.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(16, 16, 16);
        pass.end();
        d.queue.submit([encoder.finish()]);
        return texture.createView();
    }

    private createGroups(noise: GPUTextureView): void {
        const d = this.device, p = this.pipelines, b = this.buffers;
        const repeat = d.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
        const compare = d.createSampler({ compare: "less", magFilter: "linear", minFilter: "linear" });
        const g: [number, GPUBindingResource] = [0, { buffer: b.globals }], m: [number, GPUBindingResource] = [1, { buffer: b.marble }];
        this.groups = {
            solid: bindGroup(d, p.solid, g, [1, this.shadowView], [2, compare], [3, noise], [4, repeat]),
            solidShadow: bindGroup(d, p.solidShadow, g),
            marble: bindGroup(d, p.marble, g, m, [2, noise], [3, repeat]),
            marbleShadow: bindGroup(d, p.marbleShadow, g, m),
            ghost: bindGroup(d, p.ghost, g, [1, { buffer: b.ghost }]),
            gem: bindGroup(d, p.gem, g),
            ring: bindGroup(d, p.ring, g),
            halo: bindGroup(d, p.halo, g),
            spark: bindGroup(d, p.spark, g),
            mote: bindGroup(d, p.mote, g),
            sky: bindGroup(d, p.sky, g, [1, noise], [2, repeat])
        };
    }

    /* The size the scene is drawn at, in pixels */
    resize(w: number, h: number): void {
        w = Math.max(64, Math.round(w));
        h = Math.max(64, Math.round(h));
        if (w === this.width && h === this.height) return;
        this.width = w;
        this.height = h;
        for (const texture of this.targets?.textures ?? []) texture.destroy();
        this.targets = createTargets(this.device, this.pipelines, this.linear, this.buffers.globals, this.buffers.post, w, h);
    }

    /* The solids of a world, and what only decorates it. All must have their look. */
    setWorld(world: World, scenery: Solid[]): void {
        this.world = world;
        this.dynamic = [];
        let n = 0;
        for (const list of [world.solids, scenery]) {
            for (let i = 0; i < list.length && n < MAX_SOLIDS; i++) {
                const s = list[i];
                if (s.hidden || !s.look) continue;
                s.look.slot = n;
                writeSolid(this.solidData, n++ * SOLID_FLOATS, s, world.t);
                if (s.dynamic) this.dynamic.push(s);
            }
        }
        this.solidCount = n;
        this.device.queue.writeBuffer(this.buffers.solids, 0, this.solidData, 0, n * SOLID_FLOATS);
    }

    render(v: FrameView): void {
        if (!this.targets || !this.world) return;
        this.upload(v);
        const encoder = this.device.createCommandEncoder();
        this.drawShadow(encoder);
        const t = this.targets, p = this.pipelines, g = t.groups;
        this.full(encoder, t.passes.sky, p.sky, this.groups.sky);
        this.drawScene(encoder, v);
        for (let i = 0; i < 4; i++) this.full(encoder, t.passes.down[i], i ? p.down : p.downScene, g.down[i]);
        this.full(encoder, t.passes.occlusion, p.occlusion, g.occlusion);
        if (this.camera.rays > 0.001) this.full(encoder, t.passes.rays, p.rays, g.rays);
        for (let i = 2; i >= 0; i--) this.full(encoder, t.passes.up[i], p.up, g.up[i], HALF);
        this.screen.view = this.context.getCurrentTexture().createView();
        this.full(encoder, this.output, p.composite, g.composite);
        this.device.queue.submit([encoder.finish()]);
    }

    /* What changed since the frame before goes to the GPU */
    private upload(v: FrameView): void {
        const q = this.device.queue, b = this.buffers, fx = this.effects, world = this.world!;
        this.camera.update(v, this.width, this.height);
        q.writeBuffer(b.globals, 0, this.camera.globals);
        q.writeBuffer(b.post, 0, this.camera.post);
        this.marble.update(v.marble, world.solids, world.t);
        q.writeBuffer(b.marble, 0, this.marble.data);
        if (v.ghost) {
            this.ghost.update(v.ghost, [], 0);
            q.writeBuffer(b.ghost, 0, this.ghost.data);
        }
        for (const s of this.dynamic) {
            const at = s.look!.slot * SOLID_FLOATS;
            writeSolid(this.solidData, at, s, world.t);
            q.writeBuffer(b.solids, at * 4, this.solidData, at, SOLID_FLOATS);
        }
        if (v.crystals) q.writeBuffer(b.crystals, 0, fx.crystals, 0, v.crystals * 8);
        if (v.rings) q.writeBuffer(b.rings, 0, fx.rings, 0, v.rings * 12);
        if (v.halos) q.writeBuffer(b.halos, 0, fx.halos, 0, v.halos * 12);
        if (fx.sparkHigh > fx.sparkLow) {
            q.writeBuffer(b.sparks, fx.sparkLow * 48, fx.sparks, fx.sparkLow * 12, (fx.sparkHigh - fx.sparkLow) * 12);
            fx.sparkLow = MAX_SPARKS;
            fx.sparkHigh = 0;
        }
    }

    private drawShadow(encoder: GPUCommandEncoder): void {
        const pass = encoder.beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: { view: this.shadowView, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" }
        });
        pass.setPipeline(this.pipelines.solidShadow);
        pass.setBindGroup(0, this.groups.solidShadow);
        this.drawBoxes(pass);
        pass.setPipeline(this.pipelines.marbleShadow);
        pass.setBindGroup(0, this.groups.marbleShadow);
        this.drawMesh(pass, this.meshes.ball);
        pass.end();
    }

    private drawScene(encoder: GPUCommandEncoder, v: FrameView): void {
        const p = this.pipelines, g = this.groups, b = this.buffers;
        const pass = encoder.beginRenderPass(this.targets!.passes.main);
        const use = (pipeline: GPURenderPipeline, group: GPUBindGroup) => {
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
        };
        use(p.solid, g.solid);
        this.drawBoxes(pass);
        if (v.crystals) {
            use(p.gem, g.gem);
            pass.setVertexBuffer(1, b.crystals);
            this.drawMesh(pass, this.meshes.gem, v.crystals);
        }
        if (v.rings) {
            use(p.ring, g.ring);
            pass.setVertexBuffer(1, b.rings);
            this.drawMesh(pass, this.meshes.ring, v.rings);
        }
        use(p.marble, g.marble);
        this.drawMesh(pass, this.meshes.ball);
        use(p.back, this.targets!.groups.back);
        pass.draw(3);
        if (v.ghost) {
            use(p.ghost, g.ghost);
            this.drawMesh(pass, this.meshes.ball);
        }
        if (v.halos) {
            use(p.halo, g.halo);
            pass.setVertexBuffer(0, b.halos);
            pass.draw(4, v.halos);
        }
        use(p.spark, g.spark);
        pass.setVertexBuffer(0, b.sparks);
        pass.draw(4, MAX_SPARKS);
        use(p.mote, g.mote);
        pass.draw(4, MOTES);
        pass.end();
    }

    private full(encoder: GPUCommandEncoder, target: GPURenderPassDescriptor, pipeline: GPURenderPipeline, group: GPUBindGroup, blend?: number[]): void {
        const pass = encoder.beginRenderPass(target);
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        if (blend) pass.setBlendConstant(blend);
        pass.draw(3);
        pass.end();
    }

    private drawBoxes(pass: GPURenderPassEncoder): void {
        pass.setVertexBuffer(1, this.buffers.solids);
        this.drawMesh(pass, this.meshes.box, this.solidCount);
    }

    private drawMesh(pass: GPURenderPassEncoder, mesh: GpuMesh, instances = 1): void {
        pass.setVertexBuffer(0, mesh.vb);
        if (mesh.ib) {
            pass.setIndexBuffer(mesh.ib, "uint16");
            pass.drawIndexed(mesh.count, instances);
        } else pass.draw(mesh.count, instances);
    }
}
