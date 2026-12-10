/*
 * Paper City: the pieces of the pop-up book. A few paper models (a block, a house, a tiered tower, a tree, a
 * pyramid) and where each copy of them stands, how big it is, and when it unfolds: the layout is drawn from
 * hashes, so it is the same city at every run.
 *
 * A model is a list of vertices of 18 numbers: position (3), normal (3), then the place along its wall and
 * the width of that wall (for the windows), the kind of paper (0 a wall, 0.2 the wall of a house, 1 a flat
 * roof, 1.2 a slope, 1.4 a pyramid, 2 leaves, 3 plain), and its layer, which keeps the pieces apart while
 * they lie flat on the page. Then what the card does at the edges of the face, 4 numbers for the edges where
 * it is cut and 4 for the ones where it is folded: each is 0 on its edge and 1 on the vertices that are not
 * on it (1 everywhere when the edge is neither), so the shader knows how far a point is from each.
 * A copy is 12 numbers: x, the height it stands on, z, a seed; its size on x, y and z and the time it
 * unfolds; the direction it lies in before (x, z), its color and its flags (1 turned, 2 no windows).
 */
"use strict";

(() => {
    const { hash, hash2, lerp, sat } = Paper.fn;

    /* --------------------------------------------------------------------------------------- Models */
    const STRIDE = Paper.STRIDE = 18;
    const model = () => ({ v: [], i: [], n: 0 });
    /* The edges of a face, in the order of its vertices (the first one from the first vertex to the second):
       "c" where the card is cut, "f" where it is folded, "-" elsewhere. For the vertex j of a face of k
       vertices, the 8 numbers */
    const edgesOf = (spec, j, k) => {
        const out = [1, 1, 1, 1, 1, 1, 1, 1];
        for (let e = 0; e < k; e++) if (spec[e] != "-" && (j == e || j == (e + 1) % k)) out[(spec[e] == "f" ? 4 : 0) + e] = 0;
        return out;
    };
    const vert = (m, p, n, u, w, mat, layer, edges) => { m.v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, w, mat, layer, ...edges); return m.n++; };
    // p0, p1 at the foot, p2 over p1, p3 over p0. Its edges: the foot, the right side, the top, the left side
    const quad = (m, p0, p1, p2, p3, n, mat, layer, spec = "----") => {
        const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
        const a = vert(m, p0, n, 0, w, mat, layer, edgesOf(spec, 0, 4)), b = vert(m, p1, n, w, w, mat, layer, edgesOf(spec, 1, 4)),
            c = vert(m, p2, n, w, w, mat, layer, edgesOf(spec, 2, 4)), d = vert(m, p3, n, 0, w, mat, layer, edgesOf(spec, 3, 4));
        m.i.push(a, b, c, a, c, d);
    };
    const tri = (m, p0, p1, p2, mat, layer, spec = "---") => {
        const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
        let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const l = Math.hypot(n[0], n[1], n[2]) || 1;
        n = [n[0] / l, n[1] / l, n[2] / l];
        const a = vert(m, p0, n, 0, 1, mat, layer, edgesOf(spec, 0, 3)), b = vert(m, p1, n, 0, 1, mat, layer, edgesOf(spec, 1, 3)), c = vert(m, p2, n, 0, 1, mat, layer, edgesOf(spec, 2, 3));
        m.i.push(a, b, c);
    };
    // Four walls folded from one strip, and the roof folded from them when there is one
    const walls = (m, x0, x1, y0, y1, z0, z1, mat, roof, layer) => {
        const spec = roof >= 0 ? "-fff" : "-f-f";
        quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], mat, layer + 1, spec);
        quad(m, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], mat, layer + 2, spec);
        quad(m, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], mat, layer + 3, spec);
        quad(m, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], mat, layer + 4, spec);
        if (roof >= 0) quad(m, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], roof, layer + 5, "ffff");
    };
    const models = Paper.models = {};
    {
        const m = models.box = model();
        walls(m, -0.5, 0.5, 0, 1, -0.5, 0.5, 0, 1, 0);
    }
    {
        // Walls up to 0.6, a roof of two slopes whose ridge runs along x: one card folded at the ridge, cut at
        // the eaves and at both ends, where it is wider than the house
        const m = models.house = model();
        walls(m, -0.5, 0.5, 0, 0.6, -0.5, 0.5, 0.2, -1, 0);
        quad(m, [-0.56, 0.56, 0.56], [0.56, 0.56, 0.56], [0.56, 1, 0], [-0.56, 1, 0], [0, 0.786, 0.618], 1.2, 5, "ccfc");
        quad(m, [0.56, 0.56, -0.56], [-0.56, 0.56, -0.56], [-0.56, 1, 0], [0.56, 1, 0], [0, 0.786, -0.618], 1.2, 6, "ccfc");
        tri(m, [0.5, 0.6, 0.5], [0.5, 0.6, -0.5], [0.5, 1, 0], 0.2, 7);
        tri(m, [-0.5, 0.6, -0.5], [-0.5, 0.6, 0.5], [-0.5, 1, 0], 0.2, 8);
    }
    {
        // Three tiers, each set back from the one under it
        const m = models.tower = model();
        walls(m, -0.5, 0.5, 0, 0.55, -0.5, 0.5, 0, 1, 0);
        walls(m, -0.36, 0.36, 0.55, 0.84, -0.36, 0.36, 0, 1, 5);
        walls(m, -0.2, 0.2, 0.84, 1, -0.2, 0.2, 0, 1, 10);
    }
    {
        const m = models.pyramid = model();
        const c = [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5]];
        for (let k = 0; k < 4; k++) tri(m, c[k], c[(k + 1) % 4], [0, 1, 0], 1.4, k + 1, "cff");
    }
    {
        // A trunk and a cone of six folds
        const m = models.tree = model();
        walls(m, -0.07, 0.07, 0, 0.3, -0.07, 0.07, 3, -1, 0);
        for (let k = 0; k < 6; k++) {
            const a = k * Math.PI / 3, b = (k + 1) * Math.PI / 3, r = k % 2 ? 0.5 : 0.36;
            const r2 = k % 2 ? 0.36 : 0.5;
            tri(m, [Math.cos(a) * r, 0.24, -Math.sin(a) * r], [Math.cos(b) * r2, 0.24, -Math.sin(b) * r2], [0, 1, 0], 2, k + 5, "cff");
        }
    }
    {
        // A lantern: a paper box, a little wider at the top (its own shader lights it from inside)
        const m = models.lantern = model();
        const q = (a, b, n) => quad(m, [a[0] * 0.4, -0.5, a[1] * 0.4], [b[0] * 0.4, -0.5, b[1] * 0.4], [b[0] * 0.5, 0.5, b[1] * 0.5], [a[0] * 0.5, 0.5, a[1] * 0.5], n, 0, 0);
        q([-1, 1], [1, 1], [0, 0, 1]); q([1, -1], [-1, -1], [0, 0, -1]); q([1, 1], [1, -1], [1, 0, 0]); q([-1, -1], [-1, 1], [-1, 0, 0]);
        quad(m, [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [0, 1, 0], 1, 0);
    }
    {
        /* A crane, flying towards +x. The 8th number of a vertex says how far it is on a wing (its side, -1 or 1,
           times its place from the body, 0, to the tip, 1): the shader flaps them */
        const m = models.crane = model();
        const t3 = (p0, p1, p2, w0 = 0, w1 = 0, w2 = 0) => {
            const k = m.n;
            tri(m, p0, p1, p2, 0, 0);
            m.v[k * STRIDE + 7] = w0; m.v[(k + 1) * STRIDE + 7] = w1; m.v[(k + 2) * STRIDE + 7] = w2;
        };
        const F = [0.42, 0.08, 0], R = [-0.4, 0.08, 0], K = [0, -0.2, 0];
        for (const s of [1, -1]) {
            const S = [0, 0.1, 0.13 * s];
            t3(F, S, K); t3(S, R, K); t3(F, R, S);
            t3([0.3, 0.1, 0.02 * s], [-0.3, 0.1, 0.02 * s], [-0.12, 0.12, 1.7 * s], 0, 0, s);
            t3([0.3, 0.1, 0.02 * s], [-0.12, 0.12, 1.7 * s], [0.5, 0.1, 0.75 * s], 0, s, 0.45 * s);
        }
        t3(F, K, [1.05, 0.62, 0]); t3([1.05, 0.62, 0], [0.9, 0.5, 0], [1.36, 0.42, 0]);
        t3(R, [-1.15, 0.7, 0], K);
    }

    /* --------------------------------------------------------------------------------------- Layout */
    Paper.buildCity = () => {
        const B = Paper.BOOK, T = Paper.T, river = Paper.riverZ, open = Paper.openTime;
        const list = { box: [], house: [], tower: [], pyramid: [], tree: [] };
        const roofs = [];                       // where the cranes take off from: x, y, z
        const lots = [];                        // the streets the lanterns leave from: x, z
        // The height of what stands at each place, and when it unfolds: what the shading knows of the city
        // (two texels a unit: what stands on the page darkens it where it touches it)
        const MW = 1344, MH = 928, map = new Float32Array(MW * MH * 4);
        for (let j = 0; j < MH; j++) for (let i = 0; i < MW; i++) { map[(j * MW + i) * 4 + 1] = open((i + 0.5) / 2 - 336, (j + 0.5) / 2 - 232); }
        const stamp = (x, z, sx, sz, h, t0) => {
            const i0 = Math.max(0, Math.round((x - sx / 2 + 336) * 2)), i1 = Math.min(MW, Math.round((x + sx / 2 + 336) * 2));
            const j0 = Math.max(0, Math.round((z - sz / 2 + 232) * 2)), j1 = Math.min(MH, Math.round((z + sz / 2 + 232) * 2));
            for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
                const o = (j * MW + i) * 4;
                if (h > map[o]) { map[o] = h; map[o + 1] = t0; }
            }
        };
        const DIRS = [[0, 1], [1, 0], [-1, 0], [0, 1]];
        let count = 0;
        const put = (kind, x, y0, z, sx, sy, sz, o = {}) => {
            const seed = hash(count++ * 1.713 + 0.37);
            const t0 = (o.t0 !== undefined ? o.t0 : open(x, z) + hash(count * 3.1) * 0.35);
            // It lies along the avenue, towards where the camera goes, or away from the spine
            const d = o.dir || (hash(count * 5.7) < 0.55 ? [0, 1] : [Math.sign(x) || 1, 0]);
            list[kind].push(x, y0, z, seed, sx, sy, sz, t0, d[0], d[1], o.tint || 0, (o.turn ? 1 : 0) + (o.plain ? 2 : 0));
            if (kind != "tree") stamp(x, z, sx, sz, y0 + sy * (kind == "house" ? 0.8 : kind == "pyramid" ? 0.5 : 1), t0);
            if (kind != "tree" && kind != "pyramid" && sy > 6) roofs.push(x, y0 + sy, z);
            return t0;
        };
        const tintOf = (h) => h < 0.08 ? 1 : h < 0.14 ? 2 : h < 0.2 ? 3 : h < 0.25 ? 4 : 0;
        const building = (x, z, sx, sz, k) => {
            const r = Math.hypot(x, z);
            const h0 = 3.2 + 52 * Math.exp(-Math.pow(r / 80, 2)) + 13 * Math.exp(-Math.pow(r / 185, 2)) + 9 * Math.exp(-Math.abs(x) / 22) * (r > 60 ? 1 : 0);
            const h = h0 * (0.45 + 0.95 * hash(k * 2.3 + 1));
            const tint = tintOf(hash(k * 9.1 + 4));
            if (h < 7.5) put("house", x, 0, z, sx, Math.max(3, h * 0.85), sz, { tint: tint || (hash(k * 4.4) < 0.3 ? 1 + Math.floor(hash(k * 6.6) * 3) : 0), turn: hash(k * 7.9) < 0.5 });
            else if (h > 22 && hash(k * 3.3) < 0.6) put("tower", x, 0, z, sx, h * 1.25, sz, { tint });
            else {
                const t0 = put("box", x, 0, z, sx, h, sz, { tint });
                // Something on the roof
                const u = hash(k * 8.8);
                if (u < 0.22) put("pyramid", x, h, z, sx * 0.7, 2 + h * 0.12, sz * 0.7, { t0: t0 + 0.5, tint: tint || 1 });
                else if (u < 0.5) put("box", x + sx * 0.15, h, z - sz * 0.1, sx * 0.4, 1.2 + h * 0.05, sz * 0.4, { t0: t0 + 0.5, plain: true });
            }
        };
        const half = B.BLOCK / 2, nx = Math.floor((B.HX - B.AVENUE - 2) / B.PITCH), nz = Math.floor(B.HZ / B.PITCH);
        for (const side of [1, -1]) for (let i = 0; i < nx; i++) for (let j = -nz; j < nz; j++) {
            const cx = side * (B.AVENUE + (i + 0.5) * B.PITCH), cz = (j + 0.5) * B.PITCH, k = (i + 1) * 131 + (j + 40) * 17 + (side > 0 ? 7000 : 0);
            const r = Math.hypot(cx, cz);
            lots.push(cx + side * B.PITCH / 2, cz, cx, cz + B.PITCH / 2);
            if (r < B.PLAZA + 6) continue;
            // The river, with trees on its banks
            const dz = Math.abs(cz - river(cx));
            if (dz < B.RIVER + half + 1) {
                if (dz > B.RIVER + 3) for (let q = 0; q < 3; q++) put("tree", cx + (q - 1) * 3.4, 0, cz + Math.sign(cz - river(cx)) * 3, 1.9, 3.4 + 2 * hash(k + q), 1.9);
                continue;
            }
            // Nothing between the first house and the camera that looks at it from the avenue
            if (side > 0 && i == 0 && j == -15) continue;
            // The first house has its block for itself, and a garden
            if (side > 0 && i == 0 && Math.abs(cz - Paper.FIRST[1]) < 8) {
                put("house", Paper.FIRST[0], 0, Paper.FIRST[1], 5.2, 4.6, 4.4, { t0: T.first, tint: 1, dir: [0, 1] });
                for (const [x, z, s] of [[-3.6, 2.8, 1], [3.9, -2.9, 0.8], [3.5, 3.4, 1.15], [-3.9, -3.3, 0.7]])
                    put("tree", cx + x, 0, cz + z, 1.9 * s, 4.4 * s, 1.9 * s, { t0: 2.5 + Math.hypot(x, z) * 0.14 });
                continue;
            }
            const u = hash(k * 1.37 + 0.5), far = sat((r - 110) / 160);
            if (u < 0.05 + 0.08 * far) {
                // A park
                for (let q = 0; q < 7; q++) {
                    const s = 0.75 + 0.6 * hash(k + q * 3.3);
                    put("tree", cx + (hash(k + q * 1.9) - 0.5) * 8.6, 0, cz + (hash(k + q * 2.7) - 0.5) * 8.6, 2 * s, 4.6 * s, 2 * s);
                }
            } else if (u < 0.3 + 0.55 * far) {
                // Four small lots
                for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                    const kk = k + a * 3 + b * 11;
                    if (hash(kk * 0.77) < 0.16 * far) { put("tree", cx + a * 2.7, 0, cz + b * 2.7, 1.8, 3.8, 1.8); continue; }
                    building(cx + a * 2.75, cz + b * 2.75, 3.9 + hash(kk) * 0.9, 3.9 + hash(kk + 5) * 0.9, kk);
                }
            } else if (u < 0.72) {
                // Two halves
                const alongX = hash(k * 4.9) < 0.5;
                for (const a of [-1, 1]) building(cx + (alongX ? a * 2.75 : 0), cz + (alongX ? 0 : a * 2.75), alongX ? 4.6 : 9.6, alongX ? 9.6 : 4.6, k + a * 5);
            } else building(cx, cz, 8.4 + hash(k * 6.1) * 1.4, 8.4 + hash(k * 7.3) * 1.4, k + 2);
        }
        // Trees along the avenue
        for (let z = -B.HZ + 4; z < B.HZ - 3; z += 7.5) for (const side of [1, -1]) {
            if (Math.hypot(side * 5, z) < B.PLAZA + 2 || Math.abs(z - river(0)) < B.RIVER + 2) continue;
            put("tree", side * (B.AVENUE + 1.15), 0, z, 1.7, 4.2 + 1.2 * hash(z + side), 1.7, { t0: open(0, z) + 0.15 + hash(z * 3 + side) * 0.2, dir: [0, 1] });
        }
        // Two rings of trees around the plaza
        for (const [r, n] of [[41, 30], [48, 36]]) for (let q = 0; q < n; q++) {
            const a = (q + (r > 45 ? 0.5 : 0)) * 2 * Math.PI / n, x = Math.cos(a) * r, z = Math.sin(a) * r;
            if (Math.abs(x) < 7 || Math.abs(z) < 4) continue;
            put("tree", x, 0, z, 2.2, 5.5 + hash(q * 3.7 + r), 2.2, { t0: T.tower + 0.3 + q * 0.05 });
        }
        // Bridges
        for (const x of [0, 4 + 5 * 15, -(4 + 5 * 15), 4 + 11 * 15, -(4 + 11 * 15), 4 + 17 * 15, -(4 + 17 * 15)]) {
            const bx = x == 0 ? 0 : x, w = x == 0 ? 7 : 4;
            put("box", bx, 0, river(bx), w, 0.7, B.RIVER * 2 + 5, { plain: true, dir: [0, 1] });
        }
        // The tower: five tiers that unfold one after the other, and a red spire
        let y = 0;
        [[34, 26], [26, 24], [19, 22], [12.5, 19], [7, 15]].forEach(([w, h], q) => {
            put("box", 0, y, 0, w, h, w, { t0: T.tower + q * 0.55, dir: q % 2 ? [1, 0] : [0, 1], tint: q == 4 ? 3 : 0 });
            y += h;
        });
        put("pyramid", 0, y, 0, 4.2, 24, 4.2, { t0: T.spire, tint: 1, dir: [0, 1] });
        Paper.towerTop = y + 24;

        const out = { map, MW, MH, roofs: new Float32Array(roofs), lots: new Float32Array(lots), count: 0 };
        for (const kind in list) { out[kind] = new Float32Array(list[kind]); out.count += list[kind].length / 12; }
        return out;
    };
})();
