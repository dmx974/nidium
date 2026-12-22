/*
 * The background: a WebGL canvas the size of the window.
 *   - a raymarched layer of volumetric clouds, flown over by the camera
 *   - an explosion at intervals: a fireball volume lighting the clouds, a shockwave ring on the cloud deck,
 *     a spherical shock halo, and thousands of GL points (embers and sparks) with additive blending
 * The camera is computed in JS (shake included), the same for the clouds and the particles, so the
 * points sit exactly in the volume. Sky.project() gives the screen position of a world point (the reticle).
 */
"use strict";

const SKY_VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const SKY_FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_ratio;      // pixels per point
uniform float u_time;
uniform vec3 u_ro, u_cu, u_cv, u_cw;
uniform float u_fl;
uniform vec3 u_boom;
uniform float u_boomT;   // seconds since the detonation, < 0 before the first one

const vec3 SUN = vec3(0.62, 0.16, 0.77);

float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i + vec3(0, 0, 0)), hash(i + vec3(1, 0, 0)), f.x),
                   mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                   mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float fbm(vec3 p) {
    float f = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) {
        f += a * noise(p);
        p = p * 2.03 + vec3(0.13, 0.71, 0.37);
        a *= 0.5;
    }
    return f;
}

float fbm3(vec3 p) {
    float f = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) {
        f += a * noise(p);
        p = p * 2.03 + vec3(0.13, 0.71, 0.37);
        a *= 0.5;
    }
    return f;
}

// Cloud deck between y = 0 and y = 2.6
float clouds(vec3 p, bool fine) {
    float h = p.y / 2.6;
    if (h < 0.0 || h > 1.0) return 0.0;
    float shape = smoothstep(0.0, 0.25, h) * smoothstep(1.0, 0.45, h);
    vec3 q = p * 0.28 + vec3(u_time * 0.018, 0.0, u_time * 0.01);
    float n = fine ? fbm(q) : fbm3(q);
    return clamp((n - mix(0.8, 0.46, shape)) * 3.2, 0.0, 1.0);
}

float fireRadius() { return 3.2 * (1.0 - exp(-u_boomT * 2.4)); }

vec3 skyColor(vec3 rd) {
    float y = rd.y;
    vec3 col = mix(vec3(0.07, 0.13, 0.17), vec3(0.004, 0.012, 0.03), smoothstep(-0.05, 0.45, y));
    float s = max(dot(rd, SUN), 0.0);
    col += vec3(1.0, 0.45, 0.15) * pow(s, 24.0) * 0.55;
    col += vec3(1.0, 0.6, 0.3) * pow(s, 400.0) * 2.0;
    col += vec3(0.22, 0.10, 0.05) * exp(-abs(y) * 14.0) * (0.4 + 0.6 * pow(s, 3.0));
    return col;
}

void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
    vec3 ro = u_ro;
    vec3 rd = normalize(uv.x * u_cu + uv.y * u_cv + u_fl * u_cw);

    bool boom = u_boomT >= 0.0 && u_boomT < 9.0;
    float R = fireRadius();
    float fireFade = exp(-u_boomT * 0.45);
    float flash = boom ? exp(-u_boomT * 1.6) * 3.0 + 0.6 * fireFade : 0.0;

    vec3 col = vec3(0.0);
    float T = 1.0;
    float jitter = hash(vec3(gl_FragCoord.xy, fract(u_time) * 7.0));
    float t = 0.4 + jitter * 0.25;

    for (int i = 0; i < 110; i++) {
        vec3 p = ro + rd * t;
        float dt = 0.10 + t * 0.045;
        if (boom && length(p - u_boom) < R * 1.4 + 0.2) dt = min(dt, 0.12);
        if (p.y < -0.5 && rd.y < 0.0) break;
        if (t > 48.0 || T < 0.02) break;

        float den = clouds(p, true);
        vec3 emit = vec3(0.0);
        float fire = 0.0;

        if (boom) {
            vec3 q = p - u_boom;
            float r = length(q);
            if (r < R * 1.35 + 0.1) {
                float n = fbm3(q * 1.3 + vec3(0.0, -u_boomT * 1.2, u_time * 0.3));
                fire = clamp((R - r) / max(R, 0.01) * 2.2 + (n - 0.5) * 2.4, 0.0, 1.0);
                fire *= smoothstep(9.0, 4.0, u_boomT);
                float heat = clamp((1.0 - r / max(R, 0.01)) * 1.4 + n * 0.5 - u_boomT * 0.25, 0.0, 1.0);
                vec3 hot = mix(vec3(1.0, 0.25, 0.03), vec3(1.0, 0.85, 0.5), heat * heat);
                emit = hot * (2.2 * heat + 0.3) * fireFade * 6.0;
                emit = mix(vec3(0.03, 0.025, 0.02), emit, smoothstep(0.0, 0.25, heat * fireFade * 3.0));
            }
        }

        if (den > 0.003 || fire > 0.003) {
            vec3 c = vec3(0.0);
            float a = 0.0;
            if (den > 0.003) {
                float lit = clamp((den - clouds(p + SUN * 0.45, false)) * 2.6, 0.0, 1.0);
                vec3 amb = mix(vec3(0.05, 0.08, 0.11), vec3(0.16, 0.22, 0.26), clamp(p.y / 2.6, 0.0, 1.0));
                c = amb + vec3(1.0, 0.55, 0.28) * lit * 0.9;
                if (boom) {
                    float d = length(p - u_boom);
                    c += vec3(1.0, 0.42, 0.12) * flash * 2.4 / (1.0 + d * d * 0.18);
                }
                a = den * 1.1;
            }
            if (fire > 0.003) {
                float fa = fire * 0.9;
                c = (c * a + emit * fa) / max(a + fa, 0.001);
                a = max(a, fa);
            }
            a = clamp(a * dt * 6.0, 0.0, 1.0);
            col += T * a * c;
            T *= 1.0 - a;
        }
        t += dt;
    }

    // What is behind: the sky, the horizon fog
    vec3 bg = skyColor(rd);
    col += T * bg;
    float fog = 1.0 - exp(-max(t - 18.0, 0.0) * 0.06);
    col = mix(col, vec3(0.05, 0.09, 0.12), fog * 0.6);

    if (boom) {
        // Shockwave ring on the top of the cloud deck
        float tp = (2.2 - ro.y) / rd.y;
        if (tp > 0.0) {
            vec3 hp = ro + rd * tp;
            float d = length(hp.xz - u_boom.xz);
            float rs = u_boomT * 11.0;
            float w = 0.35 + u_boomT * 0.25;
            float ring = exp(-pow((d - rs) / w, 2.0)) * exp(-u_boomT * 0.75);
            col += vec3(1.0, 0.6, 0.35) * ring * 1.6 + vec3(0.5, 0.8, 1.0) * ring * 0.4;
        }
        // Halo of the spherical shock front, where the ray grazes it
        vec3 bo = u_boom - ro;
        float along = dot(bo, rd);
        float dr = length(bo - rd * along);
        float rshock = u_boomT * 7.0;
        float halo = exp(-pow((dr - rshock) / (0.25 + u_boomT * 0.2), 2.0)) * exp(-u_boomT * 1.4);
        col += vec3(0.75, 0.9, 1.0) * halo * 0.5;
        // Screen flash
        col += vec3(1.0, 0.7, 0.45) * exp(-u_boomT * 7.0) * 0.6;
    }

    // Grade: teal shadows, amber highlights; filmic curve, vignette, grain
    col = col / (1.0 + col * 0.8);
    col = pow(col, vec3(0.92, 0.97, 1.0));
    vec2 q = gl_FragCoord.xy / u_res;
    col *= 0.35 + 0.65 * pow(16.0 * q.x * q.y * (1.0 - q.x) * (1.0 - q.y), 0.28);
    // (the grain and the lines of the screen have the size of a point, whatever the display has)
    col += (hash(vec3(floor(gl_FragCoord.xy / u_ratio) + 0.5, u_time * 60.0)) - 0.5) * 0.025;
    col *= 0.96 + 0.04 * sin(gl_FragCoord.y / u_ratio * 1.5708);
    gl_FragColor = vec4(col, 1.0);
}
`;

const PART_VERTEX = `
precision highp float;
attribute vec3 a_dir;
attribute vec4 a_rnd;   // speed, size, life, kind
uniform vec2 u_res;
uniform float u_ratio;      // pixels per point
uniform vec3 u_ro, u_cu, u_cv, u_cw;
uniform float u_fl;
uniform vec3 u_boom;
uniform float u_boomT;
varying float v_age;
varying float v_kind;
void main() {
    float spark = step(0.75, a_rnd.w);
    float t = u_boomT;
    float speed = mix(mix(2.0, 9.0, a_rnd.x), mix(10.0, 26.0, a_rnd.x), spark);
    float drag = mix(1.3, 2.2, spark);
    vec3 p = u_boom + a_dir * speed * (1.0 - exp(-drag * t)) / drag;
    p.y -= (0.35 + 0.9 * spark) * t * t * a_rnd.z;
    float life = mix(mix(2.0, 5.5, a_rnd.z), mix(0.8, 2.2, a_rnd.z), spark);
    float age = t / life;
    v_age = age;
    v_kind = spark;
    vec3 rel = p - u_ro;
    float z = dot(rel, u_cw);
    if (age > 1.0 || age < 0.0 || z < 0.2) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        return;
    }
    vec2 s = vec2(dot(rel, u_cu), dot(rel, u_cv)) / z * u_fl;
    gl_Position = vec4(s.x * 2.0 * u_res.y / u_res.x, s.y * 2.0, 0.0, 1.0);
    float size = mix(mix(0.10, 0.32, a_rnd.y), mix(0.03, 0.07, a_rnd.y), spark);
    gl_PointSize = clamp(size * u_res.y / z * (1.0 - 0.4 * age), u_ratio, 48.0 * u_ratio);
}
`;

const PART_FRAGMENT = `
precision highp float;
varying float v_age;
varying float v_kind;
void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.0, d);
    a *= a;
    vec3 hot = vec3(1.0, 0.95, 0.8);
    vec3 mid = vec3(1.0, 0.5, 0.12);
    vec3 cold = vec3(0.6, 0.08, 0.02);
    vec3 c = v_age < 0.3 ? mix(hot, mid, v_age / 0.3) : mix(mid, cold, (v_age - 0.3) / 0.7);
    c = mix(c, vec3(0.7, 0.9, 1.0), v_kind * 0.35);
    float fade = pow(1.0 - v_age, 1.6) * mix(0.55, 1.2, v_kind);
    gl_FragColor = vec4(c * a * fade, 0.0);
}
`;

const PARTICLES = 9000;

class Sky {
    constructor(parent, w, h) {
        this.canvas = new Canvas(w, h);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        parent.add(this.canvas);
        const gl = this.gl = this.canvas.getContext("webgl", { pixelRatio: window.devicePixelRatio || 1 });

        this.sky = this.program(SKY_VERTEX, SKY_FRAGMENT);
        this.parts = this.program(PART_VERTEX, PART_FRAGMENT);

        this.quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

        // Per particle: a random direction (biased upwards), and 4 random numbers
        const data = new Float32Array(PARTICLES * 7);
        for (let i = 0; i < PARTICLES; i++) {
            let x, y, z, l;
            do {
                x = Math.random() * 2 - 1; y = Math.random() * 2 - 1; z = Math.random() * 2 - 1;
                l = x * x + y * y + z * z;
            } while (l > 1 || l < 0.01);
            l = Math.sqrt(l);
            const o = i * 7;
            data[o] = x / l; data[o + 1] = Math.abs(y / l) * 0.9 + 0.1; data[o + 2] = z / l;
            const k = Math.pow(Math.random(), 0.6);
            data[o + 3] = k; data[o + 4] = Math.random(); data[o + 5] = Math.random(); data[o + 6] = Math.random();
        }
        this.points = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.points);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

        this.boom = [0, 1.6, 0];
        this.boomT = -1;
        this.cam = null;
        this.resize(w, h);
    }

    program(vs, fs) {
        const gl = this.gl, p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                console.log("[control-room] shader error: " + gl.getShaderInfoLog(s));
            }
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            console.log("[control-room] link error: " + gl.getProgramInfoLog(p));
        }
        const u = {};
        for (const name of ["u_res", "u_ratio", "u_time", "u_ro", "u_cu", "u_cv", "u_cw", "u_fl", "u_boom", "u_boomT"]) {
            u[name] = gl.getUniformLocation(p, name);
        }
        return { p, u, pos: gl.getAttribLocation(p, "a_pos"), dir: gl.getAttribLocation(p, "a_dir"),
            rnd: gl.getAttribLocation(p, "a_rnd") };
    }

    resize(w, h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.w = w;
        this.h = h;
        // The pixels of the drawing buffer; w and h are points
        this.res = [this.gl.drawingBufferWidth, this.gl.drawingBufferHeight];
        this.gl.viewport(0, 0, this.res[0], this.res[1]);
    }

    // The camera at time t, with a shake of the given amplitude
    camera(t, shake) {
        const n = (x) => noise1(x) * 2 - 1;
        const ro = [Math.sin(t * 0.045) * 6 + n(t * 9) * shake * 0.25,
            3.35 + Math.sin(t * 0.11) * 0.25 + n(t * 9 + 40) * shake * 0.25,
            t * 1.7];
        const yaw = Math.sin(t * 0.06) * 0.3 + n(t * 13 + 7) * shake * 0.03;
        const pitch = -0.2 + Math.sin(t * 0.09) * 0.04 + n(t * 13 + 70) * shake * 0.03;
        const roll = Math.sin(t * 0.05) * 0.05 + n(t * 11 + 3) * shake * 0.05;
        const cw = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
        let cu = norm(cross([0, 1, 0], cw));
        let cv = cross(cw, cu);
        const c = Math.cos(roll), s = Math.sin(roll);
        const cu2 = [cu[0] * c + cv[0] * s, cu[1] * c + cv[1] * s, cu[2] * c + cv[2] * s];
        const cv2 = [cv[0] * c - cu[0] * s, cv[1] * c - cu[1] * s, cv[2] * c - cu[2] * s];
        return { ro, cu: cu2, cv: cv2, cw, fl: 1.25 };
    }

    // A detonation ahead of the camera, at time t
    detonate(t) {
        if (this.nextBoom) {
            this.boom = this.nextBoom;
            this.nextBoom = null;
        } else {
            const cam = this.camera(t + 0.5, 0);
            const side = (Math.random() * 2 - 1) * 5;
            this.boom = [cam.ro[0] + cam.cw[0] * 20 + cam.cu[0] * side, 1.7, cam.ro[2] + cam.cw[2] * 20 + cam.cu[2] * side];
        }
        this.boomStart = t;
    }

    // Where a world point is in the window, in CSS pixels (null when behind the camera)
    project(p) {
        const cam = this.cam;
        if (!cam) return null;
        const rel = [p[0] - cam.ro[0], p[1] - cam.ro[1], p[2] - cam.ro[2]];
        const z = dot(rel, cam.cw);
        if (z < 0.5) return null;
        const sx = dot(rel, cam.cu) / z * cam.fl, sy = dot(rel, cam.cv) / z * cam.fl;
        return [this.w * 0.5 + sx * this.h, this.h * 0.5 - sy * this.h, z];
    }

    frame(t) {
        const gl = this.gl;
        this.boomT = this.boomStart === undefined ? -1 : t - this.boomStart;
        const shake = this.boomT >= 0 ? Math.exp(-this.boomT * 1.8) * (this.boomT < 0.06 ? 0 : 1) * 3.0 : 0;
        const cam = this.cam = this.camera(t, shake);

        // An uniform a program doesn't use has no location: skip it
        const set = (prog) => {
            const u = prog.u, f = (name, fn, ...v) => { if (u[name]) gl[fn](u[name], ...v); };
            f("u_res", "uniform2f", this.res[0], this.res[1]);
            f("u_ratio", "uniform1f", this.res[0] / this.w);
            f("u_time", "uniform1f", t);
            f("u_ro", "uniform3f", cam.ro[0], cam.ro[1], cam.ro[2]);
            f("u_cu", "uniform3f", cam.cu[0], cam.cu[1], cam.cu[2]);
            f("u_cv", "uniform3f", cam.cv[0], cam.cv[1], cam.cv[2]);
            f("u_cw", "uniform3f", cam.cw[0], cam.cw[1], cam.cw[2]);
            f("u_fl", "uniform1f", cam.fl);
            f("u_boom", "uniform3f", this.boom[0], this.boom[1], this.boom[2]);
            f("u_boomT", "uniform1f", this.boomT);
        };

        gl.disable(gl.BLEND);
        gl.useProgram(this.sky.p);
        set(this.sky);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(this.sky.pos);
        gl.vertexAttribPointer(this.sky.pos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(this.sky.pos);

        if (this.boomT >= 0 && this.boomT < 6) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.useProgram(this.parts.p);
            set(this.parts);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.points);
            gl.enableVertexAttribArray(this.parts.dir);
            gl.enableVertexAttribArray(this.parts.rnd);
            gl.vertexAttribPointer(this.parts.dir, 3, gl.FLOAT, false, 28, 0);
            gl.vertexAttribPointer(this.parts.rnd, 4, gl.FLOAT, false, 28, 12);
            gl.drawArrays(gl.POINTS, 0, PARTICLES);
            gl.disableVertexAttribArray(this.parts.dir);
            gl.disableVertexAttribArray(this.parts.rnd);
            gl.disable(gl.BLEND);
        }
    }
}

function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; }
