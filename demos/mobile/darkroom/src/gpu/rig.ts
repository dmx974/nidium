/*
    The textures of one size of one edit, and the passes between them. The preview, the thumbnails and the
    export are rigs drawn by the same passes, so what is exported is what was seen.
*/
import { sampleCurve } from "../model/curve.ts";
import type { Layout } from "../model/geometry.ts";
import type { Settings } from "../model/settings.ts";
import { BrushLayer } from "./brush.ts";
import type { Pipelines } from "./pipelines.ts";
import { texture } from "./textures.ts";
import type { Source } from "./textures.ts";
import { UNIFORM_FLOATS, writeUniforms } from "./uniforms.ts";
import type { DevelopOptions } from "./uniforms.ts";

type Name = "base" | "dev" | "before" | "denoised" | "focused" | "soft" | "g1" | "g2" | "guide" | "c1" | "wide" | "brush";

export class Rig {
    private readonly textures = new Map<Name, GPUTexture>();
    private readonly views = new Map<Name, GPUTextureView>();
    private readonly groups = new Map<string, GPUBindGroup>();
    private readonly buffers: GPUBuffer[] = [];
    private readonly uniforms = new Float32Array(UNIFORM_FLOATS);
    private readonly curveData = new Float32Array(1024);
    private readonly geomUniform: GPUBuffer;
    private readonly devUniform: GPUBuffer;
    private readonly denoiseUniform: GPUBuffer;
    private readonly focusUniform: GPUBuffer;
    private readonly curveBuffer: GPUBuffer;
    private readonly brush: BrushLayer;
    private readonly statSteps: [GPUBindGroup, GPUTextureView][];
    private geometryKey = "";
    private sourceId = "";
    private noiseKey = -1;
    private curveKey = "";
    /* The texture that has the last render */
    result: "dev" | "focused" = "dev";

    constructor(private readonly pipelines: Pipelines, readonly width: number, readonly height: number) {
        const fit = (long: number): [number, number] => {
            const k = Math.min(1, long / Math.max(width, height));
            return [Math.max(2, Math.round(width * k)), Math.max(2, Math.round(height * k))];
        };
        const [sw, sh] = fit(384), [bw, bh] = fit(900);
        for (const name of ["base", "dev"] as Name[]) this.make(name, width, height);
        this.make("before", width, height, "rgba8unorm");
        for (const name of ["g1", "g2", "guide", "c1", "wide"] as Name[]) this.make(name, sw, sh);
        this.make("brush", bw, bh, "rgba8unorm");
        this.make("soft", bw, bh);

        const buffer = (size: number, usage?: number) => {
            const b = pipelines.buffer(size, usage);
            this.buffers.push(b);
            return b;
        };
        this.geomUniform = buffer(48);
        this.devUniform = buffer(UNIFORM_FLOATS * 4);
        this.denoiseUniform = buffer(16);
        this.focusUniform = buffer(32);
        this.curveBuffer = buffer(4096, GPUBufferUsage.STORAGE);
        this.brush = new BrushLayer(pipelines, this.textures.get("brush")!, this.view("brush"));

        const stat = (mode: number, step: number[], src: Name, target: Name): [GPUBindGroup, GPUTextureView] => {
            const b = buffer(16);
            pipelines.gpu.queue.writeBuffer(b, 0, new Float32Array([step[0], step[1], mode, 0]));
            return [pipelines.bind(pipelines.stats, { 0: { buffer: b }, 1: pipelines.linear, 2: this.view(src) }), this.view(target)];
        };
        const x = [1.4 / sw, 0], y = [0, 1.4 / sh], down = [0.25 / sw, 0.25 / sh];
        this.statSteps = [
            stat(0, down, "base", "g1"), stat(2, x, "g1", "g2"), stat(2, y, "g2", "g1"), stat(3, x, "g1", "g2"),
            stat(2, x, "g2", "g1"), stat(2, y, "g1", "guide"),
            stat(1, down, "base", "c1"), stat(2, x, "c1", "g2"), stat(2, y, "g2", "wide")
        ];
    }

    private make(name: Name, width: number, height: number, format?: GPUTextureFormat): void {
        const t = texture(this.pipelines.gpu, width, height, format);
        this.textures.set(name, t);
        this.views.set(name, t.createView());
    }

    /* A texture only some edits need, made when first wanted */
    private extra(name: Name): GPUTextureView {
        if (!this.views.has(name)) this.make(name, this.width, this.height);
        return this.view(name);
    }

    view(name: Name): GPUTextureView {
        return this.views.get(name)!;
    }

    private group(key: string, make: () => GPUBindGroup): GPUBindGroup {
        let g = this.groups.get(key);
        if (!g) this.groups.set(key, g = make());
        return g;
    }

    /* Records the passes the edit needs. One render per submit: the uniforms are written here */
    render(encoder: GPUCommandEncoder, s: Settings, source: Source, layout: Layout, options: DevelopOptions = {}): void {
        const p = this.pipelines, queue = p.gpu.queue;
        this.geometry(encoder, source, layout);
        const noisy = s.noise > 0;
        if (noisy && this.noiseKey != s.noise) {
            this.noiseKey = s.noise;
            const k = s.noise / 100;
            const reach = Math.max(1, Math.round(Math.max(this.width, this.height) / 1600));
            queue.writeBuffer(this.denoiseUniform, 0, new Float32Array([reach, 0, 0.03 + 0.13 * k, Math.min(1, k * 1.6)]));
            p.pass(encoder, p.denoise, this.group("denoise", () => p.bind(p.denoise, { 0: { buffer: this.denoiseUniform }, 1: this.view("base") })), this.extra("denoised"));
        }
        const sourceLong = Math.max(source.width, source.height);
        this.brush.paint(encoder, s.masks, sourceLong, layout);
        this.curves(s);
        writeUniforms(this.uniforms, s, this.width, this.height, sourceLong, layout, options);
        queue.writeBuffer(this.devUniform, 0, this.uniforms);
        const develop = this.group(noisy ? "developClean" : "develop", () => p.bind(p.develop, {
            0: { buffer: this.devUniform }, 1: p.linear, 2: this.view(noisy ? "denoised" : "base"),
            3: this.view("guide"), 4: this.view("wide"), 5: this.view("brush"), 6: { buffer: this.curveBuffer }
        }));
        p.pass(encoder, p.develop, develop, this.view("dev"));
        this.result = s.blur ? this.focus(encoder, s) : "dev";
    }

    /* The source through the crop, its "before" and its statistics: only when the framing changes */
    private geometry(encoder: GPUCommandEncoder, source: Source, layout: Layout): void {
        const key = source.id + " " + layout.matrix.join(",");
        if (key == this.geometryKey) return;
        this.geometryKey = key;
        this.noiseKey = -1;
        const p = this.pipelines, m = layout.matrix;
        p.gpu.queue.writeBuffer(this.geomUniform, 0, new Float32Array([m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0]));
        if (this.sourceId != source.id) {
            this.sourceId = source.id;
            this.groups.set("geometry", p.bind(p.geometry, { 0: { buffer: this.geomUniform }, 1: p.linear, 2: source.view }));
        }
        p.pass(encoder, p.geometry, this.groups.get("geometry")!, this.view("base"));
        p.pass(encoder, p.encode, this.group("encode", () => p.bind(p.encode, { 0: p.linear, 1: this.view("base") })), this.view("before"));
        for (const [group, target] of this.statSteps) p.pass(encoder, p.stats, group, target);
    }

    private curves(s: Settings): void {
        const key = JSON.stringify(s.curves);
        if (key == this.curveKey) return;
        this.curveKey = key;
        for (let c = 0; c < 4; c++) sampleCurve(s.curves[c], this.curveData, c, 4);
        this.pipelines.gpu.queue.writeBuffer(this.curveBuffer, 0, this.curveData);
    }

    private focus(encoder: GPUCommandEncoder, s: Settings): "focused" {
        const p = this.pipelines;
        const out = this.extra("focused");
        p.gpu.queue.writeBuffer(this.focusUniform, 0, new Float32Array([s.blurX, s.blurY, s.blurAngle, s.blurSize / 100,
            s.blurAmount / 100, s.blur, this.width / this.height, 0]));
        const uniform = { buffer: this.focusUniform };
        p.pass(encoder, p.focusBlur, this.group("blur", () => p.bind(p.focusBlur, { 0: uniform, 1: p.linear, 2: this.view("dev") })), this.view("soft"));
        p.pass(encoder, p.focusMix, this.group("mix", () => p.bind(p.focusMix, { 0: uniform, 1: p.linear, 2: this.view("dev"), 3: this.view("soft") })), out);
        return "focused";
    }

    get resultView(): GPUTextureView {
        return this.view(this.result);
    }

    destroy(): void {
        for (const t of this.textures.values()) t.destroy();
        for (const b of this.buffers) b.destroy();
        this.brush.destroy();
    }
}
