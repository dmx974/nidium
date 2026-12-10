/*
 * Neon Bay: small WebGL helpers (programs, buffers, render targets) and 4x4 matrices (column major).
 */
"use strict";

// Every function writes into |out| when it is given (no allocation: the loop of a frame reuses its matrices),
// else into a new Float32Array. |out| may be one of the arguments.
const M4 = {
    identity(out) { const m = out || new Float32Array(16); m.fill(0); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    perspective(fovy, aspect, near, far, out) {
        const f = 1 / Math.tan(fovy / 2), m = out || new Float32Array(16);
        m.fill(0);
        m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = 2 * far * near / (near - far);
        return m;
    },
    lookAt(e, t, u, out) {
        let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
        let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
        let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
        l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
        const m = out || new Float32Array(16);
        m[0] = xx; m[4] = xy; m[8] = xz; m[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
        m[1] = yx; m[5] = yy; m[9] = yz; m[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
        m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
        m[3] = 0; m[7] = 0; m[11] = 0; m[15] = 1;
        return m;
    },
    multiply(a, b, out) {
        const m = M4.tmp;
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
            m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
        const o = out || new Float32Array(16);
        o.set(m);
        return o;
    },
    invert(a, out) {
        const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
        const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
        const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
        const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
        const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
        const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
        let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
        if (!det) return M4.identity(out);
        det = 1 / det;
        const m = out || new Float32Array(16);
        m[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; m[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
        m[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; m[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
        m[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; m[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
        m[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; m[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
        m[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; m[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
        m[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; m[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
        m[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; m[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
        m[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; m[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
        return m;
    },
    // A frame from three axes and an origin: local x, y, z go to |x|, |y|, |z|
    basis(x, y, z, o, out) { return M4.basisXYZ(x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2], o[0], o[1], o[2], out); },
    basisXYZ(xx, xy, xz, yx, yy, yz, zx, zy, zz, ox, oy, oz, out) {
        const m = out || new Float32Array(16);
        m[0] = xx; m[1] = xy; m[2] = xz; m[3] = 0; m[4] = yx; m[5] = yy; m[6] = yz; m[7] = 0;
        m[8] = zx; m[9] = zy; m[10] = zz; m[11] = 0; m[12] = ox; m[13] = oy; m[14] = oz; m[15] = 1;
        return m;
    },
    translation(x, y, z, out) { const m = M4.identity(out); m[12] = x; m[13] = y; m[14] = z; return m; },
    rotationX(a, out) { const m = M4.identity(out), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
    rotationZ(a, out) { const m = M4.identity(out), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
    scale(x, y, z, out) { const m = M4.identity(out); m[0] = x; m[5] = y; m[10] = z; return m; },
    // An orthographic projection
    ortho(l, r, b, t, n, f, out) {
        const m = M4.identity(out);
        m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
        m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n);
        return m;
    },
    rotationY(a, out) { const m = M4.identity(out), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
    transform(m, p, out) {
        const x = p[0], y = p[1], z = p[2], o = out || [0, 0, 0];
        o[0] = m[0] * x + m[4] * y + m[8] * z + m[12]; o[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        o[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        return o;
    },
    tmp: new Float32Array(16)
};

const GLU = {
    program(gl, vs, fs, name) {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[city] " + name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[city] " + name + " link: " + gl.getProgramInfoLog(p));
        const u = {}, a = {};
        const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < nu; i++) {
            const n = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
            u[n] = gl.getUniformLocation(p, n);
        }
        const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
        for (let i = 0; i < na; i++) {
            const n = gl.getActiveAttrib(p, i).name;
            a[n] = gl.getAttribLocation(p, n);
        }
        // A uniform the compiler removed is null, as WebGL gives (nidium throws on undefined)
        return { p, u: new Proxy(u, { get: (o, k) => (k in o ? o[k] : null) }), a, name };
    },
    buffer(gl, data) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        return b;
    },
    // A color texture (and a depth buffer if asked) to render into
    target(gl, w, h, depth) {
        const t = { w, h, tex: gl.createTexture(), fbo: gl.createFramebuffer() };
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
        if (depth) {
            t.rb = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, t.rb);
            // 24 bits of depth: the city is 6 km deep
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, t.rb);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) {
                console.log("[city] DEPTH_STENCIL render buffer refused, 16 bits of depth instead");
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
                gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.rb);
            }
        }
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status != gl.FRAMEBUFFER_COMPLETE) console.log("[city] render target incomplete: " + status);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return t;
    },
    /* WebGL 2: a target of half floats (linear light, no limit at white). Options:
         depth: a depth buffer; depthTexture: and it can be read (t.depthTex, 24 bits)
         samples: drawn with multisampling (into t.draw), then resolve(gl, t) copies it into the texture
         mipmaps: linear mipmap filtering (generateMipmap after drawing) */
    hdrTarget(gl, w, h, o) {
        o = o || {};
        const t = { w, h, tex: gl.createTexture(), fbo: gl.createFramebuffer(), hdr: true };
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, o.mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
        if (o.depthTexture) {
            t.depthTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t.depthTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depthTex, 0);
        } else if (o.depth && !o.samples) {
            t.rb = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, t.rb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.rb);
        }
        GLU.check(gl, "hdr");
        t.draw = t.fbo;
        if (o.samples) {
            // The multisampled buffers drawn into; resolve() copies them (color, and depth if it can be read)
            const n = Math.min(o.samples, gl.getParameter(gl.MAX_SAMPLES) || 4);
            t.draw = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, t.draw);
            t.msColor = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, t.msColor);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA16F, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, t.msColor);
            if (o.depth || o.depthTexture) {
                t.msDepth = gl.createRenderbuffer();
                gl.bindRenderbuffer(gl.RENDERBUFFER, t.msDepth);
                gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, w, h);
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.msDepth);
            }
            t.samples = n;
            GLU.check(gl, "hdr " + n + "x");
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return t;
    },
    // The multisampled buffers of an hdrTarget into its texture (and its depth texture)
    resolve(gl, t) {
        if (t.draw === t.fbo) return;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.draw);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbo);
        gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (t.depthTex) gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    },
    check(gl, name) {
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status != gl.FRAMEBUFFER_COMPLETE) console.log("[city] render target " + name + " incomplete: " + status);
    },
    free(gl, t) {
        if (!t) return;
        gl.deleteTexture(t.tex);
        gl.deleteFramebuffer(t.fbo);
        if (t.rb) gl.deleteRenderbuffer(t.rb);
        if (t.depthTex) gl.deleteTexture(t.depthTex);
        if (t.draw && t.draw !== t.fbo) gl.deleteFramebuffer(t.draw);
        if (t.msColor) gl.deleteRenderbuffer(t.msColor);
        if (t.msDepth) gl.deleteRenderbuffer(t.msDepth);
    }
};

/* Builds triangle meshes: position, normal, color, style (10 floats per vertex). Style: 0 lit, 1 + seed a facade
   with windows, -1 emissive (the color is the light, the bloom catches it) */
class MeshBuilder {
    constructor() { this.data = []; }
    get count() { return this.data.length / 10; }
    vertex(p, n, c, s) { this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], s); }
    tri(a, b, c, col, s) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        const n = [nx, ny, nz];
        this.vertex(a, n, col, s); this.vertex(b, n, col, s); this.vertex(c, n, col, s);
    }
    quad(a, b, c, d, col, s) { this.tri(a, b, c, col, s); this.tri(a, c, d, col, s); }
    // An axis aligned box (no bottom)
    box(x0, y0, z0, x1, y1, z1, col, s, roofCol) {
        const p = (x, y, z) => [x, y, z];
        this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), col, s);
        this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), col, s);
        this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), col, s);
        this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), col, s);
        this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), roofCol || col, 0);
    }
    array() { return new Float32Array(this.data); }
}

// Deterministic random numbers
function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hex(c) { return [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255]; }
