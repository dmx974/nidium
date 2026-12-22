/* A program of WebGL 2 and the places of its uniforms */

export type Gl = WebGL2RenderingContext;

export class Program<Name extends string> {
    readonly uniforms: Readonly<Record<Name, WebGLUniformLocation | null>>;
    private readonly program: WebGLProgram;

    constructor(private readonly gl: Gl, vertex: string, fragment: string, names: readonly Name[]) {
        this.program = gl.createProgram()!;
        for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
            const shader = gl.createShader(type)!;
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error("shader: " + gl.getShaderInfoLog(shader));
            }
            gl.attachShader(this.program, shader);
        }
        gl.bindAttribLocation(this.program, 0, "a_corner");
        gl.linkProgram(this.program);
        if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
            throw new Error("program: " + gl.getProgramInfoLog(this.program));
        }
        this.uniforms = Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(this.program, name)])) as Record<Name, WebGLUniformLocation | null>;
    }

    use(): void {
        this.gl.useProgram(this.program);
    }
}

/* The corners of a quad, from 0 to 1, as the attribute 0 */
export function quad(gl: Gl): WebGLVertexArrayObject {
    const array = gl.createVertexArray()!;
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return array;
}

export interface Target {
    texture: WebGLTexture;
    framebuffer: WebGLFramebuffer;
    width: number;
    height: number;
}

/* A texture to draw in */
export function makeTarget(gl: Gl, width: number, height: number): Target {
    const texture = gl.createTexture()!, framebuffer = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [name, value] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ]) {
        gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, width, height };
}

export function dropTarget(gl: Gl, target: Target): void {
    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteTexture(target.texture);
}
