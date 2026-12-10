/*
 * Cathedral: the procedural gothic architecture. Everything is a mesh built here from a few generators:
 *
 *   Builder          triangles with their normals (each triangle turned to face its normal)
 *   pointed(u, p)    the shape of a pointed arch: 1 at the apex (u = 0), 0 at the springing (u = 1)
 *   lathe            a lobed section (a core and its shafts: a clustered pier) along heights with scales
 *   sweep            a profile along a path (arch moldings, ribs, rings of tracery)
 *   wallPanel        a wall with openings (lancets, arcades, a rose), its faces, back and reveals
 *   groinVault       a bay of quadripartite vault (two pointed barrels), with sharp groins
 *   lancetGlass      the glass of an opening (a fan), its uv in the rectangle of the opening
 *
 * Units: meters. The nave is along z, y is up.
 */

import * as geo from "../lib/geometry.js";
import { v3 } from "../lib/math.js";

export class Builder {
    constructor() { this.pos = []; this.nrm = []; this.uv = []; this.idx = []; }
    get vertexCount() { return this.pos.length / 3; }
    vertex(p, n, uv) {
        this.pos.push(p[0], p[1], p[2]);
        this.nrm.push(n[0], n[1], n[2]);
        this.uv.push(uv ? uv[0] : 0, uv ? uv[1] : 0);
        return this.vertexCount - 1;
    }
    // A triangle of existing vertices, turned so that it faces the mean of their normals
    tri(a, b, c) {
        const P = this.pos, N = this.nrm;
        const e1 = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
        const e2 = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
        const g = v3.cross(e1, e2);
        const n = [N[a * 3] + N[b * 3] + N[c * 3], N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2]];
        if (v3.dot(g, g) < 1e-14) return;
        if (v3.dot(g, n) >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
    }
    // A flat quad (its own 4 vertices), facing n
    quad(a, b, c, d, n, uvs) {
        const i = this.vertexCount;
        [a, b, c, d].forEach((p, k) => this.vertex(p, n, uvs ? uvs[k] : null));
        this.tri(i, i + 1, i + 2);
        this.tri(i, i + 2, i + 3);
    }
    // A grid of rows x cols points with their normals: P(i, j), N(i, j), UV(i, j)
    grid(rows, cols, P, N, UV) {
        const base = this.vertexCount;
        for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) this.vertex(P(i, j), N(i, j), UV ? UV(i, j) : [j / (cols - 1), i / (rows - 1)]);
        for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols - 1; j++) {
            const a = base + i * cols + j, b = a + 1, c = a + cols, d = c + 1;
            this.tri(a, b, d);
            this.tri(a, d, c);
        }
    }
    append(other) {
        const base = this.vertexCount;
        this.pos.push(...other.pos); this.nrm.push(...other.nrm); this.uv.push(...other.uv);
        for (const i of other.idx) this.idx.push(i + base);
    }
    get triangles() { return this.idx.length / 3; }
    mesh() { return geo.mesh(this.pos, this.nrm, this.uv, this.idx); }
}

// ------------------------------------------------------------------------------------------------- arches

// A pointed arch of half span 1: two arcs of radius 1 + p centered at -p and +p (p = 1: equilateral, 0: round)
export function pointed(u, p = 1) {
    u = Math.min(Math.abs(u), 1);
    const R = 1 + p;
    return Math.sqrt(Math.max(R * R - (u + p) * (u + p), 0)) / Math.sqrt(1 + 2 * p);
}
// Its slope (d pointed / du)
export function pointedSlope(u, p = 1) {
    const a = Math.min(Math.abs(u), 0.995), R = 1 + p;
    const s = -(a + p) / Math.sqrt(Math.max(R * R - (a + p) * (a + p), 1e-6)) / Math.sqrt(1 + 2 * p);
    return u < 0 ? -s : s;
}
// The rise of a pointed arch of half span hw when its arcs are circles
export const archRise = (hw, p = 1) => hw * Math.sqrt(1 + 2 * p);

// An opening: [s0, s1], a sill, and a pointed head springing at spring. Returns { s0, s1, bottom(s), top(s), outline() }
export function lancet(center, hw, sill, spring, p = 1) {
    const rise = archRise(hw, p);
    return {
        s0: center - hw, s1: center + hw, center, hw, sill, spring, apex: spring + rise,
        bottom: () => sill,
        top: (s) => spring + rise * pointed((s - center) / hw, p),
        // The outline, counterclockwise in (s, y), n points along the head
        outline(n = 24) {
            const pts = [[center - hw, sill], [center + hw, sill]];
            for (let i = 0; i <= n; i++) { const s = center + hw - (2 * hw) * i / n; pts.push([s, spring + rise * pointed((s - center) / hw, p)]); }
            return pts;
        },
    };
}
// A round opening (the rose)
export function circle(center, cy, r) {
    return {
        s0: center - r, s1: center + r, center, cy, r,
        bottom: (s) => cy - Math.sqrt(Math.max(r * r - (s - center) * (s - center), 0)),
        top: (s) => cy + Math.sqrt(Math.max(r * r - (s - center) * (s - center), 0)),
        outline(n = 96) { const pts = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; pts.push([center + Math.cos(a) * r, cy + Math.sin(a) * r]); } return pts; },
    };
}

// ------------------------------------------------------------------------------------------------- generators

// A frame of a wall: origin, the horizontal axis s, the normal n (towards the side where it's seen). up is +y.
export const frame = (origin, s, n) => ({ origin, s: v3.norm(s), n: v3.norm(n) });
const at = (f, s, y, d) => [f.origin[0] + f.s[0] * s + f.n[0] * d, f.origin[1] + y, f.origin[2] + f.s[2] * s + f.n[2] * d];

/*
 * A wall in a frame: from s0 to s1, from y0 to top(s), thickness t behind the face (along -n), with openings
 * (lancet(), circle(), or anything with s0, s1, bottom(s), top(s)). Both faces, and the reveals of the openings.
 */
export function wallPanel(b, f, o) {
    const holes = o.holes || [], t = o.thickness || 1, step = o.step || 0.12;
    const top = typeof o.top === "function" ? o.top : () => o.top;
    const xs = new Set([o.s0, o.s1]);
    for (let s = o.s0; s < o.s1; s += step) xs.add(s);
    for (const h of holes) {
        xs.add(h.s0); xs.add(h.s1);
        // Finer in the openings (their curves)
        for (let k = 1; k < 48; k++) xs.add(h.s0 + (h.s1 - h.s0) * k / 48);
    }
    const S = [...xs].filter((s) => s >= o.s0 && s <= o.s1).sort((a, b) => a - b);
    const uvOf = (s, y) => [s * 0.5, y * 0.5];
    const back = v3.scale(f.n, -1);
    for (let k = 0; k < S.length - 1; k++) {
        const sa = S[k], sb = S[k + 1], mid = (sa + sb) / 2;
        const active = holes.filter((h) => h.s0 <= mid && mid <= h.s1).sort((a, b) => a.bottom(mid) - b.bottom(mid));
        // The solid intervals at s
        const intervals = (s) => {
            const out = [];
            let cur = o.y0;
            for (const h of active) { out.push([cur, Math.max(cur, h.bottom(s))]); cur = Math.max(cur, h.top(s)); }
            out.push([cur, Math.max(cur, top(s))]);
            return out;
        };
        const A = intervals(sa), B = intervals(sb);
        for (let i = 0; i < A.length; i++) {
            const [ya0, ya1] = A[i], [yb0, yb1] = B[i];
            if (ya1 - ya0 < 1e-4 && yb1 - yb0 < 1e-4) continue;
            b.quad(at(f, sa, ya0, 0), at(f, sb, yb0, 0), at(f, sb, yb1, 0), at(f, sa, ya1, 0), f.n, [uvOf(sa, ya0), uvOf(sb, yb0), uvOf(sb, yb1), uvOf(sa, ya1)]);
            b.quad(at(f, sa, ya0, -t), at(f, sb, yb0, -t), at(f, sb, yb1, -t), at(f, sa, ya1, -t), back, [uvOf(sa, ya0), uvOf(sb, yb0), uvOf(sb, yb1), uvOf(sa, ya1)]);
        }
        // The reveals: the sill (facing up into the opening) and the head (facing down)
        for (const h of active) {
            const reveal = (ya, yb, sign) => {
                const ds = sb - sa, dy = yb - ya, l = Math.hypot(ds, dy) || 1;
                const n2 = [-dy / l * sign, ds / l * sign];   // in (s, y)
                const n = v3.norm([f.s[0] * n2[0], n2[1], f.s[2] * n2[0]]);
                b.quad(at(f, sa, ya, 0), at(f, sb, yb, 0), at(f, sb, yb, -t), at(f, sa, ya, -t), n, [[sa * 0.5, 0], [sb * 0.5, 0], [sb * 0.5, t * 0.5], [sa * 0.5, t * 0.5]]);
            };
            if (h.bottom(mid) > o.y0 + 1e-3) reveal(h.bottom(sa), h.bottom(sb), 1);
            if (h.top(mid) < top(mid) - 1e-3) reveal(h.top(sa), h.top(sb), -1);
        }
    }
    // The jambs: vertical sides of the openings
    for (const h of holes) {
        for (const [s, dir] of [[h.s0, 1], [h.s1, -1]]) {
            const y0 = Math.max(o.y0, h.bottom(s)), y1 = Math.min(top(s), h.top(s));
            if (y1 - y0 < 1e-3) continue;
            const n = v3.scale(f.s, dir);
            b.quad(at(f, s, y0, 0), at(f, s, y1, 0), at(f, s, y1, -t), at(f, s, y0, -t), n, [[0, y0 * 0.5], [0, y1 * 0.5], [t * 0.5, y1 * 0.5], [t * 0.5, y0 * 0.5]]);
        }
    }
    return b;
}

/*
 * A profile swept along a path. profile: [[a, b], ...] closed (a: across, b: along the "up" of the frame);
 * path: points; up: the hint of the frame (the side is cross(tangent, up), the profile's b axis is up-ish).
 */
export function sweep(b, profile, path, o = {}) {
    const upHint = o.up || [0, 1, 0];
    const n = path.length, m = profile.length;
    // Outward normals of the profile (2D), from its winding
    let area = 0;
    for (let i = 0; i < m; i++) { const p = profile[i], q = profile[(i + 1) % m]; area += p[0] * q[1] - q[0] * p[1]; }
    const sgn = area > 0 ? 1 : -1;
    const pn = profile.map((p, i) => {
        const a = profile[(i - 1 + m) % m], c = profile[(i + 1) % m];
        const t = [c[0] - a[0], c[1] - a[1]], l = Math.hypot(t[0], t[1]) || 1;
        return [t[1] / l * sgn, -t[0] / l * sgn];
    });
    const frames = [];
    let lastSide = null;
    for (let i = 0; i < n; i++) {
        const a = path[Math.max(0, i - 1)], c = path[Math.min(n - 1, i + 1)];
        const T = v3.norm(v3.sub(c, a));
        let side = v3.cross(T, upHint);
        side = v3.len(side) < 1e-5 ? lastSide : v3.norm(side);
        lastSide = side;
        const N = v3.norm(v3.cross(side, T));
        frames.push({ side, N });
    }
    // Length along the path, for the uv
    const along = [0];
    for (let i = 1; i < n; i++) along.push(along[i - 1] + v3.len(v3.sub(path[i], path[i - 1])));
    const ring = m + 1;  // the seam is duplicated
    b.grid(n, ring,
        (i, j) => { const p = profile[j % m], F = frames[i]; return v3.add(path[i], v3.add(v3.scale(F.side, p[0]), v3.scale(F.N, p[1]))); },
        (i, j) => { const q = pn[j % m], F = frames[i]; return v3.norm(v3.add(v3.scale(F.side, q[0]), v3.scale(F.N, q[1]))); },
        (i, j) => [j / m, along[i] * 0.5]);
    return b;
}

// A closed lobed section: a core of radius rc and shafts of radius rs at distance d, at the given angles
export function lobedRadius(theta, rc, shafts) {
    let r = rc;
    for (const s of shafts) {
        const da = theta - s.angle, x = s.d * Math.sin(da);
        if (Math.abs(x) < s.r) r = Math.max(r, s.d * Math.cos(da) + Math.sqrt(s.r * s.r - x * x));
    }
    return r;
}

// A lathe of a lobed section: rings at heights [y, scale, offset] (offset added to the radius), around (cx, cz)
export function lathe(b, rings, radius, o = {}) {
    const seg = o.segments || 160;
    const P = (i, j) => {
        const a = j / seg * Math.PI * 2, [y, sc, off] = rings[i];
        const r = radius(a) * sc + (off || 0);
        return [(o.cx || 0) + Math.cos(a) * r, y, (o.cz || 0) + Math.sin(a) * r];
    };
    // Normals by finite differences (wrap around, clamped along the height)
    const N = (i, j) => {
        const pa = P(i, (j + 1) % seg), pb = P(i, (j - 1 + seg) % seg);
        const qa = P(Math.min(i + 1, rings.length - 1), j), qb = P(Math.max(i - 1, 0), j);
        let n = v3.cross(v3.sub(qa, qb), v3.sub(pa, pb));
        const c = P(i, j), out = [c[0] - (o.cx || 0), 0, c[2] - (o.cz || 0)];
        if (v3.dot(n, out) < 0 && rings[i][1] > 0) n = v3.scale(n, -1);
        if (v3.len(n) > 1e-9) return v3.norm(n);
        // A ring of radius 0 (the tip of a cone): the axis, away from the next ring
        if (v3.len(out) > 1e-9) return v3.norm(out);
        const other = rings[i === 0 ? 1 : i - 1][0];
        return [0, other > rings[i][0] ? -1 : 1, 0];
    };
    b.grid(rings.length, seg + 1, (i, j) => P(i, j % seg), (i, j) => N(i, j % seg), (i, j) => [j / seg * 4, rings[i][0] * 0.5]);
    return b;
}

/*
 * A groin vault over [x0, x1] x [z0, z1]: max of a barrel along z (pointed across x) and one along x (pointed
 * across z), springing at spring, rising rise. Four triangular webs, each a grid whose sides are the groins.
 */
export function groinVault(b, x0, x1, z0, z1, spring, rise, o = {}) {
    const p = o.pointed === undefined ? 0.6 : o.pointed;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    const nT = o.across || 48, nK = o.depth || 32;
    const h1 = (x) => spring + rise * pointed((x - cx) / hx, p);
    const h2 = (z) => spring + rise * pointed((z - cz) / hz, p);
    const n1 = (x) => v3.norm([rise * pointedSlope((x - cx) / hx, p) / hx, -1, 0]);
    const n2 = (z) => v3.norm([0, -1, rise * pointedSlope((z - cz) / hz, p) / hz]);
    // The two webs of the barrel along z (bases at z0 and z1), the two of the barrel along x (bases at x0 and x1)
    for (const end of [z0, z1]) {
        const P = (i, j) => { const t = j / nT, k = Math.min(i / nK, 0.999); const x = cx + (2 * t - 1) * hx * (1 - k), z = cz + (end - cz) * (1 - k); return [x, h1(x), z]; };
        b.grid(nK + 1, nT + 1, P, (i, j) => n1(P(i, j)[0]), (i, j) => { const q = P(i, j); return [q[0] * 0.5, q[2] * 0.5]; });
    }
    for (const end of [x0, x1]) {
        const P = (i, j) => { const t = j / nT, k = Math.min(i / nK, 0.999); const z = cz + (2 * t - 1) * hz * (1 - k), x = cx + (end - cx) * (1 - k); return [x, h2(z), z]; };
        b.grid(nK + 1, nT + 1, P, (i, j) => n2(P(i, j)[2]), (i, j) => { const q = P(i, j); return [q[0] * 0.5, q[2] * 0.5]; });
    }
    return { h1, h2 };
}

// The glass of an opening, in a frame, slightly behind the face (depth d): a fan, uv = (s, y) in the rectangle
export function openingGlass(b, f, h, d, rect) {
    const pts = h.outline();
    let cs = 0, cy = 0;
    for (const [s, y] of pts) { cs += s; cy += y; }
    cs /= pts.length; cy /= pts.length;
    const uv = (s, y) => [(s - rect[0]) / (rect[2] - rect[0]), 1 - (y - rect[1]) / (rect[3] - rect[1])];
    const c = b.vertex(at(f, cs, cy, d), f.n, uv(cs, cy));
    const first = b.vertexCount;
    for (const [s, y] of pts) b.vertex(at(f, s, y, d), f.n, uv(s, y));
    for (let i = 0; i < pts.length; i++) b.tri(c, first + i, first + (i + 1) % pts.length);
    return b;
}

// Points of an arc of circle in a frame (for sweeps): center (s, y), radius, from angle a0 to a1
export function arcPath(f, cs, cy, r, a0, a1, n, d = 0) {
    const out = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push(at(f, cs + Math.cos(a) * r, cy + Math.sin(a) * r, d)); }
    return out;
}
// The path of the head and jambs of an opening, in a frame (for its molding)
export function openingPath(f, h, d = 0, n = 32) {
    const pts = [];
    pts.push(at(f, h.s0, h.bottom(h.s0), d));
    for (let i = 0; i <= n; i++) { const s = h.s0 + (h.s1 - h.s0) * i / n; pts.push(at(f, s, h.top(s), d)); }
    pts.push(at(f, h.s1, h.bottom(h.s1), d));
    return pts;
}
export { at as framePoint };

// A flat cap of a lathe (a fan) at height y, facing up (up = 1) or down (-1)
export function latheCap(b, y, radius, o = {}, up = 1) {
    const seg = o.segments || 160, cx = o.cx || 0, cz = o.cz || 0;
    const c = b.vertex([cx, y, cz], [0, up, 0], [0, 0]);
    const first = b.vertexCount;
    for (let j = 0; j < seg; j++) {
        const a = j / seg * Math.PI * 2, r = radius(a);
        b.vertex([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r], [0, up, 0], [Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5]);
    }
    for (let j = 0; j < seg; j++) b.tri(c, first + j, first + (j + 1) % seg);
    return b;
}
// An octagon (for lathe): radius R across the flats
export const octagon = (R) => (a) => R / Math.cos(((a % (Math.PI / 4)) + Math.PI / 4) % (Math.PI / 4) - Math.PI / 8);
