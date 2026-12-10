/*
 * Orbital Foundry: the drones, 2000 of them, and the sparks of their welds.
 *
 * A drone is one instance of a small mesh, and 12 numbers: where it leaves from and when, where it goes and how
 * long it takes, how far its path leaves the straight line, what it is. The vertex shader flies it (the same
 * curve as the plate it carries, so they stay together), turns it along its path, and makes it hover once it is
 * there. The CPU only gives jobs, when the plan of the yard says something happens:
 *   - a plate leaves a port: a carrier of the site takes it to its place, then goes back to its rack on the hub;
 *   - a plate is in place: a welder comes, and follows the head of the weld around the plate until it is done;
 *   - the others (310 per site) survey the truss ahead of the front, in circles around the tube.
 * So what is sent to the GPU is a dozen numbers per job, a few hundred times per second in all.
 *
 * The sparks: 60 000 streaks in a ring buffer, each one a place, a velocity, a birth and a life. The shader moves
 * them (they slow down, nothing falls here) and cools them from white to red. The welds near the camera throw
 * most of them: one that is 200 units away is a point of light either way.
 */
"use strict";

const DRONE_VS = `
attribute vec3 a_pos, a_nrm;
attribute float a_part;
attribute vec4 a_from, a_to, a_misc;
uniform mat4 u_viewProj;
uniform float u_time, u_pix;
uniform vec3 u_eye;
varying vec3 v_pos, v_nrm, v_local;
flat varying vec4 v_info;
flat varying float v_fade;
void main() {
    float u = clamp((u_time - a_from.w) / max(a_to.w, 0.01), 0.0, 1.0), seed = a_misc.y, kind = a_misc.z;
    vec3 at, fwd;
    if (kind > 2.5) {
        // Survey: a circle around the tube, each one its own radius, speed and way
        vec3 c = a_to.xyz, o = normalize(vec3(c.x, 0.0, c.z));
        float way = fract(seed * 7.0) > 0.5 ? 1.0 : -1.0, a = seed * 6.2831853 + u_time * (0.12 + fract(seed * 13.0) * 0.2) * way;
        at = c + (o * cos(a) + vec3(0.0, 1.0, 0.0) * sin(a)) * a_misc.x;
        fwd = (vec3(0.0, 1.0, 0.0) * cos(a) - o * sin(a)) * way;
    } else {
        float e = u * u * (3.0 - 2.0 * u);
        vec3 mid = (a_from.xyz + a_to.xyz) * 0.5;
        mid.y += a_misc.x;
        at = mix(mix(a_from.xyz, mid, e), mix(mid, a_to.xyz, e), e);
        fwd = normalize(mix(mid - a_from.xyz, a_to.xyz - mid, e) + vec3(1e-4, 0.0, 2e-4));
        at += 0.04 * vec3(sin(u_time * 1.3 + seed * 40.0), sin(u_time * 1.7 + seed * 17.0), sin(u_time * 1.1 + seed * 29.0)) * step(1.0, u);
    }
    vec3 up = abs(fwd.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 right = normalize(cross(up, fwd));
    up = cross(fwd, right);
    // Far away a drone is smaller than a pixel, and would twinkle: it stays 1.6 pixel, that much less opaque
    float grow = max(1.0, 1.6 * u_pix * distance(at, u_eye) / 0.3);
    v_fade = 1.0 / (grow * grow);
    vec3 lp = a_pos * grow;
    v_pos = at + fwd * lp.x + up * lp.y + right * lp.z;
    v_nrm = fwd * a_nrm.x + up * a_nrm.y + right * a_nrm.z;
    v_local = a_pos;
    // part, seed, flying (0 once arrived), the arc (1 while it welds)
    v_info = vec4(a_part, seed, kind > 2.5 ? 0.6 : 1.0 - step(1.0, u), a_misc.w * step(1.0, u));
    gl_Position = u_viewProj * vec4(v_pos, 1.0);
}
`;

const DRONE_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform float u_time;
varying vec3 v_pos, v_nrm, v_local;
flat varying vec4 v_info;
flat varying float v_fade;
` + NOISE_GLSL + PBR_GLSL + `
void main() {
    float part = v_info.x, seed = v_info.y;
    vec3 base = vec3(0.50, 0.36, 0.05), glow = vec3(0.0);
    float metal = 0.2, rough = 0.5;
    if (part > 0.5 && part < 1.5) { base = vec3(0.07, 0.075, 0.08); rough = 0.5; metal = 0.8; }
    if (part > 1.5 && part < 2.5) {
        // The thrusters: blue while it flies
        base = vec3(0.05);
        glow = vec3(0.25, 0.65, 1.0) * 3.0 * v_info.z * step(v_local.x, -0.09);
    }
    if (part > 2.5) {
        // Its lamp, and the arc of a welder (it flickers)
        base = vec3(0.02);
        float blink = step(0.5, fract(u_time * 0.8 + seed * 9.0));
        glow = mix(vec3(1.0, 0.15, 0.08), vec3(0.1, 1.0, 0.3), step(0.5, seed)) * 2.5 * blink;
        glow += vec3(0.6, 0.75, 1.0) * 30.0 * v_info.w * (0.6 + 0.4 * hash11(floor(u_time * 40.0) + seed * 50.0));
    }
    // (its lights keep what they send: they are what is seen of it from far)
    gl_FragColor = vec4(lit(v_pos, normalize(v_nrm), base, metal, rough, 1.0) + glow / max(v_fade, 0.25), v_fade);
}
`;

const SPARK_VS = `
attribute vec2 a_corner;
attribute vec4 a_org, a_vel;
uniform mat4 u_viewProj;
uniform float u_time;
uniform vec2 u_res;
varying vec2 v_uv;
varying float v_heat;
void main() {
    float age = u_time - a_org.w, life = a_vel.w;
    // They slow down: where it is, how fast it still goes, and a tail behind it
    vec3 p = a_org.xyz + a_vel.xyz * (1.0 - exp(-1.8 * age)) / 1.8, v = a_vel.xyz * exp(-1.8 * age);
    vec4 c0 = u_viewProj * vec4(p, 1.0), c1 = u_viewProj * vec4(p - v * 0.04, 1.0);
    if (age < 0.0 || age > life || c0.w < 0.2 || c1.w < 0.2) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 d = (c0.xy / c0.w - c1.xy / c1.w) * u_res;
    float len = length(d);
    vec2 dir = len > 1e-3 ? d / len : vec2(1.0, 0.0), side = vec2(-dir.y, dir.x);
    vec4 c = mix(c1, c0, a_corner.x);
    c.xy += ((a_corner.x * 2.0 - 1.0) * dir + side * a_corner.y) * 1.5 / u_res * 2.0 * c.w;
    gl_Position = c;
    v_uv = vec2(a_corner.x * 2.0 - 1.0, a_corner.y);
    v_heat = 1.0 - age / life;
}
`;

const SPARK_FS = `
precision highp float;
varying vec2 v_uv;
varying float v_heat;
void main() {
    float a = (1.0 - v_uv.y * v_uv.y) * (1.0 - v_uv.x * v_uv.x * v_uv.x * v_uv.x);
    vec3 col = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.80, 0.55), v_heat * v_heat);
    gl_FragColor = vec4(col * a * v_heat * 7.0, 1.0);
}
`;

// The mesh of a drone, forward along x: 7 floats per vertex (position, normal, part: 0 body, 1 frame, 2 thruster, 3 lamp)
function droneMesh() {
    const out = [], unit = boxMesh();
    const box = (cx, cy, cz, sx, sy, sz, part) => {
        for (let i = 0; i < unit.length; i += 6) {
            // 0.55: a drone is a quarter of a plate
            out.push((cx + unit[i] * sx) * 0.55, (cy + unit[i + 1] * sy) * 0.55, (cz + unit[i + 2] * sz) * 0.55, unit[i + 3], unit[i + 4], unit[i + 5], part);
        }
    };
    box(0, 0, 0, 0.56, 0.20, 0.30, 0);
    box(0.05, 0.02, 0, 0.10, 0.07, 1.00, 1);
    for (const z of [-0.5, 0.5]) box(-0.02, 0.02, z, 0.34, 0.16, 0.16, 2);
    box(0.30, -0.04, 0, 0.06, 0.08, 0.14, 3);
    box(0.02, -0.16, 0, 0.10, 0.14, 0.10, 1);
    return new Float32Array(out);
}

const DRONE_MESH = [["a_pos", 3], ["a_nrm", 3], ["a_part", 1]];
const DRONE_JOB = [["a_from", 4], ["a_to", 4], ["a_misc", 4]];
const SPARKS = 60000;

class Drones {
    constructor(gl, yard, seed) {
        this.gl = gl;
        this.yard = yard;
        this.rand = rng(seed || 5);
        this.prog = GX.program(gl, DRONE_VS, DRONE_FS, "drones");
        this.sparkProg = GX.program(gl, SPARK_VS, SPARK_FS, "sparks");
        const mesh = droneMesh();
        this.mesh = { buf: GX.buffer(gl, mesh), count: mesh.length / 7 };
        this.N = 2000;
        this.jobs = new Float32Array(this.N * 12);
        this.where = new Float32Array(this.N * 3);
        this.dirty = [this.N, 0];
        this.free = [];
        this.timers = [];
        this.following = new Map();
        this.staff();
        this.buf = GX.buffer(gl, this.jobs, true);
        this.dirty = [this.N, 0];
        // The sparks
        this.sparks = new Float32Array(SPARKS * 8);
        this.sparkBuf = GX.buffer(gl, this.sparks, true);
        this.corners = GX.buffer(gl, new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]));
        this.head = 0;
        this.fresh = 0;
        this.owed = 0;
        this.lights = [];
        this.followAt = 0;
        yard.on((type, e) => this.onYard(type, e));
    }

    // A job for a drone: from where it is to a place, in a time, its path that far off the line
    send(d, to, t0, dur, lift, arc) {
        const o = d * 12, J = this.jobs, W = this.where;
        J[o] = W[d * 3]; J[o + 1] = W[d * 3 + 1]; J[o + 2] = W[d * 3 + 2]; J[o + 3] = t0;
        J[o + 4] = to[0]; J[o + 5] = to[1]; J[o + 6] = to[2]; J[o + 7] = dur;
        J[o + 8] = lift; J[o + 11] = arc || 0;
        W.set(to, d * 3);
        this.dirty[0] = Math.min(this.dirty[0], d);
        this.dirty[1] = Math.max(this.dirty[1], d + 1);
    }
    // Who does what: per site 110 carriers on their racks, 80 welders on the truss near the front, 310 that survey
    staff() {
        const Y = this.yard, R = this.rand, J = this.jobs, TAU = Math.PI * 2;
        let d = 0;
        for (let site = 0; site < RING.SITES; site++) {
            const carriers = [], welders = [];
            const a0 = (site + 0.5) / 4 * TAU;
            for (let k = 0; k < 500; k++, d++) {
                const o = d * 12, kind = k < 110 ? 0 : k < 190 ? 1 : 3;
                let p, lift = 0;
                if (kind == 0) {
                    // The rack: rows on the drum of the hub, on both sides of the port
                    const col = k % 11, row = Math.floor(k / 11), a = a0 + (col < 5.5 ? col - 7.5 : col + 2.5 - 5.5) * 0.085;
                    p = [Math.cos(a) * 7.55, -5.4 + row * 1.2, Math.sin(a) * 7.55];
                    carriers.push(d);
                } else if (kind == 1) {
                    const f = Y.frame(Y.theta(site * RING.PER + RING.READY + 1 + R() * 10), R() * TAU, RING.r + 0.5);
                    p = f.pos;
                    welders.push(d);
                } else {
                    p = Y.spine(Y.theta(site * RING.PER + RING.READY + R() * (RING.PER - RING.READY)));
                    lift = RING.r + 1.6 + R() * R() * 9;
                }
                this.where.set(p, d * 3);
                J[o] = p[0]; J[o + 1] = p[1]; J[o + 2] = p[2]; J[o + 3] = -100;
                J[o + 4] = p[0]; J[o + 5] = p[1]; J[o + 6] = p[2]; J[o + 7] = 1;
                J[o + 8] = lift; J[o + 9] = R(); J[o + 10] = kind; J[o + 11] = 0;
            }
            this.free.push({ carriers, welders, racks: carriers.map((c) => Array.from(this.where.subarray(c * 3, c * 3 + 3))), rackOf: new Map(carriers.map((c, i) => [c, i])) });
        }
    }
    later(t, fn) {
        this.timers.push([t, fn]);
        this.timers.sort((a, b) => a[0] - b[0]);
    }
    onYard(type, e) {
        const Y = this.yard, T = Y.times, t = Y.now;
        if (type == "launch") {
            const o = e.plate * 8, site = T[o + 5], pool = this.free[site], d = pool.carriers.pop();
            if (d === undefined) return;
            const f = Y.place(e.plate), t0 = T[o + 4], arrive = T[o], lift = (T[o + 6] - 0.5) * 34;
            // With the plate, a little above it (its rack is next to the port: the two curves join); back to its
            // rack when the plate is tacked
            this.send(d, V3.add(f.pos, V3.scale(f.n, 0.5)), t0, arrive - t0, lift);
            this.later(arrive + 1.5, () => {
                this.send(d, pool.racks[pool.rackOf.get(d)], arrive + 1.5, 13, -lift * 0.5);
                this.later(arrive + 15, () => pool.carriers.unshift(d));
            });
        } else if (type == "place") {
            const o = e.plate * 8, site = T[o + 5], pool = this.free[site], d = pool.welders.pop();
            if (d === undefined) return;
            const w = { plate: e.plate, start: T[o + 1], dur: T[o + 2] }, f = Y.place(e.plate);
            this.send(d, V3.add(Y.weldHead(w, w.start), V3.scale(f.n, 0.3)), T[o], Math.max(0.8, w.start - T[o] - 0.3), 1.2);
            this.following.set(e.plate, { drone: d, weld: w, n: f.n, site });
        } else if (type == "welded") {
            const f = this.following.get(e.plate);
            if (!f) return;
            this.following.delete(e.plate);
            this.send(f.drone, V3.add(Array.from(this.where.subarray(f.drone * 3, f.drone * 3 + 3)), V3.scale(f.n, 0.8)), t, 1.5, 0);
            this.later(t + 1.5, () => this.free[f.site].welders.unshift(f.drone));
        }
    }

    // f: { cam, time, dt }
    update(f) {
        const Y = this.yard, t = f.time, R = this.rand;
        this.time = t;
        while (this.timers.length && this.timers[0][0] <= t) this.timers.shift()[1]();
        // The welders follow the head of their weld, by steps of 0.4 s
        if (t >= this.followAt) {
            this.followAt = t + 0.4;
            for (const w of this.following.values()) {
                if (t < w.weld.start - 0.2 || t > w.weld.start + w.weld.dur) continue;
                this.send(w.drone, V3.add(Y.weldHead(w.weld, t + 0.4), V3.scale(w.n, 0.3)), t, 0.4, 0, 1);
            }
        }
        // The sparks of the welds, and the light of the nearest ones
        this.lights.length = 0;
        const S = this.sparks, first = this.head;
        let made = 0;
        for (const w of Y.welds.values()) {
            const p = Y.weldHead(w, t), fr = Y.place(w.plate), dist = V3.dist(p, f.cam.eye);
            const flick = 0.6 + 0.4 * R();
            this.lights.push({ pos: V3.add(p, V3.scale(fr.n, 0.35)), range: 9, col: [26 * flick, 32 * flick, 44 * flick], d: dist });
            // 600 sparks per second up close, a tenth of that from far
            this.owed += f.dt * 600 * clamp(900 / (dist * dist), 0.1, 1);
            while (this.owed >= 1 && made < 1500) {
                this.owed--;
                const o = this.head * 8, a = R() * Math.PI * 2, z = R() * 0.9 + 0.1, s = Math.sqrt(1 - z * z), sp = 1.2 + R() * R() * 9;
                const dx = Math.cos(a) * s, dy = Math.sin(a) * s;
                S[o] = p[0]; S[o + 1] = p[1]; S[o + 2] = p[2]; S[o + 3] = t - R() * f.dt;
                S[o + 4] = (fr.x[0] * dx + fr.y[0] * dy + fr.n[0] * z) * sp;
                S[o + 5] = (fr.x[1] * dx + fr.y[1] * dy + fr.n[1] * z) * sp;
                S[o + 6] = (fr.x[2] * dx + fr.y[2] * dy + fr.n[2] * z) * sp;
                S[o + 7] = 0.25 + R() * R() * 1.3;
                this.head = (this.head + 1) % SPARKS;
                made++;
            }
        }
        this.made = made;
        this.lights.sort((a, b) => a.d - b.d);
        this.lights.length = Math.min(this.lights.length, 8);
        // What changed goes to the GPU
        const gl = this.gl;
        if (made) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this.sparkBuf);
            if (this.head > first) gl.bufferSubData(gl.ARRAY_BUFFER, first * 32, S.subarray(first * 8, this.head * 8));
            else {
                gl.bufferSubData(gl.ARRAY_BUFFER, first * 32, S.subarray(first * 8));
                if (this.head) gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.subarray(0, this.head * 8));
            }
        }
        if (this.dirty[1] > this.dirty[0]) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
            gl.bufferSubData(gl.ARRAY_BUFFER, this.dirty[0] * 48, this.jobs.subarray(this.dirty[0] * 12, this.dirty[1] * 12));
            this.dirty = [this.N, 0];
        }
    }

    // The drones: lit like the hull (the uniforms of the light are the ones of parts.js)
    draw(f, sky, parts) {
        const gl = this.gl, p = this.prog;
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.useProgram(p.p);
        GX.tex(gl, p, "u_env", 0, sky.pano.tex);
        GX.tex(gl, p, "u_shadow", 1, parts.shadow.depth);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_time: f.time, u_eye: f.cam.eye, u_pix: 2 * Math.tan(f.cam.fov / 2) / f.res[1], u_light: parts.light, u_sun: sky.sun, u_sunCol: sky.light,
            "u_lpos:4": parts.lpos, "u_lcol:3": parts.lcol });
        GX.drawInstanced(gl, p, this.mesh.buf, DRONE_MESH, [[this.buf, DRONE_JOB]], gl.TRIANGLES, this.mesh.count, this.N);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    }
    // The sparks: added, behind what is in front of them
    drawSparks(f) {
        const gl = this.gl, p = this.sparkProg;
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_time: f.time, u_res: f.res });
        GX.drawInstanced(gl, p, this.corners, [["a_corner", 2]], [[this.sparkBuf, [["a_org", 4], ["a_vel", 4]]]], gl.TRIANGLE_STRIP, 4, SPARKS);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
    }
}
