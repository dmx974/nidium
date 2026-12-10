/*
 * Orbital Foundry: the hull. Everything solid is an instance of one of two meshes (a plate with bevelled edges, a
 * box): 3840 plates, about 4000 beams, the hub. One program draws them all:
 *   - the vertex shader places an instance (position, rotation, size), and for a plate reads its plan (yard.js):
 *     hidden before it leaves, on a curve from its port while it flies, then at its place;
 *   - the fragment shader makes its material from the same plan: bare steel, the weld that goes around its edge
 *     (white at the head, orange behind, cooling), the coating that wipes across it, a lit window on some;
 *   - the light: the sun (GGX, with a shadow map of the whole ring, 3x3 filtered comparisons), up to 16 lamps and welds, and
 *     what is around (the panorama of sky.js, blurred by the roughness).
 * What keeps the edges clean: 4 samples; the beams are never thinner than 1.4 pixel (they are widened with the
 * distance and their coverage reduced instead, alpha to coverage); the bevels flatten with the distance, so no
 * highlight lives on a face smaller than a pixel; the roughness grows where the normal changes inside a pixel.
 */
"use strict";

const PARTS_VS = `
attribute vec3 a_pos, a_nrm;
attribute vec3 a_at, a_size;
attribute vec4 a_quat;
attribute float a_mat;
attribute vec4 a_times, a_fly;
uniform mat4 u_viewProj;
uniform vec3 u_eye, u_ports[4];
uniform float u_time, u_planned, u_pix;
varying vec3 v_pos, v_nrm, v_local;
// The same for a whole instance. Flat: interpolated, their last bits differ from pixel to pixel, and a hash of them is noise
flat varying vec4 v_state, v_more;
vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
    vec3 at = a_at, size = a_size;
    float weld = 1.0, coat = 1.0, cool = 1000.0, scale = 1.0;
    if (u_planned > 0.5) {
        float t0 = a_fly.x, u = clamp((u_time - t0) / max(a_times.x - t0, 0.01), 0.0, 1.0);
        if (u_time < t0) scale = 0.0;
        if (u < 1.0) {
            // From its port: a curve that leaves the plane of the ring, each plate its own
            vec3 from = u_ports[int(a_fly.y + 0.5)], mid = (from + a_at) * 0.5;
            mid.y += (a_fly.z - 0.5) * 34.0;
            float e = u * u * (3.0 - 2.0 * u);
            at = mix(mix(from, mid, e), mix(mid, a_at, e), e);
            scale *= smoothstep(0.0, 0.05, u);
        }
        weld = clamp((u_time - a_times.y) / a_times.z, 0.0, 1.0);
        coat = clamp((u_time - a_times.w) / 3.0, 0.0, 1.0);
        cool = u_time - (a_times.y + a_times.z);
    }
    float dist = distance(at, u_eye), fade = 1.0;
    // A beam is never thinner than 1.4 pixel: wider, and that much less opaque
    if (a_mat < 0.5 || (a_mat > 2.5 && a_mat < 3.5)) {
        float k = max(1.0, 1.4 * u_pix * dist / min(size.y, size.z));
        size.yz *= k;
        fade = 1.0 / k;
    }
    // Far away a bevel is smaller than a pixel: its normal goes back to the one of the face
    vec3 n = a_nrm;
    if (a_mat > 9.5 && n.z > 0.05 && n.z < 0.95) n = normalize(mix(n / a_size, vec3(0.0, 0.0, 1.0), smoothstep(25.0, 90.0, dist))) * a_size;
    vec3 world = at + rot(a_quat, a_pos * size * scale);
    v_pos = world;
    v_nrm = rot(a_quat, n / a_size);
    v_local = a_pos;
    // What is not planned has no seed: its place gives it one
    v_state = vec4(weld, coat, u_planned > 0.5 ? a_fly.z : fract(sin(dot(a_at, vec3(12.9898, 78.233, 37.719))) * 43758.5453), a_mat);
    v_more = vec4(cool, a_fly.w, fade, a_times.z);
    gl_Position = scale > 0.0 ? u_viewProj * vec4(world, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const PARTS_DEPTH_FS = `
precision highp float;
void main() { gl_FragColor = vec4(1.0); }
`;

const PBR_GLSL = `
uniform sampler2D u_env;
uniform highp sampler2DShadow u_shadow;
uniform mat4 u_light;
uniform vec3 u_eye, u_sun, u_sunCol;
uniform vec4 u_lpos[16];
uniform vec3 u_lcol[16];
vec3 envAt(vec3 d, float lod) {
    return textureLod(u_env, vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5), lod).rgb;
}
float shadowAt(vec3 p, vec3 n) {
    vec4 l = u_light * vec4(p + n * 0.14, 1.0);
    vec3 s = l.xyz * 0.5 + 0.5;
    if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
    // 9 comparisons, each one filtered between 4 texels by the sampler: the edge of a shadow has no steps
    float sum = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) sum += texture(u_shadow, vec3(s.xy + vec2(float(x), float(y)) * 1.5 / 4096.0, s.z - 0.0008));
    return sum / 9.0;
}
vec3 brdf(vec3 N, vec3 V, vec3 L, vec3 base, float metal, float rough) {
    float nl = dot(N, L);
    if (nl <= 0.0) return vec3(0.0);
    vec3 H = normalize(V + L);
    float nv = max(dot(N, V), 1e-3), nh = max(dot(N, H), 0.0), vh = max(dot(V, H), 0.0), a = rough * rough, a2 = a * a;
    float d = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
    vec3 F = mix(vec3(0.04), base, metal);
    F = F + (1.0 - F) * pow(1.0 - vh, 5.0);
    vec3 spec = F * min(a2 / (3.14159 * d * d) * 0.25 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k)), 24.0);
    return (base * (1.0 - metal) * (1.0 - F) / 3.14159 + spec) * nl;
}
// The light that a surface sends to the eye: sun, lamps, and what is around
vec3 lit(vec3 P, vec3 N, vec3 base, float metal, float rough, float ao) {
    vec3 V = normalize(u_eye - P);
    // Where the normal changes inside the pixel, a sharp highlight would flicker: rougher there
    vec3 dn = fwidth(N);
    rough = clamp(sqrt(rough * rough + min(2.0 * dot(dn, dn), 0.25)), 0.08, 1.0);
    vec3 col = brdf(N, V, u_sun, base, metal, rough) * u_sunCol * 2.2 * shadowAt(P, N);
    for (int i = 0; i < 16; i++) {
        vec4 lp = u_lpos[i];
        if (lp.w <= 0.0) continue;
        vec3 L = lp.xyz - P;
        float d2 = dot(L, L), f = clamp(1.0 - d2 / (lp.w * lp.w), 0.0, 1.0);
        if (f > 0.0) col += brdf(N, V, L * inversesqrt(d2), base, metal, rough) * u_lcol[i] * f * f / (1.0 + d2);
    }
    float nv = max(dot(N, V), 1e-3);
    vec3 f0 = mix(vec3(0.04), base, metal);
    // The split sum, by the fit of Karis
    vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
    vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
    col += (envAt(reflect(-V, N), rough * 6.5) * (f0 * ab.x + ab.y) + envAt(N, 5.6) * base * (1.0 - metal)) * ao;
    return col;
}
`;

const PARTS_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform float u_time;
varying vec3 v_pos, v_nrm, v_local;
flat varying vec4 v_state, v_more;
` + NOISE_GLSL + PBR_GLSL + `
void main() {
    vec3 N = normalize(v_nrm);
    float mat = v_state.w, seed = v_state.z;
    vec2 q = v_local.xy;
    float edge = min(0.5 - abs(q.x), 0.5 - abs(q.y));
    vec3 base = vec3(0.33, 0.34, 0.36), glow = vec3(0.0);
    float metal = 1.0, rough = 0.5, ao = 1.0;
    if (mat > 9.5) {
        float weld = v_state.x, coat = v_state.y, top = step(0.2, v_local.z), under = step(v_local.z, -0.45);
        // Bare steel, each plate its own grey, darker where it was rolled
        float grain = noise2(q * vec2(9.0, 70.0) + seed * 50.0);
        base = vec3(0.40, 0.41, 0.43) * (0.7 + 0.5 * hash11(seed * 91.0)) * (0.85 + 0.3 * grain);
        rough = 0.36 + 0.2 * grain;
        // The coating wipes across: white, a few orange or black ones, a wet edge where it is laid
        float front = coat * 1.2 - (q.x + 0.5) - 0.1, coated = smoothstep(0.0, 0.06, front) * (1.0 - under);
        // Its place decides its coat: white, a black belly of tiles under the tube, polished radiators on top,
        // an orange collar every 24 sectors
        float row = mod(v_more.y, 20.0), sector = floor(v_more.y / 20.0);
        vec3 paint = vec3(0.66, 0.68, 0.70) * (0.88 + 0.16 * hash11(seed * 13.0));
        float pm = 0.1, pr = 0.36;
        if (row > 12.5 && row < 17.5) { paint = vec3(0.035, 0.038, 0.045) * (0.7 + 0.6 * hash11(seed * 7.0)); pr = 0.7; }
        if (row > 3.5 && row < 6.5) { paint = vec3(0.78, 0.80, 0.84); pm = 1.0; pr = 0.22; }
        if (mod(sector, 24.0) < 0.5) { paint = vec3(0.80, 0.26, 0.03); pm = 0.1; pr = 0.4; }
        paint *= 0.80 + 0.20 * smoothstep(0.0, 0.05, edge);
        base = mix(base, paint, coated);
        metal = mix(1.0, pm, coated);
        rough = mix(rough, pr, coated);
        float wet = coat > 0.0 && coat < 1.0 ? exp(-front * front * 500.0) * top : 0.0;
        rough = mix(rough, 0.1, wet);
        // A window on the plates of the outer and of the inner edge, lit once the plate is finished
        if ((row < 0.5 || row > 18.5 || (row > 8.5 && row < 10.5)) && hash11(seed * 5.0) > 0.35 && top > 0.5) {
            vec2 w = abs(q) - vec2(0.30, 0.13);
            float glass = 1.0 - smoothstep(-0.015, 0.015, max(w.x, w.y));
            base = mix(base, vec3(0.02), glass * coated);
            rough = mix(rough, 0.08, glass * coated);
            metal *= 1.0 - glass * coated;
            // Three rooms behind it, some of them lit
            float room = floor((q.x + 0.5) * 3.0);
            glow += vec3(1.0, 0.72, 0.40) * 1.6 * glass * step(1.0, coat) * step(0.4, hash11(room * 3.7 + seed * 9.0));
        }
        // The weld: around the edge, from the middle of a side. White where the arc is, orange behind it, cooling
        float p = atan(q.y, q.x) / 6.2831853 + 0.5, seam = (1.0 - smoothstep(0.0, 0.03, edge)) * (1.0 - under);
        if (v_more.x > -900.0 && weld > 0.0) {
            float behind = weld - p, dur = v_more.w;
            // v_more.x: the time since the weld ended, negative while it burns
            float heat = (behind > 0.0 ? exp(-behind * dur / 2.2) : 0.0) * exp(-max(v_more.x, 0.0) / 2.5);
            float arc = v_more.x < 0.0 ? exp(-behind * behind * 2500.0) : 0.0;
            glow += seam * (vec3(3.0, 0.55, 0.06) * heat * 2.5 + vec3(9.0, 8.0, 7.0) * arc * 3.0);
            // The bead that stays
            base = mix(base, vec3(0.25, 0.24, 0.24), seam * step(0.0, behind) * 0.7);
        } else {
            base *= 1.0 - 0.5 * seam;
        }
        // Inside the tube: primer
        base = mix(base, vec3(0.07, 0.065, 0.06), under);
        rough = mix(rough, 0.8, under);
        metal *= 1.0 - under;
        ao = mix(1.0, 0.35, under);
    } else if (mat < 0.5) {
        base = vec3(0.30, 0.31, 0.33);
        rough = 0.55;
        ao = 0.6;
    } else if (mat < 1.5) {
        // The hub: coated panels, a few windows
        float h = seed;
        base = vec3(0.66, 0.68, 0.70) * (0.85 + 0.15 * h) * (0.8 + 0.2 * smoothstep(0.0, 0.04, edge));
        metal = 0.1;
        rough = 0.36;
        vec2 w = abs(q) - vec2(0.22, 0.30);
        float glass = (1.0 - smoothstep(-0.02, 0.02, max(w.x, w.y))) * step(0.2, v_local.z) * step(0.6, h);
        base = mix(base, vec3(0.02), glass);
        rough = mix(rough, 0.08, glass);
        glow += vec3(1.0, 0.72, 0.40) * 1.4 * glass * step(0.5, hash21(floor(q * vec2(2.0, 6.0)) + h * 7.0));
    } else if (mat < 2.5) {
        // A port: dark, with a frame of light
        base = vec3(0.05, 0.055, 0.06);
        rough = 0.4;
        float frame = smoothstep(0.36, 0.38, max(abs(q.x), abs(q.y))) * (1.0 - smoothstep(0.44, 0.46, max(abs(q.x), abs(q.y)))) * step(0.2, v_local.z);
        glow += vec3(0.15, 0.85, 1.0) * 4.0 * frame * (0.7 + 0.3 * sin(u_time * 2.0));
    } else if (mat < 3.5) {
        base = vec3(0.46, 0.47, 0.49);
        rough = 0.45;
    } else if (mat < 4.5) {
        // A lamp
        base = vec3(0.1);
        glow += vec3(0.8, 0.9, 1.0) * 6.0 * step(0.2, v_local.z);
    } else if (mat < 5.5) {
        // A shuttle: white, a blue line along it
        float lw = fwidth(v_local.y);
        base = mix(vec3(0.70, 0.71, 0.72), vec3(0.05, 0.20, 0.45), (1.0 - smoothstep(0.07 - lw, 0.07 + lw, abs(v_local.y - 0.12))) * step(mat, 5.2));
        metal = 0.1;
        rough = 0.38;
    } else if (mat < 6.5) {
        // Its nozzles, burning
        base = vec3(0.03);
        glow += vec3(0.35, 0.65, 1.0) * 9.0 * step(v_local.x, -0.3);
    } else if (mat < 7.5) {
        // Its pallet: a stack of bare plates
        // (the lines between them fade to their average when they are thinner than a pixel)
        float sy = v_local.y * 6.0, sw = fwidth(sy);
        float gap = mix(smoothstep(0.25 - sw, 0.25 + sw, abs(fract(sy) - 0.5)), 0.5, smoothstep(0.3, 0.6, sw));
        base = vec3(0.40, 0.41, 0.43) * (0.6 + 0.4 * gap);
        rough = 0.42;
    } else if (mat < 8.5) {
        base = vec3(0.03, 0.035, 0.045);
        metal = 0.0;
        rough = 0.15;
    } else {
        // A deck of the hub: grey petals, each one its own shade, a line of paint near its outer end
        float line = (1.0 - smoothstep(0.012, 0.02, abs(q.y + 0.36))) * step(abs(q.x), 0.42) * step(0.2, v_local.z);
        base = mix(vec3(0.34, 0.35, 0.37) * (0.8 + 0.3 * seed) * (0.75 + 0.25 * smoothstep(0.0, 0.03, edge)), vec3(0.75, 0.42, 0.05), line);
        metal = 0.4 * (1.0 - line);
        rough = 0.5;
    }
    gl_FragColor = vec4(lit(v_pos, N, base, metal, rough, ao) + glow, v_more.z);
}
`;

// Two triangles for a face, turned so they face along n; 6 floats per vertex (position, normal)
function quadFace(out, a, b, c, d, n) {
    const flip = V3.dot(V3.cross(V3.sub(b, a), V3.sub(c, a)), n) < 0;
    for (const p of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) out.push(p[0], p[1], p[2], n[0], n[1], n[2]);
}
function boxMesh() {
    const out = [];
    for (let axis = 0; axis < 3; axis++) {
        for (const s of [-0.5, 0.5]) {
            const u = (axis + 1) % 3, v = (axis + 2) % 3, at = (x, y) => { const p = [0, 0, 0]; p[axis] = s; p[u] = x; p[v] = y; return p; };
            const n = [0, 0, 0];
            n[axis] = s * 2;
            quadFace(out, at(-0.5, -0.5), at(0.5, -0.5), at(0.5, 0.5), at(-0.5, 0.5), n);
        }
    }
    return new Float32Array(out);
}
// A plate: its outer face (z = 0.5) is smaller than the plate, a bevel joins it to the sides
function plateMesh() {
    const out = [], b = 0.03, t = 0.5 - b;
    quadFace(out, [-t, -t, 0.5], [t, -t, 0.5], [t, t, 0.5], [-t, t, 0.5], [0, 0, 1]);
    quadFace(out, [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [0, 0, -1]);
    for (let k = 0; k < 4; k++) {
        // The side towards +x, turned by a quarter each time
        const turn = (p) => { let [x, y, z] = p; for (let i = 0; i < k; i++) [x, y] = [-y, x]; return [x, y, z]; };
        const n = turn(V3.norm([0.5, 0, b]));
        quadFace(out, turn([t, -t, 0.5]), turn([0.5, -0.5, 0]), turn([0.5, 0.5, 0]), turn([t, t, 0.5]), n);
        quadFace(out, turn([0.5, -0.5, 0]), turn([0.5, -0.5, -0.5]), turn([0.5, 0.5, -0.5]), turn([0.5, 0.5, 0]), turn([1, 0, 0]));
    }
    return new Float32Array(out);
}

const PART_MESH = [["a_pos", 3], ["a_nrm", 3]];
const PART_INSTANCE = [["a_at", 3], ["a_quat", 4], ["a_size", 3], ["a_mat", 1]];
const PART_PLAN = [["a_times", 4], ["a_fly", 4]];

class Parts {
    constructor(gl, yard) {
        this.gl = gl;
        this.yard = yard;
        this.prog = GX.program(gl, PARTS_VS, PARTS_FS, "parts");
        this.depth = GX.program(gl, PARTS_VS, PARTS_DEPTH_FS, "parts depth");
        const plate = plateMesh(), box = boxMesh();
        this.plate = { buf: GX.buffer(gl, plate), count: plate.length / 6 };
        this.box = { buf: GX.buffer(gl, box), count: box.length / 6 };
        this.plates = GX.buffer(gl, yard.plates);
        this.statics = GX.buffer(gl, yard.statics);
        this.plan = GX.buffer(gl, yard.times, true);
        this.version = yard.version;
        this.shadow = GX.target(gl, 4096, 4096, { depth: true });
        gl.bindTexture(gl.TEXTURE_2D, this.shadow.depth);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
            [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        this.light = new Float32Array(16);
        this.ports = new Float32Array(12);
        yard.ports.forEach((p, i) => this.ports.set(p, i * 3));
        // The lamps of the sites, then what burns (16 lights in all)
        this.lpos = new Float32Array(64);
        this.lcol = new Float32Array(48);
        this.lights = 0;
        this.fixed = yard.lamps.map((p) => ({ pos: p, range: 30, col: [60, 72, 90] }));
    }
    // The lights of the frame: the lamps, then the ones given (pos, range, col), the nearest to the eye first
    setLights(cam, more) {
        const all = this.fixed.concat(more || []);
        if (all.length > 16) {
            for (const l of all) l.d = V3.dist(l.pos, cam.eye) - l.range;
            all.sort((a, b) => a.d - b.d);
        }
        this.lpos.fill(0);
        for (let i = 0; i < Math.min(16, all.length); i++) {
            const l = all[i];
            this.lpos.set([l.pos[0], l.pos[1], l.pos[2], l.range], i * 4);
            this.lcol.set(l.col, i * 3);
        }
    }
    // The view of the sun: an orthographic box around the ring
    aim(sun) {
        const view = new Float32Array(16), proj = new Float32Array(16), E = 76;
        M4.lookAt(view, V3.scale(sun, 160), [0, 0, 0], Math.abs(sun[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]);
        proj[0] = 1 / E; proj[5] = 1 / E; proj[10] = -2 / (240 - 80); proj[14] = -(240 + 80) / (240 - 80); proj[15] = 1;
        M4.multiply(this.light, proj, view);
    }
    instances(prog, uniforms) {
        const gl = this.gl;
        gl.useProgram(prog.p);
        GX.set(gl, prog, uniforms);
        GX.set(gl, prog, { u_planned: 1 });
        GX.drawInstanced(gl, prog, this.plate.buf, PART_MESH, [[this.plates, PART_INSTANCE], [this.plan, PART_PLAN]], gl.TRIANGLES, this.plate.count, RING.COUNT);
        GX.set(gl, prog, { u_planned: 0 });
        GX.drawInstanced(gl, prog, this.box.buf, PART_MESH, [[this.statics, PART_INSTANCE]], gl.TRIANGLES, this.box.count, this.yard.staticCount);
        // What moves and is made of boxes (the shuttles): { buf, count }
        if (this.extra) GX.drawInstanced(gl, prog, this.box.buf, PART_MESH, [[this.extra.buf, PART_INSTANCE]], gl.TRIANGLES, this.box.count, this.extra.count);
    }
    // f: { cam, time, res }, sky: the Sky (its sun, its light, its panorama)
    draw(f, sky, post) {
        const gl = this.gl, Y = this.yard;
        if (this.version != Y.version) {
            this.version = Y.version;
            gl.bindBuffer(gl.ARRAY_BUFFER, this.plan);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, Y.times);
        }
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        const common = { u_time: f.time, "u_ports:3": this.ports, u_eye: f.cam.eye, u_pix: 2 * Math.tan(f.cam.fov / 2) / f.res[1] };

        // The shadows: only when the sun is there
        this.aim(sky.sun);
        GX.bind(gl, this.shadow);
        gl.clearDepth(1);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        if (sky.day > 0.001) {
            gl.colorMask(false, false, false, false);
            // The beams keep their width in the shadow map
            this.instances(this.depth, Object.assign({}, common, { u_viewProj: this.light, u_pix: 0 }));
            gl.colorMask(true, true, true, true);
        }

        GX.bind(gl, post.scene);
        const p = this.prog;
        gl.useProgram(p.p);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        GX.tex(gl, p, "u_env", 0, sky.pano.tex);
        GX.tex(gl, p, "u_shadow", 1, this.shadow.depth);
        this.instances(p, Object.assign({}, common, {
            u_viewProj: f.cam.viewProj, u_light: this.light, u_sun: sky.sun, u_sunCol: sky.light, "u_lpos:4": this.lpos, "u_lcol:3": this.lcol
        }));
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.disable(gl.CULL_FACE);
    }
}
