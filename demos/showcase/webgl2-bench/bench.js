/*
    WebGL 2 benchmark: three scenes that load the GPU in three different ways.

      1  instances  1 000 000 animated cubes, one drawElementsInstanced() call (12 M triangles)
      2  mesh       a 10 M triangle terrain, 32-bit indices, no vertex buffer (gl_VertexID)
      3  deferred   G-buffer in 3 RGBA16F targets (MRT), then 1000 point lights, then tone mapping

    Keys: 1, 2, 3 change the scene, space pauses the animation.
    Arguments: --scene=1|2|3, --seconds=N (quits after N seconds), --cycle (each scene for 1/3 of the time).

    Once per second the log gives the frames per second, the CPU time of the JS of a frame, and the GPU time
    (EXT_disjoint_timer_query_webgl2, the queries are read a few frames later so the CPU never waits).
*/
(function() {

const args = {
    get(name, def) {
        const a = process.argv.find((s) => s.startsWith("--" + name + "="));
        return a ? a.split("=")[1] : def;
    },
    num(name, def) { const v = this.get(name, null); return v === null ? def : parseFloat(v); },
    flag(name) { return process.argv.indexOf("--" + name) !== -1; },
};

// {{{ Math (column-major 4x4)
function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

function lookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
        xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * eye[0] + xy * eye[1] + xz * eye[2]), -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
        -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1]);
}

function multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
            out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
    }
    return out;
}
// }}}

// {{{ GL helpers
function compile(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
            throw new Error("shader: " + gl.getShaderInfoLog(s));
        }
        gl.attachShader(p, s);
        gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
        const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
        u[name] = gl.getUniformLocation(p, name);
    }
    return { program: p, u };
}

// A cube: 24 vertices (position, normal), 36 indices
function cube(gl) {
    const pos = [], idx = [];
    // The six faces: normal, then two tangent axes
    const F = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
               [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
               [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]];
    for (const [n, u, v] of F) {
        const base = pos.length / 6;
        for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            pos.push(n[0] + u[0] * su + v[0] * sv, n[1] + u[1] * su + v[1] * sv, n[2] + u[2] * su + v[2] * sv, n[0], n[1], n[2]);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    return { vbo, ibo, count: 36 };
}

// A VAO with a cube (attributes 0 and 1) and a per-instance vec4 (attribute 2)
function instancedCubes(gl, instances) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const c = cube(gl);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ibo);
    gl.bindVertexArray(null);
    return { vao, count: c.count, instances: instances.length / 4 };
}

// A deterministic random
let seed = 12345;
function random() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
}
// }}}

// {{{ Shaders
const NOISE = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
}`;

// Shared by the instances and the G-buffer pass: a cube spinning around its own axis, bobbing
const CUBE_VS = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec4 instance; // xyz: center, w: phase
uniform mat4 viewProjection;
uniform float time;
uniform float size;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vColor;
mat3 rotation(float a, float b) {
    float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b);
    return mat3(ca, 0.0, -sa, 0.0, 1.0, 0.0, sa, 0.0, ca) * mat3(1.0, 0.0, 0.0, 0.0, cb, sb, 0.0, -sb, cb);
}
void main() {
    float phase = instance.w;
    mat3 r = rotation(time * (0.6 + fract(phase * 7.0)) + phase * 6.28, time * 0.7 + phase * 3.1);
    vec3 center = instance.xyz + vec3(0.0, sin(time * 1.3 + phase * 6.28) * size * 1.5, 0.0);
    vec3 world = center + r * position * size;
    vNormal = r * normal;
    vWorld = world;
    vColor = 0.55 + 0.45 * cos(6.28 * (phase + vec3(0.0, 0.33, 0.67)));
    gl_Position = viewProjection * vec4(world, 1.0);
}`;

const CUBE_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorld;
in vec3 vColor;
out vec4 color;
void main() {
    vec3 n = normalize(vNormal);
    vec3 l = normalize(vec3(0.4, 0.8, 0.3));
    float d = max(dot(n, l), 0.0);
    vec3 c = vColor * (0.18 + 0.82 * d) + vec3(0.04, 0.05, 0.08) * (n.y * 0.5 + 0.5);
    color = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
}`;

// The terrain: the grid comes from gl_VertexID, the height from noise
const TERRAIN_VS = `#version 300 es
uniform mat4 viewProjection;
uniform float time;
uniform int side;
uniform float extent;
out vec3 vNormal;
out float vHeight;
out float vDistance;
uniform vec3 eye;
${NOISE}
float height(vec2 p) {
    vec2 q = p * 0.012 + vec2(time * 0.02, 0.0);
    float h = fbm(q) * 46.0 - 18.0;
    return h + sin(p.x * 0.05 + time) * cos(p.y * 0.05 + time * 0.7) * 2.0;
}
void main() {
    int x = gl_VertexID % side, y = gl_VertexID / side;
    float step = extent / float(side - 1);
    vec2 p = vec2(float(x), float(y)) * step - extent * 0.5;
    float h = height(p);
    float e = step;
    vNormal = normalize(vec3(height(p - vec2(e, 0.0)) - height(p + vec2(e, 0.0)), 2.0 * e,
                             height(p - vec2(0.0, e)) - height(p + vec2(0.0, e))));
    vHeight = h;
    vec3 world = vec3(p.x, h, p.y);
    vDistance = distance(world, eye);
    gl_Position = viewProjection * vec4(world, 1.0);
}`;

const TERRAIN_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in float vHeight;
in float vDistance;
uniform float wire;
out vec4 color;
void main() {
    vec3 n = normalize(vNormal);
    vec3 grass = vec3(0.16, 0.32, 0.12), rock = vec3(0.38, 0.34, 0.3), snow = vec3(0.92, 0.94, 1.0), sand = vec3(0.7, 0.62, 0.42);
    vec3 c = mix(sand, grass, smoothstep(-14.0, -10.0, vHeight));
    c = mix(c, rock, smoothstep(0.75, 0.55, n.y));
    c = mix(c, snow, smoothstep(12.0, 18.0, vHeight) * smoothstep(0.5, 0.8, n.y));
    float d = max(dot(n, normalize(vec3(0.5, 0.6, 0.2))), 0.0);
    vec3 lit = c * (0.25 + 0.9 * d);
    vec3 fog = vec3(0.55, 0.65, 0.8);
    lit = mix(lit, fog, 1.0 - exp(-vDistance * 0.0008));
    color = vec4(pow(lit, vec3(1.0 / 2.2)), 1.0);
}`;

// Deferred: the G-buffer (albedo, normal, world position)
const GBUFFER_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorld;
in vec3 vColor;
layout(location = 0) out vec4 albedo;
layout(location = 1) out vec4 normal;
layout(location = 2) out vec4 position;
void main() {
    albedo = vec4(vColor, 1.0);
    normal = vec4(normalize(vNormal), 0.0);
    position = vec4(vWorld, 1.0);
}`;

const FLOOR_VS = `#version 300 es
uniform mat4 viewProjection;
uniform float extent;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vColor;
void main() {
    vec2 c = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2.0 - 1.0;
    vWorld = vec3(c.x * extent, 0.0, c.y * extent);
    vNormal = vec3(0.0, 1.0, 0.0);
    vColor = vec3(0.6);
    gl_Position = viewProjection * vec4(vWorld, 1.0);
}`;

// One light per instance: a cube around its sphere of influence, lit pixels read the G-buffer
const LIGHT_VS = `#version 300 es
layout(location = 0) in vec3 position;
uniform mat4 viewProjection;
uniform float time;
uniform float radius;
uniform float extent;
flat out vec3 lightPosition;
flat out vec3 lightColor;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
    float i = float(gl_InstanceID);
    float a = hash(i) * 6.28 + time * (0.2 + hash(i + 1.0) * 0.4) * (hash(i + 2.0) > 0.5 ? 1.0 : -1.0);
    float r = sqrt(hash(i + 3.0)) * extent * 0.95;
    lightPosition = vec3(cos(a) * r, 1.0 + hash(i + 4.0) * 3.0 + sin(time * 2.0 + i) * 0.5, sin(a) * r);
    lightColor = (0.5 + 0.5 * cos(6.28 * (hash(i + 5.0) + vec3(0.0, 0.33, 0.67)))) * 4.0;
    gl_Position = viewProjection * vec4(lightPosition + position * radius, 1.0);
}`;

const LIGHT_FS = `#version 300 es
precision highp float;
uniform sampler2D gAlbedo;
uniform sampler2D gNormal;
uniform sampler2D gPosition;
uniform float radius;
uniform vec3 eye;
flat in vec3 lightPosition;
flat in vec3 lightColor;
out vec4 color;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec4 world = texelFetch(gPosition, p, 0);
    if (world.w == 0.0) discard;
    vec3 L = lightPosition - world.xyz;
    float d = length(L);
    if (d > radius) discard;
    L /= d;
    vec3 n = texelFetch(gNormal, p, 0).xyz;
    vec3 albedo = texelFetch(gAlbedo, p, 0).rgb;
    float falloff = pow(clamp(1.0 - d / radius, 0.0, 1.0), 2.0);
    vec3 V = normalize(eye - world.xyz);
    vec3 H = normalize(L + V);
    float diffuse = max(dot(n, L), 0.0);
    float specular = pow(max(dot(n, H), 0.0), 48.0) * diffuse;
    color = vec4(lightColor * (albedo * diffuse + vec3(specular)) * falloff, 1.0);
}`;

const FULLSCREEN_VS = `#version 300 es
out vec2 uv;
void main() {
    vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0;
    uv = p * 0.5 + 0.5;
    gl_Position = vec4(p, 0.0, 1.0);
}`;

const TONEMAP_FS = `#version 300 es
precision highp float;
uniform sampler2D light;
uniform sampler2D gAlbedo;
in vec2 uv;
out vec4 color;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec3 c = texelFetch(light, p, 0).rgb + texelFetch(gAlbedo, p, 0).rgb * 0.02;
    c = c / (1.0 + c); // Reinhard
    color = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
}`;
// }}}

class Bench {
    constructor() {
        const W = window.innerWidth, H = window.innerHeight;
        this.canvas = new Canvas(W, H);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        document.canvas.add(this.canvas);

        const gl = this.gl = this.canvas.getContext("webgl2", { antialias: false });
        if (!gl) throw new Error("WebGL 2 is not available");
        if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("EXT_color_buffer_float is missing");
        this.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
        this.queries = [];

        this.hud = new Canvas(560, 92);
        this.hud.position = "relative";
        this.hud.left = 16;
        this.hud.top = 16;
        document.canvas.add(this.hud);
        this.hudCtx = this.hud.getContext("2d");

        this.time = 0;
        this.paused = false;
        this.stats = { fps: 0, cpu: 0, gpu: 0 };
        this.scene = 0;

        window.addEventListener("resize", () => {
            this.canvas.width = window.innerWidth;
            this.canvas.height = window.innerHeight;
            this.targets = null;
        });
        window.on("keydown", (e) => {
            if (e.keyCode >= 49 && e.keyCode <= 51) this.select(e.keyCode - 49);
            if (e.keyCode == 32) this.paused = !this.paused;
        });
    }

    // The size of the drawing buffer, and what gl.viewport() takes for it (it multiplies by the pixel ratio)
    size() {
        const gl = this.gl;
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const ratio = w / this.canvas.width;
        return { w, h, vw: w / ratio, vh: h / ratio };
    }

    // {{{ Scenes
    initInstances() {
        const gl = this.gl;
        const N = args.num("instances", 1000000);
        const side = Math.ceil(Math.cbrt(N));
        const data = new Float32Array(N * 4);
        const spacing = 1.6;
        for (let i = 0; i < N; i++) {
            const x = i % side, y = Math.floor(i / side) % side, z = Math.floor(i / (side * side));
            data[i * 4] = (x - side / 2) * spacing + (random() - 0.5) * 0.6;
            data[i * 4 + 1] = (y - side / 2) * spacing + (random() - 0.5) * 0.6;
            data[i * 4 + 2] = (z - side / 2) * spacing + (random() - 0.5) * 0.6;
            data[i * 4 + 3] = random();
        }
        this.cubes = instancedCubes(gl, data);
        this.cubeShader = compile(gl, CUBE_VS, CUBE_FS);
        this.instanceSide = side * spacing;
    }

    drawInstances() {
        const gl = this.gl, s = this.size();
        const t = this.time * 0.08;
        const r = this.instanceSide * 1.25;
        const eye = [Math.cos(t) * r, Math.sin(t * 0.7) * r * 0.3, Math.sin(t) * r];
        const vp = multiply(perspective(0.9, s.w / s.h, 0.5, r * 4), lookAt(eye, [0, 0, 0], [0, 1, 0]));

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, s.vw, s.vh);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.clearColor(0.02, 0.025, 0.04, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(this.cubeShader.program);
        gl.uniformMatrix4fv(this.cubeShader.u.viewProjection, false, vp);
        gl.uniform1f(this.cubeShader.u.time, this.time);
        gl.uniform1f(this.cubeShader.u.size, 0.35);
        gl.bindVertexArray(this.cubes.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.cubes.count, gl.UNSIGNED_SHORT, 0, this.cubes.instances);
        gl.bindVertexArray(null);
        return this.cubes.instances * 12;
    }

    initMesh() {
        const gl = this.gl;
        const triangles = args.num("triangles", 10000000);
        const side = Math.ceil(Math.sqrt(triangles / 2)) + 1;
        const quads = (side - 1) * (side - 1);
        const indices = new Uint32Array(quads * 6);
        let k = 0;
        for (let y = 0; y < side - 1; y++) {
            const row = y * side;
            for (let x = 0; x < side - 1; x++) {
                const a = row + x, b = a + 1, c = a + side, d = c + 1;
                indices[k++] = a; indices[k++] = c; indices[k++] = b;
                indices[k++] = b; indices[k++] = c; indices[k++] = d;
            }
        }
        // No attribute: the vertex shader builds the grid from gl_VertexID
        this.meshVao = gl.createVertexArray();
        gl.bindVertexArray(this.meshVao);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        this.meshCount = indices.length;
        this.meshSide = side;
        this.terrainShader = compile(gl, TERRAIN_VS, TERRAIN_FS);
        console.log(`[webgl2-bench] mesh: ${side} x ${side} vertices, ${(indices.length / 3 / 1e6).toFixed(2)} M triangles, ${(indices.byteLength / 1048576).toFixed(0)} MB of indices`);
    }

    drawMesh() {
        const gl = this.gl, s = this.size();
        const extent = 1200;
        const t = this.time * 0.05;
        const eye = [Math.cos(t) * 380, 70 + Math.sin(t * 1.7) * 20, Math.sin(t) * 380];
        const vp = multiply(perspective(0.8, s.w / s.h, 1, 3000), lookAt(eye, [0, 0, 0], [0, 1, 0]));

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, s.vw, s.vh);
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.clearColor(0.55, 0.65, 0.8, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const sh = this.terrainShader;
        gl.useProgram(sh.program);
        gl.uniformMatrix4fv(sh.u.viewProjection, false, vp);
        gl.uniform1f(sh.u.time, this.time);
        gl.uniform1i(sh.u.side, this.meshSide);
        gl.uniform1f(sh.u.extent, extent);
        gl.uniform3fv(sh.u.eye, eye);
        gl.bindVertexArray(this.meshVao);
        gl.drawElements(gl.TRIANGLES, this.meshCount, gl.UNSIGNED_INT, 0);
        gl.bindVertexArray(null);
        return this.meshCount / 3;
    }

    initDeferred() {
        const gl = this.gl;
        const N = 12000, extent = 60;
        const data = new Float32Array(N * 4);
        for (let i = 0; i < N; i++) {
            const a = random() * Math.PI * 2, r = Math.sqrt(random()) * extent;
            data[i * 4] = Math.cos(a) * r;
            data[i * 4 + 1] = 0.6 + random() * 0.8;
            data[i * 4 + 2] = Math.sin(a) * r;
            data[i * 4 + 3] = random();
        }
        this.dCubes = instancedCubes(gl, data);
        this.dExtent = extent;
        this.lights = args.num("lights", 1000);
        this.gShader = compile(gl, CUBE_VS, GBUFFER_FS);
        this.floorShader = compile(gl, FLOOR_VS, GBUFFER_FS);
        this.lightShader = compile(gl, LIGHT_VS, LIGHT_FS);
        this.toneShader = compile(gl, FULLSCREEN_VS, TONEMAP_FS);
        this.emptyVao = gl.createVertexArray();
    }

    // The G-buffer and the light buffer, at the size of the canvas
    makeTargets() {
        const gl = this.gl, s = this.size();
        const texture = (format) => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texStorage2D(gl.TEXTURE_2D, 1, format, s.w, s.h);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            return t;
        };
        const albedo = texture(gl.RGBA8), normal = texture(gl.RGBA16F), position = texture(gl.RGBA16F);
        const light = texture(gl.RGBA16F);
        const depth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, s.w, s.h);

        const gbuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, gbuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, albedo, 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, normal, 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, position, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) throw new Error("G-buffer incomplete");

        const lightFb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, lightFb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, light, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) throw new Error("light buffer incomplete");
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        this.targets = { albedo, normal, position, light, gbuffer, lightFb, w: s.w, h: s.h };
    }

    drawDeferred() {
        const gl = this.gl, s = this.size();
        if (!this.targets || this.targets.w != s.w || this.targets.h != s.h) this.makeTargets();
        const T = this.targets;
        const t = this.time * 0.07;
        const eye = [Math.cos(t) * 52, 22 + Math.sin(t * 1.3) * 6, Math.sin(t) * 52];
        const vp = multiply(perspective(0.9, s.w / s.h, 0.5, 400), lookAt(eye, [0, 0, 0], [0, 1, 0]));
        const radius = 5;

        // 1. G-buffer
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.gbuffer);
        gl.viewport(0, 0, s.vw, s.vh);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.enable(gl.CULL_FACE);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(this.gShader.program);
        gl.uniformMatrix4fv(this.gShader.u.viewProjection, false, vp);
        gl.uniform1f(this.gShader.u.time, this.time);
        gl.uniform1f(this.gShader.u.size, 0.45);
        gl.bindVertexArray(this.dCubes.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.dCubes.count, gl.UNSIGNED_SHORT, 0, this.dCubes.instances);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(this.floorShader.program);
        gl.uniformMatrix4fv(this.floorShader.u.viewProjection, false, vp);
        gl.uniform1f(this.floorShader.u.extent, this.dExtent * 1.1);
        gl.bindVertexArray(this.emptyVao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // 2. Lights: the back faces of a cube around each light, added together
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.lightFb);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.FRONT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        const L = this.lightShader;
        gl.useProgram(L.program);
        gl.uniformMatrix4fv(L.u.viewProjection, false, vp);
        gl.uniform1f(L.u.time, this.time);
        gl.uniform1f(L.u.radius, radius);
        gl.uniform1f(L.u.extent, this.dExtent);
        gl.uniform3fv(L.u.eye, eye);
        gl.uniform1i(L.u.gAlbedo, 0);
        gl.uniform1i(L.u.gNormal, 1);
        gl.uniform1i(L.u.gPosition, 2);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.albedo);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.normal);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, T.position);
        gl.bindVertexArray(this.dCubes.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.dCubes.count, gl.UNSIGNED_SHORT, 0, this.lights);
        gl.cullFace(gl.BACK);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);

        // 3. Tone mapping on the canvas
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.useProgram(this.toneShader.program);
        gl.uniform1i(this.toneShader.u.light, 3);
        gl.uniform1i(this.toneShader.u.gAlbedo, 0);
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, T.light);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindVertexArray(this.emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);
        gl.depthMask(true);
        return this.dCubes.instances * 12 + 2;
    }
    // }}}

    select(i) {
        const names = ["instances", "mesh", "deferred"];
        this.scene = i;
        this.name = names[i];
        const t0 = Date.now();
        if (i == 0 && !this.cubes) this.initInstances();
        if (i == 1 && !this.meshVao) this.initMesh();
        if (i == 2 && !this.gShader) this.initDeferred();
        if (Date.now() - t0 > 50) console.log(`[webgl2-bench] ${this.name}: built in ${Date.now() - t0} ms`);
        this.frames = 0;
        this.clock = 0;
        this.cpu = 0;
        this.gpuSum = 0;
        this.gpuCount = 0;
        this.drawHud();
    }

    // The GPU time of the frames before, without waiting
    readQueries() {
        const gl = this.gl;
        while (this.queries.length) {
            const q = this.queries[0];
            if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
            this.queries.shift();
            const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
            if (!gl.getParameter(this.timer.GPU_DISJOINT_EXT)) {
                this.gpuSum += ns / 1e6;
                this.gpuCount++;
            }
            gl.deleteQuery(q);
        }
    }

    frame(dt) {
        const gl = this.gl;
        const t0 = performance.now();
        if (!this.paused) this.time += dt;
        if (this.timer) this.readQueries();

        let q = null;
        if (this.timer && this.queries.length < 8) {
            q = gl.createQuery();
            gl.beginQuery(this.timer.TIME_ELAPSED_EXT, q);
        }
        const triangles = [() => this.drawInstances(), () => this.drawMesh(), () => this.drawDeferred()][this.scene]();
        if (q) {
            gl.endQuery(this.timer.TIME_ELAPSED_EXT);
            this.queries.push(q);
        }

        this.cpu += performance.now() - t0;
        this.frames++;
        this.clock += dt;
        this.triangles = triangles;
        if (this.clock >= 1) {
            const s = this.size();
            this.stats = {
                fps: this.frames / this.clock, cpu: this.cpu / this.frames,
                gpu: this.gpuCount ? this.gpuSum / this.gpuCount : -1
            };
            console.log(`[webgl2-bench] ${this.name} ${s.w}x${s.h}: ${this.stats.fps.toFixed(1)} fps, ` +
                `js ${this.stats.cpu.toFixed(2)} ms, gpu ${this.stats.gpu >= 0 ? this.stats.gpu.toFixed(2) + " ms" : "n/a"}, ` +
                `${(triangles / 1e6).toFixed(2)} M triangles` + (this.scene == 2 ? `, ${this.lights} lights` : ""));
            this.frames = 0; this.clock = 0; this.cpu = 0; this.gpuSum = 0; this.gpuCount = 0;
            this.drawHud();
        }
    }

    drawHud() {
        const ctx = this.hudCtx;
        ctx.clearRect(0, 0, 560, 92);
        ctx.fillStyle = "rgba(10, 12, 20, 0.78)";
        ctx.fillRect(0, 0, 560, 92);
        ctx.fillStyle = "#e8ecff";
        ctx.font = "600 17px sans-serif";
        const desc = ["1 000 000 instanced cubes", "10 M triangles, 32-bit indices", `deferred, ${this.lights || 1000} lights (MRT)`][this.scene];
        ctx.fillText(`WebGL 2 bench  ${this.scene + 1}/3  ${desc}`, 14, 28);
        ctx.font = "15px monospace";
        ctx.fillStyle = "#9fb4ff";
        const st = this.stats;
        ctx.fillText(`${st.fps.toFixed(1)} fps   js ${st.cpu.toFixed(2)} ms   gpu ${st.gpu >= 0 ? st.gpu.toFixed(2) + " ms" : "..."}`, 14, 54);
        ctx.fillStyle = "#7d86a8";
        ctx.fillText("keys 1 2 3: scene   space: pause", 14, 78);
    }

    run() {
        const seconds = args.num("seconds", 0);
        const cycle = args.flag("cycle");
        const start = performance.now();
        let last = 0;
        this.select(Math.max(0, Math.min(2, args.num("scene", 1) - 1)));
        const loop = () => {
            requestAnimationFrame(loop);
            const now = performance.now();
            const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
            last = now;
            const elapsed = (now - start) / 1000;
            if (cycle && seconds) {
                const want = Math.min(2, Math.floor(elapsed / (seconds / 3)));
                if (want != this.scene) this.select(want);
            }
            this.frame(dt);
            if (seconds && elapsed > seconds) window.quit();
        };
        requestAnimationFrame(loop);
    }
}

window.addEventListener("ready", () => {
    try {
        new Bench().run();
    } catch (e) {
        console.log("[webgl2-bench] " + e.message);
        window.quit();
    }
});

})();
