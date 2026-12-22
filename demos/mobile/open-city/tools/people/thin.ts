/*
 * Fewer triangles: an edge is folded onto one of its ends, the one that changes the surface the least (M. Garland's
 * quadrics). No vertex moves, so each level is only another list of triangles over the same vertices.
 */
export interface Mesh { positions: Float64Array; triangles: Uint32Array }

export interface Thinning {
    /* How many triangles each level has, the most detailed first */
    counts: readonly number[];
    /* How much a place matters: 1 for most of a body, more for the eyes and the mouth */
    weight?: (x: number, y: number, z: number) => number;
    /* The longest edge at a level, in meters */
    /* Nothing on an open edge goes: the other side of a seam has the same places */
    seams?: boolean;
    longest?: (x: number, y: number, z: number, level: number) => number;
}

export function thin({ positions: p, triangles: source }: Mesh, { counts, weight, longest, seams }: Thinning): Uint32Array[] {
    const n = p.length / 3, tris = Uint32Array.from(source), alive = new Uint8Array(tris.length / 3).fill(1), q = new Float64Array(n * 10), around: number[][] = Array.from({ length: n }, () => []), stamp = new Uint32Array(n), w = new Float64Array(n).fill(1), gone = new Uint8Array(n);
    if (weight) for (let i = 0; i < n; i++) w[i] = weight(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    const plane = (i: number, a: number, b: number, c: number, d: number, s: number): void => { const o = i * 10; q[o] += s * a * a; q[o + 1] += s * a * b; q[o + 2] += s * a * c; q[o + 3] += s * a * d; q[o + 4] += s * b * b; q[o + 5] += s * b * c; q[o + 6] += s * b * d; q[o + 7] += s * c * c; q[o + 8] += s * c * d; q[o + 9] += s * d * d; };
    const normal = [0, 0, 0], face = (a: number, b: number, c: number): number => {
        const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2], vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1e-20;
        normal[0] = x / l; normal[1] = y / l; normal[2] = z / l; return l / 2;
    };
    const edges = new Map<number, number>();
    let left = tris.length / 3;
    for (let t = 0; t < tris.length; t += 3) {
        const area = face(tris[t], tris[t + 1], tris[t + 2]), [x, y, z] = normal, a = tris[t] * 3, d = -(x * p[a] + y * p[a + 1] + z * p[a + 2]);
        for (let k = 0; k < 3; k++) { const i = tris[t + k], j = tris[t + (k + 1) % 3]; plane(i, x, y, z, d, area); around[i].push(t); edges.set(i * n + j, t); }
    }
    /* An open edge stays where it is */
    const border = new Uint8Array(n);
    for (const [key, t] of edges) {
        const i = Math.floor(key / n), j = key % n;
        if (edges.has(j * n + i)) continue;
        const area = face(tris[t], tris[t + 1], tris[t + 2]), [x, y, z] = normal, ex = p[j * 3] - p[i * 3], ey = p[j * 3 + 1] - p[i * 3 + 1], ez = p[j * 3 + 2] - p[i * 3 + 2], l = Math.hypot(ex, ey, ez) || 1e-20;
        const a = (ey * z - ez * y) / l, b = (ez * x - ex * z) / l, c = (ex * y - ey * x) / l, d = -(a * p[i * 3] + b * p[i * 3 + 1] + c * p[i * 3 + 2]);
        plane(i, a, b, c, d, area * 20); plane(j, a, b, c, d, area * 20); border[i] = border[j] = 1;
    }
    edges.clear();
    let level = 0;
    const cost = (from: number, to: number): number => {
        const o = from * 10, u = to * 10, x = p[to * 3], y = p[to * 3 + 1], z = p[to * 3 + 2], s = (k: number): number => q[o + k] + q[u + k];
        const e = s(0) * x * x + 2 * s(1) * x * y + 2 * s(2) * x * z + 2 * s(3) * x + s(4) * y * y + 2 * s(5) * y * z + 2 * s(6) * y + s(7) * z * z + 2 * s(8) * z + s(9);
        const l2 = (p[from * 3] - x) ** 2 + (p[from * 3 + 1] - y) ** 2 + (p[from * 3 + 2] - z) ** 2, most = longest ? longest(x, y, z, level) : 1;
        if (border[from] && (seams || !border[to])) return Infinity;
        return (Math.max(0, e) + l2 * l2 * 2e-3) * w[from] ** 2 * (l2 > most * most ? 1e4 : 1);
    };
    /* A heap of folds: some are out of date, which their stamps tell */
    let size = 0, room = 1 << 20, keys = new Float64Array(room), froms = new Uint32Array(room), tos = new Uint32Array(room), when = new Uint32Array(room);
    const push = (from: number, to: number): void => {
        const c = cost(from, to);
        if (c === Infinity) return;
        if (size == room) { room *= 2; const grow = <T extends Float64Array | Uint32Array>(a: T, b: T): T => { b.set(a as never); return b; }; keys = grow(keys, new Float64Array(room)); froms = grow(froms, new Uint32Array(room)); tos = grow(tos, new Uint32Array(room)); when = grow(when, new Uint32Array(room)); }
        let i = size++;
        while (i) { const up = i - 1 >> 1; if (keys[up] <= c) break; keys[i] = keys[up]; froms[i] = froms[up]; tos[i] = tos[up]; when[i] = when[up]; i = up; }
        keys[i] = c; froms[i] = from; tos[i] = to; when[i] = stamp[from] + stamp[to];
    };
    const pop = (): void => {
        const k = keys[--size], f = froms[size], t = tos[size], s = when[size];
        let i = 0;
        for (;;) { let c = 2 * i + 1; if (c >= size) break; if (c + 1 < size && keys[c + 1] < keys[c]) c++; if (keys[c] >= k) break; keys[i] = keys[c]; froms[i] = froms[c]; tos[i] = tos[c]; when[i] = when[c]; i = c; }
        keys[i] = k; froms[i] = f; tos[i] = t; when[i] = s;
    };
    const neighbors = (i: number): Set<number> => { const out = new Set<number>(); for (const t of around[i]) if (alive[t / 3]) for (let k = 0; k < 3; k++) if (tris[t + k] != i) out.add(tris[t + k]); return out; };
    const fill = (): void => { size = 0; for (let i = 0; i < n; i++) if (!gone[i]) for (const j of neighbors(i)) push(i, j); };
    const levels: Uint32Array[] = [], keep = (): void => { const out: number[] = []; for (let t = 0; t < tris.length; t += 3) if (alive[t / 3]) out.push(tris[t], tris[t + 1], tris[t + 2]); levels.push(new Uint32Array(out)); };
    for (; level < counts.length; level++) {
        fill();
        while (left > counts[level] && size) {
            const from = froms[0], to = tos[0], fresh = when[0] == stamp[from] + stamp[to] && !gone[from] && !gone[to];
            pop();
            if (!fresh) continue;
            const a = neighbors(from), b = neighbors(to);
            let shared = 0, bad = false;
            for (const i of a) if (b.has(i)) shared++;
            if (shared > 2 || !a.has(to)) continue;
            for (const t of around[from]) {
                if (!alive[t / 3]) continue;
                const v = [tris[t], tris[t + 1], tris[t + 2]];
                if (v.includes(to)) continue;
                face(v[0], v[1], v[2]);
                const [x, y, z] = normal, area = face(...v.map((i) => i == from ? to : i) as [number, number, number]);
                if (x * normal[0] + y * normal[1] + z * normal[2] < 0.35 || area < 1e-13) { bad = true; break; }
            }
            if (bad) continue;
            for (const t of around[from]) {
                if (!alive[t / 3]) continue;
                if (tris[t] == to || tris[t + 1] == to || tris[t + 2] == to) { alive[t / 3] = 0; left--; continue; }
                for (let k = 0; k < 3; k++) if (tris[t + k] == from) tris[t + k] = to;
                around[to].push(t);
            }
            around[to] = around[to].filter((t) => alive[t / 3]);
            around[from] = []; gone[from] = 1; stamp[to]++;
            for (let k = 0; k < 10; k++) q[to * 10 + k] += q[from * 10 + k];
            for (const i of neighbors(to)) { push(to, i); push(i, to); }
        }
        keep();
    }
    return levels;
}

/* Only the vertices that a level still has */
export function compact(mesh: Mesh, levels: readonly Uint32Array[]): { positions: Float64Array; levels: Uint32Array[] } {
    const names = new Map<number, number>(), positions: number[] = [];
    const out = levels.map((list) => list.map((i) => {
        let name = names.get(i);
        if (name === undefined) { names.set(i, name = names.size); positions.push(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]); }
        return name;
    }));
    return { positions: new Float64Array(positions), levels: out };
}
