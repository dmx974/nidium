/*
    The hearts of a double tap: one large, and a burst of small ones that fall. All of them are one draw,
    moved by the GPU from the time alone. The canvas is only shown while there are some.
*/

import { Program, quad } from "./program.ts";
import type { Gl } from "./program.ts";
import { HEART_FRAGMENT, HEART_VERTEX } from "./shaders.ts";

const PER_BURST = 26, MOST = PER_BURST * 5, FLOATS = 8;
const LONGEST = 1.5;

export class Hearts {
    readonly canvas = new Canvas(10, 10);
    private readonly gl: Gl;
    private readonly program: Program<"u_window" | "u_time">;
    private readonly array: WebGLVertexArrayObject;
    private readonly buffer: WebGLBuffer;
    private readonly data = new Float32Array(MOST * FLOATS);
    private width = 1;
    private height = 1;
    private next = 0;
    private time = 0;
    private until = 0;

    constructor() {
        const { canvas } = this;
        canvas.position = "relative";
        canvas.left = canvas.top = 0;
        canvas.pointerEvents = false;
        canvas.visible = false;
        const gl = this.gl = canvas.getContext("webgl2", {
            depth: false, antialias: false, pixelRatio: Math.min(2, window.devicePixelRatio || 1)
        });
        this.program = new Program(gl, HEART_VERTEX, HEART_FRAGMENT, ["u_window", "u_time"]);
        this.array = quad(gl);
        this.buffer = gl.createBuffer()!;
        /* Born long ago: none is shown */
        this.data.fill(-100);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW);
        for (const attribute of [1, 2]) {
            gl.enableVertexAttribArray(attribute);
            gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, FLOATS * 4, (attribute - 1) * 16);
            gl.vertexAttribDivisor(attribute, 1);
        }
    }

    resize(width: number, height: number): void {
        this.width = width;
        this.height = height;
        this.canvas.width = width;
        this.canvas.height = height;
    }

    burst(x: number, y: number): void {
        const { gl, data } = this;

        /* The large one leans to a side */
        this.put(x, y, 52, (Math.random() - 0.5) * 0.5, 0, 0.1, 1);
        for (let i = 1; i < PER_BURST; i++) {
            const angle = (i / PER_BURST + Math.random() * 0.03) * Math.PI * 2;
            this.put(x, y, 7 + Math.random() * 13, angle, 70 + Math.random() * 150, Math.random(), 0.8 + Math.random() * 0.6);
        }
        this.until = this.time + LONGEST;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    }

    private put(x: number, y: number, size: number, angle: number, speed: number, hue: number, lasts: number): void {
        this.data.set([x, y, this.time, size, angle, speed, hue, lasts], this.next * FLOATS);
        this.next = (this.next + 1) % MOST;
    }

    /* True while there are some */
    step(seconds: number): boolean {
        const alive = this.time < this.until;
        if (alive) this.time += seconds;
        if (this.canvas.visible != alive) this.canvas.visible = alive;
        return alive;
    }

    draw(): void {
        const { gl, program } = this;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(this.array);
        program.use();
        gl.uniform2f(program.uniforms.u_window, this.width, this.height);
        gl.uniform1f(program.uniforms.u_time, this.time);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, MOST);
    }
}
