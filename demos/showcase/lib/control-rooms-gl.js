/*
 * The 3D renderer shared by the control rooms (mission-control, air-traffic, grid-ops, cyber-ops): WebGL 2.
 *
 *   const S = new CRGL.Scene(parent, x, y, w, h, { shadow: 2048, bloom: 0.9, samples: 4 });
 *   per frame:   S.begin(r, g, b, a);  S.setVP(viewProj, eye);
 *                S.setLight(dir, center, radius);   S.shadow([[kind, instances], ...]);      (only if there is a ground)
 *                S.lit(staticMesh);  S.instances(kind, instances, { rim: [r, g, b] });   (lit, instanced, shadowed)
 *                S.draw(batch, "lines" | "points" | "tris", additive);  S.end();
 *
 *   - instanced geometry: one draw for all the boxes (kind "box": y from 0 to 1, x and z in -1..1, scaled by the instance) or
 *     spheres (kind "sphere", radius 1); an instance is position, scale, color + alpha and an emissive factor (11 floats)
 *   - a real depth texture shadow map (hardware compare), 3x3 PCF
 *   - the scene is drawn in a multisampled framebuffer (MSAA) then resolved
 *   - bloom: the bright part of the image is blurred at half resolution and added back, so the emissive lines glow
 *   - Batch / View-like helpers (points, lines, triangles, x y z r g b a size) for the dynamic geometry
 *   - w, h, the rectangles of the tiles and the size of the points are in points; the scene is drawn with the pixels of the
 *     display (S.k per point) and looks the same on all of them: a line is a point wide, the bloom is blurred at half a point
 */
(function() {
"use strict";

const mat = {
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    perspective(fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
    ortho(l, r, b, t, n, f) { const o = new Float32Array(16); o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n); o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1; return o; },
    lookAt(e, c, up) {
        let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
        let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx; l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx, o = new Float32Array(16);
        o[0] = xx; o[1] = yx; o[2] = zx; o[4] = xy; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
        o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]); o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1; return o;
    }
};

/* points, lines and triangles : x y z, r g b a, point size */
class Batch {
    constructor(cap) { this.a = new Float32Array(cap * 8); this.n = 0; this.cap = cap; }
    clear() { this.n = 0; }
    v(x, y, z, c, s) { if (this.n >= this.cap) return; const i = this.n++ * 8, a = this.a; a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = c[0]; a[i + 4] = c[1]; a[i + 5] = c[2]; a[i + 6] = c[3]; a[i + 7] = s || 1; }
    point(p, c, s) { this.v(p[0], p[1], p[2], c, s); }
    line(p, q, c, d) { this.v(p[0], p[1], p[2], c); this.v(q[0], q[1], q[2], d || c); }
    tri(p, q, r, c, d, e) { this.v(p[0], p[1], p[2], c); this.v(q[0], q[1], q[2], d || c); this.v(r[0], r[1], r[2], e || c); }
    quad(p, q, r, s, c) { this.tri(p, q, r, c); this.tri(p, r, s, c); }
}

/* instances : position (3), scale (3), color + alpha (4), emissive (1) */
const IS = 11;
class Instances {
    constructor(cap) { this.a = new Float32Array(cap * IS); this.n = 0; this.cap = cap; }
    clear() { this.n = 0; }
    add(x, y, z, sx, sy, sz, r, g, b, a, e) {
        if (this.n >= this.cap) return;
        const i = this.n++ * IS, f = this.a;
        f[i] = x; f[i + 1] = y; f[i + 2] = z; f[i + 3] = sx; f[i + 4] = sy; f[i + 5] = sz; f[i + 6] = r; f[i + 7] = g; f[i + 8] = b; f[i + 9] = a; f[i + 10] = e || 0;
    }
}

/* ---- shaders (GLSL ES 3.00) */
const INST_VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec3 i_pos; layout(location = 3) in vec3 i_scale; layout(location = 4) in vec4 i_col; layout(location = 5) in float i_emit;
uniform mat4 u_vp; uniform mat4 u_lvp;
out vec3 v_nrm; out vec4 v_col; out float v_emit; out vec4 v_ls; out vec3 v_pos;
void main() {
    vec3 p = i_pos + a_pos * i_scale;
    v_nrm = a_nrm / max(i_scale, vec3(0.0001)); v_col = i_col; v_emit = i_emit; v_pos = p;
    v_ls = u_lvp * vec4(p, 1.0);
    gl_Position = u_vp * vec4(p, 1.0);
}`;
const LIGHT_FS = `
uniform sampler2DShadow u_shadow; uniform vec3 u_eye; uniform vec3 u_light; uniform float u_texel; uniform float u_useShadow; uniform vec3 u_rim;
float shadowAt(vec4 ls, float ndl) {
    if (u_useShadow < 0.5) return 1.0;
    vec3 p = ls.xyz * 0.5 + 0.5;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
    float bias = 0.0015 + 0.003 * (1.0 - ndl);
    float s = 0.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += texture(u_shadow, vec3(p.xy + vec2(float(i), float(j)) * u_texel, p.z - bias));
    return s / 9.0;
}
vec3 shade(vec3 n, vec3 col, float emit, vec4 ls, vec3 pos) {
    float ndl = max(dot(n, u_light), 0.0);
    float sh = shadowAt(ls, ndl);
    vec3 view = normalize(u_eye - pos);
    vec3 hemi = mix(vec3(0.05, 0.07, 0.1), vec3(0.2, 0.3, 0.38), n.y * 0.5 + 0.5);
    vec3 lit = col * (hemi + vec3(0.9, 1.0, 1.0) * ndl * sh * 0.85);
    lit += col * emit * 1.6;
    lit += u_rim * pow(1.0 - max(dot(n, view), 0.0), 3.0);
    return lit;
}`;
const INST_FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 v_nrm; in vec4 v_col; in float v_emit; in vec4 v_ls; in vec3 v_pos;
out vec4 o_col;
${LIGHT_FS}
void main() {
    vec3 n = normalize(v_nrm);
    vec3 lit = shade(n, v_col.rgb, v_emit, v_ls, v_pos);
    o_col = vec4(lit * v_col.a, v_col.a);
}`;
/* static triangles (the ground, a terrain) : the normal comes from the derivatives */
const TRI_VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec4 a_col;
uniform mat4 u_vp; uniform mat4 u_lvp;
out vec4 v_col; out vec4 v_ls; out vec3 v_pos;
void main() { v_col = a_col; v_pos = a_pos; v_ls = u_lvp * vec4(a_pos, 1.0); gl_Position = u_vp * vec4(a_pos, 1.0); }`;
const TRI_FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec4 v_col; in vec4 v_ls; in vec3 v_pos;
out vec4 o_col;
${LIGHT_FS}
void main() {
    vec3 n = normalize(cross(dFdx(v_pos), dFdy(v_pos)));
    if (n.y < 0.0) n = -n;
    vec3 lit = shade(n, v_col.rgb, 0.0, v_ls, v_pos);
    o_col = vec4(lit * v_col.a, v_col.a);
}`;
const SHADOW_VS = `#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 2) in vec3 i_pos; layout(location = 3) in vec3 i_scale;
uniform mat4 u_lvp;
void main() { gl_Position = u_lvp * vec4(i_pos + a_pos * i_scale, 1.0); }`;
const SHADOW_FS = `#version 300 es
precision mediump float; out vec4 o; void main() { o = vec4(1.0); }`;
/* unlit points, lines, triangles : premultiplied, additive or not */
const FLAT_VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec4 a_col; layout(location = 2) in float a_size;
uniform mat4 u_vp; uniform float u_k; out vec4 v_col;
void main() { gl_Position = u_vp * vec4(a_pos, 1.0); v_col = a_col; gl_PointSize = a_size * u_k; }`;
/* the lines where a point has several pixels: a line of WebGL is one pixel wide whatever the display has, so it would be
   thinner and dimmer there. Each one is an instance (its two vertices in the batch), a strip of 4 vertices one point wide */
const LINE_VS = `#version 300 es
layout(location = 0) in vec3 a_p; layout(location = 1) in vec4 a_pcol; layout(location = 2) in vec3 a_q; layout(location = 3) in vec4 a_qcol;
uniform mat4 u_vp; uniform vec2 u_half; out vec4 v_col;
void main() {
    vec4 p = u_vp * vec4(a_p, 1.0), q = u_vp * vec4(a_q, 1.0), cp = a_pcol, cq = a_qcol;
    /* cut at the near plane first: the direction on the screen is the one of what shows */
    float np = p.z + p.w, nq = q.z + q.w;
    if (np < 0.0 && nq > 0.0) { float t = np / (np - nq); p = mix(p, q, t); cp = mix(cp, cq, t); }
    else if (nq < 0.0 && np > 0.0) { float t = nq / (nq - np); q = mix(q, p, t); cq = mix(cq, cp, t); }
    vec2 d = (q.xy / q.w - p.xy / p.w) / u_half;
    vec2 n = vec2(-d.y, d.x) / max(length(d), 0.00001) * u_half * (float(gl_VertexID & 1) * 2.0 - 1.0);
    gl_Position = gl_VertexID < 2 ? p : q; v_col = gl_VertexID < 2 ? cp : cq;
    gl_Position.xy += n * gl_Position.w;
}`;
const FLAT_FS = `#version 300 es
precision mediump float;
uniform float u_round; in vec4 v_col; out vec4 o_col;
void main() {
    vec4 c = v_col;
    if (u_round > 0.5) { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; c.a *= 1.0 - r * r * 0.8; }
    o_col = vec4(c.rgb * c.a, c.a);
}`;
/* a planet : a procedural Earth (continents, ice, clouds), day and night (city lights, warm terminator), a specular sea, and an atmosphere shell */
const PLANET_VS = `#version 300 es
layout(location = 0) in vec3 a_pos; layout(location = 1) in vec3 a_nrm;
uniform mat4 u_vp; uniform vec3 u_center; uniform float u_radius;
out vec3 v_n; out vec3 v_pos;
void main() { v_n = a_nrm; v_pos = u_center + a_pos * u_radius; gl_Position = u_vp * vec4(v_pos, 1.0); }`;
const PLANET_FS = `#version 300 es
precision highp float;
in vec3 v_n; in vec3 v_pos; out vec4 o_col;
uniform vec3 u_m0; uniform vec3 u_m1; uniform vec3 u_m2; uniform vec3 u_sun; uniform vec3 u_eye; uniform float u_time; uniform float u_atmo;
float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
    vec3 n = normalize(v_n), view = normalize(u_eye - v_pos);
    float ndv = max(dot(n, view), 0.0), ndl = dot(n, u_sun);
    if (u_atmo > 0.5) {
        float rim = pow(1.0 - ndv, 3.0), lit = 0.25 + 0.75 * smoothstep(-0.35, 0.45, ndl);
        o_col = vec4(vec3(0.16, 0.5, 1.0) * rim * lit * 0.55, 1.0); return;
    }
    vec3 b = vec3(dot(n, u_m0), dot(n, u_m1), dot(n, u_m2));
    float c = n3(b * 2.2) * 0.62 + n3(b * 5.0) * 0.28 + n3(b * 11.0) * 0.1;
    float land = smoothstep(0.52, 0.56, c);
    float ice = smoothstep(0.86, 0.96, abs(b.z) + (n3(b * 9.0) - 0.5) * 0.2);
    float elev = clamp((c - 0.55) * 4.0, 0.0, 1.0);
    vec3 sea = mix(vec3(0.02, 0.1, 0.26), vec3(0.06, 0.3, 0.5), smoothstep(0.35, 0.55, c));
    vec3 ground = mix(vec3(0.12, 0.34, 0.13), vec3(0.5, 0.4, 0.22), elev);
    ground = mix(ground, vec3(0.55, 0.5, 0.42), smoothstep(0.6, 1.0, elev) * 0.6);
    vec3 col = mix(sea, ground, land);
    col = mix(col, vec3(0.85, 0.92, 0.96), ice);
    float cl = smoothstep(0.55, 0.8, n3(b * 4.0 + vec3(u_time * 0.02, 0.0, 0.0)) * 0.7 + n3(b * 9.0 + vec3(0.0, u_time * 0.03, 0.0)) * 0.3);
    col = mix(col, vec3(0.9), cl * 0.55);
    float day = smoothstep(-0.08, 0.25, ndl);
    vec3 lit = col * (0.05 + 1.5 * max(ndl, 0.0));
    vec3 spec = vec3(1.0, 0.95, 0.85) * pow(max(dot(reflect(-u_sun, n), view), 0.0), 60.0) * (1.0 - land) * (1.0 - cl) * 0.7;
    vec3 night = col * 0.06 * (1.0 - cl * 0.5);
    float city = step(0.86, n3(b * 38.0)) * smoothstep(0.5, 0.7, n3(b * 7.0)) * land * (1.0 - ice);
    night += vec3(1.0, 0.72, 0.35) * city * 1.5 * (1.0 - cl * 0.7);
    vec3 outc = mix(night, lit + spec, day);
    outc += vec3(1.0, 0.45, 0.2) * exp(-abs(ndl) * 9.0) * 0.1 * (0.5 + 0.5 * ndv);
    outc += vec3(0.2, 0.55, 1.0) * pow(1.0 - ndv, 4.0) * (0.15 + 0.85 * day) * 0.45;
    o_col = vec4(outc, 1.0);
}`;
/* the post processing, on a triangle that covers the screen */
const POST_VS = `#version 300 es
out vec2 v_uv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); v_uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const BRIGHT_FS = `#version 300 es
precision mediump float; in vec2 v_uv; uniform sampler2D u_tex; uniform float u_thr; uniform vec2 u_off; out vec4 o;
/* u_off: 0 with one pixel per point; otherwise the four samples that cover the pixels of two points */
void main() { vec3 c = (texture(u_tex, v_uv + u_off).rgb + texture(u_tex, v_uv - u_off).rgb + texture(u_tex, v_uv + vec2(u_off.x, -u_off.y)).rgb + texture(u_tex, v_uv + vec2(-u_off.x, u_off.y)).rgb) * 0.25; float l = max(c.r, max(c.g, c.b)); o = vec4(c * smoothstep(u_thr, u_thr + 0.25, l), 1.0); }`;
const BLUR_FS = `#version 300 es
precision mediump float; in vec2 v_uv; uniform sampler2D u_tex; uniform vec2 u_dir; out vec4 o;
void main() {
    vec3 s = texture(u_tex, v_uv).rgb * 0.227;
    s += (texture(u_tex, v_uv + u_dir * 1.385).rgb + texture(u_tex, v_uv - u_dir * 1.385).rgb) * 0.316;
    s += (texture(u_tex, v_uv + u_dir * 3.231).rgb + texture(u_tex, v_uv - u_dir * 3.231).rgb) * 0.070;
    o = vec4(s, 1.0);
}`;
const COMP_FS = `#version 300 es
precision mediump float; in vec2 v_uv; uniform sampler2D u_scene; uniform sampler2D u_bloom; uniform float u_k; out vec4 o;
void main() { o = vec4(texture(u_scene, v_uv).rgb + texture(u_bloom, v_uv).rgb * u_k, 1.0); }`;

function mesh(kind) {
    const v = [], idx = [];
    if (kind === "box") {
        const faces = [[0, 1, 0, [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]], [0, 0, 1, [-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1]], [0, 0, -1, [1, 0, -1], [-1, 0, -1], [-1, 1, -1], [1, 1, -1]],
            [1, 0, 0, [1, 0, 1], [1, 0, -1], [1, 1, -1], [1, 1, 1]], [-1, 0, 0, [-1, 0, -1], [-1, 0, 1], [-1, 1, 1], [-1, 1, -1]]];
        for (const f of faces) {
            const b = v.length / 6;
            for (let i = 3; i < 7; i++) v.push(f[i][0], f[i][1], f[i][2], f[0], f[1], f[2]);
            idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
        }
    } else {
        const A = kind === "planet" ? 96 : 16, B = kind === "planet" ? 64 : 12;
        for (let j = 0; j <= B; j++) for (let i = 0; i <= A; i++) {
            const th = j / B * Math.PI, ph = i / A * 6.2832, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
            v.push(x, y, z, x, y, z);
        }
        for (let j = 0; j < B; j++) for (let i = 0; i < A; i++) { const a = j * (A + 1) + i, b = a + A + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}

class Scene {
    constructor(parent, x, y, w, h, opts) {
        opts = opts || {};
        this.w = w; this.h = h;
        /* a tile of a shared canvas (the situation wall) : opts.canvas and opts.gl are given, the scene is drawn in its
           own targets and composed in the rectangle |rect| of the canvas (place() moves it). opts.share : a Scene whose
           programs and meshes are reused */
        const sh = opts.share;
        if (opts.canvas) { this.canvas = opts.canvas; this.tile = true; this.rect = { x, y, w, h }; this.ch = opts.canvasH || this.canvas.height; }
        else { const c = this.canvas = new Canvas(w, h); c.position = "relative"; c.left = x; c.top = y; parent.add(c); }
        const gl = this.gl = opts.gl || this.canvas.getContext("webgl2", { antialias: false, pixelRatio: window.devicePixelRatio || 1 });
        this.k = gl.drawingBufferWidth / this.canvas.width;     /* pixels per point */
        this.samples = opts.samples === undefined ? 4 : opts.samples;
        this.bloomK = opts.bloom === undefined ? 0.9 : opts.bloom; this.thr = opts.threshold === undefined ? 0.6 : opts.threshold;
        this.smap = opts.shadow === undefined ? 0 : opts.shadow;
        this.prog = sh ? sh.prog : {
            inst: this.program(INST_VS, INST_FS, ["u_vp", "u_lvp", "u_shadow", "u_eye", "u_light", "u_texel", "u_useShadow", "u_rim"], "inst"),
            tri: this.program(TRI_VS, TRI_FS, ["u_vp", "u_lvp", "u_shadow", "u_eye", "u_light", "u_texel", "u_useShadow", "u_rim"], "tri"),
            shadow: this.program(SHADOW_VS, SHADOW_FS, ["u_lvp"], "shadow"),
            flat: this.program(FLAT_VS, FLAT_FS, ["u_vp", "u_round", "u_k"], "flat"),
            line: this.program(LINE_VS, FLAT_FS, ["u_vp", "u_round", "u_half"], "line"),
            planet: this.program(PLANET_VS, PLANET_FS, ["u_vp", "u_center", "u_radius", "u_m0", "u_m1", "u_m2", "u_sun", "u_eye", "u_time", "u_atmo"], "planet"),
            bright: this.program(POST_VS, BRIGHT_FS, ["u_tex", "u_thr", "u_off"], "bright"),
            blur: this.program(POST_VS, BLUR_FS, ["u_tex", "u_dir"], "blur"),
            comp: this.program(POST_VS, COMP_FS, ["u_scene", "u_bloom", "u_k"], "comp"),
        };
        this.meshes = sh ? sh.meshes : {};
        for (const k of sh ? [] : ["box", "sphere", "planet"]) {
            const m = mesh(k), vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
            gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
            const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
            gl.bindVertexArray(null);
            this.meshes[k] = { vao, vbuf: vb, ibuf: ib, n: m.idx.length, inst: new Map() };
        }
        if (sh) { this.emptyVao = sh.emptyVao; this.dynVao = sh.dynVao; this.dynBuf = sh.dynBuf; this.dynLines = sh.dynLines; }
        else {
            this.emptyVao = gl.createVertexArray();
            /* dynamic batch buffer */
            this.dynVao = gl.createVertexArray(); gl.bindVertexArray(this.dynVao);
            this.dynBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
            this.attribs8();
            gl.bindVertexArray(null);
            this.dynLines = this.lineVao(this.dynBuf);
        }
        this.targets();
        this.shadowTarget();
        this.lvp = mat.ortho(-1, 1, -1, 1, 0, 1); this.light = [0.4, 0.8, 0.45]; this.vp = mat.perspective(1, 1, 1, 2); this.eye = [0, 0, 3];
    }
    program(vs, fs, uniforms, name) {
        const gl = this.gl, p = gl.createProgram();
        for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[crgl] " + name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[crgl] " + name + " link: " + gl.getProgramInfoLog(p));
        const u = {}; for (const n of uniforms) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
    }
    attribs8() {
        const gl = this.gl;
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 12);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 28);
    }
    /* a buffer of vertices (8 floats each) read as lines: an instance is two vertices */
    lineVao(buf) {
        const gl = this.gl, vao = gl.createVertexArray();
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        for (const [loc, size, off] of [[0, 3, 0], [1, 4, 12], [2, 3, 32], [3, 4, 44]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 64, off); gl.vertexAttribDivisor(loc, 1); }
        gl.bindVertexArray(null);
        return vao;
    }
    tex(w, h) {
        const gl = this.gl, t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }
    fboTex(t) { const gl = this.gl, f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; }
    /* the render size changes (a tile that is maximised) : the targets are made again */
    resize(w, h) {
        if (w === this.w && h === this.h) return;
        const gl = this.gl;
        for (const f of [this.msFbo, this.resFbo, this.fboA, this.fboB]) gl.deleteFramebuffer(f);
        for (const t of [this.resTex, this.bloomA, this.bloomB]) gl.deleteTexture(t);
        for (const rb of this.rbs) gl.deleteRenderbuffer(rb);
        this.w = w; this.h = h; this.targets();
    }
    /* the shadow map can be added later (a tile that is maximised) */
    enableShadow(n) { if (!this.smap) { this.smap = n; this.shadowTarget(); } }
    /* the canvas of a scene that isn't a tile is moved and resized (the window is resized) */
    reshape(x, y, w, h) {
        const c = this.canvas;
        c.left = x; c.top = y;
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        this.resize(w, h);
    }
    /* where a tile is composed in the shared canvas (any size) */
    place(x, y, w, h) { this.rect.x = x; this.rect.y = y; this.rect.w = w; this.rect.h = h; }
    targets() {
        const gl = this.gl, w = this.pw = Math.max(1, Math.round(this.w * this.k)), h = this.ph = Math.max(1, Math.round(this.h * this.k));
        /* the multisampled framebuffer the scene is drawn in */
        this.msFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
        const cr = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, cr); this.rbs = [cr];
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.RGBA8, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, cr);
        const dr = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, dr); this.rbs.push(dr);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dr);
        const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (st != gl.FRAMEBUFFER_COMPLETE) console.log("[crgl] multisampled framebuffer status " + st);
        this.resTex = this.tex(w, h); this.resFbo = this.fboTex(this.resTex);
        this.hw = Math.max(1, this.w >> 1); this.hh = Math.max(1, this.h >> 1);
        this.bloomA = this.tex(this.hw, this.hh); this.fboA = this.fboTex(this.bloomA);
        this.bloomB = this.tex(this.hw, this.hh); this.fboB = this.fboTex(this.bloomB);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    /* without shadows it's one texel: a shadow sampler must have a depth texture, even one that isn't read */
    shadowTarget() {
        const gl = this.gl, n = this.smap || 1;
        this.shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, n, n, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        this.shadowFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
        gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
        const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (st != gl.FRAMEBUFFER_COMPLETE) console.log("[crgl] shadow framebuffer status " + st);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    begin(r, g, b, a) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
        gl.viewport(0, 0, this.pw, this.ph);
        gl.colorMask(true, true, true, true); gl.depthMask(true);
        gl.clearColor(r, g, b, a); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    }
    setVP(vp, eye) { this.vp = vp; if (eye) this.eye = eye; }
    /* the sun : |dir| points to the light, the shadow map covers a sphere of |radius| around |center| */
    setLight(dir, center, radius) {
        const l = Math.hypot(dir[0], dir[1], dir[2]); this.light = [dir[0] / l, dir[1] / l, dir[2] / l];
        const L = this.light, c = center, R = radius;
        this.lvp = mat.mul(mat.ortho(-R, R, -R, R, 0.1, 4 * R), mat.lookAt([c[0] + L[0] * 2 * R, c[1] + L[1] * 2 * R, c[2] + L[2] * 2 * R], c, [0, 1, 0]));
    }
    /* the depth pass of the shadow casters : [[kind, instances], ...] */
    shadow(list) {
        if (!this.smap) return;
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
        gl.viewport(0, 0, this.smap, this.smap);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.BLEND); gl.colorMask(false, false, false, false);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
        gl.useProgram(this.prog.shadow.p);
        gl.uniformMatrix4fv(this.prog.shadow.u.u_lvp, false, this.lvp);
        for (const [kind, inst] of list) this.drawInst(kind, inst);
        gl.disable(gl.CULL_FACE); gl.colorMask(true, true, true, true); gl.enable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
        gl.viewport(0, 0, this.pw, this.ph);
    }
    drawInst(kind, inst) {
        if (!inst.n) return;
        const gl = this.gl, m = this.meshes[kind];
        this.bindInst(m, inst);
        gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, inst.n);
    }
    bindInst(m, inst) {
        const gl = this.gl;
        let e = m.inst.get(inst);
        if (!e || !e.ok) {
            e = e || { buf: gl.createBuffer() };
            if (!e.vao) { e.vao = gl.createVertexArray(); }
            m.inst.set(inst, e);
            /* the VAO of the mesh with this instance buffer */
            gl.bindVertexArray(e.vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, m.vbuf);
            gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
            gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibuf);
            gl.bindBuffer(gl.ARRAY_BUFFER, e.buf);
            const S = IS * 4;
            for (const [loc, size, off] of [[2, 3, 0], [3, 3, 12], [4, 4, 24], [5, 1, 40]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, S, off); gl.vertexAttribDivisor(loc, 1); }
            e.ok = true;
        }
        gl.bindVertexArray(e.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, e.buf);
        gl.bufferData(gl.ARRAY_BUFFER, inst.a.subarray(0, inst.n * IS), gl.DYNAMIC_DRAW);
    }
    lightUniforms(p, rim) {
        const gl = this.gl, u = p.u;
        gl.uniformMatrix4fv(u.u_vp, false, this.vp); gl.uniformMatrix4fv(u.u_lvp, false, this.lvp);
        gl.uniform3f(u.u_eye, this.eye[0], this.eye[1], this.eye[2]); gl.uniform3f(u.u_light, this.light[0], this.light[1], this.light[2]);
        gl.uniform1f(u.u_texel, this.smap ? 1 / this.smap : 0); gl.uniform1f(u.u_useShadow, this.smap ? 1 : 0);
        const r = rim || [0, 0, 0]; gl.uniform3f(u.u_rim, r[0], r[1], r[2]);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
        gl.uniform1i(u.u_shadow, 0);
    }
    /* lit, shadowed, instanced boxes or spheres. |opts.opaque| writes the depth (default), |opts.rim| a rim light color */
    instances(kind, inst, opts) {
        opts = opts || {};
        const gl = this.gl;
        gl.useProgram(this.prog.inst.p);
        this.lightUniforms(this.prog.inst, opts.rim);
        gl.depthMask(opts.depth !== false);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        if (opts.cullBack) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
        this.drawInst(kind, inst);
        gl.disable(gl.CULL_FACE);
        gl.bindVertexArray(null);
        gl.depthMask(true);
    }
    /* a static mesh made of triangles (Batch, uploaded once): lit, receives the shadows */
    upload(batch) {
        const gl = this.gl, vao = gl.createVertexArray(), b = gl.createBuffer();
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, batch.a.slice(0, batch.n * 8), gl.STATIC_DRAW);
        this.attribs8(); gl.bindVertexArray(null);
        return { vao, buf: b, n: batch.n };
    }
    lit(m) {
        const gl = this.gl;
        gl.useProgram(this.prog.tri.p);
        this.lightUniforms(this.prog.tri, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.n); gl.bindVertexArray(null);
    }
    /* the Earth. |m| : the 9 floats (column-major) of the matrix body -> world, |sun| : direction to the sun (world) */
    planet(center, radius, m, sun, time) {
        const gl = this.gl, P = this.prog.planet, u = P.u, mesh = this.meshes.planet;
        gl.useProgram(P.p);
        gl.uniformMatrix4fv(u.u_vp, false, this.vp); gl.uniform3f(u.u_center, center[0], center[1], center[2]); gl.uniform1f(u.u_radius, radius);
        gl.uniform3f(u.u_m0, m[0], m[1], m[2]); gl.uniform3f(u.u_m1, m[3], m[4], m[5]); gl.uniform3f(u.u_m2, m[6], m[7], m[8]);
        const l = Math.hypot(sun[0], sun[1], sun[2]); gl.uniform3f(u.u_sun, sun[0] / l, sun[1] / l, sun[2] / l);
        gl.uniform3f(u.u_eye, this.eye[0], this.eye[1], this.eye[2]); gl.uniform1f(u.u_time, time || 0);
        gl.bindVertexArray(mesh.vao);
        gl.uniform1f(u.u_atmo, 0); gl.disable(gl.BLEND); gl.depthMask(true);
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.n, gl.UNSIGNED_SHORT, 0, 1);
        /* the atmosphere : a slightly bigger shell, additive, only its limb shows */
        gl.uniform1f(u.u_atmo, 1); gl.uniform1f(u.u_radius, radius * 1.045);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.n, gl.UNSIGNED_SHORT, 0, 1);
        gl.depthMask(true); gl.bindVertexArray(null);
    }
    /* unlit : "points", "lines" or "tris" of a Batch, or of an uploaded mesh (drawStatic), additive or not. Tests the depth, doesn't write it */
    setFlat(mode, additive) {
        const gl = this.gl, P = this.wide(mode) ? this.prog.line : this.prog.flat;
        gl.useProgram(P.p);
        gl.uniformMatrix4fv(P.u.u_vp, false, this.vp);
        gl.uniform1f(P.u.u_round, mode === "points" ? 1 : 0);
        if (P === this.prog.line) gl.uniform2f(P.u.u_half, 1 / this.w, 1 / this.h); else gl.uniform1f(P.u.u_k, this.k);
        gl.depthMask(false);
        additive ? gl.blendFunc(gl.ONE, gl.ONE) : gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    /* lines that need more than a pixel to be as wide as a point */
    wide(mode) { return mode === "lines" && this.k > 1; }
    flat(mode, n, vao, lines) {
        const gl = this.gl;
        if (this.wide(mode)) { gl.bindVertexArray(lines); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n >> 1); }
        else { gl.bindVertexArray(vao); gl.drawArrays(mode === "points" ? gl.POINTS : mode === "lines" ? gl.LINES : gl.TRIANGLES, 0, n); }
        gl.bindVertexArray(null); gl.depthMask(true);
    }
    draw(batch, mode, additive) {
        if (!batch.n) return;
        const gl = this.gl;
        this.setFlat(mode, additive);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
        gl.bufferData(gl.ARRAY_BUFFER, batch.a.subarray(0, batch.n * 8), gl.DYNAMIC_DRAW);
        this.flat(mode, batch.n, this.dynVao, this.dynLines);
    }
    drawStatic(m, mode, additive) {
        if (this.wide(mode) && !m.lines) m.lines = this.lineVao(m.buf);
        this.setFlat(mode, additive);
        this.flat(mode, m.n, m.vao, m.lines);
    }
    /* resolves the multisampled image, adds the bloom, and puts it in the canvas */
    end() {
        const gl = this.gl, w = this.pw, h = this.ph, k = this.k;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.resFbo);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
        gl.bindVertexArray(this.emptyVao);
        const P = this.prog;
        const pass = (prog, fbo, vw, vh) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, vw, vh); gl.useProgram(prog.p); };
        const bind = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };
        if (this.bloomK > 0) {
            pass(P.bright, this.fboA, this.hw, this.hh); bind(0, this.resTex, P.bright.u.u_tex); gl.uniform1f(P.bright.u.u_thr, this.thr); gl.uniform2f(P.bright.u.u_off, k > 1 ? 0.5 / this.w : 0, k > 1 ? 0.5 / this.h : 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
            for (let i = 0; i < 2; i++) {
                const k = 1 + i;
                pass(P.blur, this.fboB, this.hw, this.hh); bind(0, this.bloomA, P.blur.u.u_tex); gl.uniform2f(P.blur.u.u_dir, k / this.hw, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
                pass(P.blur, this.fboA, this.hw, this.hh); bind(0, this.bloomB, P.blur.u.u_tex); gl.uniform2f(P.blur.u.u_dir, 0, k / this.hh); gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
        }
        if (this.tile) { const R = this.rect; pass(P.comp, null, 1, 1); gl.viewport(R.x * k, (this.ch - R.y - R.h) * k, R.w * k, R.h * k); }
        else pass(P.comp, null, gl.drawingBufferWidth, gl.drawingBufferHeight);
        bind(0, this.resTex, P.comp.u.u_scene); bind(1, this.bloomA, P.comp.u.u_bloom); gl.uniform1f(P.comp.u.u_k, this.bloomK);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);
        gl.activeTexture(gl.TEXTURE0);
    }
}

/* the screen position of a world point with a view-projection matrix : [x, y, w] (w < 0 : behind) */
function project(vp, p, w, h) {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13], cw = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    return [(x / cw * 0.5 + 0.5) * w, (1 - (y / cw * 0.5 + 0.5)) * h, cw];
}
window.CRGL = { mat, Batch, Instances, Scene, project };
})();
