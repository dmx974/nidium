/*
 * Meridian Exchange: the order book as a landscape. Across: the prices (bids on the left, asks on the right).
 * Away from the viewer: the past, 8 seconds of it. Up: the depth, what has to be bought or sold to move the price
 * that far. The price runs in the valley; a wall of orders is a cliff that stays where it is while time flows.
 * The history is a 128x160 float texture written by the market at each tick; the mesh only has cell numbers and
 * is displaced in the vertex shader, shifted between two ticks so the flow is continuous.
 */
"use strict";

const BOOK_H = 10;
const BOOK_GLSL = `
uniform sampler2D u_book;
uniform vec3 u_center;
uniform float u_frac, u_shift;
const float HSCALE = ` + BOOK_H.toFixed(1) + `;
float fadeOf(float row) { return 1.0 - smoothstep(118.0, 158.0, row + u_frac); }
float H(vec2 c) { return texture2D(u_book, (c + 0.5) / vec2(128.0, 160.0)).r; }
vec3 place(vec2 c, float h) {
    // The first row is now, at the front; the others slide back until the next tick
    float z = c.y < 0.5 ? 40.0 : 40.0 - (c.y - 1.0 + u_frac) * 0.5;
    return u_center + vec3((c.x - 63.5 + u_shift) * 0.5, h, z);
}
`;

const BOOK_VS = `
attribute vec2 a_cell;
uniform mat4 u_viewProj;
varying vec3 v_world, v_n;
varying vec2 v_cell;
varying float v_fade;
` + BOOK_GLSL + `
void main() {
    vec2 c = a_cell;
    float fade = fadeOf(c.y);
    float k = HSCALE * fade;
    vec3 p = place(c, H(c) * k);
    float hx = (H(c + vec2(1.0, 0.0)) - H(c - vec2(1.0, 0.0))) * k, hz = (H(c + vec2(0.0, 1.0)) - H(c - vec2(0.0, 1.0))) * k;
    v_n = normalize(vec3(-hx, 1.0, hz));
    v_world = p;
    v_cell = c;
    v_fade = fade;
    gl_Position = u_viewProj * vec4(p, 1.0);
}
`;

const BOOK_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform sampler2D u_book;
uniform vec3 u_eye, u_center;
uniform float u_time, u_phase, u_flash, u_ratio;
varying vec3 v_world, v_n;
varying vec2 v_cell;
varying float v_fade;
float gridLine(float x) { return 1.0 - smoothstep(0.0, 1.3, abs(fract(x - 0.5) - 0.5) / (fwidth(x) * u_ratio)); }
void main() {
    vec4 d = texture2D(u_book, (v_cell + 0.5) / vec2(128.0, 160.0));
    vec3 bid = vec3(0.06, 0.95, 0.60), ask = vec3(1.0, 0.27, 0.20);
    vec3 tint = mix(bid, ask, smoothstep(-0.7, 0.7, d.b));
    vec3 n = normalize(v_n), v = normalize(u_eye - v_world);
    float ndl = max(dot(n, normalize(vec3(0.25, 0.8, 0.55))), 0.0);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 col = tint * (0.010 + 0.05 * ndl) + tint * fres * 0.07;
    // Lines of equal depth, lines of price (every 8 levels), lines of time (every second)
    float h = v_world.y - u_center.y;
    col += tint * gridLine(h * 1.2) * 0.38 * smoothstep(0.2, 0.8, h);
    col += tint * gridLine(v_cell.x / 8.0) * 0.16;
    col += tint * gridLine((v_cell.y + u_phase) / 20.0) * 0.2;
    // What rests on each level glows: a wall is a bright ridge that runs back in time
    col += tint * pow(min(d.g, 2.5), 1.7) * 1.8;
    // The touch, where the price is, and the prints
    float touch = exp(-abs(d.b) * 0.85);
    col += mix(tint, vec3(1.0, 0.95, 0.85), 0.6) * touch * 0.7;
    col += vec3(1.0, 0.9, 0.7) * d.a * 3.5 * (0.4 + touch);
    // A pulse leaves the front at each second
    float row = v_cell.y;
    col += tint * exp(-abs(row - fract(u_time * 0.5) * 160.0) * 0.5) * 0.12;
    col *= v_fade * (1.0 + u_flash * 2.0);
    gl_FragColor = vec4(col, 1.0);
}
`;

// The front: the depth of now as a cut of the landscape, and under it the size of each level as bars
const WALL_VS = `
attribute vec2 a_cell;
uniform mat4 u_viewProj;
varying vec2 v_at;
varying float v_h;
` + BOOK_GLSL + `
void main() {
    float h = H(vec2(a_cell.x, 0.0)) * HSCALE;
    vec3 p = place(vec2(a_cell.x, 0.0), mix(-3.2, h, a_cell.y));
    v_at = vec2(a_cell.x, p.y - u_center.y);
    v_h = h;
    gl_Position = u_viewProj * vec4(p, 1.0);
}
`;

const WALL_FS = `
precision highp float;
uniform sampler2D u_book;
uniform float u_flash;
varying vec2 v_at;
varying float v_h;
void main() {
    float bin = floor(v_at.x + 0.5);
    vec4 d = texture2D(u_book, vec2((bin + 0.5) / 128.0, 0.5 / 160.0));
    vec3 tint = d.b > 0.0 ? vec3(1.0, 0.27, 0.20) : vec3(0.06, 0.95, 0.60);
    vec3 col;
    if (v_at.y >= 0.0) {
        float k = v_at.y / max(v_h, 0.01);
        col = tint * (0.03 + 0.22 * k * k + smoothstep(v_h - 0.22, v_h - 0.02, v_at.y) * 1.6);
        col += tint * step(0.92, fract(v_at.y * 0.9)) * 0.12;
    } else {
        float inBar = step(abs(fract(v_at.x + 0.5) - 0.5), 0.34) * step(-v_at.y / 3.0, min(d.g * 1.5, 1.0));
        col = tint * (0.02 + inBar * (0.5 + d.g * 1.5));
    }
    gl_FragColor = vec4(col * (1.0 + u_flash * 2.0), 1.0);
}
`;

class BookView {
    constructor(gl, market, center) {
        this.gl = gl;
        this.market = market;
        this.center = center;
        this.prog = GX.program(gl, BOOK_VS, BOOK_FS, "book");
        this.wallProg = GX.program(gl, WALL_VS, WALL_FS, "book front");
        const W = BOOK_W, D = BOOK_D, v = [];
        for (let z = 0; z < D - 1; z++) {
            for (let x = 0; x < W - 1; x++) v.push(x, z, x + 1, z, x, z + 1, x + 1, z, x + 1, z + 1, x, z + 1);
        }
        this.count = v.length / 2;
        this.mesh = GX.buffer(gl, new Float32Array(v));
        const w = [];
        for (let x = 0; x < W - 1; x++) w.push(x, 0, x + 1, 0, x, 1, x + 1, 0, x + 1, 1, x, 1);
        this.wallCount = w.length / 2;
        this.wall = GX.buffer(gl, new Float32Array(w));
        this.tex = GX.texture(gl, W, D, market.book.rows, { internal: GLX.RGBA32F, type: gl.FLOAT });
        this.uploaded = -1;
        this.flash = 0;
        // The frame of the table
        const b = this.frame = new LineBatch(gl), c = center, cy = [0.1, 0.6, 0.9], x0 = c[0] - 32.4, x1 = c[0] + 32.4, z0 = c[2] - 40, z1 = c[2] + 40.3;
        for (const y of [c[1] - 3.2, c[1]]) b.add([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [x0, y, z1]], [...cy, y < c[1] ? 0.5 : 0.16]);
        for (const p of [[x0, z1], [x1, z1], [x1, z0], [x0, z0]]) b.add([[p[0], c[1] - 3.2, p[1]], [p[0], c[1] + 13, p[1]]], [...cy, 0.2]);
        b.add([[x0, c[1] + 13, z0], [x1, c[1] + 13, z0]], [...cy, 0.12]);
        for (let i = 0; i <= 16; i++) {
            const x = c[0] - 32 + i * 4;
            b.add([[x, c[1] - 3.2, z1], [x, c[1] - 3.2, z1 + (i % 4 ? 0.8 : 1.8)]], [...cy, 0.5]);
        }
        for (let s = 0; s <= 8; s++) {
            const z = c[2] + 40 - s * 10;
            b.add([[x1, c[1] - 3.2, z], [x1 + (s % 2 ? 0.8 : 1.8), c[1] - 3.2, z]], [...cy, 0.5]);
        }
        b.add([[x0 - 3, c[1] - 3.2, z1 + 4], [x1 + 3, c[1] - 3.2, z1 + 4]], [1.0, 0.62, 0.15, -0.35], 0, 40);
        b.build();
    }

    // The screen position of a price level (a float) at a row and a height: for the labels
    world(level, row, y) {
        const b = this.market.book, c = this.center;
        return [c[0] + (level - (b.win - BOOK_W / 2) - 63.5 + this.shift) * 0.5, c[1] + y, c[2] + (row < 0.5 ? 40 : 40 - (row - 1 + this.frac) * 0.5)];
    }
    heightAt(level) {
        const b = this.market.book, i = clamp(Math.round(level - (b.win - BOOK_W / 2)), 0, BOOK_W - 1);
        return b.rows[i * 4] * BOOK_H;
    }

    update(t, dt, frac) {
        const gl = this.gl, b = this.market.book;
        this.frac = frac;
        // The window jumps by whole levels: the view follows it smoothly
        b.view += (b.win - b.view) * (1 - Math.exp(-dt * 3.5));
        this.shift = b.win - b.view;
        this.flash = Math.max(0, this.flash - dt * 2.5);
        if (this.uploaded != this.market.ticks) {
            this.uploaded = this.market.ticks;
            gl.bindTexture(gl.TEXTURE_2D, this.tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, GLX.RGBA32F, BOOK_W, BOOK_D, 0, gl.RGBA, gl.FLOAT, b.rows);
        }
    }

    drawOpaque(f) {
        const gl = this.gl;
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        const u = { u_viewProj: f.cam.viewProj, u_center: this.center, u_eye: f.cam.eye, u_frac: this.frac, u_shift: this.shift,
            u_time: f.time, u_phase: 20 - this.market.ticks % 20, u_flash: this.flash };
        for (const [p, buf, n] of [[this.prog, this.mesh, this.count], [this.wallProg, this.wall, this.wallCount]]) {
            gl.useProgram(p.p);
            GX.set(gl, p, u);
            GX.tex(gl, p, "u_book", 0, this.tex);
            GX.draw(gl, p, buf, [["a_cell", 2]], gl.TRIANGLES, n);
        }
    }
    drawGlow(f) { this.frame.draw(f, 2.2, 1); }
}
