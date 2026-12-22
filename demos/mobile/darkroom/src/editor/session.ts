/*
    The editor's renderer: the picture being edited, its GPU textures at the size of the screen, and the canvas
    it is shown on. It knows nothing of the interface: settings and view go in, frames and histograms come out.
    Nothing is drawn unless something changed.
*/
import type { Device } from "../gpu/device.ts";
import { Histogram } from "../gpu/histogram.ts";
import type { Pipelines } from "../gpu/pipelines.ts";
import { Rig } from "../gpu/rig.ts";
import type { Source } from "../gpu/textures.ts";
import { invert, layoutOf } from "../model/geometry.ts";
import type { Layout } from "../model/geometry.ts";
import { copy, defaults } from "../model/settings.ts";
import type { Settings } from "../model/settings.ts";
import { View } from "./view.ts";
import type { Box } from "./view.ts";

export interface Display {
    /* The crop tool shows the whole frame, without what is applied after the crop */
    cropping: boolean;
    split: boolean;
    holding: boolean;
    clipping: boolean;
    histogram: boolean;
    /* The mask to tint, -1 for none */
    mask: number;
}

export interface Frame {
    rect: Box;
    layout: Layout;
    splitAt: number;
}

export class Session {
    readonly view = new View();
    /* Where the before/after split is, as a share of the stage */
    split = 0.5;
    settings: Settings = defaults();
    source: Source | null = null;
    display: Display = { cropping: false, split: false, holding: false, clipping: false, histogram: false, mask: -1 };
    frame: Frame | null = null;
    onFrame: (frame: Frame) => void = () => {};
    onHistogram: (bins: Uint32Array) => void = () => {};
    /* Of the last frame, for the measures */
    renderMs = 0;

    private rig: Rig | null = null;
    private canvas: Canvas | null = null;
    private context: GPUCanvasContext | null = null;
    private measure: () => { w: number; h: number } = () => ({ w: 0, h: 0 });
    private readonly histogram: Histogram;
    private readonly uniform: GPUBuffer;
    private screenGroup: GPUBindGroup | null = null;
    private pending = 0;
    private developDirty = true;
    private countDirty = true;
    private fade = 1;
    /* A share of the screen's pixels the preview is developed at, lowered when the GPU is slow */
    private quality = 1;
    /* While a pinch goes on the textures are not made again */
    frozen = false;

    constructor(readonly context3d: Device, readonly pipelines: Pipelines) {
        this.histogram = new Histogram(pipelines);
        this.uniform = pipelines.buffer(64);
    }

    attach(canvas: Canvas, measure: () => { w: number; h: number }): void {
        this.canvas = canvas;
        this.measure = measure;
        this.context = canvas.getContext("webgpu");
        this.context.configure({ device: this.context3d.device, format: this.context3d.format });
        this.invalidate();
    }

    detach(): void {
        this.context?.unconfigure();
        this.canvas = this.context = null;
    }

    open(source: Source): void {
        this.source = source;
        this.view.reset();
        this.split = 0.5;
        this.dropRig();
        this.fade = 0;
        this.change(defaults());
    }

    close(): void {
        this.source = null;
        this.frame = null;
        this.dropRig();
    }

    private dropRig(): void {
        this.rig?.destroy();
        this.rig = null;
        this.screenGroup = null;
    }

    change(settings: Settings): void {
        this.settings = settings;
        this.developDirty = true;
        this.invalidate();
    }

    show(display: Display): void {
        const before = this.display;
        this.display = display;
        if (before.cropping != display.cropping) this.view.reset();
        if (before.cropping != display.cropping || before.mask != display.mask) this.developDirty = true;
        this.countDirty = true;
        this.invalidate();
    }

    invalidate(): void {
        if (!this.pending) this.pending = requestAnimationFrame(() => this.draw());
    }

    /* The layout of what is shown: the crop, or the whole frame while it is being cropped */
    private shown(source: Source): { layout: Layout; settings: Settings } {
        const s = this.settings;
        const layout = layoutOf(s.crop, source.width, source.height);
        if (!this.display.cropping) return { layout, settings: s };
        const whole = { ...layout, width: layout.frameWidth, height: layout.frameHeight, matrix: layout.frame, inverse: invert(layout.frame) };
        return { layout: whole, settings: { ...copy(s), vignette: 0, grain: 0, leak: 0, border: 0, blur: 0, masks: [] } };
    }

    private draw(): void {
        this.pending = 0;
        const { canvas, context, source } = this;
        if (!canvas || !context) return;
        const size = this.measure();
        if (size.w < 2 || size.h < 2) return this.invalidate();
        if (canvas.width != size.w || canvas.height != size.h) {
            canvas.width = size.w;
            canvas.height = size.h;
        }
        const target = context.getCurrentTexture();
        const k = target.width / size.w;
        const gpu = this.context3d.device;
        const encoder = gpu.createCommandEncoder();
        const start = performance.now();
        let rect: Box | null = null, layout: Layout | null = null, developed = false;
        if (source) {
            const shown = this.shown(source);
            layout = shown.layout;
            const margin = this.display.cropping ? 26 : 8;
            rect = this.view.rect(size.w, size.h, layout.width, layout.height, margin);
            const rig = this.fitRig(layout, rect, k);
            if (this.developDirty) {
                rig.render(encoder, shown.settings, source, layout, { mask: this.display.mask });
                this.screenGroup = null;
                this.developDirty = false;
                this.countDirty = true;
                developed = true;
            }
        }
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: "clear", clearValue: [0.043, 0.043, 0.047, 1], storeOp: "store" }] });
        if (rect && this.rig) {
            const d = this.display, splitPx = size.w * this.split * k;
            gpu.queue.writeBuffer(this.uniform, 0, new Float32Array([
                rect.x * k, rect.y * k, rect.w * k, rect.h * k, 0, 0, target.width, target.height, target.width, target.height,
                splitPx, d.holding ? 1 : d.split && !d.cropping ? 2 : 0, d.clipping ? 1 : 0, d.mask >= 0 ? 1 : 0, this.fade, 0
            ]));
            const rig = this.rig;
            this.screenGroup ||= this.pipelines.bind(this.pipelines.screen, { 0: { buffer: this.uniform }, 1: this.pipelines.linear, 2: rig.resultView, 3: rig.view("before") });
            pass.setPipeline(this.pipelines.screen);
            pass.setBindGroup(0, this.screenGroup);
            pass.draw(3);
        }
        pass.end();
        gpu.queue.submit([encoder.finish()]);
        if (developed) this.pace(start);
        if (rect && layout) {
            this.frame = { rect, layout, splitAt: size.w * this.split };
            this.onFrame(this.frame);
        }
        this.count();
        if (this.fade < 1 && source) {
            this.fade = Math.min(1, this.fade + 0.09);
            this.invalidate();
        }
    }

    /* The textures at about the pixels the picture covers on screen, never more than it has */
    private fitRig(layout: Layout, rect: Box, ratio: number): Rig {
        const rig = this.rig;
        const fitted = Math.max(rect.w, rect.h) / this.view.zoom * ratio;
        const wanted = Math.min(Math.max(layout.width, layout.height), fitted * Math.min(this.view.zoom, 2.5) * this.quality, 2600);
        const aspect = layout.width / layout.height;
        const long = Math.max(64, Math.ceil(wanted / 32) * 32);
        const w = aspect >= 1 ? long : Math.max(8, Math.round(long * aspect));
        const h = aspect >= 1 ? Math.max(8, Math.round(long / aspect)) : long;
        if (rig) {
            const same = Math.abs(rig.width / rig.height - aspect) < 0.01;
            if (same && (this.frozen || Math.abs(Math.max(w, h) / Math.max(rig.width, rig.height) - 1) < 0.12)) return rig;
        }
        this.dropRig();
        this.developDirty = true;
        return this.rig = new Rig(this.pipelines, w, h);
    }

    /* Lowers the preview's resolution when a develop takes too long to follow a finger */
    private pace(start: number): void {
        this.context3d.device.queue.onSubmittedWorkDone().then(() => {
            this.renderMs = performance.now() - start;
            if (this.renderMs > 30) this.quality = Math.max(0.55, this.quality - 0.1);
            else if (this.renderMs < 10) this.quality = Math.min(1, this.quality + 0.05);
        });
    }

    private count(): void {
        const rig = this.rig;
        if (!this.display.histogram || !this.countDirty || !rig || !this.histogram.ready) return;
        this.countDirty = false;
        this.histogram.count(rig.resultView, rig.width, rig.height).then((bins) => {
            this.onHistogram(bins);
            if (this.countDirty) this.invalidate();
        });
    }
}
