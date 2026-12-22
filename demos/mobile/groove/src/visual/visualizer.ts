/* The WebGL canvas of the hero: a few dozen operations of JS per frame, the rest is the shader */
import { analyse, bridge, levels as heard } from "../audio/bridge.ts";
import { FRAGMENT, VERTEX } from "./shaders.ts";

type Rgb = [number, number, number];

function hsl(h: number, s: number, l: number): Rgb {
    const f = (n: number): number => {
        const k = (n + h * 12) % 12;
        return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)];
}

export class Visualizer {
    readonly canvas: any;
    /* The kick that was just heard, from 0 to 1 */
    kick = 0;
    /* The place in the beat, from 0 to 1: the floor comes toward us at the tempo */
    beat = 0;
    /* The share of the height nothing covers: the header lies over the top of the sky */
    free = 1;
    private gl: any;
    private uniforms: Record<string, any> = {};
    /* Row 0: the spectrum (128 values), row 1: the wave */
    private data = new Uint8Array(256);
    private bars = new Float32Array(128);
    private time = 0;
    private play = 0;
    private a: Rgb = [1, 0.3, 0.6];
    private b: Rgb = [1, 0.7, 0.3];
    private width = 100;

    constructor(parent: any) {
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        this.canvas = new Canvas(100, 100);
        this.canvas.position = "relative";
        parent.add(this.canvas);
        const gl = this.gl = this.canvas.getContext("webgl", { pixelRatio: ratio, antialias: false, depth: false });
        if (!gl) { console.log("[groove] no WebGL"); return; }
        this.data.fill(128, 128);
        this.build();
        this.setHue(0.9);
    }

    private build(): void {
        const gl = this.gl;
        const shader = (type: number, source: string) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, source);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[groove] shader: " + gl.getShaderInfoLog(s));
            return s;
        };
        const program = gl.createProgram();
        gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
        gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.log("[groove] link: " + gl.getProgramInfoLog(program));
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const at = gl.getAttribLocation(program, "p");
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
        for (const name of ["u_free", "u_res", "u_time", "u_kick", "u_beat", "u_play", "u_ratio", "u_a", "u_b"]) {
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
            [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
            gl.texParameteri(gl.TEXTURE_2D, key, value);
        }
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 128, 2, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.data);
    }

    setHue(h: number): void {
        this.a = hsl(h, 0.95, 0.6);
        this.b = hsl((h + 0.2) % 1, 0.9, 0.62);
    }

    size(width: number, height: number): void {
        this.width = width;
        this.canvas.width = width;
        this.canvas.height = height;
    }

    /* The spectrum of what is heard, else a slow swell */
    private feed(dt: number, sounding: boolean): void {
        const data = this.data, bars = this.bars;
        if (sounding && bridge.graph) {
            analyse();
            for (let i = 0; i < 128; i++) {
                /* dB to 0..1, the highs lifted a little; it falls slower than it rises */
                const v = Math.max(0, Math.min(1, (heard.spectrum[i] + 72 + i * 0.3) / 76));
                bars[i] = v > bars[i] ? v : Math.max(v, bars[i] - dt * 1.7);
                data[i] = bars[i] * 255;
                data[128 + i] = 128 + Math.max(-127, Math.min(127, heard.scope[i * 4] * 190));
            }
            this.play = Math.min(1, this.play + dt * 4);
            return;
        }
        for (let i = 0; i < 128; i++) {
            const idle = 0.2 + 0.12 * Math.sin(i * 0.21 + this.time * 1.3) * Math.sin(i * 0.047 - this.time * 0.7) + 0.14 * Math.exp(-i * 0.05);
            bars[i] += (idle - bars[i]) * Math.min(1, dt * 3);
            data[i] = bars[i] * 255;
            data[128 + i] = 128 + 22 * Math.sin(i * 0.19 + this.time * 2) * Math.sin(i * 0.05);
        }
        this.play += (0.35 - this.play) * Math.min(1, dt * 2);
    }

    frame(dt: number, sounding: boolean): void {
        const gl = this.gl;
        if (!gl) return;
        this.time += dt;
        this.feed(dt, sounding);
        this.kick *= Math.exp(-dt * 7);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 2, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.data);
        const u = this.uniforms;
        gl.uniform2f(u.u_res, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniform1f(u.u_ratio, gl.drawingBufferWidth / this.width);
        gl.uniform1f(u.u_time, this.time);
        gl.uniform1f(u.u_kick, this.kick);
        gl.uniform1f(u.u_beat, this.beat);
        gl.uniform1f(u.u_play, this.play);
        gl.uniform1f(u.u_free, this.free);
        gl.uniform3f(u.u_a, ...this.a);
        gl.uniform3f(u.u_b, ...this.b);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
}
