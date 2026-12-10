/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Extrude : a Path2D (or an SVG path string) turned into a 3D mesh. The
    front and back faces are the triangles of the shape, the sides follow its
    contours, with a round bevel between them.

        const Extrude = require("Extrude");
        const mesh = Extrude.mesh(new Path2D("M0 0 H100 V60 H0 Z"), { depth: 20, bevel: 4 });
        // mesh.positions, mesh.normals, mesh.uvs : Float32Array (3, 3, 2 per vertex)
        // mesh.indices : Uint32Array (triangles, counterclockwise seen from outside)

    Coordinates : x as in the path, y up (the y of the path is negated), z
    toward the viewer. The mesh is centered on z = 0, from -depth / 2 to
    depth / 2 (the bevels included); options.center also centers x and y.

    Options :
        depth          thickness (default 10)
        bevel          size of the bevel (default 0 : flat sides)
        bevelSegments  rings of the round bevel (default 3)
        tolerance      largest distance of the polygons to the curves (default 0.25)
        crease         angle in degrees above which the sides have a hard
                       edge (default 40)
        center         true : the bounds are centered on (0, 0)
        scale          a factor applied to x and y (default 1)
        front, back, sides : false leaves them out

    Extrude.prepare(path, { tolerance, center, scale }) does the 2D part once :
    mesh(prepared, { depth, bevel... }) then only builds the vertices.

    The geometry of the shape comes from Path2D.tessellate() (native) : the
    polygons of the shape without overlap and their triangles.
*/

const DEFAULTS = {
    depth: 10,
    bevel: 0,
    bevelSegments: 3,
    tolerance: 0.25,
    crease: 40,
    center: false,
    scale: 1,
    front: true,
    back: true,
    sides: true
};

/* A growable list of numbers, copied once into a typed array */
class Buffer {
    constructor(Type, size = 1024) {
        this.Type = Type;
        this.data = new Type(size);
        this.length = 0;
    }
    reserve(n) {
        if (this.length + n <= this.data.length) {
            return;
        }
        let size = this.data.length * 2;
        while (size < this.length + n) size *= 2;
        const data = new this.Type(size);
        data.set(this.data.subarray(0, this.length));
        this.data = data;
    }
    push3(a, b, c) {
        this.reserve(3);
        const d = this.data, i = this.length;
        d[i] = a; d[i + 1] = b; d[i + 2] = c;
        this.length = i + 3;
    }
    push2(a, b) {
        this.reserve(2);
        const d = this.data, i = this.length;
        d[i] = a; d[i + 1] = b;
        this.length = i + 2;
    }
    result() {
        return this.data.slice(0, this.length);
    }
}

function toPath(shape) {
    if (typeof shape == "string") {
        return new Path2D(shape);
    }
    return shape;
}

/*
    The polygons and triangles of |path|, in the coordinates of the mesh
    (scaled, centered, y up). Kept by mesh() between calls with the same path
    object and options, so that only the depth or the bevel can change cheaply.
*/
function shapeOf(path, opt) {
    const t = path.tessellate(opt.tolerance);
    const pts = t.points;
    const n = pts.length / 2;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (let i = 0; i < n; i++) {
        const x = pts[i * 2], y = pts[i * 2 + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    if (!n) {
        minX = minY = maxX = maxY = 0;
    }

    const s = opt.scale;
    const cx = opt.center ? (minX + maxX) / 2 : 0, cy = opt.center ? (minY + maxY) / 2 : 0;
    /* y up : the orientations flip, the contours are clockwise (the fill on their right) */
    const xy = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
        xy[i * 2] = (pts[i * 2] - cx) * s;
        xy[i * 2 + 1] = -(pts[i * 2 + 1] - cy) * s;
    }

    return {
        xy,
        count: n,
        contours: t.contours,
        triangles: t.indices,
        bounds: {
            minX: (minX - cx) * s, maxX: (maxX - cx) * s,
            minY: -(maxY - cy) * s, maxY: -(minY - cy) * s
        }
    };
}

/*
    For each point of each contour : the outward normals of the edge before
    and after it, and the miter direction (the offset of the point for an
    offset of 1 of the edges, limited)
*/
function contourFrames(shape) {
    const { xy, contours } = shape;
    const frames = [];

    for (let c = 0; c < contours.length; c += 2) {
        const start = contours[c], count = contours[c + 1];
        /* Outward normal of the edge i -> i + 1 (fill on the right, y up) : (-dy, dx) */
        const en = new Float64Array(count * 2);
        const len = new Float64Array(count + 1);
        for (let i = 0; i < count; i++) {
            const a = (start + i) * 2, b = (start + (i + 1) % count) * 2;
            const dx = xy[b] - xy[a], dy = xy[b + 1] - xy[a + 1];
            const l = Math.hypot(dx, dy) || 1;
            en[i * 2] = -dy / l;
            en[i * 2 + 1] = dx / l;
            len[i + 1] = len[i] + l;
        }
        const miter = new Float64Array(count * 2);
        for (let i = 0; i < count; i++) {
            const p = (i + count - 1) % count;
            const ax = en[p * 2], ay = en[p * 2 + 1], bx = en[i * 2], by = en[i * 2 + 1];
            let mx = ax + bx, my = ay + by;
            const dot = ax * bx + ay * by;
            /* (n1 + n2) / (1 + n1.n2) : offsets both edges by 1, limited to 4 at sharp corners */
            const k = 1 / Math.max(1 + dot, 0.125);
            mx *= k; my *= k;
            const ml = Math.hypot(mx, my);
            if (ml > 4) { mx *= 4 / ml; my *= 4 / ml; }
            if (!ml) { mx = bx; my = by; }
            miter[i * 2] = mx;
            miter[i * 2 + 1] = my;
        }
        frames.push({ start, count, en, len, miter });
    }

    return frames;
}

/* The profile of the side : rings from the front face to the back face */
function profile(opt) {
    const half = opt.depth / 2;
    const bevel = Math.max(0, Math.min(opt.bevel, half));
    const segs = bevel > 0 ? Math.max(1, opt.bevelSegments | 0) : 0;
    const rings = [];

    /* inset : how much the ring is inside the outline ; z ; nz : the z of the normal, nr : its part along the outline normal */
    if (!segs) {
        rings.push({ inset: 0, z: half, nz: 0, nr: 1 });
        rings.push({ inset: 0, z: -half, nz: 0, nr: 1 });
        return { rings, bevel: 0 };
    }
    for (let k = 0; k <= segs; k++) {
        const a = (k / segs) * Math.PI / 2;
        rings.push({ inset: bevel * (1 - Math.sin(a)), z: half - bevel * (1 - Math.cos(a)), nz: Math.cos(a), nr: Math.sin(a) });
    }
    for (let k = segs; k >= 0; k--) {
        const a = (k / segs) * Math.PI / 2;
        rings.push({ inset: bevel * (1 - Math.sin(a)), z: -half + bevel * (1 - Math.cos(a)), nz: -Math.cos(a), nr: Math.sin(a) });
    }
    return { rings, bevel };
}

/*
    The polygons of |path| for mesh() : prepare them once when only the depth or
    the bevel change (options : tolerance, center, scale)
*/
function prepare(path, options = {}) {
    const opt = Object.assign({}, DEFAULTS, options);
    const s = shapeOf(toPath(path), opt);
    s.frames = contourFrames(s);
    s.prepared = true;
    return s;
}

function mesh(shape, options = {}) {
    const opt = Object.assign({}, DEFAULTS, options);
    const s = shape && shape.prepared ? shape : prepare(shape, opt);
    const frames = s.frames;
    const prof = profile(opt);
    const rings = prof.rings;
    const cosCrease = Math.cos(opt.crease * Math.PI / 180);
    const b = s.bounds, w = (b.maxX - b.minX) || 1, h = (b.maxY - b.minY) || 1;

    const positions = new Buffer(Float32Array, 4096);
    const normals = new Buffer(Float32Array, 4096);
    const uvs = new Buffer(Float32Array, 4096);
    const indices = new Buffer(Uint32Array, 4096);
    let vertex = 0;

    /* The point i of the shape, moved inward by |inset| along its miter */
    const insetPoint = (() => {
        const mx = new Float64Array(s.count * 2);
        for (const f of frames) {
            for (let i = 0; i < f.count; i++) {
                mx[(f.start + i) * 2] = f.miter[i * 2];
                mx[(f.start + i) * 2 + 1] = f.miter[i * 2 + 1];
            }
        }
        return (i, inset, out) => {
            out[0] = s.xy[i * 2] - mx[i * 2] * inset;
            out[1] = s.xy[i * 2 + 1] - mx[i * 2 + 1] * inset;
            return out;
        };
    })();
    const p = [0, 0];

    /* Faces : the triangles of the shape, moved inward by the bevel */
    const cap = (front) => {
        const ring = front ? rings[0] : rings[rings.length - 1];
        const base = vertex;
        for (let i = 0; i < s.count; i++) {
            insetPoint(i, ring.inset, p);
            positions.push3(p[0], p[1], ring.z);
            normals.push3(0, 0, front ? 1 : -1);
            uvs.push2((p[0] - b.minX) / w, (p[1] - b.minY) / h);
        }
        vertex += s.count;
        /* tessellate() gives them clockwise on screen (y down) : clockwise with y up too, seen from the front */
        const t = s.triangles;
        for (let i = 0; i < t.length; i += 3) {
            if (front) indices.push3(base + t[i], base + t[i + 2], base + t[i + 1]);
            else indices.push3(base + t[i], base + t[i + 1], base + t[i + 2]);
        }
    };

    if (opt.front) cap(true);
    if (opt.back) cap(false);

    /*
        Sides : each edge of each contour is a strip of quads between the rings.
        Its two ends get the normal of the edge (hard edge) or, when the corner
        is smoother than the crease angle, the mean of the two edges.
    */
    if (opt.sides) {
        const R = rings.length;
        for (const f of frames) {
            const { start, count, en, len } = f;
            const perimeter = len[count] || 1;
            /* The 2D normal at each end of each edge */
            const smooth = new Float64Array(count * 2);
            const isSmooth = new Uint8Array(count);
            for (let i = 0; i < count; i++) {
                const q = (i + count - 1) % count;
                const dot = en[q * 2] * en[i * 2] + en[q * 2 + 1] * en[i * 2 + 1];
                if (dot >= cosCrease) {
                    let nx = en[q * 2] + en[i * 2], ny = en[q * 2 + 1] + en[i * 2 + 1];
                    const l = Math.hypot(nx, ny) || 1;
                    smooth[i * 2] = nx / l;
                    smooth[i * 2 + 1] = ny / l;
                    isSmooth[i] = 1;
                }
            }
            for (let i = 0; i < count; i++) {
                const j = (i + 1) % count;
                const ends = [
                    { idx: start + i, nx: isSmooth[i] ? smooth[i * 2] : en[i * 2], ny: isSmooth[i] ? smooth[i * 2 + 1] : en[i * 2 + 1], u: len[i] / perimeter },
                    { idx: start + j, nx: isSmooth[j] ? smooth[j * 2] : en[i * 2], ny: isSmooth[j] ? smooth[j * 2 + 1] : en[i * 2 + 1], u: len[i + 1] / perimeter }
                ];
                const base = vertex;
                for (let r = 0; r < R; r++) {
                    const ring = rings[r];
                    for (const e of ends) {
                        insetPoint(e.idx, ring.inset, p);
                        positions.push3(p[0], p[1], ring.z);
                        normals.push3(e.nx * ring.nr, e.ny * ring.nr, ring.nz);
                        uvs.push2(e.u, r / (R - 1));
                    }
                }
                vertex += R * 2;
                for (let r = 0; r + 1 < R; r++) {
                    /* hi : the ring nearer to the front ; counterclockwise seen from outside */
                    const hi0 = base + r * 2, hi1 = hi0 + 1, lo0 = hi0 + 2, lo1 = hi0 + 3;
                    indices.push3(lo0, hi1, lo1);
                    indices.push3(lo0, hi0, hi1);
                }
            }
        }
    }

    return {
        positions: positions.result(),
        normals: normals.result(),
        uvs: uvs.result(),
        indices: indices.result(),
        vertexCount: vertex,
        triangleCount: indices.length / 3,
        bounds: {
            min: [b.minX, b.minY, -opt.depth / 2],
            max: [b.maxX, b.maxY, opt.depth / 2]
        }
    };
}

/* Several meshes in one (a logo of several shapes) : same layout as mesh() */
function merge(meshes) {
    let nv = 0, ni = 0;
    for (const m of meshes) {
        nv += m.vertexCount;
        ni += m.indices.length;
    }
    const positions = new Float32Array(nv * 3), normals = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
    const indices = new Uint32Array(ni);
    let v = 0, i = 0;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes) {
        positions.set(m.positions, v * 3);
        normals.set(m.normals, v * 3);
        uvs.set(m.uvs, v * 2);
        for (let k = 0; k < m.indices.length; k++) indices[i + k] = m.indices[k] + v;
        for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k], m.bounds.min[k]);
            max[k] = Math.max(max[k], m.bounds.max[k]);
        }
        v += m.vertexCount;
        i += m.indices.length;
    }
    return { positions, normals, uvs, indices, vertexCount: nv, triangleCount: ni / 3, bounds: { min, max } };
}

module.exports = { mesh, merge, prepare, DEFAULTS };
