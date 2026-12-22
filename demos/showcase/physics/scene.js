/*
 * Gravity UI 3D: what is drawn. The bodies are one instanced draw (twice: once from the sun, for its shadows):
 * the vertex shader reads where each one is in the textures of the solver, so nothing goes through the CPU.
 * The canvas has 4 samples per pixel; the faces are read with mipmaps and 16 samples of anisotropy.
 */
"use strict";

const SCENE_T = 0.21;       // how thick a body looks (a little less than its spheres: flat on each other they nest)
const SHADOW = 4096;

/*
 * A box with round corners and a chamfer, for any size: a vertex is a corner (-1 or 1 each way), a direction on
 * the arc of that corner, and where it is across the thickness. The shader puts it at
 * corner * (half - radius) + arc * (radius - inset), so one mesh fits every body.
 * 10 floats: corner 2, arc 2, inset (0, 1), level (1 top face, 0.5 top of the side, -0.5, -1), part (0 the face
 * and its chamfer, 1 the side, 2 the back), normal 3.
 */
function plateMesh(seg) {
    const ring = [], out = [];
    for (let c = 0; c < 4; c++) {
        const sx = c == 0 || c == 3 ? 1 : -1, sy = c < 2 ? 1 : -1;
        for (let k = 0; k <= seg; k++) {
            const a = (c + k / seg) * Math.PI / 2;
            ring.push([sx, sy, Math.cos(a), Math.sin(a)]);
        }
    }
    const N = ring.length, S = Math.SQRT1_2;
    const v = (p, inset, level, part, n) => out.push(p[0], p[1], p[2], p[3], inset, level, part, n[0], n[1], n[2]);
    const center = [0, 0, 0, 0];
    for (let i = 0; i < N; i++) {
        const a = ring[i], b = ring[(i + 1) % N];
        // The two faces
        v(center, 1, 1, 0, [0, 0, 1]); v(a, 1, 1, 0, [0, 0, 1]); v(b, 1, 1, 0, [0, 0, 1]);
        v(center, 1, -1, 2, [0, 0, -1]); v(b, 1, -1, 2, [0, 0, -1]); v(a, 1, -1, 2, [0, 0, -1]);
        // The chamfers and the side
        const bands = [[1, 1, 0, 0.5, S, 0], [0, 0.5, 0, -0.5, 0, 1], [0, -0.5, 1, -1, -S, 2]];
        for (const [i0, l0, i1, l1, nz, part] of bands) {
            const k = nz ? S : 1, na = [a[2] * k, a[3] * k, nz], nb = [b[2] * k, b[3] * k, nz];
            v(a, i0, l0, part, na); v(a, i1, l1, part, na); v(b, i1, l1, part, nb);
            v(a, i0, l0, part, na); v(b, i1, l1, part, nb); v(b, i0, l0, part, nb);
        }
    }
    return new Float32Array(out);
}

const BODY_VS = `
const int BT = ${SIM.BT};
const float T = ${SCENE_T}, RAD = 0.12, CHAMFER = 0.022;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
in vec2 a_corner, a_arc;
in vec3 a_ring, a_nrm;
in vec4 a_tile;
in float a_layer;
uniform sampler2D u_pos, u_quat, u_info;
uniform mat4 u_viewProj;
out vec3 v_world, v_nrm;
out vec2 v_uv;
flat out vec4 v_tile;
flat out vec3 v_what;
flat out vec2 v_size;
void main() {
    ivec2 t = ivec2(gl_InstanceID % BT, gl_InstanceID / BT);
    vec4 P = texelFetch(u_pos, t, 0), Q = texelFetch(u_quat, t, 0), info = texelFetch(u_info, t, 0);
    if (P.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 size = info.xy, half_ = 0.5 * size;
    float rad = min(RAD, 0.5 * min(size.x, size.y));
    vec3 l = vec3(a_corner * (half_ - rad) + a_arc * (rad - a_ring.x * CHAMFER), sign(a_ring.y) * (0.5 * T - (abs(a_ring.y) < 0.75 ? CHAMFER : 0.0)));
    v_world = P.xyz + rot(Q, l);
    v_nrm = rot(Q, a_nrm);
    // The top of the component is up in its body. The back has the face too, read from the other side
    v_uv = vec2((a_ring.z > 1.5 ? -l.x : l.x) / size.x + 0.5, 0.5 - l.y / size.y);
    v_tile = a_tile;
    v_size = size;
    v_what = vec3(a_ring.z, a_layer, float(gl_InstanceID));
    gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

const SHADOW_GLSL = `
uniform highp sampler2DShadow u_shadow;
uniform mat4 u_light;
// How much of the sun reaches a point: 9 comparisons, each one filtered between 4 texels by the sampler
float sunAt(vec3 p, vec3 n) {
    vec4 l = u_light * vec4(p + n * 0.035, 1.0);
    vec3 s = l.xyz * 0.5 + 0.5;
    if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
    float sum = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) sum += texture(u_shadow, vec3(s.xy + vec2(float(x), float(y)) * 1.3 / ${SHADOW}.0, s.z - 0.0007));
    return sum / 9.0;
}
`;

const BODY_FS = SHADOW_GLSL + `
in vec3 v_world, v_nrm;
in vec2 v_uv;
flat in vec4 v_tile;
flat in vec3 v_what;
flat in vec2 v_size;
uniform sampler2D u_atlas, u_live;
uniform vec3 u_sun, u_eye, u_edge, u_glow;
uniform float u_selected, u_sheen;
out vec4 o_color;
void main() {
    vec3 N = normalize(v_nrm), V = normalize(u_eye - v_world);
    vec2 uv = v_tile.xy + clamp(v_uv, 0.0, 1.0) * v_tile.zw;
    // Both textures are read (a branch would lose the slopes the mipmaps are chosen from)
    vec3 face = mix(texture(u_atlas, uv).rgb, texture(u_live, uv).rgb, v_what.y);
    vec3 base = abs(v_what.x - 1.0) > 0.5 ? face : u_edge;
    float sun = max(dot(N, u_sun), 0.0) * sunAt(v_world, N);
    // The colors of the kit are kept as they are: a face in the sun has its own color
    vec3 col = base * (0.56 + 0.10 * N.y + 0.50 * sun);
    // A sheen at grazing angles and a highlight: what tells a dark plate from the dark around it
    float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    col += u_sheen * (0.10 * fres + 0.35 * pow(max(dot(N, normalize(V + u_sun)), 0.0), 60.0) * sun);
    if (v_what.z == u_selected) {
        // The body that is held: a ring of the color of the kit around its faces, and its side
        vec2 in_ = (0.5 - abs(v_uv - 0.5)) * v_size;
        float d = min(in_.x, in_.y), ring = 1.0 - smoothstep(0.03, 0.03 + fwidth(d) * 1.5, d);
        col = mix(col + u_glow * 0.06, u_glow, abs(v_what.x - 1.0) > 0.5 ? ring : 0.9);
    }
    o_color = vec4(col, 1.0);
}
`;
const DEPTH_FS = `void main() { }`;

const FLOOR_VS = `
in vec3 a_pos;
uniform mat4 u_viewProj;
out vec3 v_world;
void main() { v_world = a_pos; gl_Position = u_viewProj * vec4(a_pos, 1.0); }
`;
const FLOOR_FS = SHADOW_GLSL + `
in vec3 v_world;
uniform vec3 u_floor, u_line, u_sun;
uniform float u_wall, u_ratio;      // u_ratio: pixels per point, the lines are as wide on every display
out vec4 o_color;
void main() {
    if (u_wall > 0.5) {
        // The glass around the tray: a line on its edge, fading up
        float h = v_world.y / 2.4, top = 1.0 - smoothstep(0.0, 1.0, abs(h - 1.0) * 2.4 / (fwidth(v_world.y) * u_ratio) * 0.4);
        o_color = vec4(u_line, 1.0) * (0.10 * (1.0 - h) * (1.0 - h) + 0.5 * top);
        return;
    }
    vec2 q = v_world.xz / 1.5, g = abs(fract(q) - 0.5), w = fwidth(q) * u_ratio;
    float line = 1.0 - smoothstep(0.0, 1.5, min((0.5 - g.x) / w.x, (0.5 - g.y) / w.y));
    // Far away the lines are closer than a pixel: they fade into their average
    line *= 1.0 - smoothstep(0.15, 0.5, max(w.x, w.y));
    float edge = 1.0 - smoothstep(0.0, 0.5, ${SIM.HALF.toFixed(1)} - max(abs(v_world.x), abs(v_world.z)));
    vec3 col = mix(u_floor, u_line, max(line * 0.45, edge * 0.8));
    o_color = vec4(col * (0.62 + 0.38 * sunAt(v_world, vec3(0.0, 1.0, 0.0))), 1.0);
}
`;
const BACK_VS = `
out vec2 v_uv;
void main() { v_uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(v_uv * 2.0 - 1.0, 1.0, 1.0); }
`;
const BACK_FS = `
in vec2 v_uv;
uniform vec3 u_back, u_back2;
out vec4 o_color;
void main() {
    vec2 q = v_uv - vec2(0.5, 0.45);
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    o_color = vec4(mix(u_back2, u_back, smoothstep(0.0, 0.75, length(q))) + (n - 0.5) / 255.0, 1.0);
}
`;

class GravityScene {
    constructor(gl, sim, faces) {
        this.gl = gl;
        this.sim = sim;
        this.faces = faces;
        const G = UI.GL3D;
        this.body = GPU.program(gl, BODY_VS, BODY_FS, "body");
        this.depth = GPU.program(gl, BODY_VS, DEPTH_FS, "body depth");
        this.floor = GPU.program(gl, FLOOR_VS, FLOOR_FS, "floor");
        this.back = GPU.program(gl, BACK_VS, BACK_FS, "background");
        for (const p of [this.body, this.depth]) GPU.units(gl, p, { u_pos: 0, u_quat: 1, u_info: 2, u_atlas: 3, u_live: 4, u_shadow: 5 });
        GPU.units(gl, this.floor, { u_shadow: 5 });
        // The bodies: the mesh, and for each instance the place of its face in the texture (and in which texture)
        const mesh = plateMesh(3);
        this.count = mesh.length / 10;
        this.tiles = new Float32Array(SIM.CAPACITY * 5);
        this.tileBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.tileBuf);
        gl.bufferData(gl.ARRAY_BUFFER, this.tiles, gl.DYNAMIC_DRAW);
        const meshBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, meshBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
        const bind = (prog) => {
            const vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            const attrs = (buf, list, stride, divisor) => {
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                let off = 0;
                for (const [name, size] of list) {
                    const loc = prog.a[name];
                    if (loc !== undefined && loc >= 0) {
                        gl.enableVertexAttribArray(loc);
                        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
                        gl.vertexAttribDivisor(loc, divisor);
                    }
                    off += size * 4;
                }
            };
            attrs(meshBuf, [["a_corner", 2], ["a_arc", 2], ["a_ring", 3], ["a_nrm", 3]], 40, 0);
            attrs(this.tileBuf, [["a_tile", 4], ["a_layer", 1]], 20, 1);
            return vao;
        };
        this.vao = bind(this.body);
        this.depthVao = bind(this.depth);
        // The tray: its floor, then its four walls (a band 2.4 high)
        const H = SIM.HALF, tray = [-H, 0, -H, H, 0, -H, -H, 0, H, H, 0, -H, H, 0, H, -H, 0, H];
        for (const [x0, z0, x1, z1] of [[-H, -H, H, -H], [H, -H, H, H], [H, H, -H, H], [-H, H, -H, -H]]) {
            tray.push(x0, 0, z0, x1, 0, z1, x0, 2.4, z0, x1, 0, z1, x1, 2.4, z1, x0, 2.4, z0);
        }
        this.floorVao = gl.createVertexArray();
        gl.bindVertexArray(this.floorVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tray), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(this.floor.a.a_pos);
        gl.vertexAttribPointer(this.floor.a.a_pos, 3, gl.FLOAT, false, 0, 0);
        this.emptyVao = gl.createVertexArray();
        gl.bindVertexArray(null);
        // The shadows of the sun: a depth texture, compared and filtered by the sampler
        this.shadowTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW, SHADOW, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
            [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        this.shadowFbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) { console.log("[gravity] the shadow framebuffer is incomplete"); GPU.failed = true; }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.light = new Float32Array(16);
        this.selected = -1;
        this.theme();
    }
    // The colors of the theme of the kit, for what is not a face
    theme() {
        const G = UI.GL3D, t = UI.theme, dark = t.name != "light";
        const card = G.rgb(t.card), fg = G.rgb(t.foreground);
        this.colors = {
            edge: G.mixRgb(card, fg, dark ? 0.24 : 0.12), glow: G.rgb(t.primary).slice(0, 3), sheen: dark ? 1 : 0.35,
            floor: dark ? [0.072, 0.072, 0.095] : [0.86, 0.86, 0.885], line: dark ? [0.30, 0.30, 0.42] : [0.62, 0.62, 0.70],
            back: dark ? [0.030, 0.030, 0.045] : [0.80, 0.80, 0.83], back2: dark ? [0.075, 0.075, 0.115] : [0.95, 0.95, 0.97]
        };
    }
    // The face of a body: where it is in a texture (tile: [u, v, width, height]), and in which one
    setFace(body, tile, live) {
        const o = body * 5, T = this.tiles, gl = this.gl;
        T[o] = tile[0]; T[o + 1] = tile[1]; T[o + 2] = tile[2]; T[o + 3] = tile[3]; T[o + 4] = live ? 1 : 0;
        if (this.batch) { this.batch[0] = Math.min(this.batch[0], body); this.batch[1] = Math.max(this.batch[1], body + 1); return; }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.tileBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, o * 4, T.subarray(o, o + 5));
    }
    // Many faces at once: begin(), setFace()..., end()
    begin() { this.batch = [SIM.CAPACITY, 0]; }
    end() {
        const [a, b] = this.batch, gl = this.gl;
        this.batch = null;
        if (b <= a) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.tileBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, a * 20, this.tiles.subarray(a * 5, b * 5));
    }
    // The view of the sun on the whole tray, as high as bodies can be
    aim(sun) {
        const G = UI.GL3D, c = [0, SIM.TOP / 2, 0], E = Math.hypot(SIM.HALF, SIM.HALF, SIM.TOP / 2) + 0.5, far = 3 * E;
        const view = G.lookAt([c[0] + sun[0] * 1.5 * E, c[1] + sun[1] * 1.5 * E, c[2] + sun[2] * 1.5 * E], c, Math.abs(sun[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]);
        const proj = new Float32Array(16);
        proj[0] = 1 / E; proj[5] = 1 / E; proj[10] = -2 / far; proj[14] = -1; proj[15] = 1;
        this.light = G.mul(proj, view);
    }
    bodies(prog, vao) {
        const gl = this.gl, S = this.sim;
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, this.count, S.count);
    }
    // cam: { viewProj, eye }, sun: where it is (a direction), w, h: the size of the canvas
    draw(cam, sun, w, h) {
        const gl = this.gl, S = this.sim, C = this.colors;
        this.aim(sun);
        [S.pos, S.quat, S.info, this.faces.texture, this.faces.liveTexture].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        // From the sun
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
        gl.viewport(0, 0, SHADOW, SHADOW);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        if (S.count) {
            gl.enable(gl.CULL_FACE);
            gl.useProgram(this.depth.p);
            GPU.set(gl, this.depth, { u_viewProj: this.light });
            this.bodies(this.depth, this.depthVao);
        }
        // From the camera
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.useProgram(this.back.p);
        GPU.set(gl, this.back, { u_back: C.back, u_back2: C.back2 });
        gl.bindVertexArray(this.emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.depthMask(true);
        gl.useProgram(this.floor.p);
        GPU.set(gl, this.floor, { u_viewProj: cam.viewProj, u_light: this.light, u_floor: C.floor, u_line: C.line, u_sun: sun, u_wall: 0, u_ratio: gl.drawingBufferWidth / w });
        gl.bindVertexArray(this.floorVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (S.count) {
            gl.enable(gl.CULL_FACE);
            gl.useProgram(this.body.p);
            GPU.set(gl, this.body, { u_viewProj: cam.viewProj, u_light: this.light, u_sun: sun, u_eye: cam.eye, u_edge: C.edge, u_glow: C.glow,
                u_sheen: C.sheen, u_selected: this.selected });
            this.bodies(this.body, this.vao);
            gl.disable(gl.CULL_FACE);
        }
        // The glass of the walls, over the rest
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.useProgram(this.floor.p);
        GPU.set(gl, this.floor, { u_wall: 1 });
        gl.bindVertexArray(this.floorVao);
        gl.drawArrays(gl.TRIANGLES, 6, 24);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.bindVertexArray(null);
        gl.activeTexture(gl.TEXTURE0);
    }
}
