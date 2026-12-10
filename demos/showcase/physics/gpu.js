/*
 * Gravity UI 3D: the few things of WebGL 2 that the solver and the scene share. Shaders are GLSL ES 3.00.
 */
"use strict";

const GPU = {
    program(gl, vs, fs, name) {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n" + src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                console.log("[gravity] shader " + name + (type == gl.VERTEX_SHADER ? " (vertex): " : " (fragment): ") + gl.getShaderInfoLog(s));
                GPU.failed = true;
            }
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.log("[gravity] link " + name + ": " + gl.getProgramInfoLog(p)); GPU.failed = true; }
        // Only what the compiler kept has a location
        const u = {}, a = {}, nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS), na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
        for (let i = 0; i < nu; i++) { const n = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ""); u[n] = gl.getUniformLocation(p, n); }
        for (let i = 0; i < na; i++) { const n = gl.getActiveAttrib(p, i).name; a[n] = gl.getAttribLocation(p, n); }
        return { p, u, a, name };
    },
    // Uniforms by name: a number, an array of 2, 3, 4 or 16 numbers; "name:i" for an int. Samplers are set once (units())
    set(gl, prog, values) {
        for (const key in values) {
            const v = values[key], int = key.endsWith(":i"), loc = prog.u[int ? key.slice(0, -2) : key];
            if (loc === undefined || loc === null) continue;
            if (int) gl.uniform1i(loc, v);
            else if (typeof v == "number") gl.uniform1f(loc, v);
            else if (v.length == 2) gl.uniform2f(loc, v[0], v[1]);
            else if (v.length == 3) gl.uniform3f(loc, v[0], v[1], v[2]);
            else if (v.length == 4) gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
            else gl.uniformMatrix4fv(loc, false, v);
        }
    },
    // The texture unit of each sampler of a program, for good: { u_name: unit }
    units(gl, prog, map) {
        gl.useProgram(prog.p);
        for (const name in map) if (prog.u[name] !== undefined) gl.uniform1i(prog.u[name], map[name]);
    },
    // A texture of floats, read texel by texel
    data(gl, w, h, data, comps) {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data || null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
    },
    // A framebuffer on textures (one color attachment each), with a stencil if asked
    target(gl, textures, w, h, stencil) {
        const fbo = gl.createFramebuffer(), bufs = [];
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        textures.forEach((t, i) => {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
            bufs.push(gl.COLOR_ATTACHMENT0 + i);
        });
        if (stencil) {
            const rb = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb);
        }
        gl.drawBuffers(bufs);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status != gl.FRAMEBUFFER_COMPLETE) { console.log("[gravity] framebuffer incomplete: 0x" + status.toString(16)); GPU.failed = true; }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return { fbo, w, h };
    },
    // The time the GPU spends on something, read a few frames later (never waited for): time(name, fn), then ms[name]
    timer(gl) {
        const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2"), pending = [], ms = {}, sum = {};
        return {
            ms,
            poll() {
                while (pending.length && gl.getQueryParameter(pending[0].q, gl.QUERY_RESULT_AVAILABLE)) {
                    const e = pending.shift();
                    if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
                        const v = gl.getQueryParameter(e.q, gl.QUERY_RESULT) / 1e6, s = sum[e.name] || (sum[e.name] = { t: 0, n: 0 });
                        s.t += v; s.n++;
                    }
                    gl.deleteQuery(e.q);
                }
            },
            // The average since the last call
            flush() { for (const k in sum) { ms[k] = sum[k].n ? sum[k].t / sum[k].n : 0; sum[k].t = 0; sum[k].n = 0; } return ms; },
            time(name, fn) {
                // One query at a time (they don't nest), and never a long queue of them
                if (!ext || this.busy || pending.length >= 8) return fn();
                const q = gl.createQuery();
                this.busy = true;
                gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
                fn();
                gl.endQuery(ext.TIME_ELAPSED_EXT);
                this.busy = false;
                pending.push({ q, name });
            }
        };
    }
};
