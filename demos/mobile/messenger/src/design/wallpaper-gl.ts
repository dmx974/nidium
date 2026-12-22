/* Four colors that melt into each other, in a fragment shader. It only draws when it's asked */

import type { FourColors } from "./palette.ts";

const VERTEX = "attribute vec2 p; varying vec2 v; void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }";
const FRAGMENT = `
precision highp float;
varying vec2 v;
uniform vec3 colors[4];
uniform float turn, ratio;
void main() {
    /* The plane bends a little, more while it turns */
    vec2 d = v - 0.5;
    float a = 0.9 * length(d) * sin(turn * 1.5708 + 0.6);
    vec2 q = 0.5 + mat2(cos(a), -sin(a), sin(a), cos(a)) * d;
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 4; i++) {
        float t = (float(i) + turn) * 1.5708 + 0.35;
        vec2 at = 0.5 + vec2(cos(t) * 0.42, sin(t) * 0.40);
        vec2 e = (q - at) * vec2(mix(1.0, ratio, 0.35), 1.0);
        float w = 1.0 / (0.012 + dot(e, e));
        w *= w;
        sum += colors[i] * w;
        total += w;
    }
    /* Less than a level of noise: no bands */
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(sum / total + n / 255.0, 1.0);
}`;

const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export class WallpaperGL {
    readonly canvas = new Canvas(64, 64);
    private readonly gl: WebGLRenderingContext;
    private readonly places: Record<"colors" | "turn" | "ratio", WebGLUniformLocation | null>;

    /* Throws when there is no WebGL */
    constructor() {
        const gl = this.canvas.getContext("webgl", { antialias: false, depth: false, alpha: false }) as WebGLRenderingContext | null;
        if (!gl) {
            throw new Error("no WebGL");
        }
        const program = gl.createProgram()!;
        for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
            const shader = gl.createShader(type)!;
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error(gl.getShaderInfoLog(shader) || "the shader doesn't compile");
            }
            gl.attachShader(program, shader);
        }
        gl.bindAttribLocation(program, 0, "p");
        gl.linkProgram(program);
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        this.gl = gl;
        this.places = {
            colors: gl.getUniformLocation(program, "colors"),
            turn: gl.getUniformLocation(program, "turn"), ratio: gl.getUniformLocation(program, "ratio")
        };
        /* It's as large as the element it's in, and lets the mouse through */
        Object.assign(this.canvas, { position: "relative", left: 0, top: 0, width: "100%", height: "100%", pointerEvents: false });
    }

    /* |turn|: a quarter for each whole number */
    draw(colors: FourColors, turn: number): void {
        const { gl, places } = this, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        gl.viewport(0, 0, w, h);
        gl.uniform3fv(places.colors, new Float32Array(colors.flatMap(channels)));
        gl.uniform1f(places.turn, turn);
        gl.uniform1f(places.ratio, w / h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
}
