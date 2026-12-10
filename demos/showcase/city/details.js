/*
 * Neon Bay: the depth of the facades. Fins, sills, bands, balconies, cornices, air conditioners, shop fronts and
 * awnings: two unit meshes (a box and an awning) drawn many thousand times by instancing (ANGLE_instanced_arrays),
 * in one chunk per lot so that what is out of the view, or far, isn't drawn.
 *
 * The pieces follow the grid of the windows that meshFS paints on the walls: a column every 2.6 + 1.6 * seed m
 * along u (u = -(position along the right of the wall), what the shader computes), a floor every 3.6 m from 0.4 m.
 * A piece: an origin on the wall, the right of the wall (x, z), a size (along the right, up, out of the wall),
 * a color and a style of meshFS (0.1 metal, 0.3 concrete without windows, 0 plain).
 */
"use strict";

const DETAIL = {
    FLOOR: 3.6, BASE: 0.4, SHOP: 7,
    FLOATS: 12,                     // per instance: origin 3, right 2, size 3, color 3, style 1
    METAL: 0.1, CONCRETE: 0.3, PLAIN: 0
};

const Details = {
    // From World.tiers (the boxes of the buildings) and World.blades (the blade signs, that balconies avoid)
    build() {
        const t0 = Date.now(), rnd = rng(31337);
        const chunks = new Map();
        const chunkOf = (b) => {
            const key = Math.floor((b.x0 + b.x1) / 2 / CITY.PITCH) + "," + Math.floor(-(b.z0 + b.z1) / 2 / CITY.PITCH);
            let c = chunks.get(key);
            if (!c) chunks.set(key, c = { box: [1e9, 0, 1e9, -1e9, 0, -1e9], cubes: [], awnings: [] });
            const m = 2.5;
            c.box[0] = Math.min(c.box[0], b.x0 - m); c.box[2] = Math.min(c.box[2], b.z0 - m);
            c.box[3] = Math.max(c.box[3], b.x1 + m); c.box[4] = Math.max(c.box[4], b.y1 + 0.5); c.box[5] = Math.max(c.box[5], b.z1 + m);
            return c;
        };
        const styles = new Map();      // building -> its style
        let n = 0;
        for (const b of World.tiers) {
            const c = chunkOf(b);
            if (!styles.has(b.id)) styles.set(b.id, b.tower ? "mullions" : b.front ? "balconies" : rnd() < 0.5 ? "grid" : "bands");
            n += this.tier(c, b, styles.get(b.id), rnd);
        }
        // One array: the boxes of all the chunks, then their awnings
        const list = [...chunks.values()];
        let cubes = 0, awnings = 0;
        for (const c of list) { cubes += c.cubes.length; awnings += c.awnings.length; }
        const data = new Float32Array(cubes + awnings);
        let o = 0;
        for (const c of list) { c.cubeFirst = o / DETAIL.FLOATS; data.set(c.cubes, o); o += c.cubes.length; c.cubeCount = c.cubes.length / DETAIL.FLOATS; }
        for (const c of list) { c.awningFirst = o / DETAIL.FLOATS; data.set(c.awnings, o); o += c.awnings.length; c.awningCount = c.awnings.length / DETAIL.FLOATS; }
        for (const c of list) { delete c.cubes; delete c.awnings; }
        this.instances = data;
        this.chunks = list;
        console.log("[city] facade details: " + (data.length / DETAIL.FLOATS) + " pieces in " + list.length + " chunks, " + (Date.now() - t0) + " ms");
    },

    // The sides of a box, as streetSides() gives them: origin (left end seen from outside), right, normal, width
    sides(b) {
        return [
            { o: [b.x0, b.z1], r: [1, 0], w: b.x1 - b.x0 }, { o: [b.x1, b.z0], r: [-1, 0], w: b.x1 - b.x0 },
            { o: [b.x1, b.z1], r: [0, -1], w: b.z1 - b.z0 }, { o: [b.x0, b.z0], r: [0, 1], w: b.z1 - b.z0 }
        ];
    },

    tier(c, b, style, rnd) {
        const F = DETAIL.FLOOR, B = DETAIL.BASE, colW = 2.6 + b.seed * 1.6;
        const wall = b.col, dark = b.col.map((v) => v * 0.55), white = [0.86, 0.85, 0.82];
        const metal = [0.16, 0.17, 0.19], acCol = [0.72, 0.72, 0.7], grille = [0.08, 0.08, 0.09];
        const start = c.cubes.length;
        const street = b.base ? World.streetSides(b.x0, b.z0, b.x1, b.z1) : [];
        for (const sd of this.sides(b)) {
            const onStreet = street.some((s) => s.r[0] == sd.r[0] && s.r[1] == sd.r[1]);
            const uA = -(sd.o[0] * sd.r[0] + sd.o[1] * sd.r[1]);                   // u of the left end
            // A box from s along the wall (meters from the left end), y, out of the wall
            const box = (s, w, y, h, out, d, col, st, list) => {
                s = Math.max(-out - d, s); w = Math.min(sd.w + out + d - s, w);
                if (w <= 0.01 || h <= 0.01) return;
                (list || c.cubes).push(sd.o[0] + sd.r[0] * s - sd.r[1] * out, y, sd.o[1] + sd.r[1] * s + sd.r[0] * out,
                    sd.r[0], sd.r[1], w, h, d, col[0], col[1], col[2], st);
            };
            const sOf = (u) => uA - u;                                              // u to s (u grows to the left)
            const k0 = Math.ceil((uA - sd.w) / colW), k1 = Math.floor(uA / colW);   // the column lines on this side
            // Above the shops and their signs on a street, from the first floor elsewhere
            const yMin = onStreet ? 5.25 : b.y0 + (b.base ? B + F : 0);
            const r0 = Math.max(1, Math.ceil((yMin - B) / F - 0.22)), r1 = Math.floor((b.y1 - B) / F - 0.9);

            if (style == "grid" || style == "bands" || (style == "balconies" && !onStreet)) {
                // Concrete fins between the windows (grid), or bands between the floors with thin mullions (bands)
                if (style == "grid") {
                    for (let k = k0; k <= k1; k++) {
                        const s = sOf(k * colW);
                        if (s < 0.4 || s > sd.w - 0.4) continue;
                        box(s - 0.1 * colW, 0.2 * colW, Math.max(yMin, b.y0), b.y1 - Math.max(yMin, b.y0), 0, 0.32, wall, DETAIL.CONCRETE);
                    }
                    for (let r = r0; r <= r1; r++) box(-0.32, sd.w + 0.64, B + F * (r + 0.22) - 0.14, 0.14, 0, 0.32, wall, DETAIL.CONCRETE);
                } else {
                    for (let r = r0 - 1; r <= r1; r++) {
                        const y = B + F * (r + 0.88);
                        if (y < yMin) continue;
                        box(-0.26, sd.w + 0.52, y, F * 0.32, 0, 0.26, wall, DETAIL.CONCRETE);
                    }
                    for (let k = k0; k <= k1; k++) {
                        const s = sOf(k * colW);
                        if (s < 0.4 || s > sd.w - 0.4) continue;
                        box(s - 0.05, 0.1, Math.max(yMin, b.y0), b.y1 - Math.max(yMin, b.y0), 0, 0.12, metal, DETAIL.METAL);
                    }
                }
                // Air conditioners under some windows, more on the sides away from the streets
                const p = onStreet ? 0.05 : 0.14;
                for (let r = r0; r <= r1; r++) {
                    for (let k = k0; k < k1; k++) {
                        if (rnd() > p) continue;
                        const s = sOf((k + 0.5) * colW), y = B + F * (r + 0.22) - 0.75;
                        if (s < 1 || s > sd.w - 1) continue;
                        box(s - 0.42, 0.84, y, 0.56, 0.02, 0.46, acCol, DETAIL.PLAIN);
                        box(s - 0.27, 0.54, y + 0.08, 0.4, 0.02, 0.475, grille, DETAIL.PLAIN);
                    }
                }
            } else if (style == "balconies") {
                // Hotels: a balcony for every two windows, a slab and a parapet, but where a blade sign stands
                const parapet = b.seed > 0.5 ? white : wall;
                for (let r = Math.max(r0, 1); r <= r1; r++) {
                    const y = B + F * r + 0.05;
                    for (let k = k0; k < k1; k += 2) {
                        const sR = sOf(k * colW), sL = sOf(Math.min(k + 2, k1) * colW), s = Math.max(0.3, sL + 0.1), e = Math.min(sd.w - 0.3, sR - 0.1);
                        if (e - s < colW * 0.8) continue;
                        if (this.nearBlade(sd, s, e, y)) continue;
                        box(s, e - s, y - 0.2, 0.2, 0, 1.15, white, DETAIL.CONCRETE);
                        box(s, e - s, y, 1.0, 1.08, 0.07, parapet, DETAIL.CONCRETE);
                    }
                }
            } else {
                // Glass towers: thin metal mullions on every column line, a transom on every floor
                for (let k = k0; k <= k1; k++) {
                    const s = sOf(k * colW);
                    if (s < 0.3 || s > sd.w - 0.3) continue;
                    box(s - 0.07, 0.14, Math.max(yMin, b.y0), b.y1 - Math.max(yMin, b.y0), 0, 0.22, metal, DETAIL.METAL);
                }
                for (let r = r0; r <= r1; r++) box(-0.1, sd.w + 0.2, B + F * (r + 0.9), 0.14, 0, 0.12, metal, DETAIL.METAL);
            }

            // The cornice at the top of every tier
            box(-0.35, sd.w + 0.7, b.y1 - 0.45, 0.7, 0, 0.35, style == "mullions" ? metal : dark, style == "mullions" ? DETAIL.METAL : DETAIL.CONCRETE);

            // Shop fronts on the streets: piers between the shops, a kick plate, and awnings over some
            if (onStreet) {
                box(-0.1, sd.w + 0.2, 0, B + 0.02, 0, 0.1, [0.12, 0.12, 0.13], DETAIL.PLAIN);
                const m0 = Math.ceil((uA - sd.w) / DETAIL.SHOP), m1 = Math.floor(uA / DETAIL.SHOP);
                for (let m = m0; m <= m1 + 1; m++) {
                    const s = sOf(m * DETAIL.SHOP) - 0.21;      // the pier: u from 7m to 7m + 0.42
                    if (s > 0.3 && s < sd.w - 0.3) box(s - 0.28, 0.56, 0, 3.45, 0, 0.2, dark, DETAIL.CONCRETE);
                    // The shop left of this pier
                    const e = s - 0.3, a = Math.max(0.3, s - DETAIL.SHOP + 0.3);
                    if (e - a > 2 && rnd() < 0.35) {
                        const fabric = AWNINGS[Math.floor(rnd() * AWNINGS.length)];
                        box(a, e - a, 2.7, 0.62, 0, 1.5, fabric, DETAIL.PLAIN, c.awnings);
                    }
                }
            }
        }
        return (c.cubes.length - start) / DETAIL.FLOATS;
    },

    nearBlade(sd, s0, s1, y) {
        for (const bl of World.blades) {
            // The blade along this wall: its s, and its distance to the wall line
            const dx = bl.x - sd.o[0], dz = bl.z - sd.o[1];
            const s = dx * sd.r[0] + dz * sd.r[1], d = -dx * sd.r[1] + dz * sd.r[0];
            if (Math.abs(d) < 2.5 && s > s0 - 0.8 && s < s1 + 0.8 && y > bl.y0 - 1.3 && y < bl.y1 + 0.3) return true;
        }
        return false;
    }
};

// Awning fabrics: muted, so that the neon stays what shines
const AWNINGS = [[0.45, 0.07, 0.07], [0.08, 0.28, 0.16], [0.08, 0.12, 0.3], [0.55, 0.3, 0.06], [0.2, 0.2, 0.22], [0.42, 0.1, 0.28]];

/* The unit meshes: x along the wall (0..1), y up (0..1), z out of the wall (0..1); 6 floats per vertex */
function DetailMeshes_build() {
    const out = [];
    const quad = (a, b, c, d) => {
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const l = Math.hypot(n[0], n[1], n[2]) || 1;
        n = n.map((x) => x / l);
        for (const p of [a, b, c, a, c, d]) out.push(p[0], p[1], p[2], n[0], n[1], n[2]);
    };
    // A section in (z, y), extruded along x: the box, then the awning (a sloped sheet with a valance)
    const prism = (sec) => {
        for (let i = 0; i < sec.length; i++) {
            const [z0, y0] = sec[i], [z1, y1] = sec[(i + 1) % sec.length];
            quad([0, y0, z0], [1, y0, z0], [1, y1, z1], [0, y1, z1]);
        }
        const cap = (x) => { for (let i = 1; i + 1 < sec.length; i++) quad([x, sec[0][1], sec[0][0]], [x, sec[i][1], sec[i][0]], [x, sec[i + 1][1], sec[i + 1][0]], [x, sec[i + 1][1], sec[i + 1][0]]); };
        cap(0); cap(1);
    };
    prism([[0, 0], [1, 0], [1, 1], [0, 1]]);
    const cube = out.length / 6;
    prism([[0, 0.92], [0, 0.8], [1, 0], [1, 0.25]]);
    return { data: new Float32Array(out), cube: [0, cube], awning: [cube, out.length / 6 - cube] };
}

class DetailRenderer {
    constructor(gl, ext) {
        this.gl = gl; this.ext = ext;
        const m = DetailMeshes_build();
        this.mesh = GLU.buffer(gl, m.data);
        this.ranges = { cube: m.cube, awning: m.awning };
        this.inst = GLU.buffer(gl, Details.instances);
        this.chunks = Details.chunks;
        this.corners = new Float32Array(32);
    }

    // Is the box of a chunk out of the view of m (all its corners outside one plane of the clip space)?
    culled(m, b) {
        let o0 = 0, o1 = 0, o2 = 0, o3 = 0, o4 = 0, o5 = 0;
        for (let i = 0; i < 8; i++) {
            const x = i & 1 ? b[3] : b[0], y = i & 2 ? b[4] : b[1], z = i & 4 ? b[5] : b[2];
            const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13];
            const cz = m[2] * x + m[6] * y + m[10] * z + m[14], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
            if (cx < -cw) o0++; if (cx > cw) o1++; if (cy < -cw) o2++; if (cy > cw) o3++; if (cz < -cw) o4++; if (cz > cw) o5++;
        }
        return o0 == 8 || o1 == 8 || o2 == 8 || o3 == 8 || o4 == 8 || o5 == 8;
    }

    /* p: a program with a_pos (a_normal) and the i_ attributes; the chunks in the view of m and nearer than far
       from the point at (x, z) */
    draw(p, m, x, z, far) {
        const gl = this.gl, ext = this.ext, a = p.a, S = DETAIL.FLOATS * 4;
        const inst = p.instanced || (p.instanced = ["i_origin", "i_axis", "i_size", "i_color", "i_style"].filter((k) => a[k] !== undefined).map((k) => a[k]));
        gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh);
        gl.enableVertexAttribArray(a.a_pos);
        gl.vertexAttribPointer(a.a_pos, 3, gl.FLOAT, false, 24, 0);
        if (a.a_normal !== undefined) { gl.enableVertexAttribArray(a.a_normal); gl.vertexAttribPointer(a.a_normal, 3, gl.FLOAT, false, 24, 12); }
        for (let i = 0; i < inst.length; i++) { gl.enableVertexAttribArray(inst[i]); ext.vertexAttribDivisorANGLE(inst[i], 1); }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
        let drawn = 0;
        for (const c of this.chunks) {
            const b = c.box;
            const dx = Math.max(b[0] - x, 0, x - b[3]), dz = Math.max(b[2] - z, 0, z - b[5]);
            if (dx * dx + dz * dz > far * far || this.culled(m, b)) continue;
            drawn += this.drawRange(a, c.cubeFirst, c.cubeCount, this.ranges.cube) + this.drawRange(a, c.awningFirst, c.awningCount, this.ranges.awning);
        }
        for (let i = 0; i < inst.length; i++) { ext.vertexAttribDivisorANGLE(inst[i], 0); gl.disableVertexAttribArray(inst[i]); }
        if (a.a_normal !== undefined) gl.disableVertexAttribArray(a.a_normal);
        gl.disableVertexAttribArray(a.a_pos);
        return drawn;
    }

    drawRange(a, first, count, range) {
        if (!count) return 0;
        const gl = this.gl, S = DETAIL.FLOATS * 4, o = first * S;
        if (a.i_origin !== undefined) gl.vertexAttribPointer(a.i_origin, 3, gl.FLOAT, false, S, o);
        if (a.i_axis !== undefined) gl.vertexAttribPointer(a.i_axis, 2, gl.FLOAT, false, S, o + 12);
        if (a.i_size !== undefined) gl.vertexAttribPointer(a.i_size, 3, gl.FLOAT, false, S, o + 20);
        if (a.i_color !== undefined) gl.vertexAttribPointer(a.i_color, 3, gl.FLOAT, false, S, o + 32);
        if (a.i_style !== undefined) gl.vertexAttribPointer(a.i_style, 1, gl.FLOAT, false, S, o + 44);
        this.ext.drawArraysInstancedANGLE(gl.TRIANGLES, range[0], range[1], count);
        return count;
    }
}
