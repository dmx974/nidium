/*
    Loop : the clips are generative scenes, drawn live by one WebGL context
    (nidium on Windows has no video decoding yet). One fragment shader, six
    scenes chosen by u_scene. The feed draws the one or two clips visible,
    each in its band of the window (the viewport), the others cost nothing.
*/

const LOOP_VS = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const LOOP_FS = `
precision highp float;
uniform vec2 u_res;       // size of the clip, in pixels of the drawing buffer
uniform vec2 u_origin;    // where the clip starts in the drawing buffer
uniform float u_ratio;    // pixels of the drawing buffer per point
uniform float u_time;
uniform float u_scene;
uniform float u_hue;

vec3 pal(float t) {
    return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67) + u_hue));
}

vec2 hash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453);
}

void main() {
    vec2 frag = gl_FragCoord.xy - u_origin;
    vec2 p = (frag - 0.5 * u_res) / u_res.y;
    float t = u_time;
    vec3 col = vec3(0.0);

    if (u_scene < 0.5) {
        /* Plasma */
        float v = sin(p.x * 7.0 + t) + sin((p.y * 6.0 + t) * 1.3) + sin((p.x + p.y) * 5.0 + t * 0.7)
                + sin(length(p * 9.0) - t * 1.6);
        col = pal(v * 0.12 + t * 0.03) * (0.75 + 0.25 * sin(v * 3.0));
    } else if (u_scene < 1.5) {
        /* Tunnel of rings */
        float r = length(p);
        float a = atan(p.y, p.x);
        float z = 0.35 / max(r, 0.001) + t * 0.9;
        float rings = smoothstep(0.35, 0.5, abs(fract(z * 1.5) - 0.5) * 2.0);
        float rays = 0.5 + 0.5 * sin(a * 6.0 + z * 1.5);
        col = pal(z * 0.08 + rays * 0.12) * (0.25 + 0.75 * rings) * smoothstep(0.02, 0.45, r);
    } else if (u_scene < 2.5) {
        /* Metaballs */
        float f = 0.0;
        for (int i = 0; i < 7; i++) {
            float fi = float(i);
            vec2 c = vec2(sin(t * 0.6 + fi * 1.7) * 0.28, cos(t * 0.45 + fi * 2.3) * 0.42);
            f += 0.010 / dot(p - c, p - c);
        }
        float inside = smoothstep(0.9, 1.1, f);
        col = mix(vec3(0.02, 0.02, 0.05) + pal(0.6) * 0.08 * f, pal(f * 0.04 + t * 0.05), inside);
        col += pal(0.2) * 0.5 * smoothstep(1.1, 0.95, f) * inside;
    } else if (u_scene < 3.5) {
        /* Aurora */
        col = vec3(0.01, 0.02, 0.06) + vec3(0.0, 0.02, 0.06) * (1.0 - p.y);
        for (int i = 0; i < 5; i++) {
            float fi = float(i);
            float y = 0.15 * sin(p.x * (2.0 + fi) + t * (0.4 + fi * 0.13) + fi) + 0.12 * fi - 0.2;
            float d = abs(p.y - y);
            col += pal(fi * 0.12 + t * 0.02) * 0.018 / (d + 0.01) * (0.6 + 0.4 * sin(p.x * 13.0 + t + fi));
        }
        vec2 g = floor(frag / (3.0 * u_ratio));
        col += vec3(step(0.997, fract(sin(dot(g, vec2(12.9898, 78.233))) * 43758.5453))) * smoothstep(-0.1, 0.4, p.y);
    } else if (u_scene < 4.5) {
        /* Cells */
        vec2 q = p * 5.0;
        vec2 cell = floor(q);
        float d1 = 8.0, d2 = 8.0;
        vec2 id = vec2(0.0);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                vec2 o = vec2(float(x), float(y));
                vec2 h = hash2(cell + o);
                vec2 c = o + 0.5 + 0.4 * sin(t * 0.8 + 6.2831 * h);
                float d = length(q - cell - c);
                if (d < d1) { d2 = d1; d1 = d; id = h; } else if (d < d2) { d2 = d; }
            }
        }
        float edge = smoothstep(0.0, 0.08, d2 - d1);
        col = pal(id.x * 0.5 + t * 0.03) * (0.35 + 0.65 * (1.0 - d1)) * edge;
    } else {
        /* Kaleidoscope */
        float r = length(p);
        float a = atan(p.y, p.x);
        float n = 6.0;
        a = mod(a, 6.28318 / n);
        a = abs(a - 3.14159 / n);
        vec2 k = r * vec2(cos(a), sin(a));
        k += vec2(t * 0.08, 0.0);
        float v = sin(k.x * 18.0 + sin(k.y * 14.0 + t)) * cos(k.y * 16.0 - t * 0.6);
        col = pal(v * 0.25 + r * 0.8 - t * 0.05) * smoothstep(-0.3, 1.0, v) * (1.2 - r);
    }

    /* Vignette */
    vec2 uv = frag / u_res;
    col *= 0.55 + 0.45 * pow(16.0 * uv.x * uv.y * (1.0 - uv.x) * (1.0 - uv.y), 0.25);
    gl_FragColor = vec4(col, 1.0);
}
`;

class LoopScene {
    constructor(parent, w, h) {
        this.canvas = new Canvas(w, h);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        parent.add(this.canvas);
        const gl = this.gl = this.canvas.getContext("webgl", { pixelRatio: window.devicePixelRatio || 1 });

        const prog = this.prog = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, LOOP_VS], [gl.FRAGMENT_SHADER, LOOP_FS]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                console.log("[loop] shader: " + gl.getShaderInfoLog(s));
            }
            gl.attachShader(prog, s);
        }
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.log("[loop] link: " + gl.getProgramInfoLog(prog));
        }
        this.u = {};
        for (const n of ["u_res", "u_origin", "u_ratio", "u_time", "u_scene", "u_hue"]) {
            this.u[n] = gl.getUniformLocation(prog, n);
        }
        this.pos = gl.getAttribLocation(prog, "a_pos");
        this.quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        this.resize(w, h);
    }

    resize(w, h) {
        const gl = this.gl;
        this.canvas.width = w;
        this.canvas.height = h;
        this.w = w;
        this.h = h;
        /* Pixels of the drawing buffer per CSS pixel */
        this.scale = gl.drawingBufferWidth / w;
    }

    /* clips : [{ top, scene, hue, time }], in CSS pixels */
    draw(clips) {
        const gl = this.gl, s = this.scale;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(this.prog);
        gl.uniform1f(this.u.u_ratio, s);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(this.pos);
        gl.vertexAttribPointer(this.pos, 2, gl.FLOAT, false, 0, 0);
        for (const c of clips) {
            /* The band of the clip : GL counts from the bottom */
            const y = this.h - c.top - this.h;
            gl.viewport(0, y * s, this.w * s, this.h * s);
            gl.uniform2f(this.u.u_res, this.w * s, this.h * s);
            gl.uniform2f(this.u.u_origin, 0, y * s);
            gl.uniform1f(this.u.u_time, c.time);
            gl.uniform1f(this.u.u_scene, LOOP_SCENES.indexOf(c.scene));
            gl.uniform1f(this.u.u_hue, c.hue);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.disableVertexAttribArray(this.pos);
    }
}
