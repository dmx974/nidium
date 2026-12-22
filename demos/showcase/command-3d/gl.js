/*
 * Helios Command: vectors, 4x4 matrices (column major), the camera, and small WebGL helpers (programs, buffers,
 * textures, render targets, instances, ribbons). GX.context() gives a WebGL 2 context: float textures that can
 * be rendered into (EXT_color_buffer_float), instances, multisampled targets. Without WebGL 2 (or with --webgl1)
 * it's a WebGL 1 context with its extensions, and no multisampling. The shaders are written once, in the GLSL
 * of WebGL 1: GX.program() rewrites them in GLSL ES 3.00 for WebGL 2.
 */
"use strict";

// The formats of the float and depth textures: GX.caps() sets them to what the context (or its extensions) defines.
// These are the OpenGL names, which a nidium without WebGL extensions (before December 2026) takes as they are
const GLX = { RGBA16F: 0x881A, RGBA32F: 0x8814, HALF_FLOAT: 0x1406, DEPTH_COMPONENT24: 0x81A6, DEPTH_COMPONENT: 0x1902 };

const V3 = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
    dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
    // Spherical interpolation of two unit vectors
    slerp(a, b, t) {
        const d = Math.max(-1, Math.min(1, V3.dot(a, b))), w = Math.acos(d);
        if (w < 1e-4) return V3.lerp(a, b, t);
        const s = Math.sin(w), ka = Math.sin((1 - t) * w) / s, kb = Math.sin(t * w) / s;
        return [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
    }
};

const M4 = {
    identity() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    perspective(out, fovy, aspect, near, far) {
        const f = 1 / Math.tan(fovy / 2);
        out.fill(0);
        out[0] = f / aspect; out[5] = f; out[10] = (far + near) / (near - far); out[11] = -1;
        out[14] = 2 * far * near / (near - far);
        return out;
    },
    lookAt(out, e, t, u) {
        let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
        let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
        let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
        l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
        out[0] = xx; out[4] = xy; out[8] = xz; out[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
        out[1] = yx; out[5] = yy; out[9] = yz; out[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
        out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
        out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
        return out;
    },
    multiply(out, a, b) {
        for (let c = 0; c < 4; c++) {
            const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
            for (let r = 0; r < 4; r++) T16[c * 4 + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
        }
        out.set(T16);
        return out;
    },
    invert(out, a) {
        const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
        const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
        const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
        const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
        const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
        const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
        let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
        if (!det) return out;
        det = 1 / det;
        out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
        out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
        out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
        out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
        out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
        out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
        out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
        out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
        return out;
    }
};
const T16 = new Float32Array(16);

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeInOut = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

// Deterministic random numbers
function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/* The camera: a perspective looking at a target, and the screen position of the points of the world */
class Camera {
    constructor() {
        this.eye = [0, 0, 30];
        this.target = [0, 0, 0];
        this.up = [0, 1, 0];
        this.fov = 42 * Math.PI / 180;
        this.near = 0.25;
        this.far = 900;
        this.aspect = 16 / 9;
        this.view = new Float32Array(16);
        this.proj = new Float32Array(16);
        this.viewProj = new Float32Array(16);
        this.invViewProj = new Float32Array(16);
        this.w = 1600;
        this.h = 900;
    }
    update() {
        M4.lookAt(this.view, this.eye, this.target, this.up);
        M4.perspective(this.proj, this.fov, this.aspect, this.near, this.far);
        M4.multiply(this.viewProj, this.proj, this.view);
        M4.invert(this.invViewProj, this.viewProj);
        const v = this.view;
        this.right = [v[0], v[4], v[8]];
        this.upv = [v[1], v[5], v[9]];
        this.fwd = [-v[2], -v[6], -v[10]];
    }
    // A point of the world in the window (CSS pixels): [x, y, distance along the view], or null behind the camera
    project(p) {
        const m = this.viewProj;
        const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
        if (w < this.near) return null;
        const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
        const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
        return [(x * 0.5 + 0.5) * this.w, (0.5 - y * 0.5) * this.h, w];
    }
    // Can a sphere be in the picture
    sees(c, radius) {
        const m = this.viewProj;
        const w = m[3] * c[0] + m[7] * c[1] + m[11] * c[2] + m[15];
        if (w < -radius) return false;
        if (w < radius) return true;
        const x = (m[0] * c[0] + m[4] * c[1] + m[8] * c[2] + m[12]) / w, y = (m[1] * c[0] + m[5] * c[1] + m[9] * c[2] + m[13]) / w;
        return Math.abs(x) < 1 + radius * this.proj[0] / w && Math.abs(y) < 1 + radius * this.proj[5] / w;
    }
    // The ray of a pixel of the window: [origin, direction]
    ray(x, y) {
        const k = Math.tan(this.fov / 2);
        const sx = (x / this.w * 2 - 1) * k * this.aspect, sy = (1 - y / this.h * 2) * k;
        const d = V3.norm([this.fwd[0] + this.right[0] * sx + this.upv[0] * sy,
            this.fwd[1] + this.right[1] * sx + this.upv[1] * sy, this.fwd[2] + this.right[2] * sx + this.upv[2] * sy]);
        return [this.eye, d];
    }
}

const GX = {
    // What the context of the application is and can do (there is one context): set by context()
    gl2: false,
    samples: 0,
    // Pixels per point of its drawing buffer. A shader that has a "u_ratio" uniform gets it when it's linked: what is
    // counted in pixels (a point sprite, a line made with fwidth()) is multiplied by it, and looks the same on every display
    ratio: 1,
    instancing: null,

    // The context of a canvas: WebGL 2, or WebGL 1 when there is none (or with --webgl1), with what the helpers need.
    // The canvas itself isn't multisampled: the scene is drawn in a target (see target()), then post-processed
    context(canvas) {
        const pixelRatio = window.devicePixelRatio || 1;
        let gl = process.argv.indexOf("--webgl1") == -1 ? canvas.getContext("webgl2", { antialias: false, pixelRatio }) : null;
        GX.gl2 = !!gl;
        if (!gl) gl = canvas.getContext("webgl", { pixelRatio });
        GX.ratio = gl.drawingBufferWidth / canvas.width;
        GX.caps(gl);
        return gl;
    },
    // Enables the extensions the helpers need. Called by context()
    caps(gl) {
        const ext = (name) => gl.getExtension(name);
        if (GX.gl2) {
            const c = ext("EXT_color_buffer_float");
            ext("OES_texture_float_linear");
            GLX.RGBA32F = gl.RGBA32F;
            GLX.RGBA16F = gl.RGBA16F;
            GLX.HALF_FLOAT = gl.HALF_FLOAT;
            GLX.DEPTH_COMPONENT24 = gl.DEPTH_COMPONENT24;
            GX.samples = c && process.argv.indexOf("--no-msaa") == -1 ? Math.min(4, gl.getParameter(gl.MAX_SAMPLES)) : 0;
            GX.instancing = { divisor: (loc, d) => gl.vertexAttribDivisor(loc, d), draw: (mode, first, count, n) => gl.drawArraysInstanced(mode, first, count, n) };
            return { float: !!c, halfFloat: !!c, depth: true };
        }
        const f = ext("OES_texture_float"), h = ext("OES_texture_half_float"), d = ext("WEBGL_depth_texture"), i = ext("ANGLE_instanced_arrays");
        for (const n of ["OES_texture_float_linear", "OES_texture_half_float_linear", "WEBGL_color_buffer_float", "EXT_color_buffer_half_float",
            "OES_standard_derivatives"]) ext(n);
        if (f) GLX.RGBA32F = gl.RGBA;
        if (h) { GLX.RGBA16F = gl.RGBA; GLX.HALF_FLOAT = h.HALF_FLOAT_OES; }
        if (d) GLX.DEPTH_COMPONENT24 = gl.DEPTH_COMPONENT;
        GX.instancing = i && { divisor: (loc, n) => i.vertexAttribDivisorANGLE(loc, n), draw: (mode, first, count, n) => i.drawArraysInstancedANGLE(mode, first, count, n) };
        return { float: !!f, halfFloat: !!h, depth: !!d };
    },
    // A shader of WebGL 1 in GLSL ES 3.00: the storage qualifiers, the texture functions, the output of the fragment
    // shader. Extensions are part of the language there. With multisampling the varyings are "centroid": a pixel
    // whose center is outside a thin triangle (a ribbon seen edge-on) otherwise gets values extrapolated far beyond
    // the ones of the vertices, up to infinity, which the bloom then spreads as black squares
    es3(src, fragment) {
        // "flat varying" (not WebGL 1): what is the same for a whole instance, not interpolated at all
        src = src.replace(/^\s*#extension.*$/gm, "").replace(/\btexture(2D|Cube)\b/g, "texture")
            .replace(/\bflat\s+varying\b/g, "flat " + (fragment ? "in" : "out"))
            .replace(/\battribute\b/g, "in").replace(/\bvarying\b/g, (GX.samples ? "centroid " : "") + (fragment ? "in" : "out"));
        if (fragment) {
            src = src.replace(/\bgl_FragColor\b/g, "n_color");
            src = /precision\s+\w+\s+float\s*;/.test(src) ? src.replace(/(precision\s+\w+\s+float\s*;)/, "$1\nout vec4 n_color;")
                : "precision highp float;\nout vec4 n_color;\n" + src;
        }
        return "#version 300 es\n" + src;
    },
    program(gl, vs, fs, name) {
        const p = gl.createProgram();
        for (let [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            if (GX.gl2) src = GX.es3(src, type == gl.FRAGMENT_SHADER);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                console.log("[helios] shader " + name + (type == gl.VERTEX_SHADER ? " (vertex): " : " (fragment): ") + gl.getShaderInfoLog(s));
            }
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[helios] link " + name + ": " + gl.getProgramInfoLog(p));
        // Only what the compiler kept has a location: the uniforms a shader doesn't use are skipped by set()
        const u = {}, a = {};
        const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < nu; i++) {
            const n = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
            u[n] = gl.getUniformLocation(p, n);
        }
        if (u.u_ratio) { gl.useProgram(p); gl.uniform1f(u.u_ratio, GX.ratio); }
        const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
        for (let i = 0; i < na; i++) {
            const n = gl.getActiveAttrib(p, i).name;
            a[n] = gl.getAttribLocation(p, n);
        }
        return { p, u, a, name };
    },
    // Uniforms from an object: numbers, arrays of 2 to 4 numbers, Float32Array(16) matrices, Float32Array(n) with
    // a "name:k" key for arrays of vectors of k components
    set(gl, prog, values) {
        for (const key in values) {
            const v = values[key];
            const colon = key.indexOf(":");
            const name = colon < 0 ? key : key.slice(0, colon);
            const loc = prog.u[name];
            if (loc === undefined || loc === null) continue;
            if (colon >= 0) {
                gl["uniform" + key.slice(colon + 1) + "fv"](loc, v);
            } else if (typeof v == "number") {
                gl.uniform1f(loc, v);
            } else if (v.length == 16) {
                gl.uniformMatrix4fv(loc, false, v);
            } else if (v.length == 2) {
                gl.uniform2f(loc, v[0], v[1]);
            } else if (v.length == 3) {
                gl.uniform3f(loc, v[0], v[1], v[2]);
            } else if (v.length == 4) {
                gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
            }
        }
    },
    tex(gl, prog, name, unit, texture) {
        const loc = prog.u[name];
        if (loc === undefined || loc === null) return;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(loc, unit);
    },
    buffer(gl, data, dynamic) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        return b;
    },
    // Draws a buffer of floats: layout is [[attribute, components], ...] in the order of the buffer
    draw(gl, prog, buf, layout, mode, count, first) {
        let stride = 0;
        for (const l of layout) stride += l[1];
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        let off = 0;
        for (const l of layout) {
            const loc = prog.a[l[0]];
            if (loc !== undefined && loc >= 0) {
                gl.enableVertexAttribArray(loc);
                gl.vertexAttribPointer(loc, l[1], gl.FLOAT, false, stride * 4, off * 4);
            }
            off += l[1];
        }
        gl.drawArrays(mode, first || 0, count);
        for (const l of layout) {
            const loc = prog.a[l[0]];
            if (loc !== undefined && loc >= 0) gl.disableVertexAttribArray(loc);
        }
    },
    // Draws n instances of a buffer. per is [[buffer, layout], ...]: what each instance reads once
    drawInstanced(gl, prog, buf, layout, per, mode, count, n) {
        const I = GX.instancing, used = [];
        const bind = (b, lay, divisor) => {
            let stride = 0, off = 0;
            for (const l of lay) stride += l[1];
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            for (const l of lay) {
                const loc = prog.a[l[0]];
                if (loc !== undefined && loc >= 0) {
                    gl.enableVertexAttribArray(loc);
                    gl.vertexAttribPointer(loc, l[1], gl.FLOAT, false, stride * 4, off * 4);
                    I.divisor(loc, divisor);
                    used.push(loc);
                }
                off += l[1];
            }
        };
        bind(buf, layout, 0);
        for (const p of per) bind(p[0], p[1], 1);
        I.draw(mode, 0, count, n);
        for (const loc of used) {
            I.divisor(loc, 0);
            gl.disableVertexAttribArray(loc);
        }
    },
    texture(gl, w, h, data, o) {
        o = o || {};
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, o.internal || gl.RGBA, w, h, 0, o.format || gl.RGBA, o.type || gl.UNSIGNED_BYTE, data || null);
        const filter = o.filter || gl.LINEAR;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        if (o.mips) {
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        } else {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, o.wrapS || gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, o.wrapT || gl.CLAMP_TO_EDGE);
        return t;
    },
    // A texture to render into. o.float: 16 bits floats (HDR), o.float32, o.depth: a depth texture that can be read.
    // o.samples (WebGL 2): what is drawn goes to multisampled buffers, that resolve() copies into the textures
    target(gl, w, h, o) {
        o = o || {};
        const t = { w, h, fbo: gl.createFramebuffer() };
        t.tex = GX.texture(gl, w, h, null, {
            internal: o.float32 ? GLX.RGBA32F : o.float ? GLX.RGBA16F : gl.RGBA,
            type: o.float32 ? gl.FLOAT : o.float ? GLX.HALF_FLOAT : gl.UNSIGNED_BYTE,
            filter: o.nearest ? gl.NEAREST : gl.LINEAR
        });
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
        if (o.depth) {
            t.depth = GX.texture(gl, w, h, null, {
                internal: GLX.DEPTH_COMPONENT24, format: GLX.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, filter: gl.NEAREST
            });
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depth, 0);
        }
        let status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status != gl.FRAMEBUFFER_COMPLETE) console.log("[helios] render target " + w + "x" + h + " incomplete: " + status);
        if (o.samples && GX.gl2) {
            const m = t.ms = { fbo: gl.createFramebuffer(), buffers: [] };
            gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
            const attach = (point, format) => {
                const rb = gl.createRenderbuffer();
                gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
                gl.renderbufferStorageMultisample(gl.RENDERBUFFER, o.samples, format, w, h);
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, point, gl.RENDERBUFFER, rb);
                m.buffers.push(rb);
            };
            attach(gl.COLOR_ATTACHMENT0, o.float32 ? gl.RGBA32F : o.float ? gl.RGBA16F : gl.RGBA8);
            if (o.depth) attach(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24);
            status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (status != gl.FRAMEBUFFER_COMPLETE) {
                console.log("[helios] multisampled target " + w + "x" + h + " incomplete: " + status + ", not used");
                GX.freeSamples(gl, t);
            }
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return t;
    },
    freeSamples(gl, t) {
        if (!t.ms) return;
        for (const rb of t.ms.buffers) gl.deleteRenderbuffer(rb);
        gl.deleteFramebuffer(t.ms.fbo);
        t.ms = null;
    },
    free(gl, t) {
        if (!t) return;
        GX.freeSamples(gl, t);
        gl.deleteTexture(t.tex);
        if (t.depth) gl.deleteTexture(t.depth);
        gl.deleteFramebuffer(t.fbo);
    },
    bind(gl, t) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms ? t.ms.fbo : t.fbo);
        gl.viewport(0, 0, t.w, t.h);
    },
    // Once a multisampled target is drawn: its samples become the pixels of its textures (color and depth)
    resolve(gl, t) {
        if (!t.ms) return;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.ms.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbo);
        gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT | (t.depth ? gl.DEPTH_BUFFER_BIT : 0), gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
};

/*
 * Ribbons: lines with a width, drawn as two triangles per segment and widened in the vertex shader, towards the
 * screen. 8 floats per vertex: position, another point further along the line (the direction), side (-1 or 1,
 * across), t (along).
 * A program adds what it needs after them (LINE.EXTRA floats, the same for the whole line).
 */
const LINE = {
    LAYOUT: [["a_pos", 3], ["a_other", 3], ["a_side", 1], ["a_t", 1]],
    // out: array of numbers. pts: [[x, y, z], ...]. extra: numbers added to each vertex. t goes from t0 to t1
    add(out, pts, extra, t0, t1) {
        const n = pts.length;
        if (t0 === undefined) { t0 = 0; t1 = 1; }
        for (let i = 0; i < n - 1; i++) {
            const a = pts[i], b = pts[i + 1];
            const ta = t0 + (t1 - t0) * i / (n - 1), tb = t0 + (t1 - t0) * (i + 1) / (n - 1);
            // The vertices of b get a point further along the line as "other": the same direction as the ones of a
            const c = [2 * b[0] - a[0], 2 * b[1] - a[1], 2 * b[2] - a[2]];
            const v = [[a, b, -1, ta], [a, b, 1, ta], [b, c, -1, tb], [a, b, 1, ta], [b, c, 1, tb], [b, c, -1, tb]];
            for (const q of v) {
                out.push(q[0][0], q[0][1], q[0][2], q[1][0], q[1][1], q[1][2], q[2], q[3]);
                if (extra) for (const e of extra) out.push(e);
            }
        }
    },
    // GLSL: the clip position of a vertex of a ribbon of `width` points (u_res is in points). v_edge has to be set to a_side by the caller
    GLSL: `
uniform vec2 u_res;
vec4 ribbon(mat4 vp, vec3 pos, vec3 other, float side, float width) {
    vec4 a = vp * vec4(pos, 1.0), b = vp * vec4(other, 1.0);
    vec2 pa = a.xy / max(a.w, 0.001), pb = b.xy / max(b.w, 0.001);
    vec2 d = (pb - pa) * u_res;
    float l = length(d);
    d = l > 0.0001 ? d / l : vec2(1.0, 0.0);
    vec2 n = vec2(-d.y, d.x);
    a.xy += n * side * width / u_res * 2.0 * a.w;
    return a;
}
`,
    // GLSL: gl.LINES are one pixel wide whatever the display has, thinner and dimmer where a point has several. There a
    // line is a strip of 4 vertices, one point wide: the clip position of its corner (x the end, y the side, -1 or 1)
    // between the clip positions p and q, cut at the near plane. t is where that end is from p (0) to q (1)
    WIDE: `
vec4 wideLine(vec4 p, vec4 q, vec2 corner, vec2 res, out float t) {
    float np = p.z + p.w, nq = q.z + q.w, ta = 0.0, tb = 1.0;
    if (np < 0.0 && nq > 0.0) ta = np / (np - nq);
    else if (nq < 0.0 && np > 0.0) tb = np / (np - nq);
    vec4 a = mix(p, q, ta), b = mix(p, q, tb), o = corner.x < 0.0 ? a : b;
    vec2 d = (b.xy / b.w - a.xy / a.w) * res;
    t = corner.x < 0.0 ? ta : tb;
    o.xy += vec2(-d.y, d.x) / max(length(d), 0.00001) * corner.y / res * o.w;
    return o;
}
`
};

/* GLSL shared by the shaders: hashes and value noise */
const NOISE_GLSL = `
float hash11(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash31(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise2(vec2 x) {
    vec2 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float noise3(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm3(vec3 p) {
    float f = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { f += a * noise3(p); p = p * 2.03 + vec3(0.13, 0.71, 0.37); a *= 0.5; }
    return f;
}
float fbm2(vec2 p) {
    float f = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { f += a * noise2(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return f;
}
`;
