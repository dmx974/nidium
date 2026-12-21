/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The 3D centerpiece of the default document: a faceted core that breathes, gimbal rings around
    it and a field of particles in orbit, on plain WebGL 1 (GLSL ES 1.00, no extension), so that
    the same file draws with ANGLE on Metal (macOS, iOS) and with the OpenGL of the system
    (Windows, Linux).

    Everything that moves is computed by the vertex shaders from one time uniform: the buffers are
    filled once, and a frame is a handful of uniforms and six draw calls, which is what an engine
    without a JIT (iOS) can afford at each refresh.

    This file knows nothing of the framework: it is given a WebGL context and parameters.
*/

export type Vec3 = [number, number, number];

export interface SceneParams {
    /* Seconds of animation, already scaled by the speed */
    time: number;
    /* The orbit camera: angles in radians, zoom 1 shows the whole system */
    yaw: number;
    pitch: number;
    zoom: number;
    /* 0..1 */
    turbulence: number;
    glow: number;
    /* How many particles are drawn (0..Scene.MAX_PARTICLES) */
    particles: number;
    /* 0: solid faces, 1: faces and edges, 2: edges only */
    shading: number;
    rings: boolean;
    accent: Vec3;
}

export interface SceneInfo {
    version: string;
    shadingLanguage: string;
    vendor: string;
    renderer: string;
    maxTextureSize: number;
    samples: number;
    extensions: number;
}

const FOV = 0.72;
const CAMERA_DISTANCE = 7.4;

/* {{{ Shaders */

const BACKDROP_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const BACKDROP_FS = `
precision mediump float;
varying vec2 vUv;
uniform vec3 uAccent;
uniform float uAspect;
uniform float uGlow;
void main() {
    vec2 p = vUv - vec2(0.5, 0.5);
    p.x *= uAspect;
    float d = length(p);
    vec3 col = mix(vec3(0.050, 0.066, 0.094), vec3(0.016, 0.021, 0.032), smoothstep(0.0, 0.85, d));
    col += uAccent * (0.05 + 0.13 * uGlow) * exp(-d * d * 7.0);
    /* A little noise, so that the gradient has no bands */
    col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
}`;

/*
    The core. Each vertex knows the two other corners of its face: the three are moved by the
    same function, so the normal of the moved face is exact and the faces stay flat (WebGL 1 has
    no derivatives without an extension). aCorner says which corner this one is, for the edges.
*/
const CORE_VS = `
attribute vec3 aPos;
attribute vec3 aNext;
attribute vec3 aPrev;
attribute float aCorner;
uniform mat4 uViewProj;
uniform vec4 uSpin;
uniform float uTime;
uniform float uTurbulence;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vCorner;
varying float vHeat;

float wave(vec3 p) {
    float a = sin(p.x * 3.1 + uTime * 1.3) * sin(p.y * 2.7 - uTime * 1.1) * sin(p.z * 3.3 + uTime * 0.9);
    float b = sin(dot(p, vec3(5.1, 4.3, 6.2)) + uTime * 2.1);
    return 0.30 * a + 0.08 * b;
}

vec3 moved(vec3 p) {
    p *= 1.0 + uTurbulence * wave(p) + 0.02 * sin(uTime * 1.7);
    /* Around Y, then around X */
    p = vec3(p.x * uSpin.x + p.z * uSpin.y, p.y, p.z * uSpin.x - p.x * uSpin.y);
    return vec3(p.x, p.y * uSpin.z - p.z * uSpin.w, p.z * uSpin.z + p.y * uSpin.w);
}

void main() {
    vec3 a = moved(aPos);
    vec3 b = moved(aNext);
    vec3 c = moved(aPrev);
    vNormal = normalize(cross(b - a, c - a));
    vWorld = a;
    vHeat = clamp(0.5 + wave(aPos) * 1.6, 0.0, 1.0);
    vCorner = vec3(1.0 - step(0.5, aCorner), step(0.5, aCorner) - step(1.5, aCorner), step(1.5, aCorner));
    gl_Position = uViewProj * vec4(a, 1.0);
}`;

const CORE_FS = `
precision mediump float;
uniform vec3 uAccent;
uniform vec3 uEye;
uniform vec3 uLight;
uniform float uFill;
uniform float uEdge;
uniform float uEdgeWidth;
uniform float uGlow;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vCorner;
varying float vHeat;
void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(uEye - vWorld);
    if (dot(n, v) < 0.0) {
        n = -n;
    }
    float diffuse = max(dot(n, uLight), 0.0);
    float specular = pow(max(dot(n, normalize(uLight + v)), 0.0), 28.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);

    vec3 body = mix(vec3(0.045, 0.060, 0.085), uAccent * 0.62, 0.18 + 0.82 * diffuse);
    body += uAccent * vHeat * (0.10 + 0.30 * uGlow);
    body += vec3(1.0) * specular * 0.45;
    body += uAccent * rim * (0.25 + 0.75 * uGlow);

    float e = min(vCorner.x, min(vCorner.y, vCorner.z));
    float line = (1.0 - smoothstep(uEdgeWidth * 0.45, uEdgeWidth, e)) * uEdge;
    vec3 wire = mix(uAccent, vec3(1.0), 0.35) * (0.55 + 0.45 * uGlow + 0.4 * rim);

    float alpha = max(uFill, line);
    if (alpha < 0.03) {
        discard;
    }
    gl_FragColor = vec4(mix(body * uFill, wire, line), 1.0);
}`;

/* The cage and the rings: lines turned by three angles, dimmer on the far side */
const LINE_VS = `
attribute vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uAngles;
uniform float uScale;
uniform float uDistance;
varying float vFade;
void main() {
    vec3 p = aPos * uScale;
    vec3 s = sin(uAngles);
    vec3 c = cos(uAngles);
    p = vec3(p.x, p.y * c.x - p.z * s.x, p.z * c.x + p.y * s.x);
    p = vec3(p.x * c.y + p.z * s.y, p.y, p.z * c.y - p.x * s.y);
    p = vec3(p.x * c.z - p.y * s.z, p.y * c.z + p.x * s.z, p.z);
    gl_Position = uViewProj * vec4(p, 1.0);
    vFade = 0.30 + 0.70 * smoothstep(uDistance + uScale, uDistance - uScale, gl_Position.w);
}`;

const LINE_FS = `
precision mediump float;
uniform vec4 uColor;
varying float vFade;
void main() {
    gl_FragColor = vec4(uColor.rgb * uColor.a * vFade, 1.0);
}`;

/* The particles: aSeed is the radius of the orbit, the phase, the inclination and a random number */
const PARTICLE_VS = `
attribute vec4 aSeed;
uniform mat4 uViewProj;
uniform float uTime;
uniform float uPointScale;
uniform float uTurbulence;
varying float vAlpha;
varying float vWhite;
void main() {
    float r = aSeed.x;
    float angle = aSeed.y + uTime * 0.9 / (r * sqrt(r));
    vec3 p = vec3(cos(angle) * r, 0.0, sin(angle) * r);
    p.y += sin(angle * 3.0 + aSeed.w * 40.0) * 0.10 * uTurbulence;
    float si = sin(aSeed.z);
    float ci = cos(aSeed.z);
    p = vec3(p.x * ci - p.y * si, p.y * ci + p.x * si, p.z);
    float node = aSeed.w * 6.2831853;
    float sn = sin(node);
    float cn = cos(node);
    p = vec3(p.x * cn + p.z * sn, p.y, p.z * cn - p.x * sn);
    gl_Position = uViewProj * vec4(p, 1.0);
    float size = 0.018 + 0.040 * fract(aSeed.w * 7.13);
    gl_PointSize = max(size * uPointScale / gl_Position.w, 1.5);
    vAlpha = 0.45 + 0.55 * sin(uTime * 1.6 + aSeed.w * 50.0);
    vWhite = fract(aSeed.w * 3.7);
}`;

const PARTICLE_FS = `
precision mediump float;
uniform vec3 uAccent;
uniform float uGlow;
varying float vAlpha;
varying float vWhite;
void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    float a = smoothstep(0.5, 0.08, d) * vAlpha * (0.45 + 0.55 * uGlow);
    gl_FragColor = vec4(mix(uAccent, vec3(1.0), vWhite * 0.6) * a, 1.0);
}`;

/* }}} */
/* {{{ Geometry */

interface Mesh {
    vertices: Vec3[];
    faces: Vec3[];
}

/* A sphere of radius 1 made of 20 * 4^level triangles */
function icosphere(level: number): Mesh {
    const t = (1 + Math.sqrt(5)) / 2;
    let vertices: Vec3[] = [
        [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
        [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
        [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
    ];
    let faces: Vec3[] = [
        [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
        [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
        [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
        [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
    ];
    const unit = (v: Vec3): Vec3 => {
        const l = Math.hypot(v[0], v[1], v[2]);
        return [v[0] / l, v[1] / l, v[2] / l];
    };
    vertices = vertices.map(unit);

    for (let i = 0; i < level; i++) {
        const middles = new Map<number, number>();
        const middle = (a: number, b: number): number => {
            const key = a < b ? a * 65536 + b : b * 65536 + a;
            let index = middles.get(key);
            if (index === undefined) {
                const p = vertices[a], q = vertices[b];
                index = vertices.length;
                vertices.push(unit([p[0] + q[0], p[1] + q[1], p[2] + q[2]]));
                middles.set(key, index);
            }
            return index;
        };
        const next: Vec3[] = [];
        for (const [a, b, c] of faces) {
            const ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
            next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        }
        faces = next;
    }
    return { vertices, faces };
}

/* 10 numbers per vertex: the corner, the next one, the one before, and which corner it is */
function coreVertices(mesh: Mesh): Float32Array {
    const out = new Float32Array(mesh.faces.length * 30);
    let o = 0;
    for (const face of mesh.faces) {
        for (let k = 0; k < 3; k++) {
            for (let j = 0; j < 3; j++) {
                const v = mesh.vertices[face[(k + j) % 3]];
                out[o++] = v[0];
                out[o++] = v[1];
                out[o++] = v[2];
            }
            out[o++] = k;
        }
    }
    return out;
}

/* The edges of a mesh, each once, as pairs of points */
function edgeVertices(mesh: Mesh): number[] {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const face of mesh.faces) {
        for (let k = 0; k < 3; k++) {
            const a = face[k], b = face[(k + 1) % 3];
            const key = a < b ? a * 65536 + b : b * 65536 + a;
            if (!seen.has(key)) {
                seen.add(key);
                out.push(...mesh.vertices[a], ...mesh.vertices[b]);
            }
        }
    }
    return out;
}

/* Always the same field: a small generator instead of Math.random() */
function particleSeeds(count: number): Float32Array {
    let state = 0x2545f491;
    const random = (): number => {
        state = (Math.imul(state, 1664525) + 1013904223) | 0;
        return (state >>> 8) / 16777216;
    };
    const out = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
        /* Four out of five are in a disc, the others anywhere around */
        const disc = i % 5 != 0;
        out[i * 4] = disc ? 1.75 + 1.55 * Math.pow(random(), 0.8) : 1.55 + 1.6 * random();
        out[i * 4 + 1] = random() * Math.PI * 2;
        out[i * 4 + 2] = disc ? (random() + random() + random() - 1.5) * 0.09 : (random() - 0.5) * Math.PI;
        out[i * 4 + 3] = random();
    }
    return out;
}

/* }}} */

const RING_SEGMENTS = 96;

export class Scene {
    static readonly MAX_PARTICLES = 3000;

    readonly info: SceneInfo;
    /* What the last frame cost */
    drawCalls = 0;
    vertices = 0;

    private readonly gl: WebGLRenderingContext;
    private width = 1;
    private height = 1;

    private readonly backdrop: WebGLProgram;
    private readonly core: WebGLProgram;
    private readonly line: WebGLProgram;
    private readonly particle: WebGLProgram;
    private readonly uniforms: Record<string, WebGLUniformLocation | null> = {};

    private readonly quadBuffer: WebGLBuffer;
    private readonly coreBuffer: WebGLBuffer;
    private readonly lineBuffer: WebGLBuffer;
    private readonly particleBuffer: WebGLBuffer;
    private readonly coreCount: number;
    private readonly cageCount: number;

    private readonly view = new Float32Array(16);
    private readonly projection = new Float32Array(16);
    private readonly viewProj = new Float32Array(16);

    constructor(gl: WebGLRenderingContext) {
        this.gl = gl;

        const extensions = gl.getSupportedExtensions();
        this.info = {
            version: String(gl.getParameter(gl.VERSION) || ""),
            shadingLanguage: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) || ""),
            vendor: String(gl.getParameter(gl.VENDOR) || ""),
            renderer: String(gl.getParameter(gl.RENDERER) || ""),
            maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0,
            samples: Number(gl.getParameter(gl.SAMPLES)) || 0,
            extensions: extensions ? extensions.length : 0
        };

        this.backdrop = this.program("backdrop", BACKDROP_VS, BACKDROP_FS, ["aPos"],
            ["uAccent", "uAspect", "uGlow"]);
        this.core = this.program("core", CORE_VS, CORE_FS, ["aPos", "aNext", "aPrev", "aCorner"],
            ["uViewProj", "uSpin", "uTime", "uTurbulence", "uAccent", "uEye", "uLight", "uFill", "uEdge",
             "uEdgeWidth", "uGlow"]);
        this.line = this.program("line", LINE_VS, LINE_FS, ["aPos"],
            ["uViewProj", "uAngles", "uScale", "uDistance", "uColor"]);
        this.particle = this.program("particle", PARTICLE_VS, PARTICLE_FS, ["aSeed"],
            ["uViewProj", "uTime", "uPointScale", "uTurbulence", "uAccent", "uGlow"]);

        this.quadBuffer = this.buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

        const core = coreVertices(icosphere(2));
        this.coreBuffer = this.buffer(core);
        this.coreCount = core.length / 10;

        /* The cage, then one circle that the three rings share */
        const lines = edgeVertices(icosphere(1));
        this.cageCount = lines.length / 3;
        for (let i = 0; i < RING_SEGMENTS; i++) {
            const a = i / RING_SEGMENTS * Math.PI * 2;
            lines.push(Math.cos(a), 0, Math.sin(a));
        }
        this.lineBuffer = this.buffer(new Float32Array(lines));

        this.particleBuffer = this.buffer(particleSeeds(Scene.MAX_PARTICLES));
    }

    /* The size of the canvas, in its own units (points for a canvas of nidium) */
    resize(width: number, height: number): void {
        this.width = Math.max(1, width);
        this.height = Math.max(1, height);
    }

    render(p: SceneParams): void {
        const gl = this.gl;
        const w = this.width, h = this.height;
        const aspect = w / h;
        const accent = p.accent;

        /* A narrow view keeps the whole system in sight */
        const distance = CAMERA_DISTANCE / p.zoom * (aspect < 1 ? 1 / Math.max(aspect, 0.45) * 0.92 : 1);
        const cp = Math.cos(p.pitch);
        const ex = Math.sin(p.yaw) * cp * distance;
        const ey = Math.sin(p.pitch) * distance;
        const ez = Math.cos(p.yaw) * cp * distance;
        this.camera(ex, ey, ez, aspect, distance);

        this.drawCalls = 0;
        this.vertices = 0;

        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.colorMask(true, true, true, true);

        /* The backdrop covers everything, alpha included: nothing is cleared but the depth */
        gl.useProgram(this.backdrop);
        gl.uniform3f(this.uniforms["backdrop.uAccent"], accent[0], accent[1], accent[2]);
        gl.uniform1f(this.uniforms["backdrop.uAspect"], aspect);
        gl.uniform1f(this.uniforms["backdrop.uGlow"], p.glow);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
        this.arrays(1);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        this.draw(gl.TRIANGLE_STRIP, 0, 4);

        /* What follows leaves the alpha of the canvas at one */
        gl.colorMask(true, true, true, false);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.clearDepth(1);
        gl.clear(gl.DEPTH_BUFFER_BIT);

        /* The core */
        const spinY = p.time * 0.22, spinX = 0.35 + Math.sin(p.time * 0.13) * 0.2;
        gl.useProgram(this.core);
        gl.uniformMatrix4fv(this.uniforms["core.uViewProj"], false, this.viewProj);
        gl.uniform4f(this.uniforms["core.uSpin"], Math.cos(spinY), Math.sin(spinY), Math.cos(spinX), Math.sin(spinX));
        gl.uniform1f(this.uniforms["core.uTime"], p.time);
        gl.uniform1f(this.uniforms["core.uTurbulence"], p.turbulence);
        gl.uniform3f(this.uniforms["core.uAccent"], accent[0], accent[1], accent[2]);
        gl.uniform3f(this.uniforms["core.uEye"], ex, ey, ez);
        gl.uniform3f(this.uniforms["core.uLight"], 0.485, 0.728, 0.485);
        gl.uniform1f(this.uniforms["core.uFill"], p.shading == 2 ? 0 : 1);
        gl.uniform1f(this.uniforms["core.uEdge"], p.shading == 0 ? 0 : 1);
        gl.uniform1f(this.uniforms["core.uEdgeWidth"], Math.min(0.12, 0.05 * distance / CAMERA_DISTANCE * (700 / Math.max(h, 200))));
        gl.uniform1f(this.uniforms["core.uGlow"], p.glow);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.coreBuffer);
        this.arrays(4);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 40, 24);
        gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 40, 36);
        this.draw(gl.TRIANGLES, 0, this.coreCount);

        /* Light is added from here on: nothing writes the depth anymore */
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);

        if (p.rings) {
            const strength = 0.35 + 0.65 * p.glow;
            gl.useProgram(this.line);
            gl.uniformMatrix4fv(this.uniforms["line.uViewProj"], false, this.viewProj);
            gl.uniform1f(this.uniforms["line.uDistance"], distance);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
            this.arrays(1);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

            this.lines(gl.LINES, 0, this.cageCount, 1.42, -p.time * 0.05, -p.time * 0.08, 0, accent, 0.28 * strength);
            const t = p.time;
            this.lines(gl.LINE_LOOP, this.cageCount, RING_SEGMENTS, 1.62, t * 0.41, 0, t * 0.17, accent, 0.9 * strength);
            this.lines(gl.LINE_LOOP, this.cageCount, RING_SEGMENTS, 1.74, 1.2 + t * 0.23, t * 0.31, 0.5, accent, 0.7 * strength);
            this.lines(gl.LINE_LOOP, this.cageCount, RING_SEGMENTS, 1.86, 0.4, t * 0.19, 1.1 + t * 0.29, accent, 0.5 * strength);
        }

        const particles = Math.max(0, Math.min(Scene.MAX_PARTICLES, Math.round(p.particles)));
        if (particles > 0) {
            gl.useProgram(this.particle);
            gl.uniformMatrix4fv(this.uniforms["particle.uViewProj"], false, this.viewProj);
            gl.uniform1f(this.uniforms["particle.uTime"], p.time);
            /* Sizes are in pixels of the drawing buffer */
            gl.uniform1f(this.uniforms["particle.uPointScale"], (gl.drawingBufferHeight || h) / (2 * Math.tan(FOV / 2)));
            gl.uniform1f(this.uniforms["particle.uTurbulence"], p.turbulence);
            gl.uniform3f(this.uniforms["particle.uAccent"], accent[0], accent[1], accent[2]);
            gl.uniform1f(this.uniforms["particle.uGlow"], p.glow);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
            this.arrays(1);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
            this.draw(gl.POINTS, 0, particles);
        }

        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.colorMask(true, true, true, true);
    }

    /* {{{ Internals */

    private lines(mode: number, first: number, count: number, scale: number, rx: number, ry: number, rz: number,
                  color: Vec3, alpha: number): void {
        const gl = this.gl;
        gl.uniform3f(this.uniforms["line.uAngles"], rx, ry, rz);
        gl.uniform1f(this.uniforms["line.uScale"], scale);
        gl.uniform4f(this.uniforms["line.uColor"], color[0], color[1], color[2], alpha);
        this.draw(mode, first, count);
    }

    private draw(mode: number, first: number, count: number): void {
        this.gl.drawArrays(mode, first, count);
        this.drawCalls++;
        this.vertices += count;
    }

    /* The first |count| attributes read a buffer, the others don't */
    private arrays(count: number): void {
        const gl = this.gl;
        for (let i = 0; i < 4; i++) {
            if (i < count) {
                gl.enableVertexAttribArray(i);
            } else {
                gl.disableVertexAttribArray(i);
            }
        }
    }

    /* The view and the projection of a camera at (ex, ey, ez) that looks at the origin */
    private camera(ex: number, ey: number, ez: number, aspect: number, distance: number): void {
        const v = this.view, p = this.projection, o = this.viewProj;

        let zx = ex, zy = ey, zz = ez;
        let l = Math.hypot(zx, zy, zz) || 1;
        zx /= l; zy /= l; zz /= l;
        /* x = up ^ z, with up = (0, 1, 0) */
        let xx = zz, xz = -zx;
        l = Math.hypot(xx, xz) || 1;
        xx /= l; xz /= l;
        const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;

        v[0] = xx; v[1] = yx; v[2] = zx; v[3] = 0;
        v[4] = 0; v[5] = yy; v[6] = zy; v[7] = 0;
        v[8] = xz; v[9] = yz; v[10] = zz; v[11] = 0;
        v[12] = -(xx * ex + xz * ez);
        v[13] = -(yx * ex + yy * ey + yz * ez);
        v[14] = -(zx * ex + zy * ey + zz * ez);
        v[15] = 1;

        const near = Math.max(0.1, distance - 4), far = distance + 5;
        const f = 1 / Math.tan(FOV / 2);
        p.fill(0);
        p[0] = f / aspect;
        p[5] = f;
        p[10] = (far + near) / (near - far);
        p[11] = -1;
        p[14] = 2 * far * near / (near - far);

        for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 4; r++) {
                o[c * 4 + r] = p[r] * v[c * 4] + p[4 + r] * v[c * 4 + 1] + p[8 + r] * v[c * 4 + 2] + p[12 + r] * v[c * 4 + 3];
            }
        }
    }

    private buffer(data: Float32Array): WebGLBuffer {
        const gl = this.gl;
        const buffer = gl.createBuffer() as WebGLBuffer;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        return buffer;
    }

    private program(name: string, vs: string, fs: string, attributes: string[], uniforms: string[]): WebGLProgram {
        const gl = this.gl;
        const program = gl.createProgram() as WebGLProgram;
        for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as Array<[number, string]>) {
            const shader = gl.createShader(type) as WebGLShader;
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error(`Scene: the ${name} shader does not compile: ${gl.getShaderInfoLog(shader)}`);
            }
            gl.attachShader(program, shader);
        }
        /* Attributes have the place they are listed at, whatever the compiler keeps of them */
        attributes.forEach((attribute, index) => gl.bindAttribLocation(program, index, attribute));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(`Scene: the ${name} program does not link: ${gl.getProgramInfoLog(program)}`);
        }
        for (const uniform of uniforms) {
            this.uniforms[`${name}.${uniform}`] = gl.getUniformLocation(program, uniform);
        }
        return program;
    }

    /* }}} */
}
