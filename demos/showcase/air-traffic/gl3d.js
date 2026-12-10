/*
 * A tiny WebGL helper for the control rooms (until the shared 3D library lands) : a canvas with a WebGL context,
 * matrices, and a batch of colored points, lines and triangles (x y z, r g b a, point size) drawn with one program.
 * Static meshes are uploaded once, dynamic geometry is rebuilt each frame in a preallocated array.
 */
(function() {
"use strict";
const VS = `
attribute vec3 a_pos; attribute vec4 a_col; attribute float a_size;
uniform mat4 u_vp; varying vec4 v_col;
void main() { gl_Position = u_vp * vec4(a_pos, 1.0); v_col = a_col; gl_PointSize = a_size; }`;
const FS = `
precision mediump float;
uniform float u_round; varying vec4 v_col;
void main() {
    vec4 c = v_col;
    if (u_round > 0.5) { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; c.a *= 1.0 - r * r * 0.8; }
    gl_FragColor = vec4(c.rgb * c.a, c.a);
}`;

const mat = {
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    perspective(fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
    lookAt(e, c, up) {
        let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
        let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx; l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx, o = new Float32Array(16);
        o[0] = xx; o[1] = yx; o[2] = zx; o[4] = xy; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
        o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]); o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1; return o;
    }
};

class Batch {
    constructor(cap) { this.a = new Float32Array(cap * 8); this.n = 0; this.cap = cap; }
    clear() { this.n = 0; }
    v(x, y, z, c, s) { if (this.n >= this.cap) return; const i = this.n++ * 8, a = this.a; a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = c[0]; a[i + 4] = c[1]; a[i + 5] = c[2]; a[i + 6] = c[3]; a[i + 7] = s || 1; }
    point(p, c, s) { this.v(p[0], p[1], p[2], c, s); }
    line(p, q, c, d) { this.v(p[0], p[1], p[2], c); this.v(q[0], q[1], q[2], d || c); }
    tri(p, q, r, c, d, e) { this.v(p[0], p[1], p[2], c); this.v(q[0], q[1], q[2], d || c); this.v(r[0], r[1], r[2], e || c); }
    quad(p, q, r, s, c) { this.tri(p, q, r, c); this.tri(p, r, s, c); }
}

class View {
    constructor(parent, x, y, w, h) {
        this.w = w; this.h = h;
        const c = this.canvas = new Canvas(w, h);
        c.position = "relative"; c.left = x; c.top = y;
        parent.add(c);
        const gl = this.gl = c.getContext("webgl");
        const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("shader: " + gl.getShaderInfoLog(s)); return s; };
        const p = this.prog = gl.createProgram();
        gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
        gl.useProgram(p);
        this.loc = { pos: gl.getAttribLocation(p, "a_pos"), col: gl.getAttribLocation(p, "a_col"), size: gl.getAttribLocation(p, "a_size"), vp: gl.getUniformLocation(p, "u_vp"), round: gl.getUniformLocation(p, "u_round") };
        this.buf = gl.createBuffer();
        gl.enable(gl.BLEND);
    }
    begin(r, g, b, a) { const gl = this.gl; gl.viewport(0, 0, this.w, this.h); gl.clearColor(r, g, b, a); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(this.prog); }
    setVP(m) { this.vp = m; this.gl.uniformMatrix4fv(this.loc.vp, false, m); }
    bind(buf) {
        const gl = this.gl, l = this.loc;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(l.pos); gl.vertexAttribPointer(l.pos, 3, gl.FLOAT, false, 32, 0);
        gl.enableVertexAttribArray(l.col); gl.vertexAttribPointer(l.col, 4, gl.FLOAT, false, 32, 12);
        gl.enableVertexAttribArray(l.size); gl.vertexAttribPointer(l.size, 1, gl.FLOAT, false, 32, 28);
    }
    blend(additive) { const gl = this.gl; additive ? gl.blendFunc(gl.ONE, gl.ONE) : gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
    /* mode : "points", "lines" or "tris" */
    draw(batch, mode, additive) {
        if (!batch.n) return;
        const gl = this.gl;
        this.blend(additive);
        gl.uniform1f(this.loc.round, mode === "points" ? 1 : 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
        gl.bufferData(gl.ARRAY_BUFFER, batch.a.subarray(0, batch.n * 8), gl.DYNAMIC_DRAW);
        this.bind(this.buf);
        gl.drawArrays(mode === "points" ? gl.POINTS : mode === "lines" ? gl.LINES : gl.TRIANGLES, 0, batch.n);
    }
    upload(batch) { const gl = this.gl, b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, batch.a.slice(0, batch.n * 8), gl.STATIC_DRAW); return { buf: b, n: batch.n }; }
    drawStatic(m, mode, additive) {
        const gl = this.gl; this.blend(additive); gl.uniform1f(this.loc.round, mode === "points" ? 1 : 0);
        this.bind(m.buf); gl.drawArrays(mode === "points" ? gl.POINTS : mode === "lines" ? gl.LINES : gl.TRIANGLES, 0, m.n);
    }
}
/* the screen position of a world point with a view-projection matrix : [x, y, w] (w < 0 : behind) */
function project(vp, p, w, h) {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13], cw = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    return [(x / cw * 0.5 + 0.5) * w, (1 - (y / cw * 0.5 + 0.5)) * h, cw];
}
window.GL3 = { mat, Batch, View, project };
})();
