/*
 * The canvas the picture is drawn on, and the loop : frames are drawn as long as something moves, with fewer
 * pixels when they take too long.
 */

import { Renderer } from "./render/renderer.ts";
import { Palette } from "./render/themes.ts";
import { marblePose, type FrameView } from "./render/view.ts";
import type { Quality } from "./game/progress.ts";

const { platform } = require("OS");

/* Seconds a picture takes when it's late, seconds of late pictures before the next ones are smaller, and the smallest scale */
const SLOW = 1 / 50, PATIENCE = 0.6, SMALLEST = 0.4;

/* Returns false when nothing moves anymore : the last picture stays */
export type FrameHandler = (dt: number) => boolean;

export class Stage {
    readonly palette = new Palette();
    readonly view: FrameView = {
        eye: [0, 8, 10], target: [0, 0, 0], up: [0, 1, 0], tanY: 0.7, time: 0, theme: 0, sky: this.palette.now,
        cloudTop: -14, marble: marblePose(), ghost: null, crystals: 0, rings: 0, halos: 0, focus: 12, dof: 0,
        flash: 0, exposure: 1, saturation: 1, aberration: 0
    };
    renderer: Renderer | null = null;
    quality: Quality = "auto";
    frames = 0;

    private canvas: Canvas | null = null;
    private frame: FrameHandler = () => false;
    private running = false;
    private last = 0;
    private scale = platform === "ios" ? 0.7 : 1;
    private rest = 7;
    private slow = 0;
    private fast = 0;
    private width = 402;
    private height = 874;

    async attach(parent: NidiumElement, frame: FrameHandler): Promise<void> {
        this.frame = frame;
        const canvas = this.canvas = new Canvas(this.width, this.height);
        canvas.position = "absolute";
        canvas.left = 0;
        canvas.top = 0;
        parent.add(canvas);
        const renderer = new Renderer(canvas);
        await renderer.init();
        this.renderer = renderer;
        this.resize(this.width, this.height);
    }

    /* The size of the window, in points */
    resize(width: number, height: number): void {
        this.width = width;
        this.height = height;
        if (this.canvas) {
            this.canvas.width = width;
            this.canvas.height = height;
        }
        this.fit();
        this.kick();
    }

    setQuality(quality: Quality): void {
        this.quality = quality;
        this.scale = platform === "ios" ? 0.7 : 1;
        this.rest = 7;
        this.fit();
        this.kick();
    }

    /* The picture the GPU draws : points, times the ratio of the display (2 at most), times the quality */
    private fit(): void {
        const dpr = window.devicePixelRatio || 1, mode = this.quality;
        let k = Math.min(dpr, mode === "high" ? 2.5 : 2) * (mode === "low" ? 0.55 : mode === "high" ? 1 : 0.85 * this.scale);
        // Never more than 2.4 million pixels in auto : a large window stays fluid
        if (mode === "auto") k = Math.min(k, Math.sqrt(2.4e6 / Math.max(1, this.width * this.height)));
        this.renderer?.resize(this.width * k, this.height * k);
    }

    kick(): void {
        if (this.running || !this.renderer) return;
        this.running = true;
        this.last = 0;
        requestAnimationFrame(this.tick);
    }

    private readonly tick = (now: number): void => {
        const dt = this.last ? Math.min(0.1, Math.max(0, (now - this.last) / 1000)) : 1 / 60;
        this.last = now;
        this.adapt(dt);
        const more = this.frame(dt);
        this.renderer!.render(this.view);
        this.frames++;
        if (more) requestAnimationFrame(this.tick);
        else this.running = false;
    };

    /* Fewer pixels when frames take too long, the sooner the longer they take, more when there is time to spare */
    private adapt(dt: number): void {
        if (this.quality !== "auto") return;
        if (dt > SLOW) {
            this.slow += dt;
            this.fast = 0;
        } else {
            this.fast += dt;
            this.slow = Math.max(0, this.slow - dt);
        }
        if (this.slow > PATIENCE && this.scale > SMALLEST) {
            this.scale = Math.max(SMALLEST, this.scale * (dt > 2 * SLOW ? 0.7 : 0.87));
            this.slow = 0;
            this.fit();
        }
        if (this.fast > this.rest && this.scale < 1) {
            this.scale = Math.min(1, this.scale + 0.1);
            this.fast = 0;
            // A size that doesn't hold is tried less and less often
            this.rest = Math.min(120, this.rest * 2);
            this.fit();
        }
    }
}
