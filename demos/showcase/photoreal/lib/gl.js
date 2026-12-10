/*
 * Photoreal: WebGL 2 helpers. Programs (with #defines, cached, their uniforms set by name), textures, render
 * targets, the full screen triangle.
 */

export const GL = {
    RGBA16F: 0x881a, RGBA32F: 0x8814, RG32F: 0x8230, R32F: 0x822e, RG16F: 0x822f, R16F: 0x822d, R8: 0x8229, RG8: 0x822b, R11F_G11F_B10F: 0x8c3a,
    SRGB8_ALPHA8: 0x8c43, RGBA8: 0x8058, DEPTH_COMPONENT24: 0x81a6, DEPTH_COMPONENT32F: 0x8cac, DEPTH24_STENCIL8: 0x88f0,
    HALF_FLOAT: 0x140b, RED: 0x1903, RG: 0x8227, TEXTURE_2D_ARRAY: 0x8c1a, TEXTURE_COMPARE_MODE: 0x884c,
    TEXTURE_COMPARE_FUNC: 0x884d, COMPARE_REF_TO_TEXTURE: 0x884e, TEXTURE_MAX_LEVEL: 0x813d, TEXTURE_BASE_LEVEL: 0x813c,
    TEXTURE_MAX_ANISOTROPY: 0x84fe, READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, COLOR_ATTACHMENT1: 0x8ce1,
    COLOR_ATTACHMENT2: 0x8ce2, UNSIGNED_INT: 0x1405, TEXTURE_WRAP_R: 0x8072, TEXTURE_3D: 0x806f,
};

// The format and type of an internal format, for texImage/texStorage
const FORMATS = {
    [GL.RGBA16F]: [0x1908, GL.HALF_FLOAT], [GL.RGBA32F]: [0x1908, 0x1406], [GL.RG16F]: [GL.RG, GL.HALF_FLOAT],
    [GL.R16F]: [GL.RED, GL.HALF_FLOAT], [GL.R8]: [GL.RED, 0x1401], [GL.RG8]: [GL.RG, 0x1401],
    [GL.R11F_G11F_B10F]: [0x1907, GL.HALF_FLOAT], [GL.SRGB8_ALPHA8]: [0x1908, 0x1401], [GL.RGBA8]: [0x1908, 0x1401],
    [GL.DEPTH_COMPONENT24]: [0x1902, 0x1405], [GL.DEPTH_COMPONENT32F]: [0x1902, 0x1406],
    [GL.DEPTH24_STENCIL8]: [0x84f9, 0x84fa],
};

export const isDepthFormat = (f) => f === GL.DEPTH_COMPONENT24 || f === GL.DEPTH_COMPONENT32F || f === GL.DEPTH24_STENCIL8;

export class Context {
    constructor(gl) {
        this.gl = gl;
        this.programs = new Map();
        this.stats = { drawCalls: 0, triangles: 0 };
        this.anisotropy = gl.getExtension("EXT_texture_filter_anisotropic") ? 16 : 0;
        gl.getExtension("EXT_color_buffer_float");
        gl.getExtension("OES_texture_float_linear");
        const vao = gl.createVertexArray();
        this.emptyVAO = vao;
        this.units = 0;
        this.white = this.texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
        this.black = this.texture({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) });
        this.flatNormal = this.texture({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]) });
        this.dummyCube = (() => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
            for (let f = 0; f < 6; f++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
            return { tex: t, target: gl.TEXTURE_CUBE_MAP };
        })();
    }

    /*
     * A program from the sources of its two shaders and a set of defines ({ NAME: value }). Programs are cached by
     * source and defines. program.set(name, value) sets a uniform from its type; textures are given as
     * { tex, target } (or a render target attachment) and get their unit in the order they are set, from 0
     * after each use().
     */
    program(vs, fs, defines = {}) {
        const key = vs + "\u0000" + fs + "\u0000" + JSON.stringify(defines);
        let p = this.programs.get(key);
        if (p) return p;
        p = new Program(this, vs, fs, defines);
        this.programs.set(key, p);
        return p;
    }

    /*
     * A 2D texture. Options: width, height, internalFormat (RGBA8), data (typed array) or image (Image, Canvas),
     * mipmaps (true for images), filter ("linear", "nearest"), wrap ("repeat", "clamp", "mirror"), anisotropy,
     * levels (texStorage levels), srgb (images: sampled as sRGB).
     */
    texture(o) {
        const gl = this.gl, t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        let w = o.width, h = o.height;
        const mip = o.mipmaps !== undefined ? o.mipmaps : !!o.image;
        if (o.image) {
            w = o.image.width; h = o.image.height;
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, o.srgb ? GL.SRGB8_ALPHA8 : gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, o.image);
        } else {
            const ifmt = o.internalFormat || GL.RGBA8;
            const [fmt, type] = FORMATS[ifmt] || [gl.RGBA, gl.UNSIGNED_BYTE];
            gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, o.type || type, o.data || null);
        }
        this._params(gl.TEXTURE_2D, o, mip);
        if (mip) gl.generateMipmap(gl.TEXTURE_2D);
        return { tex: t, target: gl.TEXTURE_2D, width: w, height: h };
    }

    _params(target, o, mip) {
        const gl = this.gl;
        const nearest = o.filter === "nearest";
        gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mip ? (nearest ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_LINEAR) : (nearest ? gl.NEAREST : gl.LINEAR));
        const wrap = o.wrap === "repeat" || (o.wrap === undefined && o.image) ? gl.REPEAT : o.wrap === "mirror" ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
        gl.texParameteri(target, gl.TEXTURE_WRAP_S, o.wrapS || wrap);
        gl.texParameteri(target, gl.TEXTURE_WRAP_T, o.wrapT || wrap);
        if (target === gl.TEXTURE_CUBE_MAP) gl.texParameteri(target, GL.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        if (mip && this.anisotropy && o.anisotropy !== 0) gl.texParameterf(target, GL.TEXTURE_MAX_ANISOTROPY, o.anisotropy || this.anisotropy);
    }

    // A cube map: size, internalFormat (RGBA16F), mipmaps (allocates all the levels)
    cube(o) {
        const gl = this.gl, t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
        const ifmt = o.internalFormat || GL.RGBA16F, levels = o.mipmaps ? Math.floor(Math.log2(o.size)) + 1 : 1;
        gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, ifmt, o.size, o.size);
        this._params(gl.TEXTURE_CUBE_MAP, { wrap: "clamp" }, levels > 1);
        return { tex: t, target: gl.TEXTURE_CUBE_MAP, size: o.size, levels };
    }

    /*
     * A render target: width, height, colors ([internalFormat...], or [] for depth only), depth (an internal
     * format, or false), depthTexture (true to sample the depth), filter, mipmaps (of the first color), layers
     * (a 2D array of depth textures, for the cascades). target.colors[i] and target.depth are textures.
     */
    target(o) {
        const gl = this.gl, fb = gl.createFramebuffer();
        const t = { fb, width: o.width, height: o.height, colors: [], depth: null, options: o };
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        const colors = o.colors || [GL.RGBA16F];
        colors.forEach((ifmt, i) => {
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            const levels = o.mipmaps && i === 0 ? Math.floor(Math.log2(Math.max(o.width, o.height))) + 1 : 1;
            gl.texStorage2D(gl.TEXTURE_2D, levels, ifmt, o.width, o.height);
            this._params(gl.TEXTURE_2D, { filter: o.filter, wrap: o.wrap || "clamp", anisotropy: 0 }, levels > 1);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
            t.colors.push({ tex, target: gl.TEXTURE_2D, width: o.width, height: o.height, levels });
        });
        if (o.depth !== false) {
            const ifmt = o.depth || GL.DEPTH_COMPONENT24;
            const attach = ifmt === GL.DEPTH24_STENCIL8 ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT;
            if (o.depthTexture) {
                const tex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texStorage2D(gl.TEXTURE_2D, 1, ifmt, o.width, o.height);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, attach, gl.TEXTURE_2D, tex, 0);
                t.depth = { tex, target: gl.TEXTURE_2D, width: o.width, height: o.height };
            } else {
                const rb = gl.createRenderbuffer();
                gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
                gl.renderbufferStorage(gl.RENDERBUFFER, ifmt, o.width, o.height);
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attach, gl.RENDERBUFFER, rb);
                t.depthRB = rb;
            }
        }
        if (colors.length > 1) gl.drawBuffers(colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
        if (!colors.length) { gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); }
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status !== gl.FRAMEBUFFER_COMPLETE) console.log(`[photoreal] incomplete framebuffer 0x${status.toString(16)} (${o.name || ""})`);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return t;
    }

    deleteTarget(t) {
        const gl = this.gl;
        if (!t) return;
        for (const c of t.colors) gl.deleteTexture(c.tex);
        if (t.depth) gl.deleteTexture(t.depth.tex);
        if (t.depthRB) gl.deleteRenderbuffer(t.depthRB);
        gl.deleteFramebuffer(t.fb);
    }

    // A framebuffer drawing in one level (and face) of a texture
    levelTarget(tex, level, face = -1, width, height) {
        const gl = this.gl, fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, face >= 0 ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D, tex.tex, level);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return { fb, width, height, colors: [], level };
    }

    bind(target, clear) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
        const w = target ? target.width : this.width, h = target ? target.height : this.height;
        gl.viewport(0, 0, w, h);
        if (clear) {
            gl.clearColor(...(clear.color || [0, 0, 0, 0]));
            gl.clearDepth(1);
            gl.clear((clear.color !== null ? gl.COLOR_BUFFER_BIT : 0) | (clear.depth !== false ? gl.DEPTH_BUFFER_BIT : 0));
        }
    }

    // The full screen triangle (positions from gl_VertexID)
    fullscreen(program) {
        const gl = this.gl;
        gl.bindVertexArray(this.emptyVAO);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.stats.drawCalls++;
    }

    /*
     * A post process pass: runs fs (a fragment shader of FULLSCREEN_VS) in the target with the uniforms given.
     */
    pass(fs, target, uniforms, defines) {
        const gl = this.gl;
        const p = this.program(FULLSCREEN_VS, fs, defines);
        this.bind(target);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        p.use();
        for (const k in uniforms) p.set(k, uniforms[k]);
        this.fullscreen(p);
        return p;
    }
}

export const FULLSCREEN_VS = `#version 300 es
out vec2 vUV;
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    vUV = p;
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

let programIds = 0;

class Program {
    constructor(ctx, vs, fs, defines) {
        const gl = ctx.gl;
        this.id = ++programIds;
        this.ctx = ctx;
        const head = Object.entries(defines).filter(([, v]) => v !== false && v !== undefined)
            .map(([k, v]) => `#define ${k} ${v === true ? 1 : v}`).join("\n");
        const inject = (src) => {
            const nl = src.indexOf("\n");
            return src.slice(0, nl + 1) + "precision highp float;\nprecision highp int;\nprecision highp sampler2DArray;\nprecision highp sampler2DShadow;\nprecision highp sampler2DArrayShadow;\n" + head + "\n#line 1\n" + src.slice(nl + 1);
        };
        const compile = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, inject(src));
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                const log = gl.getShaderInfoLog(s);
                const lines = inject(src).split("\n").map((l, i) => `${String(i + 1).padStart(4)} ${l}`).join("\n");
                console.log(`[photoreal] shader error:\n${log}\n${lines}`);
                throw new Error("Shader compilation failed: " + log);
            }
            return s;
        };
        const p = this.p = gl.createProgram();
        gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
        gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
        // The attributes of the meshes, always at the same locations
        ATTRIBUTES.forEach((name, i) => gl.bindAttribLocation(p, i, name));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(p);
            console.log(`[photoreal] link error: ${log}`);
            throw new Error("Program link failed: " + log);
        }
        // Each sampler has its own texture unit, for good
        this.uniforms = new Map();
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        const SAMPLERS = [gl.SAMPLER_2D, gl.SAMPLER_CUBE, 0x8dc1 /* 2D array */, 0x8b62 /* 2D shadow */, 0x8dc4 /* 2D array shadow */, gl.SAMPLER_3D, 0x8dc5 /* cube shadow */];
        let unit = 0;
        gl.useProgram(p);
        for (let i = 0; i < n; i++) {
            const info = gl.getActiveUniform(p, i);
            const name = info.name.replace(/\[0\]$/, "");
            const u = { loc: gl.getUniformLocation(p, info.name), type: info.type, size: info.size };
            if (SAMPLERS.includes(info.type)) {
                u.unit = unit++;
                gl.uniform1i(u.loc, u.unit);
            }
            this.uniforms.set(name, u);
        }
    }

    use() {
        this.ctx.gl.useProgram(this.p);
        this.ctx.current = this;
        return this;
    }

    has(name) { return this.uniforms.has(name); }

    set(name, v) {
        const u = this.uniforms.get(name);
        if (!u) return this;
        const gl = this.ctx.gl;
        switch (u.type) {
            case gl.FLOAT: u.size > 1 ? gl.uniform1fv(u.loc, v) : gl.uniform1f(u.loc, v); break;
            case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
            case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
            case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
            case gl.INT: case gl.BOOL: u.size > 1 ? gl.uniform1iv(u.loc, v) : gl.uniform1i(u.loc, v | 0); break;
            case gl.INT_VEC2: gl.uniform2iv(u.loc, v); break;
            case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
            case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
            default: {
                if (u.unit === undefined) break;
                const t = v || (u.type === gl.SAMPLER_CUBE ? this.ctx.dummyCube : u.type === gl.SAMPLER_2D ? this.ctx.white : null);
                if (!t) break;
                gl.activeTexture(gl.TEXTURE0 + u.unit);
                gl.bindTexture(t.target || gl.TEXTURE_2D, t.tex);
            }
        }
        return this;
    }
}

// The locations of the vertex attributes, shared by all the programs
export const ATTRIBUTES = ["aPosition", "aNormal", "aTangent", "aUV0", "aUV1", "aColor", "aInstance0", "aInstance1", "aInstance2", "aInstance3", "aInstanceData"];
export const LOC = Object.fromEntries(ATTRIBUTES.map((n, i) => [n, i]));

// Halton (2, 3) jitter of the temporal anti aliasing, in [-0.5, 0.5]
export function halton(i, b) {
    let f = 1, r = 0;
    while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); }
    return r;
}
