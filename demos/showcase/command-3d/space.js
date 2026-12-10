/*
 * Helios Command: what the stations float in. A procedural sky (stars, a band of dust, the sun) drawn first, and
 * a batch of glowing lines shared by the stations for their static frames.
 */
"use strict";

const SUN_DIR = V3.norm([0.86, 0.22, 0.46]);

const SKY_VS = `
attribute vec2 a_pos;
uniform mat4 u_invVP;
varying vec3 v_dir;
void main() {
    vec4 a = u_invVP * vec4(a_pos, -1.0, 1.0), b = u_invVP * vec4(a_pos, 1.0, 1.0);
    v_dir = b.xyz / b.w - a.xyz / a.w;
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const SKY_FS = `
precision highp float;
uniform vec3 u_sun;
uniform float u_time;
varying vec3 v_dir;
` + NOISE_GLSL + `
vec3 stars(vec3 d, float scale, float density) {
    vec3 p = d * scale, id = floor(p), f = fract(p) - 0.5;
    float h = hash31(id);
    if (h < density) return vec3(0.0);
    vec3 off = (vec3(hash31(id + 3.1), hash31(id + 7.7), hash31(id + 11.3)) - 0.5) * 0.6;
    float r = length(f - off);
    float b = (h - density) / (1.0 - density);
    float tw = 0.75 + 0.25 * sin(u_time * (1.0 + b * 3.0) + h * 40.0);
    vec3 tint = mix(vec3(1.0, 0.82, 0.62), vec3(0.62, 0.82, 1.0), hash31(id + 1.7));
    return tint * exp(-r * r * 260.0) * (0.3 + b * b * 5.0) * tw;
}
void main() {
    vec3 d = normalize(v_dir);
    vec3 col = vec3(0.0015, 0.004, 0.009);
    // A band of dust across the sky
    vec3 axis = normalize(vec3(0.35, 0.9, -0.2));
    float band = exp(-abs(dot(d, axis)) * 5.0);
    float n = fbm3(d * 3.0 + 4.0);
    float n2 = fbm3(d * 7.0 - 2.0);
    col += vec3(0.02, 0.05, 0.09) * band * (0.3 + n * 1.2);
    col += vec3(0.05, 0.02, 0.07) * band * smoothstep(0.5, 0.8, n2) * 0.8;
    col += vec3(0.0, 0.03, 0.04) * smoothstep(0.55, 0.9, fbm3(d * 1.6 + 9.0));
    col += stars(d, 90.0, 0.955) * (0.5 + band * 1.2);
    col += stars(d, 170.0, 0.93) * 0.55;
    col += stars(d, 330.0, 0.92) * 0.25 * (0.4 + band * 2.0);
    // The sun
    float s = max(dot(d, u_sun), 0.0);
    col += vec3(1.0, 0.86, 0.66) * (pow(s, 3000.0) * 60.0 + pow(s, 200.0) * 0.9 + pow(s, 12.0) * 0.07);
    gl_FragColor = vec4(col, 1.0);
}
`;

const LINES_VS = `
attribute vec3 a_pos, a_other;
attribute float a_side, a_t;
attribute vec4 a_col;
uniform mat4 u_viewProj;
uniform float u_width;
varying float v_edge, v_t;
varying vec4 v_col;
` + LINE.GLSL + `
void main() {
    v_edge = a_side;
    v_t = a_t;
    v_col = a_col;
    gl_Position = ribbon(u_viewProj, a_pos, a_other, a_side, u_width);
}
`;

const LINES_FS = `
precision highp float;
uniform float u_gain, u_time;
varying float v_edge, v_t;
varying vec4 v_col;
void main() {
    float core = exp(-v_edge * v_edge * 5.0);
    // a_col.a < 0: a dashed line that moves
    float a = v_col.a;
    if (a < 0.0) {
        // Soft ends: a step would be cut along the pixels, which multisampling doesn't smooth inside a triangle
        float q = fract(v_t - u_time * 0.25);
        a = -a * smoothstep(0.47, 0.53, q) * (1.0 - smoothstep(0.94, 1.0, q));
    }
    gl_FragColor = vec4(v_col.rgb * a * core * u_gain, 1.0);
}
`;

class Space {
    constructor(gl) {
        this.gl = gl;
        this.sky = GX.program(gl, SKY_VS, SKY_FS, "sky");
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    }
    // What ties the stations together: rings on a floor far under them, and beams of data from one to the next
    buildDeck(stations) {
        const b = this.deck = new LineBatch(this.gl), y = -30, cy = [0.10, 0.6, 0.9];
        const real = stations.filter((s) => s.id != "bridge");
        for (const s of real) {
            const c = [(s.at || s.center)[0], y, (s.at || s.center)[2]];
            b.circle(c, [34, 0, 0], [0, 0, 34], [...cy, 0.14], 160);
            b.circle(c, [38, 0, 0], [0, 0, 38], [...cy, -0.22], 160, 72);
            b.circle(c, [22, 0, 0], [0, 0, 22], [...cy, 0.06], 128);
            // Ticks around the ring
            for (let i = 0; i < 36; i++) {
                const a = i / 36 * Math.PI * 2, r0 = 34, r1 = i % 3 ? 35.2 : 36.6;
                b.add([[c[0] + Math.cos(a) * r0, y, c[2] + Math.sin(a) * r0], [c[0] + Math.cos(a) * r1, y, c[2] + Math.sin(a) * r1]], [...cy, 0.25]);
            }
        }
        // The floor: a grid that fades with the distance to the stations
        for (let i = -9; i <= 9; i++) {
            const k = 0.05 * (1 - Math.abs(i) / 11);
            b.add([[i * 16, y, -150], [i * 16, y, 100]], [...cy, k]);
            b.add([[-150, y, i * 14 - 24], [150, y, i * 14 - 24]], [...cy, k]);
        }
        // The beams: an arc between each pair of stations, with dashes that run along it
        for (let i = 0; i < real.length; i++) {
            const a = real[i].at || real[i].center, c = real[(i + 1) % real.length].at || real[(i + 1) % real.length].center;
            const pts = [], d = V3.dist(a, c);
            for (let k = 0; k <= 48; k++) {
                const t = 0.16 + 0.68 * k / 48, p = V3.lerp(a, c, t);
                p[1] += Math.sin(t * Math.PI) * d * 0.2 - 6;
                p[2] -= Math.sin(t * Math.PI) * 14;
                pts.push(p);
            }
            b.add(pts, [1.0, 0.62, 0.15, -0.3], 0, 26);
            b.add(pts, [...cy, 0.07]);
        }
        b.build();
    }
    drawDeck(f) { this.deck.draw(f, 2.4, 1); }

    draw(f) {
        const gl = this.gl;
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        gl.useProgram(this.sky.p);
        GX.set(gl, this.sky, { u_invVP: f.cam.invViewProj, u_sun: SUN_DIR, u_time: f.time });
        GX.draw(gl, this.sky, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        gl.depthMask(true);
    }
}

/* Static glowing lines: add() polylines with a color [r, g, b, a] (a < 0: moving dashes), build(), then draw() */
class LineBatch {
    constructor(gl) {
        this.gl = gl;
        if (!LineBatch.prog) LineBatch.prog = GX.program(gl, LINES_VS, LINES_FS, "lines");
        this.data = [];
        this.count = 0;
    }
    add(pts, col, t0, t1) { LINE.add(this.data, pts, col, t0, t1); return this; }
    // A closed loop around an axis frame: center, two perpendicular vectors (their length is the radius)
    circle(c, u, v, col, n, dashes) {
        const pts = [];
        n = n || 96;
        for (let i = 0; i <= n; i++) {
            const a = i / n * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            pts.push([c[0] + u[0] * ca + v[0] * sa, c[1] + u[1] * ca + v[1] * sa, c[2] + u[2] * ca + v[2] * sa]);
        }
        return this.add(pts, col, 0, dashes || 1);
    }
    build() {
        const gl = this.gl;
        this.count = this.data.length / 12;
        if (this.buf) gl.deleteBuffer(this.buf);
        this.buf = GX.buffer(gl, new Float32Array(this.data));
        this.data = [];
        return this;
    }
    // Additive, tested against the depth of what is already drawn
    draw(f, width, gain) {
        const gl = this.gl, p = LineBatch.prog;
        if (!this.count) return;
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_res: f.res, u_width: width || 2.5, u_gain: gain || 1, u_time: f.time });
        GX.draw(gl, p, this.buf, LineBatch.LAYOUT, gl.TRIANGLES, this.count);
    }
}
LineBatch.LAYOUT = LINE.LAYOUT.concat([["a_col", 4]]);
