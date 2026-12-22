/*
 * Helios Command, station 3: the network. 4096 nodes and about 6000 links, laid out by forces computed on the GPU.
 * The state is in float textures of 64x64 (one texel per node): positions and velocities. A step is three passes:
 *   - springs: each link is drawn as two points, one on the texel of each of its ends, that add (blending) the
 *     pull of the link to an accumulation texture; the vertex shader reads the positions of the two ends
 *   - velocities: a fragment per node sums the repulsion of the 4095 others (a loop over the position texture),
 *     the springs, the pull of the home of its cluster, and the kick of a click
 *   - positions: p += v dt
 * Nodes are points and links are lines whose vertices only carry the coordinates of their texel: the vertex
 * shader reads where they are. A cluster that lights up (a click, or the cascades that run through the mesh)
 * sends pulses along its links.
 */
"use strict";

const SIM = 64;                 // SIM x SIM nodes
const CLUSTERS = 14;

const SIM_VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

// a_edge: the texel of the node that gets the force (xy), and the one of the other end (zw)
const SPRING_VS = `
attribute vec4 a_edge;
attribute float a_rest;
uniform sampler2D u_pos;
varying vec3 v_force;
void main() {
    vec3 a = texture2D(u_pos, a_edge.xy).xyz, b = texture2D(u_pos, a_edge.zw).xyz;
    vec3 d = b - a;
    float l = length(d) + 0.0001;
    v_force = d / l * (l - a_rest);
    gl_Position = vec4(a_edge.xy * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = 1.0;
}
`;
const SPRING_FS = `
precision highp float;
varying vec3 v_force;
void main() { gl_FragColor = vec4(v_force, 1.0); }
`;

const VELOCITY_FS = `
precision highp float;
uniform sampler2D u_pos, u_vel, u_acc, u_home;
uniform float u_dt, u_repel, u_spring, u_homeK, u_damp;
uniform vec4 u_kick;          // cluster, strength
varying vec2 v_uv;
void main() {
    vec3 p = texture2D(u_pos, v_uv).xyz;
    vec3 v = texture2D(u_vel, v_uv).xyz;
    vec4 home = texture2D(u_home, v_uv);
    vec3 f = texture2D(u_acc, v_uv).xyz * u_spring;
    for (int y = 0; y < ${SIM}; y++) {
        for (int x = 0; x < ${SIM}; x++) {
            vec3 d = p - texture2D(u_pos, (vec2(float(x), float(y)) + 0.5) / ${SIM}.0).xyz;
            float l2 = dot(d, d) + 0.04;
            f += d * (u_repel / (l2 * sqrt(l2)));
        }
    }
    f += (home.xyz - p) * u_homeK;
    if (abs(home.w - u_kick.x) < 0.5) {
        vec3 out_ = p - home.xyz;
        f += normalize(out_ + vec3(0.0001)) * u_kick.y;
    }
    v = (v + f * u_dt) * u_damp;
    float s = length(v);
    if (s > 30.0) v *= 30.0 / s;
    gl_FragColor = vec4(v, 1.0);
}
`;

const POSITION_FS = `
precision highp float;
uniform sampler2D u_pos, u_vel;
uniform float u_dt;
varying vec2 v_uv;
void main() {
    gl_FragColor = vec4(texture2D(u_pos, v_uv).xyz + texture2D(u_vel, v_uv).xyz * u_dt, 1.0);
}
`;

const GRAPH_PALETTE = `
vec3 clusterColor(float c) {
    // Mostly the cold side of the wheel, three clusters in amber
    float k = fract(c * 0.381966);
    vec3 cold = mix(vec3(0.05, 0.55, 1.0), vec3(0.1, 1.0, 0.85), k);
    return mod(c, 5.0) > 3.5 ? vec3(1.0, 0.62, 0.16) : cold;
}
`;

// a_node: texel (xy), cluster, degree
const NODE_VS = `
attribute vec4 a_node;
uniform sampler2D u_pos;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform float u_heat[16];
uniform float u_scale, u_time, u_ratio;
varying vec3 v_col;
varying float v_hub, v_heat;
` + GRAPH_PALETTE + `
void main() {
    vec3 p = texture2D(u_pos, a_node.xy).xyz + u_center;
    float heat = u_heat[int(a_node.z)];
    float hub = smoothstep(5.0, 16.0, a_node.w);
    v_hub = hub;
    v_heat = heat;
    v_col = mix(clusterColor(a_node.z), vec3(1.0, 0.85, 0.6), heat * 0.45);
    gl_Position = u_viewProj * vec4(p, 1.0);
    float tw = 0.85 + 0.3 * sin(u_time * 3.0 + a_node.x * 400.0 + a_node.y * 170.0);
    gl_PointSize = clamp(u_scale * (0.15 + 0.06 * sqrt(a_node.w) + hub * 0.28) * (1.0 + heat * 0.35) * tw / gl_Position.w, 1.5, 48.0) * u_ratio;
}
`;

const NODE_FS = `
precision highp float;
varying vec3 v_col;
varying float v_hub, v_heat;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float core = exp(-r * r * 9.0);
    float ring = (1.0 - smoothstep(0.0, 0.12, abs(r - 0.72))) * v_hub;
    gl_FragColor = vec4(v_col * (core * (0.7 + v_heat * 0.9 + v_hub) + ring * 0.9), 1.0);
}
`;

// a_link: texel of this end (xy), 0 or 1 along the link, seed. a_ends: the clusters of the two ends
const LINK_VS = `
attribute vec4 a_link;
attribute vec2 a_ends;
uniform sampler2D u_pos;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform float u_heat[16];
varying float v_t, v_seed, v_heat, v_cross;
varying vec3 v_col;
` + GRAPH_PALETTE + `
void main() {
    vec3 p = texture2D(u_pos, a_link.xy).xyz + u_center;
    v_t = a_link.z;
    v_seed = a_link.w;
    v_cross = abs(a_ends.x - a_ends.y) > 0.5 ? 1.0 : 0.0;
    v_heat = max(u_heat[int(a_ends.x)], u_heat[int(a_ends.y)]);
    v_col = v_cross > 0.5 ? vec3(1.0, 0.66, 0.22) : clusterColor(a_ends.x);
    gl_Position = u_viewProj * vec4(p, 1.0);
}
`;

// The same where a point has several pixels (see LINE.WIDE): an instance has the two ends
const LINK_WIDE_VS = `
attribute vec2 a_pos;
attribute vec4 a_link, b_link;
attribute vec2 a_ends, b_ends;
uniform sampler2D u_pos;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform vec2 u_res;
uniform float u_heat[16];
varying float v_t, v_seed, v_heat, v_cross;
varying vec3 v_col;
` + GRAPH_PALETTE + LINE.WIDE + `
void main() {
    float t;
    gl_Position = wideLine(u_viewProj * vec4(texture2D(u_pos, a_link.xy).xyz + u_center, 1.0),
        u_viewProj * vec4(texture2D(u_pos, b_link.xy).xyz + u_center, 1.0), a_pos, u_res, t);
    vec2 ends = a_pos.x < 0.0 ? a_ends : b_ends;
    v_t = mix(a_link.z, b_link.z, t);
    v_seed = a_link.w;
    v_cross = abs(ends.x - ends.y) > 0.5 ? 1.0 : 0.0;
    v_heat = max(u_heat[int(ends.x)], u_heat[int(ends.y)]);
    v_col = v_cross > 0.5 ? vec3(1.0, 0.66, 0.22) : clusterColor(ends.x);
}
`;

const LINK_FS = `
precision highp float;
uniform float u_time;
varying float v_t, v_seed, v_heat, v_cross;
varying vec3 v_col;
void main() {
    // A pulse runs along the link while its cluster is lit; the links between clusters always carry a slow one
    float pulse = pow(fract(v_t - u_time * (0.9 + v_seed) + v_seed * 7.0), 12.0);
    float slow = pow(fract(v_t - u_time * 0.25 + v_seed * 3.0), 20.0) * v_cross;
    float a = 0.075 + v_cross * 0.02 + v_heat * (0.12 + pulse * 1.6) + slow * 1.0;
    gl_FragColor = vec4(mix(v_col, vec3(1.0, 0.95, 0.85), v_heat * pulse) * a, 1.0);
}
`;

class Graph {
    constructor(gl, center) {
        this.gl = gl;
        this.center = center;
        this.sel = -1;
        this.heat = new Float32Array(16);
        this.kick = [-1, 0];
        this.frames = 0;
        this.waves = [];
        this.nextCascade = 4;

        this.progs = {
            spring: GX.program(gl, SPRING_VS, SPRING_FS, "spring"),
            velocity: GX.program(gl, SIM_VS, VELOCITY_FS, "velocity"),
            position: GX.program(gl, SIM_VS, POSITION_FS, "position"),
            node: GX.program(gl, NODE_VS, NODE_FS, "node"),
            link: GX.ratio > 1 && GX.instancing ? GX.program(gl, LINK_WIDE_VS, LINK_FS, "wide link") : GX.program(gl, LINK_VS, LINK_FS, "link")
        };
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        this.build();
    }

    build() {
        const gl = this.gl, N = SIM * SIM, rnd = rng(5);
        // The clusters: a core in the middle, the others around it on a sphere
        const NAMES = ["CORE", "ARC-NORTH", "VEGA", "HALCYON", "TESSERA", "MERIDIAN", "OBSIDIAN", "KEPLER", "LUMEN", "ANVIL", "SOLACE",
            "DELTA-9", "NIMBUS", "QUARTZ"];
        const weights = [], clusters = this.clusters = [];
        let total = 0;
        for (let c = 0; c < CLUSTERS; c++) {
            const w = c == 0 ? 2.6 : 0.6 + rnd() * 1.2;
            weights.push(w);
            total += w;
            let home = [0, 0, 0];
            if (c > 0) {
                const k = (c - 0.5) / (CLUSTERS - 1), y = 1 - 2 * k, r = Math.sqrt(1 - y * y), a = c * 2.39996;
                const R = 15 + rnd() * 3;
                home = [Math.cos(a) * r * R, y * R * 0.72, Math.sin(a) * r * R];
            }
            clusters.push({ id: c, name: NAMES[c], home, nodes: [], links: [], size: 0, load: rnd() });
        }
        // Each node: its cluster, its texel
        const cluster = new Uint8Array(N), degree = new Float32Array(N);
        let n0 = 0;
        for (let c = 0; c < CLUSTERS; c++) {
            const n1 = c == CLUSTERS - 1 ? N : Math.min(N, n0 + Math.round(N * weights[c] / total));
            for (let i = n0; i < n1; i++) { cluster[i] = c; clusters[c].nodes.push(i); }
            clusters[c].size = n1 - n0;
            n0 = n1;
        }
        const uv = (i) => [((i % SIM) + 0.5) / SIM, (Math.floor(i / SIM) + 0.5) / SIM];

        // The links. Inside a cluster: a tree where the old nodes get more children (hubs), and a few shortcuts
        const edges = [];
        const link = (a, b, rest) => { edges.push([a, b, rest]); degree[a]++; degree[b]++; };
        for (const cl of clusters) {
            const nodes = cl.nodes;
            for (let k = 1; k < nodes.length; k++) {
                const parent = nodes[Math.floor(Math.pow(rnd(), 2.2) * k)];
                link(nodes[k], parent, 0.6);
                if (rnd() < 0.12) link(nodes[k], nodes[Math.floor(rnd() * k)], 1.4);
            }
        }
        // Between clusters: each one to the core, and to two others
        const pair = (a, b, n) => {
            if (a == b || clusters[a].links.indexOf(b) >= 0) return;
            clusters[a].links.push(b);
            clusters[b].links.push(a);
            for (let i = 0; i < n; i++) {
                const na = clusters[a].nodes[Math.floor(Math.pow(rnd(), 3) * clusters[a].size)];
                const nb = clusters[b].nodes[Math.floor(Math.pow(rnd(), 3) * clusters[b].size)];
                link(na, nb, V3.dist(clusters[a].home, clusters[b].home) * 0.8);
            }
        };
        for (let c = 1; c < CLUSTERS; c++) {
            pair(c, 0, 5);
            // The two nearest
            const near = clusters.filter((o) => o.id > 0 && o.id != c).sort((p, q) => V3.dist(p.home, clusters[c].home) - V3.dist(q.home, clusters[c].home));
            pair(c, near[0].id, 4);
            pair(c, near[1].id, 3);
        }
        this.edgeCount = edges.length;

        // Textures of the simulation
        const pos = new Float32Array(N * 4), home = new Float32Array(N * 4);
        for (let i = 0; i < N; i++) {
            const h = clusters[cluster[i]].home;
            for (let k = 0; k < 3; k++) {
                home[i * 4 + k] = h[k];
                pos[i * 4 + k] = h[k] + (rnd() - 0.5) * 1.5;
            }
            home[i * 4 + 3] = cluster[i];
            pos[i * 4 + 3] = 1;
        }
        const f32 = { internal: GLX.RGBA32F, type: gl.FLOAT, filter: gl.NEAREST };
        this.homeTex = GX.texture(gl, SIM, SIM, home, f32);
        this.pos = [GX.target(gl, SIM, SIM, { float32: true, nearest: true }), GX.target(gl, SIM, SIM, { float32: true, nearest: true })];
        this.vel = [GX.target(gl, SIM, SIM, { float32: true, nearest: true }), GX.target(gl, SIM, SIM, { float32: true, nearest: true })];
        this.acc = GX.target(gl, SIM, SIM, { float32: true, nearest: true });
        for (const t of this.pos) {
            gl.bindTexture(gl.TEXTURE_2D, t.tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, GLX.RGBA32F, SIM, SIM, 0, gl.RGBA, gl.FLOAT, pos);
        }
        for (const t of this.vel) {
            GX.bind(gl, t);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        // Buffers: the springs (two points per link), the nodes, the links (two vertices each)
        const springs = [], lines = [], nodes = [];
        for (const e of edges) {
            const a = uv(e[0]), b = uv(e[1]), seed = rnd();
            springs.push(a[0], a[1], b[0], b[1], e[2], b[0], b[1], a[0], a[1], e[2]);
            lines.push(a[0], a[1], 0, seed, cluster[e[0]], cluster[e[1]], b[0], b[1], 1, seed, cluster[e[0]], cluster[e[1]]);
        }
        for (let i = 0; i < N; i++) {
            const p = uv(i);
            nodes.push(p[0], p[1], cluster[i], degree[i]);
        }
        this.springBuf = GX.buffer(gl, new Float32Array(springs));
        this.lineBuf = GX.buffer(gl, new Float32Array(lines));
        this.nodeBuf = GX.buffer(gl, new Float32Array(nodes));
        this.N = N;

        // The cage of the hologram around the mesh
        const b = this.cage = new LineBatch(gl), c = this.center, R = 25;
        b.circle(c, [R, 0, 0], [0, 0, R], [0.12, 0.7, 1.0, 0.16], 160);
        b.circle(c, [R * 1.04, 0, 0], [0, 0, R * 1.04], [0.12, 0.7, 1.0, -0.3], 160, 90);
        b.circle(c, [R, 0, 0], [0, R, 0], [0.12, 0.7, 1.0, 0.05], 160);
        b.circle(c, [0, 0, R], [0, R, 0], [0.12, 0.7, 1.0, 0.05], 160);
        b.circle([c[0], c[1] - 17, c[2]], [R * 0.6, 0, 0], [0, 0, R * 0.6], [1.0, 0.62, 0.15, -0.3], 128, 40);
        b.circle([c[0], c[1] + 17, c[2]], [R * 0.6, 0, 0], [0, 0, R * 0.6], [0.12, 0.7, 1.0, -0.2], 128, 40);
        b.build();
    }

    // Lights a cluster up; the light then runs to its neighbors
    ignite(id, strength, depth) {
        const cl = this.clusters[id];
        if (!cl) return;
        this.heat[id] = Math.max(this.heat[id], strength);
        if (depth > 0) this.waves.push({ at: this.time + 0.45, from: id, strength: strength * 0.62, depth: depth - 1 });
    }
    // A click on a cluster: it bursts, then the forces bring it back
    burst(id) {
        this.kick = [id, 260];
        this.kickFrames = 3;
        this.ignite(id, 1, 2);
        Helios.emit("cascade", { cluster: this.clusters[id].name, size: this.clusters[id].size, user: true });
    }

    update(t, dt) {
        this.time = t;
        for (let i = 0; i < 16; i++) this.heat[i] = Math.max(0, this.heat[i] - dt * 0.55);
        for (let i = this.waves.length - 1; i >= 0; i--) {
            const w = this.waves[i];
            if (t < w.at) continue;
            this.waves.splice(i, 1);
            for (const n of this.clusters[w.from].links) {
                if (this.heat[n] < 0.25) this.ignite(n, w.strength, w.depth);
            }
        }
        if (t > this.nextCascade) {
            this.nextCascade = t + 5 + Math.random() * 5;
            const cl = this.clusters[1 + Math.floor(Math.random() * (CLUSTERS - 1))];
            this.ignite(cl.id, 1, 3);
            cl.load = Math.random();
            Helios.emit("cascade", { cluster: cl.name, size: cl.size });
        }
    }

    // One step of the simulation. Called before the scene is drawn
    step(dt) {
        const gl = this.gl, P = this.progs;
        const pos = this.pos[0], pos2 = this.pos[1], vel = this.vel[0], vel2 = this.vel[1];
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);

        // The pull of the links, added on the texel of each end
        GX.bind(gl, this.acc);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(P.spring.p);
        GX.tex(gl, P.spring, "u_pos", 0, pos.tex);
        GX.draw(gl, P.spring, this.springBuf, [["a_edge", 4], ["a_rest", 1]], gl.POINTS, this.edgeCount * 2);
        gl.disable(gl.BLEND);

        // The layout starts fast, then settles
        this.frames++;
        const warm = Math.min(1, this.frames / 240);
        GX.bind(gl, vel2);
        gl.useProgram(P.velocity.p);
        GX.set(gl, P.velocity, { u_dt: dt, u_repel: 0.13, u_spring: 9.0, u_homeK: 0.34, u_damp: mix(0.86, 0.93, warm), u_kick: [this.kick[0], this.kick[1], 0, 0] });
        GX.tex(gl, P.velocity, "u_pos", 0, pos.tex);
        GX.tex(gl, P.velocity, "u_vel", 1, vel.tex);
        GX.tex(gl, P.velocity, "u_acc", 2, this.acc.tex);
        GX.tex(gl, P.velocity, "u_home", 3, this.homeTex);
        GX.draw(gl, P.velocity, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        if (this.kickFrames > 0 && --this.kickFrames == 0) this.kick = [-1, 0];

        GX.bind(gl, pos2);
        gl.useProgram(P.position.p);
        GX.set(gl, P.position, { u_dt: dt });
        GX.tex(gl, P.position, "u_pos", 0, pos.tex);
        GX.tex(gl, P.position, "u_vel", 1, vel2.tex);
        GX.draw(gl, P.position, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);

        this.pos = [pos2, pos];
        this.vel = [vel2, vel];
    }

    drawGlow(f) {
        const gl = this.gl, P = this.progs, cam = f.cam;
        this.cage.draw(f, 2.2, 1);

        gl.useProgram(P.link.p);
        GX.set(gl, P.link, { u_viewProj: cam.viewProj, u_res: f.res, u_center: this.center, u_time: f.time, "u_heat:1": this.heat });
        GX.tex(gl, P.link, "u_pos", 0, this.pos[0].tex);
        if (P.link.name == "link") GX.draw(gl, P.link, this.lineBuf, [["a_link", 4], ["a_ends", 2]], gl.LINES, this.edgeCount * 2);
        else GX.drawInstanced(gl, P.link, this.quad, [["a_pos", 2]], [[this.lineBuf, [["a_link", 4], ["a_ends", 2], ["b_link", 4], ["b_ends", 2]]]], gl.TRIANGLE_STRIP, 4, this.edgeCount);

        gl.useProgram(P.node.p);
        GX.set(gl, P.node, { u_viewProj: cam.viewProj, u_center: this.center, u_time: f.time, u_scale: f.res[1], "u_heat:1": this.heat });
        GX.tex(gl, P.node, "u_pos", 0, this.pos[0].tex);
        GX.draw(gl, P.node, this.nodeBuf, [["a_node", 4]], gl.POINTS, this.N);
    }

    targets() {
        return this.clusters.map((c) => ({ kind: "cluster", name: c.name, pos: V3.add(this.center, c.home), ref: c, radius: 46 }));
    }
}
