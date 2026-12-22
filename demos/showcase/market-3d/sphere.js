/*
 * Meridian Exchange: the heat map. 1024 tickers as hexagonal tiles on a sphere, grouped by sector around the 12
 * vertices of an icosahedron. The color of a tile is its change of the day, its height how much it trades, its
 * size its capitalization; it flashes when it prints. One prism of 54 vertices is drawn 1024 times: each instance
 * has its place on the sphere and its size, which never change, and 4 numbers written at each tick (another
 * buffer). A piece of news sends a wave around the sphere from its ticker.
 */
"use strict";

const TILE_VS = `
attribute vec3 a_hex;
attribute vec2 a_side;
// Per instance: the direction of the tile and its size, then change, activity, flash, selection
attribute vec4 a_tile, a_data;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform vec4 u_wave;
uniform float u_spin, u_radius;
varying vec4 v_data;
varying vec3 v_n, v_world, v_hex;
varying float v_wave, v_cap;
vec3 spin(vec3 p) { float c = cos(u_spin), s = sin(u_spin); return vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s); }
void main() {
    vec4 m = a_data;
    vec3 d = a_tile.xyz, t1 = normalize(cross(vec3(0.0, 1.0, 0.0), d)), t2 = cross(d, t1);
    // The wave of a piece of news: a ring that grows from its ticker
    float ang = acos(clamp(dot(d, u_wave.xyz), -1.0, 1.0));
    float wave = exp(-pow((ang - u_wave.w * 1.3) * 7.0, 2.0)) * max(0.0, 1.0 - u_wave.w * 0.4);
    float h = 0.012 + m.g * 0.15 + m.b * 0.02 + wave * 0.07 + m.a * 0.06;
    vec3 p = d * (1.0 + a_hex.z * h) + (t1 * a_hex.x + t2 * a_hex.y) * a_tile.w;
    v_n = spin(a_side.x == 0.0 && a_side.y == 0.0 ? d : t1 * a_side.x + t2 * a_side.y);
    v_world = u_center + spin(p) * u_radius;
    v_data = m;
    v_hex = a_hex;
    v_wave = wave;
    v_cap = a_side.x == 0.0 && a_side.y == 0.0 ? 1.0 : 0.0;
    gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

const TILE_FS = `
precision highp float;
uniform vec3 u_eye;
varying vec4 v_data;
varying vec3 v_n, v_world, v_hex;
varying float v_wave, v_cap;
void main() {
    float c = v_data.r, k = pow(abs(c), 0.75);
    vec3 flat_ = vec3(0.03, 0.045, 0.065), up = vec3(0.05, 0.95, 0.50), down = vec3(1.0, 0.12, 0.22);
    vec3 tint = mix(flat_, c > 0.0 ? up : down, k);
    vec3 n = normalize(v_n), v = normalize(u_eye - v_world);
    float ndl = 0.35 + 0.65 * max(dot(n, normalize(vec3(0.4, 0.7, 0.6))), 0.0);
    vec3 col;
    float r = length(v_hex.xy);
    if (v_cap > 0.5) {
        // The cap: lit, with a rim
        col = tint * (0.32 + 0.9 * k * k) * ndl + tint * smoothstep(0.72, 0.95, r) * 0.5;
    } else {
        col = tint * (0.12 + 0.5 * v_hex.z * v_hex.z) * ndl;
    }
    col += vec3(1.0, 0.95, 0.85) * v_data.b * 0.3 * (0.3 + k);
    col += vec3(0.35, 0.85, 1.0) * v_wave * 0.9;
    col += vec3(1.0, 0.62, 0.15) * v_data.a * (0.5 + smoothstep(0.6, 0.95, r) * 2.0);
    col += tint * pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.3;
    gl_FragColor = vec4(col, 1.0);
}
`;

// The core under the tiles (opaque, with a faint graticule) and the halo around the sphere
const CORE_VS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform float u_radius, u_spin;
varying vec3 v_n, v_world, v_local;
void main() {
    float c = cos(u_spin), s = sin(u_spin);
    v_local = a_pos;
    v_n = vec3(a_pos.x * c + a_pos.z * s, a_pos.y, a_pos.z * c - a_pos.x * s);
    v_world = u_center + v_n * u_radius;
    gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;
const CORE_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform vec3 u_eye;
uniform float u_halo, u_time, u_ratio;
varying vec3 v_n, v_world, v_local;
void main() {
    vec3 n = normalize(v_n), v = normalize(u_eye - v_world);
    if (u_halo > 0.5) {
        // The back of a larger sphere: bright where it meets the tiles, nothing at its own edge
        float k = clamp(dot(-n, v) / 0.5, 0.0, 1.0);
        gl_FragColor = vec4(vec3(0.10, 0.55, 1.0) * pow(k, 3.0) * 0.55, 1.0);
        return;
    }
    float lat = asin(clamp(v_local.y, -1.0, 1.0)) * 11.459, lon = atan(v_local.z, v_local.x) * 11.459;
    float g = max(1.0 - smoothstep(0.0, 1.5, abs(fract(lat) - 0.5) / (fwidth(lat) * u_ratio)), 1.0 - smoothstep(0.0, 1.5, abs(fract(lon) - 0.5) / (max(fwidth(lon), 0.0001) * u_ratio)) * step(fwidth(lon), 1.0));
    vec3 col = vec3(0.004, 0.012, 0.02) + vec3(0.05, 0.35, 0.6) * (g * 0.12 + pow(1.0 - max(dot(n, v), 0.0), 2.0) * 0.5);
    gl_FragColor = vec4(col, 1.0);
}
`;

class HeatSphere {
    constructor(gl, market, center, radius) {
        this.gl = gl;
        this.market = market;
        this.center = center;
        this.radius = radius;
        this.spin = 0;
        this.sel = -1;
        this.hover = -1;
        this.wave = [0, 1, 0, 99];
        this.prog = GX.program(gl, TILE_VS, TILE_FS, "tiles");
        this.coreProg = GX.program(gl, CORE_VS, CORE_FS, "core");
        // A tile: a hexagonal prism (the cap as a fan, 6 sides), with where each vertex is in the hexagon and the
        // normal of its side
        const v = [], put = (x, y, top, sx, sy) => v.push(x, y, top, sx, sy);
        for (let k = 0; k < 6; k++) {
            const a0 = k * Math.PI / 3, a1 = (k + 1) * Math.PI / 3, am = (a0 + a1) / 2;
            const x0 = Math.cos(a0), y0 = Math.sin(a0), x1 = Math.cos(a1), y1 = Math.sin(a1), nx = Math.cos(am), ny = Math.sin(am);
            put(0, 0, 1, 0, 0); put(x0, y0, 1, 0, 0); put(x1, y1, 1, 0, 0);
            put(x0, y0, 0, nx, ny); put(x1, y1, 0, nx, ny); put(x0, y0, 1, nx, ny);
            put(x1, y1, 0, nx, ny); put(x1, y1, 1, nx, ny); put(x0, y0, 1, nx, ny);
        }
        this.count = v.length / 5;
        this.buf = GX.buffer(gl, new Float32Array(v));
        // The instances, in the order of the tickers
        const tiles = [];
        for (const t of market.tickers) tiles.push(t.dir[0], t.dir[1], t.dir[2], 0.058 * (0.5 + 0.5 * Math.sqrt(t.cap)) + 0.006);
        this.tiles = GX.buffer(gl, new Float32Array(tiles));
        this.data = new Float32Array(market.tickers.length * 4);
        this.live = GX.buffer(gl, this.data, true);
        // A sphere for the core and the halo
        const s = [], N = 48, M = 24;
        const at = (i, j) => { const a = i / N * Math.PI * 2, b = (j / M - 0.5) * Math.PI; return [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)]; };
        for (let j = 0; j < M; j++) {
            for (let i = 0; i < N; i++) for (const q of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) s.push(...at(i + q[0], j + q[1]));
        }
        this.coreCount = s.length / 3;
        this.core = GX.buffer(gl, new Float32Array(s));
        // Rings around it
        const b = this.rings = new LineBatch(gl), c = center, R = radius;
        b.circle(c, [R * 1.32, 0, 0], [0, 0, R * 1.32], [0.1, 0.6, 0.9, 0.22], 160);
        b.circle(c, [R * 1.38, 0, 0], [0, 0, R * 1.38], [0.1, 0.6, 0.9, -0.3], 160, 60);
        b.circle(c, [R * 1.5, R * 0.3, 0], [0, 0, R * 1.5], [1.0, 0.62, 0.15, -0.22], 160, 24);
        for (let i = 0; i < 48; i++) {
            const a = i / 48 * Math.PI * 2, r0 = R * 1.32, r1 = R * (i % 4 ? 1.34 : 1.37);
            b.add([[c[0] + Math.cos(a) * r0, c[1], c[2] + Math.sin(a) * r0], [c[0] + Math.cos(a) * r1, c[1], c[2] + Math.sin(a) * r1]], [0.1, 0.6, 0.9, 0.4]);
        }
        b.build();
    }

    rotate(d) { const c = Math.cos(this.spin), s = Math.sin(this.spin); return [d[0] * c + d[2] * s, d[1], d[2] * c - d[0] * s]; }
    // The top of a tile in the world, and whether it faces the eye
    pos(t, lift) { const d = this.rotate(t.dir), r = this.radius * (1.03 + t.act * 0.15 + (lift || 0)); return [this.center[0] + d[0] * r, this.center[1] + d[1] * r, this.center[2] + d[2] * r]; }
    hidden(p, eye) { return V3.dot(V3.sub(p, this.center), V3.sub(eye, this.center)) < this.radius * this.radius * 1.02; }
    // The ticker under a ray of the camera, or null
    pick(ray) {
        const o = V3.sub(ray[0], this.center), d = ray[1], R = this.radius * 1.04;
        const b = V3.dot(o, d), c = V3.dot(o, o) - R * R, disc = b * b - c;
        if (disc < 0) return null;
        const k = -b - Math.sqrt(disc);
        if (k < 0) return null;
        const hit = V3.norm(V3.add(o, V3.scale(d, k))), cs = Math.cos(-this.spin), sn = Math.sin(-this.spin);
        const local = [hit[0] * cs + hit[2] * sn, hit[1], hit[2] * cs - hit[0] * sn];
        let best = null, bd = 0.995;
        for (const t of this.market.tickers) { const q = V3.dot(t.dir, local); if (q > bd) { bd = q; best = t; } }
        return best;
    }
    ripple(t) { this.wave = [t.dir[0], t.dir[1], t.dir[2], 0]; }

    update(t, dt) {
        const gl = this.gl, d = this.data;
        this.spin = t * 0.05;
        this.wave[3] += dt;
        if (this.uploaded == this.market.ticks) return;
        this.uploaded = this.market.ticks;
        for (const k of this.market.tickers) {
            const o = k.id * 4;
            d[o] = clamp(k.change / 0.03, -1, 1);
            d[o + 1] = k.act;
            d[o + 2] = k.flash;
            d[o + 3] = k.id == this.sel ? 1 : k.id == this.hover ? 0.45 : 0;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.live);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
    }

    drawOpaque(f) {
        const gl = this.gl;
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        let p = this.coreProg;
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: this.center, u_radius: this.radius * 0.992, u_spin: this.spin, u_eye: f.cam.eye, u_halo: 0, u_time: f.time });
        GX.draw(gl, p, this.core, [["a_pos", 3]], gl.TRIANGLES, this.coreCount);
        p = this.prog;
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: this.center, u_radius: this.radius, u_spin: this.spin, u_eye: f.cam.eye, u_wave: this.wave });
        GX.drawInstanced(gl, p, this.buf, [["a_hex", 3], ["a_side", 2]], [[this.tiles, [["a_tile", 4]]], [this.live, [["a_data", 4]]]], gl.TRIANGLES,
            this.count, this.market.tickers.length);
    }
    drawGlow(f) {
        const gl = this.gl, p = this.coreProg;
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: this.center, u_radius: this.radius * 1.22, u_spin: this.spin, u_eye: f.cam.eye, u_halo: 1, u_time: f.time });
        GX.draw(gl, p, this.core, [["a_pos", 3]], gl.TRIANGLES, this.coreCount);
        this.rings.draw(f, 2.2, 1);
    }
}
