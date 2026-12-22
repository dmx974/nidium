/*
 * The stage: the canvas, the GPU and the worlds. It runs a frame at each refresh of the display, changes worlds with
 * a wave, follows the size of the window and survives the loss of the device. It knows nothing of the interface: it
 * tells |StageListener| what happens.
 *
 * Per frame it writes a few small buffers and asks for the passes. Nothing here goes through particles or pixels.
 */
import { Gpu } from "../gpu/device.ts";
import { Post, type Look } from "../gpu/post.ts";
import { Touches, type Path } from "../input/touches.ts";
import type { FrameContext, Level, Turn, View, World, WorldKind } from "../worlds/world.ts";
import { easeLook, leanTo } from "./easing.ts";
import { FrameUniforms } from "./frame.ts";
import { Quality, SCALES } from "./quality.ts";
import { Slot } from "./slot.ts";
import { TurnWatch } from "./turn.ts";
import { Wave } from "./wave.ts";

export interface StageListener {
    /** The world that is shown, or that comes with a wave */
    world(index: number): void;
    ready(): void;
    failed(reason: string): void;
    /** Before each frame that is drawn: the sound follows the matter */
    frame(dt: number, world: World, frame: FrameContext): void;
}

const MOST_WAITING = 3;             // frames given to the GPU and not finished
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(() => done(), ms));
const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));

export class Stage {
    readonly canvas: Canvas;
    readonly touches = new Touches();
    index = 0;
    frames = 0;

    private gpu: Gpu | null = null;
    private post: Post | null = null;
    private view: View | null = null;
    private wave: Wave | null = null;
    private look: Look | null = null;
    private readonly slots: Slot[];
    private readonly uniforms = new FrameUniforms();
    private readonly turns = new TurnWatch();
    private readonly context: FrameContext = { time: 0, dt: 1 / 60, attract: 1, leanX: 0, leanY: 0, level: 0, beat: 0 };
    private last = 0;
    private closed = false;
    private readonly path: Path = (i, time, touch) => this.slot.kind.info.path(i, time, touch);

    constructor(kinds: readonly WorldKind[], readonly quality: Quality, private readonly listener: StageListener) {
        this.slots = kinds.map((kind) => new Slot(kind));
        this.canvas = new Canvas(window.innerWidth, window.innerHeight);
        this.canvas.position = "relative";
        this.canvas.left = this.canvas.top = 0;
        this.tick = this.tick.bind(this);
    }

    private get slot(): Slot { return this.slots[this.index]; }

    /** The world that is shown, once it's made */
    get world(): World | null { return this.slot.world; }
    get device(): Gpu | null { return this.gpu; }
    get waving(): boolean { return this.wave !== null; }

    /* ---- Its life ---- */

    async start(index: number): Promise<void> {
        this.index = index;
        if (await this.open()) {
            this.listener.ready();
            requestAnimationFrame(this.tick);
            await this.prepareOthers();
        }
    }

    close(): void {
        this.closed = true;
    }

    private async open(): Promise<boolean> {
        const gpu = this.gpu = await Gpu.open();
        if (!gpu) {
            this.listener.failed("This demo needs WebGPU, which this build of Nidium or this machine doesn't have.");
            return false;
        }
        gpu.device.lost.then((info) => this.recover(gpu, info));
        this.post = await Post.create(gpu, this.canvas.getContext("webgpu", { pixelRatio: Math.min(2, window.devicePixelRatio || 1) }));
        this.resize();
        await this.prepare(this.index);
        return true;
    }

    /** Everything of the last device is gone. The worlds start again on another one, as they were set */
    private async recover(gpu: Gpu, info: GPUDeviceLostInfo): Promise<void> {
        if (gpu !== this.gpu || this.closed) {
            return;
        }
        console.log(`[liquid] The GPU device was lost (${info.reason}), another one is asked`);
        this.gpu = this.post = this.view = this.wave = null;
        for (const slot of this.slots) {
            slot.forget();
        }
        this.quality.forget();
        await wait(200);
        await this.open();
    }

    /** Makes a world, if it isn't made yet */
    private async prepare(index: number): Promise<void> {
        if (this.gpu) {
            await this.slots[index].prepare(this.gpu, this.quality.level, () => this.view);
        }
    }

    /** The other worlds are made while the first one plays, one at a time: a swipe then waits for nothing */
    private async prepareOthers(): Promise<void> {
        for (let i = 1; i < this.slots.length; i++) {
            await wait(900);
            await this.prepare((this.index + i) % this.slots.length);
        }
    }

    /* ---- The window ---- */

    /** The window has another size, maybe at each frame while it's dragged or while the phone turns */
    resize(): void {
        const width = window.innerWidth, height = window.innerHeight;
        if (width < 1 || height < 1) {
            return;
        }
        const turn = this.turns.follow(width, height);
        this.canvas.width = width;
        this.canvas.height = height;
        this.fit(turn);
    }

    private fit(turn: Turn): void {
        if (!this.post) {
            return;
        }
        const width = this.canvas.width as number, height = this.canvas.height as number;
        const scale = Math.min(SCALES[this.quality.level], window.devicePixelRatio || 1);
        this.view = { width, height, scale, scene: this.post.resize(width, height, scale) };
        this.slot.world?.resize(this.view, turn);
    }

    /* ---- What the interface asks ---- */

    setPreset(world: number, preset: number): void {
        this.slots[world].setPreset(preset);
    }

    setValue(world: number, key: string, value: number): void {
        this.slots[world].setValue(key, value);
    }

    setSound(level: number, beat: number): void {
        this.context.level = level;
        this.context.beat = beat;
    }

    reset(): void {
        this.world?.reset();
    }

    /**
     * To another world, through a wave. The one that leaves is kept as a picture and stays as it is: a wave that goes
     * back finds it there. |held|: the wave follows a finger, see dragWave().
     */
    async go(to: number, side: 1 | -1, held = false): Promise<void> {
        if (this.wave || to == this.index || !this.world) {
            this.listener.world(this.index);        // not now: who asked is told what is shown
            return;
        }
        const wave = this.wave = new Wave(this.index, to, side, held);
        await this.prepare(to);
        if (this.wave !== wave || !this.post) {
            return;
        }
        if (this.look) {
            this.post.keep(this.look, this.sharpness);
        }
        wave.ready = true;
        this.show(to);
    }

    /** To the next world (1) or the one before (-1) */
    step(side: 1 | -1, held = false): Promise<void> {
        const count = this.slots.length;
        return this.go((this.index + side + count) % count, side, held);
    }

    dragWave(at: number): void {
        this.wave?.follow(at);
    }

    releaseWave(go: boolean): void {
        this.wave?.release(go);
    }

    private show(index: number): void {
        this.index = index;
        this.look = null;
        this.slot.setLevel(this.quality.level);
        this.fit(0);
        this.listener.world(index);
    }

    /* ---- A frame ---- */

    private tick(time: number): void {
        if (this.closed) {
            return;
        }
        requestAnimationFrame(this.tick);
        const interval = time - this.last;
        this.last = time;
        /* Pictures wait for the GPU already: one more would only make the fingers late */
        if (this.quality.waiting < MOST_WAITING) {
            this.advance(clamp(interval / 1000, 1 / 240, 1 / 20), interval);
        }
    }

    /** A frame, |dt| seconds after the last one */
    advance(dt: number, interval = dt * 1000): void {
        const { gpu, post, context: frame } = this;
        if (!gpu || !post || !this.view) {
            return;
        }
        this.moveWave(post, dt);
        const world = this.world;
        if (!world) {
            return;
        }
        this.frames++;
        frame.time += dt;
        frame.dt = dt;
        this.touches.update(dt, frame.time, this.path);
        frame.attract = this.touches.attract;
        leanTo(this.touches.list, frame);
        this.listener.frame(dt, world, frame);
        this.uniforms.write(gpu, this.canvas.width as number, this.canvas.height as number, frame, this.touches);
        const look = this.look ??= { ...world.look };
        easeLook(look, world.look, dt);
        post.black = Math.max(0, post.black - dt * 1.1);

        const encoder = gpu.device.createCommandEncoder();
        world.frame(encoder, frame);
        post.frame(encoder, look, this.sharpness);
        world.counter.copy(encoder);
        gpu.queue.submit([encoder.finish()]);
        world.counter.read();

        this.quality.measure(gpu.queue, interval);
        const level = this.quality.next(dt, this.wave !== null);
        if (level !== null) {
            this.setLevel(level);
        }
    }

    /** More or less of everything. The matter is the same before and after, only finer or coarser */
    private setLevel(level: Level): void {
        this.quality.level = level;
        this.slot.setLevel(level);
        this.fit(0);
    }

    private moveWave(post: Post, dt: number): void {
        const wave = this.wave;
        post.wave.on = wave !== null && wave.ready;
        if (!wave || !wave.ready) {
            return;
        }
        const end = wave.step(dt);
        post.wave.at = clamp(wave.at, 0, 1);
        post.wave.side = wave.side;
        if (end) {
            this.wave = null;
            post.wave.on = false;
            if (end == "returned") {
                this.show(wave.from);
            }
        }
    }

    private get sharpness(): number {
        return this.view && this.view.scale >= 1.9 ? 0.4 : 0.7;
    }
}
