/*
    What is behind the text: the pages of the feed, drawn by the GPU on one canvas that never moves.
    Three quads at most, one when nothing moves.
*/

import type { FeedItem } from "../sources/types.ts";
import { clamp, mix } from "../util/numbers.ts";
import { hslToRgb, hueOf } from "../util/theme.ts";
import type { Rgb } from "../util/theme.ts";
import { coverOf, framingOf } from "./framing.ts";
import type { PageShape } from "./framing.ts";
import { Pictures } from "./pictures.ts";
import type { Picture } from "./pictures.ts";
import { dropTarget, makeTarget, Program, quad } from "./program.ts";
import type { Gl, Target } from "./program.ts";
import { COPY_FRAGMENT, FULL_VERTEX, PAGE_FRAGMENT, PAGE_VERTEX } from "./shaders.ts";

const UNIFORMS = ["u_page", "u_window", "u_frame", "u_crop", "u_motion", "u_shade", "u_tint", "u_picture", "u_blur"] as const;
/* Seconds a picture moves once it's looked at, and to appear when it comes late */
const DRIFT = 18, APPEAR = 0.35;

/* A page as the stage draws it. Kept and changed in place: nothing is made at each frame */
export class StagePage {
    item: FeedItem | null = null;
    /* Where it is in the window */
    x = 0;
    y = 0;
    /* Seconds it was looked at */
    time = 0;
    /* 0 to 1: its picture, once it's there */
    appeared = 0;
    tint: Rgb = [0.5, 0.5, 0.5];
    picture: Picture | null = null;

    show(item: FeedItem | null): void {
        this.item = item;
        this.time = 0;
        this.appeared = 0;
        this.picture = null;
        if (item) this.tint = hslToRgb(hueOf(item.author), 0.72, 0.58);
    }

    get drifting(): boolean {
        return !!this.item && !this.item.video && this.time < DRIFT;
    }
}

export class Stage {
    readonly canvas = new Canvas(10, 10);
    readonly pages: readonly StagePage[] = [new StagePage(), new StagePage(), new StagePage()];
    readonly pictures: Pictures;
    private readonly gl: Gl;
    private readonly program: Program<(typeof UNIFORMS)[number]>;
    private readonly copy: Program<"u_picture">;
    private readonly corners: WebGLVertexArrayObject;
    private shape: PageShape = { width: 1, height: 1, top: 0, bottom: 0 };
    /* Drawn smaller than it's shown, on a GPU that is late */
    private scale = 1;
    private small: Target | null = null;
    /* Given to WebGL again and again */
    private readonly four = new Float32Array(4);

    constructor() {
        this.canvas.position = "relative";
        this.canvas.left = this.canvas.top = 0;
        this.canvas.pointerEvents = false;
        this.gl = this.canvas.getContext("webgl2", {
            alpha: false, depth: false, antialias: false, pixelRatio: Math.min(2, window.devicePixelRatio || 1)
        });
        if (!this.gl) throw new Error("no WebGL 2");
        this.pictures = new Pictures(this.gl);
        this.program = new Program(this.gl, PAGE_VERTEX, PAGE_FRAGMENT, UNIFORMS);
        this.copy = new Program(this.gl, FULL_VERTEX, COPY_FRAGMENT, ["u_picture"]);
        this.corners = quad(this.gl);
    }

    resize(shape: PageShape): void {
        this.shape = shape;
        this.canvas.width = shape.width;
        this.canvas.height = shape.height;
    }

    setScale(scale: number): void {
        this.scale = scale;
    }

    /* Moves the time of the page that is looked at. True while something moves by itself */
    step(seconds: number, looked: StagePage): boolean {
        if (looked.drifting) looked.time += seconds;

        let moving = looked.drifting;
        for (const page of this.pages) {
            if (!page.item) continue;
            page.picture = this.pictures.of(page.item);
            if (page.picture && page.appeared < 1) {
                page.appeared = clamp(page.appeared + seconds / APPEAR, 0, 1);
                moving = true;
            }
        }
        return moving;
    }

    draw(): void {
        const { gl, shape, program } = this;
        const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
        const target = this.scale < 1 ? this.smaller(Math.round(width * this.scale), Math.round(height * this.scale)) : null;

        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
        gl.viewport(0, 0, target ? target.width : width, target ? target.height : height);
        gl.disable(gl.BLEND);
        /* Above the first page, while it's pulled, there is nothing */
        gl.clearColor(0.028, 0.03, 0.044, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindVertexArray(this.corners);
        program.use();
        gl.uniform2f(program.uniforms.u_window, shape.width, shape.height);
        gl.uniform1i(program.uniforms.u_picture, 0);
        gl.uniform1i(program.uniforms.u_blur, 1);
        for (const page of this.pages) {
            if (page.item && Math.abs(page.x) < shape.width && Math.abs(page.y) < shape.height) this.drawPage(page, page.item);
        }
        if (target) this.enlarge(target, width, height);
    }

    private vector(name: "u_page" | "u_frame" | "u_crop" | "u_motion" | "u_shade", a: number, b: number, c: number, d: number): void {
        const { four } = this;
        four[0] = a; four[1] = b; four[2] = c; four[3] = d;
        this.gl.uniform4fv(this.program.uniforms[name], four);
    }

    private drawPage(page: StagePage, item: FeedItem): void {
        const { gl, shape } = this, { picture } = page;
        const plays = !!item.video, ratio = (plays && item.ratio) || picture?.ratio || item.ratio || 1;
        const { box, melt, shade } = framingOf(shape, ratio, plays);
        /* Fast, then slower and slower until it stops */
        const drift = 1 - Math.pow(1 - clamp(page.time / DRIFT, 0, 1), 2.2);
        const [x, y, w, h] = coverOf(picture?.ratio || 1, box, mix(0.25, 0.75, drift), plays ? 1 : 1.04 + 0.05 * drift);
        const part = picture?.part || [0, 0, 1, 1];

        this.vector("u_page", page.x, page.y, shape.width, shape.height);
        this.vector("u_frame", box.x, box.y, box.width, box.height);
        this.vector("u_crop", part[0] + x * part[2], part[1] + y * part[3], w * part[2], h * part[3]);
        this.vector("u_motion", drift, plays ? 0 : Math.sin(drift * 4) * 0.012 + page.x / shape.width * 0.05,
            page.y / shape.height * (plays ? 0 : 0.07), picture ? page.appeared : 0);
        this.vector("u_shade", melt, shade[0], shade[1], shade[2]);
        gl.uniform3fv(this.program.uniforms.u_tint, page.tint);
        if (picture) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, picture.blur.texture);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, picture.texture);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    private smaller(width: number, height: number): Target {
        if (this.small?.width != width || this.small.height != height) {
            if (this.small) dropTarget(this.gl, this.small);
            this.small = makeTarget(this.gl, width, height);
        }
        return this.small;
    }

    private enlarge(target: Target, width: number, height: number): void {
        const { gl, copy } = this;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        copy.use();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, target.texture);
        gl.uniform1i(copy.uniforms.u_picture, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
}
