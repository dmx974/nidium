/*
    What the arrange draws, in one WebGL 2 canvas and one draw call: lanes, grid lines, clips with
    their waveform, notes. Everything is a rectangle with 16 floats of its own (an instance), drawn
    in the order it was added.

    The waveform of a clip is computed by the fragment shader: each pixel reads the texels of the
    peaks that it covers (see peaks.js) and is lit if it's between their minimum and their maximum.
    Closer than 4 samples per pixel it reads the samples, joined by lines, and shows each one as a
    dot once they are 8 pixels apart. No geometry depends on the zoom.
*/
(function() {

const DAW = window.DAW = window.DAW || {};

const STRIDE = 16, CAPACITY = 32768;

const VERTEX = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 iRect;
layout(location = 2) in vec4 iColor;
layout(location = 3) in vec4 iA;
layout(location = 4) in vec4 iB;
uniform vec2 uView;
out vec2 vPos;
flat out vec4 vRect;
flat out vec4 vColor;
flat out vec4 vA;
flat out vec4 vB;

void main() {
    vec2 p = iRect.xy + aCorner * iRect.zw;
    vPos = aCorner * iRect.zw;
    vRect = iRect;
    vColor = iColor;
    vA = iA;
    vB = iB;
    gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vPos;
flat in vec4 vRect;
flat in vec4 vColor;
// kind (0 plain, 1 audio clip, 2 midi clip, 3 a line), corner radius, gain, flags (1 selected, 2 muted)
flat in vec4 vA;
// address of the first texel of the source, texel at the left of the rectangle, texels of the source, height of the title
flat in vec4 vB;
uniform sampler2D uSamples;
uniform sampler2D uPeaks;
// Texels per point, and the level they are read from (0: the samples)
uniform float uTpp;
uniform int uLevel;
// Pixels per point of the display: positions and widths are in points, an edge is smoothed over a pixel
uniform float uRatio;
out vec4 frag;

// Distance to a rounded rectangle, negative inside
float box(vec2 p, vec2 size, float r) {
    vec2 q = abs(p - size * 0.5) - size * 0.5 + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float sampleAt(float i) {
    if (i < 0.0 || i >= vB.z) return 0.0;
    int a = int(vB.x + i);
    return texelFetch(uSamples, ivec2(a & 4095, a >> 12), 0).r;
}

vec2 peakAt(float i) {
    if (i < 0.0 || i >= vB.z) return vec2(0.0);
    int a = int(vB.x + i);
    return texelFetch(uPeaks, ivec2(a & 4095, a >> 12), 0).rg;
}

void main() {
    int kind = int(vA.x);
    float edge = vA.y > 0.0 ? box(vPos, vRect.zw, vA.y) : -1000.0;
    float alpha = vColor.a * clamp(0.5 - edge * uRatio, 0.0, 1.0);
    vec3 color = vColor.rgb;

    if (kind == 3) {
        // A line from the left of the rectangle, at the height vB.x, to its right, at vB.y; what is under it is tinted
        float slope = (vB.y - vB.x) / max(vRect.z, 0.001);
        float y = vB.x + slope * vPos.x;
        float line = clamp(0.5 + (0.8 - abs(vPos.y - y) / sqrt(1.0 + slope * slope)) * uRatio, 0.0, 1.0);
        alpha = vColor.a * max(line, vPos.y > y ? vB.z : 0.0);
        frag = vec4(color * alpha, alpha);
        return;
    }

    if (kind >= 1) {
        bool selected = mod(vA.w, 2.0) >= 1.0;
        bool muted = mod(floor(vA.w / 2.0), 2.0) >= 1.0;
        vec3 base = vColor.rgb;
        float head = vB.w;

        if (muted) {
            base = vec3(dot(base, vec3(0.3, 0.5, 0.2))) * 0.6;
        }

        color = vPos.y < head ? base * (selected ? 1.15 : 0.8) : base * (selected ? 0.6 : 0.34);

        if (kind == 1 && vPos.y >= head) {
            float h = vRect.w - head;
            float halfH = max(h * 0.5 - 1.5, 1.0);
            float center = head + h * 0.5;
            float gain = vA.z;
            // The amplitude this pixel is at, and the texels it covers
            float a = (center - vPos.y) / (halfH * gain);
            float t0 = vB.y + (vPos.x - 0.5 / uRatio) * uTpp;
            float t1 = t0 + uTpp / uRatio;
            float f0 = floor(t0);
            float lo;
            float hi;

            if (uLevel == 0) {
                float f1 = floor(t1);
                float v0 = mix(sampleAt(f0), sampleAt(f0 + 1.0), t0 - f0);
                float v1 = mix(sampleAt(f1), sampleAt(f1 + 1.0), t1 - f1);
                lo = min(v0, v1);
                hi = max(v0, v1);
                for (int k = 1; k <= 4; k++) {
                    float i = f0 + float(k);
                    if (i > t1) break;
                    float v = sampleAt(i);
                    lo = min(lo, v);
                    hi = max(hi, v);
                }
            } else {
                lo = 1e9;
                hi = -1e9;
                for (int k = 0; k < 5; k++) {
                    float i = f0 + float(k);
                    if (i >= t1) break;
                    vec2 p = peakAt(i);
                    lo = min(lo, p.x);
                    hi = max(hi, p.y);
                }
                if (lo > hi) {
                    lo = 0.0;
                    hi = 0.0;
                }
            }

            // Points out of what the sound covers there: a line at least one point thick
            float d = max(lo - a, a - hi) * halfH * gain;
            float wave = clamp(0.5 + (0.6 - d) * uRatio, 0.0, 1.0);
            float zero = clamp(0.5 + (0.5 - abs(vPos.y - center)) * uRatio, 0.0, 1.0) * 0.22;
            vec3 ink = mix(base, vec3(1.0), selected ? 0.8 : 0.55);
            color = mix(color, ink, max(wave * 0.95, zero));

            if (uLevel == 0 && uTpp < 0.125) {
                // A dot on each sample
                float t = vB.y + vPos.x * uTpp;
                float n = floor(t + 0.5);
                if (n >= 0.0 && n < vB.z) {
                    vec2 to = vec2((t - n) / uTpp, (a - sampleAt(n)) * halfH * gain);
                    color = mix(color, vec3(1.0), clamp(0.5 + (2.5 - length(to)) * uRatio, 0.0, 1.0));
                }
            }
        }

        if (selected) {
            color = mix(color, vec3(1.0), clamp(0.5 + (1.0 + edge) * uRatio, 0.0, 1.0));
        } else {
            color *= 1.0 - 0.45 * clamp(0.5 + (0.5 + edge) * uRatio, 0.0, 1.0);
        }
    }

    frag = vec4(color * alpha, alpha);
}`;

class ArrangeGL {
    constructor(canvas) {
        const gl = this.gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false,
            pixelRatio: window.devicePixelRatio || 1 });

        if (!gl) {
            throw new Error("WebGL 2 is not available");
        }

        this.canvas = canvas;
        this.data = new Float32Array(CAPACITY * STRIDE);
        this.count = 0;
        this.width = 1;
        this.height = 1;

        const program = this.program = gl.createProgram();
        for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error("Arrange shader: " + gl.getShaderInfoLog(shader));
            }
            gl.attachShader(program, shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error("Arrange program: " + gl.getProgramInfoLog(program));
        }

        this.uniforms = {};
        for (const name of ["uView", "uSamples", "uPeaks", "uTpp", "uLevel", "uRatio"]) {
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }

        this.vao = gl.createVertexArray();
        gl.bindVertexArray(this.vao);

        const corners = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, corners);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        this.buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
        for (let i = 0; i < 4; i++) {
            gl.enableVertexAttribArray(1 + i);
            gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, STRIDE * 4, i * 16);
            gl.vertexAttribDivisor(1 + i, 1);
        }
        gl.bindVertexArray(null);

        this.samples = null;
        this.peaks = null;
    }

    // The textures of DAW.Peaks
    setPeaks(peaks) {
        const gl = this.gl;
        const texture = (unit, internal, format, rows, data) => {
            const tex = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, peaks.width, rows, 0, format, gl.FLOAT, data);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return tex;
        };

        this.samples = texture(0, gl.R16F, gl.RED, peaks.sampleRows, peaks.samples);
        this.peaks = texture(1, gl.RG16F, gl.RG, peaks.peakRows, peaks.peaks);
    }

    resize(width, height) {
        this.width = width;
        this.height = height;
        this.canvas.width = width;
        this.canvas.height = height;
    }

    begin() {
        this.count = 0;
    }

    // A plain rectangle
    rect(x, y, w, h, color, alpha, radius) {
        if (this.count >= CAPACITY) return;
        const d = this.data, o = this.count++ * STRIDE;
        d[o] = x; d[o + 1] = y; d[o + 2] = w; d[o + 3] = h;
        d[o + 4] = color[0]; d[o + 5] = color[1]; d[o + 6] = color[2]; d[o + 7] = alpha;
        d[o + 8] = 0; d[o + 9] = radius || 0; d[o + 10] = 1; d[o + 11] = 0;
        d[o + 12] = 0; d[o + 13] = 0; d[o + 14] = 0; d[o + 15] = 0;
    }

    // A clip: |kind| 1 with a waveform (the texels of its source), 2 without
    clip(x, y, w, h, color, kind, gain, flags, texBase, texOffset, texCount, head) {
        if (this.count >= CAPACITY) return;
        const d = this.data, o = this.count++ * STRIDE;
        d[o] = x; d[o + 1] = y; d[o + 2] = w; d[o + 3] = h;
        d[o + 4] = color[0]; d[o + 5] = color[1]; d[o + 6] = color[2]; d[o + 7] = 1;
        d[o + 8] = kind; d[o + 9] = Math.min(4, w * 0.5); d[o + 10] = gain; d[o + 11] = flags;
        d[o + 12] = texBase; d[o + 13] = texOffset; d[o + 14] = texCount; d[o + 15] = head;
    }

    /*
        A line from (x0, y0) to (x1, y1), x1 after x0, and a tint of |fill| (0 to 1) from it down
        to |bottom|: a piece of an automation curve.
    */
    segment(x0, y0, x1, y1, bottom, color, alpha, fill) {
        if (this.count >= CAPACITY) return;
        const d = this.data, o = this.count++ * STRIDE, top = Math.min(y0, y1) - 2;
        d[o] = x0; d[o + 1] = top; d[o + 2] = x1 - x0; d[o + 3] = bottom - top;
        d[o + 4] = color[0]; d[o + 5] = color[1]; d[o + 6] = color[2]; d[o + 7] = alpha;
        d[o + 8] = 3; d[o + 9] = 0; d[o + 10] = 1; d[o + 11] = 0;
        d[o + 12] = y0 - top; d[o + 13] = y1 - top; d[o + 14] = fill; d[o + 15] = 0;
    }

    draw(background, tpp, level) {
        const gl = this.gl, u = this.uniforms;

        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clearColor(background[0], background[1], background[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        if (this.count == 0) return;

        gl.useProgram(this.program);
        gl.uniform2f(u.uView, this.width, this.height);
        gl.uniform1f(u.uTpp, tpp);
        gl.uniform1f(u.uRatio, gl.drawingBufferWidth / this.width);
        gl.uniform1i(u.uLevel, level);
        gl.uniform1i(u.uSamples, 0);
        gl.uniform1i(u.uPeaks, 1);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.samples);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.peaks);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.DEPTH_TEST);

        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data.subarray(0, this.count * STRIDE));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
        gl.bindVertexArray(null);
    }
}

DAW.ArrangeGL = ArrangeGL;

})();
