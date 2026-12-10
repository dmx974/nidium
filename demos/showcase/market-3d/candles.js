/*
 * Meridian Exchange: the candles, as blocks of glass. Each one is three boxes (the body from the open to the
 * close, the wick from the low to the high, the volume under it) made of unit cubes that the vertex shader
 * places from a small float texture (one texel per candle), so a tick only writes a few numbers. A new candle
 * comes in from the right and the row slides. Over them: two moving averages and the line of the last price.
 */
"use strict";

const CANDLE_VS = `
attribute vec3 a_box, a_nrm;
attribute vec2 a_id;
uniform mat4 u_viewProj;
uniform sampler2D u_data;
uniform vec3 u_center;
uniform float u_scroll, u_mirror;
varying vec3 v_box, v_n, v_world, v_ext;
varying vec4 v_info;
void main() {
    float id = a_id.x, part = a_id.y;
    vec4 c = texture2D(u_data, vec2((id + 0.5) / 128.0, 0.25));
    vec4 e = texture2D(u_data, vec2((id + 0.5) / 128.0, 0.75));
    float fade = id < 0.5 ? u_scroll : (id > 71.5 ? 1.0 - u_scroll : 1.0);
    vec3 ext, mid;
    float x = id - 36.0 + u_scroll;
    if (part < 0.5) {
        float lo = min(c.x, c.w), hi = max(max(c.x, c.w), lo + 0.14);
        ext = vec3(0.38, (hi - lo) * 0.5, 1.0);
        mid = vec3(x, (hi + lo) * 0.5, 0.0);
    } else if (part < 1.5) {
        ext = vec3(0.06, max(c.y - c.z, 0.02) * 0.5, 0.06);
        mid = vec3(x, (c.y + c.z) * 0.5, 0.0);
    } else {
        ext = vec3(0.38, 0.03 + e.x * 2.6, 1.0);
        mid = vec3(x, -8.0 + ext.y, 0.0);
    }
    ext.xz *= fade;
    vec3 p = mid + a_box * ext;
    // The floor is a mirror: the same boxes drawn upside down under it
    if (u_mirror > 0.5) p.y = -16.6 - p.y;
    v_box = a_box;
    v_n = a_nrm * vec3(1.0, u_mirror > 0.5 ? -1.0 : 1.0, 1.0);
    v_ext = ext;
    v_world = u_center + p;
    v_info = vec4(e.y, e.z, part, fade);
    gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

const CANDLE_FS = `
precision highp float;
uniform vec3 u_eye, u_center;
uniform float u_mirror, u_time;
varying vec3 v_box, v_n, v_world, v_ext;
varying vec4 v_info;
void main() {
    vec3 up = vec3(0.10, 1.0, 0.70), down = vec3(1.0, 0.20, 0.30);
    vec3 tint = mix(down, up, v_info.x);
    vec3 n = normalize(v_n), v = normalize(u_eye - v_world);
    float fres = pow(1.0 - abs(dot(n, v)), 2.2);
    // The edges of the box: where two of its coordinates are near their limit (0.05 units of the world)
    vec3 e = smoothstep(1.0 - 0.10 / max(v_ext, vec3(0.05)), 1.0 - 0.03 / max(v_ext, vec3(0.05)), abs(v_box));
    float edge = max(max(e.x * e.y, e.y * e.z), e.x * e.z);
    float top = 0.5 + 0.5 * v_box.y;
    vec3 col;
    if (v_info.z < 0.5) {
        col = tint * (0.035 + 0.16 * top * top) + tint * fres * 0.55 + tint * edge * 1.1;
        // Light caught inside the glass: bands that rise slowly
        col += tint * 0.06 * step(0.75, fract(v_world.y * 1.2 - u_time * 0.15)) * (1.0 - edge);
        col += vec3(1.0) * pow(max(dot(reflect(-v, n), normalize(vec3(0.3, 0.7, 0.6))), 0.0), 30.0) * 0.6;
        if (n.y > 0.5) col += tint * 0.35;
    } else if (v_info.z < 1.5) {
        col = tint * 0.7;
    } else {
        col = mix(tint, vec3(0.15, 0.7, 1.0), 0.6) * (0.03 + 0.12 * top + fres * 0.3 + edge * 0.6);
    }
    col *= 1.0 + v_info.y * 2.2;
    if (u_mirror > 0.5) col *= 0.22 * exp((v_world.y - u_center.y + 8.3) * 0.22);
    gl_FragColor = vec4(col * v_info.w, 1.0);
}
`;

class CandleView {
    constructor(gl, market, center) {
        this.gl = gl;
        this.market = market;
        this.center = center;
        this.prog = GX.program(gl, CANDLE_VS, CANDLE_FS, "candles");
        // 73 candles of 3 boxes: 36 vertices each, with the cube coordinates, the normal, the candle and the part
        const faces = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], v = [];
        for (let id = 0; id < CANDLES; id++) {
            for (let part = 0; part < 3; part++) {
                for (const n of faces) {
                    const u = [0, 0, 0], w = [0, 0, 0];
                    u[(n[0] ? 1 : 0)] = 1;
                    w[(n[2] ? 1 : 2)] = 1;
                    for (const q of [[-1, -1], [1, -1], [-1, 1], [1, -1], [1, 1], [-1, 1]]) {
                        v.push(n[0] + u[0] * q[0] + w[0] * q[1], n[1] + u[1] * q[0] + w[1] * q[1], n[2] + u[2] * q[0] + w[2] * q[1], n[0], n[1], n[2], id, part);
                    }
                }
            }
        }
        this.count = v.length / 8;
        this.buf = GX.buffer(gl, new Float32Array(v));
        this.data = new Float32Array(128 * 2 * 4);
        this.tex = GX.texture(gl, 128, 2, this.data, { internal: GLX.RGBA32F, type: gl.FLOAT, filter: gl.NEAREST });
        this.lo = 0;
        this.hi = 1;
        this.scroll = 0;
        this.sel = -1;
        this.height = 24;
        // The back wall and the floor
        const b = this.frame = new LineBatch(gl), c = center, cy = [0.1, 0.6, 0.9];
        for (let i = 0; i <= 5; i++) b.add([[c[0] - 37.5, c[1] + i * 4.4, c[2] - 2.5], [c[0] + 37.5, c[1] + i * 4.4, c[2] - 2.5]], [...cy, i % 5 ? 0.07 : 0.2]);
        for (let i = 0; i <= 6; i++) b.add([[c[0] - 36.5 + i * 12, c[1] - 8.3, c[2] - 2.5], [c[0] - 36.5 + i * 12, c[1] + 22, c[2] - 2.5]], [...cy, 0.06]);
        b.add([[c[0] - 37.5, c[1] - 8.3, c[2] - 2.5], [c[0] + 37.5, c[1] - 8.3, c[2] - 2.5], [c[0] + 37.5, c[1] - 8.3, c[2] + 2.5],
            [c[0] - 37.5, c[1] - 8.3, c[2] + 2.5], [c[0] - 37.5, c[1] - 8.3, c[2] - 2.5]], [...cy, 0.4]);
        b.add([[c[0] - 37.5, c[1] - 8.3, c[2] + 4], [c[0] + 37.5, c[1] - 8.3, c[2] + 4]], [1.0, 0.62, 0.15, -0.35], 0, 40);
        for (let i = 0; i <= 5; i++) b.add([[c[0] + 37.5, c[1] + i * 4.4, c[2] - 2.5], [c[0] + 38.8, c[1] + i * 4.4, c[2] - 2.5]], [...cy, 0.5]);
        b.build();
        this.lines = new LineBatch(gl);
    }

    // Where a candle is: its index (0: the oldest) and a price give a point of the world
    y(price) { return (price - this.lo) / (this.hi - this.lo) * this.height; }
    price(y) { return this.lo + y / this.height * (this.hi - this.lo); }
    world(i, price, z) { return [this.center[0] + i - 36 + this.scroll, this.center[1] + this.y(price), this.center[2] + (z || 0)]; }

    update(t, dt, visible) {
        const gl = this.gl, m = this.market, cs = m.candles, d = this.data;
        // A candle was added: the row comes from one place to the right
        this.scroll = Math.min(1, this.scroll + m.candleShift);
        if (m.candleShift && this.sel >= 0) this.sel -= m.candleShift;
        m.candleShift = 0;
        this.scroll *= Math.exp(-dt * 6);
        // The range of prices follows what is shown
        let lo = 1e9, hi = 0, vmax = 0.01;
        for (const c of cs) { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); vmax = Math.max(vmax, c.v); }
        const pad = (hi - lo) * 0.08 + 1e-6, k = this.lo ? 1 - Math.exp(-dt * 4) : 1;
        this.lo += (lo - pad - this.lo) * k;
        this.hi += (hi + pad - this.hi) * k;
        if (!visible) return;
        for (let i = 0; i < cs.length; i++) {
            const c = cs[i], live = i == cs.length - 1;
            d[i * 4] = this.y(c.o); d[i * 4 + 1] = this.y(c.h); d[i * 4 + 2] = this.y(c.l); d[i * 4 + 3] = this.y(c.c);
            const o = 512 + i * 4;
            d[o] = c.v / vmax;
            d[o + 1] = c.c >= c.o ? 1 : 0;
            d[o + 2] = (live ? 0.35 + 0.2 * Math.sin(t * 6) : 0) + (i == this.sel ? 0.5 : 0);
        }
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, GLX.RGBA32F, 128, 2, 0, gl.RGBA, gl.FLOAT, d);

        // The averages of 8 and 21 closes, and the last price
        const L = this.lines, n = cs.length;
        for (const [span, col] of [[8, [1.0, 0.62, 0.15, 0.8]], [21, [0.35, 0.75, 1.0, 0.6]]]) {
            const pts = [];
            let sum = 0;
            for (let i = 0; i < n; i++) {
                sum += cs[i].c;
                if (i >= span) sum -= cs[i - span].c;
                if (i >= span - 1 && i > 0) pts.push(this.world(i, sum / span, 0.6));
            }
            L.add(pts, col);
        }
        const last = cs[n - 1], up = last.c >= last.o;
        L.add([this.world(-0.5, last.c, 0.7), this.world(n + 1.5, last.c, 0.7)], up ? [0.1, 1.0, 0.7, -0.7] : [1.0, 0.2, 0.3, -0.7], 0, 60);
        L.build();
    }

    drawOpaque(f) {
        const gl = this.gl, p = this.prog;
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: this.center, u_eye: f.cam.eye, u_scroll: this.scroll, u_time: f.time, u_mirror: 0 });
        GX.tex(gl, p, "u_data", 0, this.tex);
        GX.draw(gl, p, this.buf, [["a_box", 3], ["a_nrm", 3], ["a_id", 2]], gl.TRIANGLES, this.count);
    }
    // Added over what is drawn: the reflection in the floor, the frame, the averages
    drawGlow(f) {
        const gl = this.gl, p = this.prog;
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: this.center, u_eye: f.cam.eye, u_scroll: this.scroll, u_time: f.time, u_mirror: 1 });
        GX.tex(gl, p, "u_data", 0, this.tex);
        GX.draw(gl, p, this.buf, [["a_box", 3], ["a_nrm", 3], ["a_id", 2]], gl.TRIANGLES, this.count);
        this.frame.draw(f, 2.2, 1);
        this.lines.draw(f, 2.6, 1.3);
    }
}
