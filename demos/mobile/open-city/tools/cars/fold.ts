/*
 * Fewer triangles for a vehicle: an edge is folded onto one of its ends, the one that changes the surface the least
 * (M. Garland's quadrics), and no vertex moves: each keeps the normal and the occlusion it was made with. What tells
 * two materials apart, or two parts, stays where it is; from far (LOOSE) only what tells two moving parts apart does.
 */
export interface Surface {
    readonly positions: Float64Array;
    readonly normals: Float64Array;
    /* What a vertex is a part of: nothing is folded from one into another */
    readonly tags: Uint32Array;
    readonly triangles: Uint32Array;
}

/* The levels of so many triangles and less may mix the materials, for a price in square meters, and close thin walls */
const LOOSE = 2400, MIX = 4e-3, JOINT = 15;
/* How much a turn of the normal counts next to a move of the surface, in square meters; how much a border does */
const TURN = 2.5e-4, BORDER = 12;

/* counts: how many triangles each level has, going down. weight: how much a tag matters */
export function fold({ positions: p, normals: m, tags, triangles }: Surface, counts: readonly number[], weight: (tag: number) => number): Uint32Array[] {
    const n = p.length / 3, tris = Uint32Array.from(triangles), alive = new Uint8Array(tris.length / 3).fill(1), q = new Float64Array(n * 10), area = new Float64Array(n);
    const around: number[][] = Array.from({ length: n }, () => []), stamp = new Uint32Array(n), gone = new Uint8Array(n), rim = new Uint8Array(n), heap = new Heap(), normal = [0, 0, 0];
    const plane = (i: number, a: number, b: number, c: number, d: number, s: number): void => {
        const o = i * 10;
        q[o] += s * a * a; q[o + 1] += s * a * b; q[o + 2] += s * a * c; q[o + 3] += s * a * d; q[o + 4] += s * b * b; q[o + 5] += s * b * c; q[o + 6] += s * b * d; q[o + 7] += s * c * c; q[o + 8] += s * c * d; q[o + 9] += s * d * d;
    };
    const face = (a: number, b: number, c: number): number => {
        const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2], vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1e-20;
        normal[0] = x / l; normal[1] = y / l; normal[2] = z / l;
        return l / 2;
    };
    const edges = new Map<number, number>();
    let left = tris.length / 3, loose = false;
    for (let t = 0; t < tris.length; t += 3) {
        const size = face(tris[t], tris[t + 1], tris[t + 2]), [x, y, z] = normal, a = tris[t] * 3, d = -(x * p[a] + y * p[a + 1] + z * p[a + 2]);
        for (let k = 0; k < 3; k++) {
            const i = tris[t + k], j = tris[t + (k + 1) % 3];
            plane(i, x, y, z, d, size); area[i] += size; around[i].push(t); edges.set(i * n + j, t);
        }
    }
    /* A border is held by a plane that stands on it: of an opening, or between two tags */
    for (const [key, t] of edges) {
        const i = Math.floor(key / n), j = key % n, other = edges.get(j * n + i);
        if (other !== undefined && tags[tris[t]] == tags[tris[other]] && tags[i] == tags[j]) continue;
        const size = face(tris[t], tris[t + 1], tris[t + 2]), [x, y, z] = normal, ex = p[j * 3] - p[i * 3], ey = p[j * 3 + 1] - p[i * 3 + 1], ez = p[j * 3 + 2] - p[i * 3 + 2], l = Math.hypot(ex, ey, ez) || 1e-20;
        const a = (ey * z - ez * y) / l, b = (ez * x - ex * z) / l, c = (ex * y - ey * x) / l, d = -(a * p[i * 3] + b * p[i * 3 + 1] + c * p[i * 3 + 2]);
        plane(i, a, b, c, d, size * BORDER); plane(j, a, b, c, d, size * BORDER);
        rim[i] = rim[j] = 1;
    }
    edges.clear();
    const push = (from: number, to: number): void => {
        const mixed = tags[from] != tags[to];
        if (mixed && !(loose && (tags[from] & JOINT) == (tags[to] & JOINT)) || !loose && rim[from] && !rim[to]) return;
        const o = from * 10, u = to * 10, x = p[to * 3], y = p[to * 3 + 1], z = p[to * 3 + 2], s = (k: number): number => q[o + k] + q[u + k];
        const e = s(0) * x * x + 2 * s(1) * x * y + 2 * s(2) * x * z + 2 * s(3) * x + s(4) * y * y + 2 * s(5) * y * z + 2 * s(6) * y + s(7) * z * z + 2 * s(8) * z + s(9);
        const turn = 1 - (m[from * 3] * m[to * 3] + m[from * 3 + 1] * m[to * 3 + 1] + m[from * 3 + 2] * m[to * 3 + 2]), l2 = (p[from * 3] - x) ** 2 + (p[from * 3 + 1] - y) ** 2 + (p[from * 3 + 2] - z) ** 2;
        heap.push((Math.max(0, e) + area[from] * turn * TURN + l2 * l2 * 1e-3 + (mixed ? area[from] * MIX : 0)) * weight(tags[from]), from, to, stamp[from] + stamp[to]);
    };
    const neighbors = (i: number): Set<number> => {
        const out = new Set<number>();
        for (const t of around[i]) if (alive[t / 3]) for (let k = 0; k < 3; k++) if (tris[t + k] != i) out.add(tris[t + k]);
        return out;
    };
    /* A fold that turns a triangle over, or that glues two sheets, is no fold */
    const possible = (from: number, to: number): boolean => {
        const a = neighbors(from), b = neighbors(to);
        let shared = 0;
        for (const i of a) if (b.has(i)) shared++;
        if (!loose && shared > 2 || !a.has(to)) return false;
        for (const t of around[from]) {
            if (!alive[t / 3]) continue;
            const v = [tris[t], tris[t + 1], tris[t + 2]];
            if (v.includes(to)) continue;
            face(v[0], v[1], v[2]);
            const [x, y, z] = normal, [i, j, k] = v.map((c) => (c == from ? to : c)), size = face(i, j, k);
            if (x * normal[0] + y * normal[1] + z * normal[2] < (loose ? 0 : 0.3) || size < 1e-9) return false;
        }
        return true;
    };
    const levels: Uint32Array[] = [];
    for (const count of counts) {
        heap.clear();
        loose = count <= LOOSE;
        for (let i = 0; i < n; i++) if (!gone[i]) for (const j of neighbors(i)) push(i, j);
        while (left > count && heap.size) {
            const [from, to, when] = heap.pop();
            if (when != stamp[from] + stamp[to] || gone[from] || gone[to] || !possible(from, to)) continue;
            for (const t of around[from]) {
                if (!alive[t / 3]) continue;
                if (tris[t] == to || tris[t + 1] == to || tris[t + 2] == to) { alive[t / 3] = 0; left--; continue; }
                for (let k = 0; k < 3; k++) if (tris[t + k] == from) tris[t + k] = to;
                around[to].push(t);
            }
            around[to] = around[to].filter((t) => alive[t / 3]);
            around[from] = []; gone[from] = 1; stamp[to]++; area[to] += area[from];
            for (let k = 0; k < 10; k++) q[to * 10 + k] += q[from * 10 + k];
            for (const i of neighbors(to)) { push(to, i); push(i, to); }
        }
        levels.push(tris.filter((_, i) => alive[Math.floor(i / 3)]));
    }
    return levels;
}

/* The folds, the cheapest first; some are out of date, which their stamps tell */
class Heap {
    size = 0;
    private readonly items: [number, number, number, number][] = [];

    clear(): void { this.size = 0; }

    push(cost: number, from: number, to: number, when: number): void {
        const { items } = this, item: [number, number, number, number] = [cost, from, to, when];
        let i = this.size++;
        while (i) {
            const up = i - 1 >> 1;
            if (items[up][0] <= cost) break;
            items[i] = items[up];
            i = up;
        }
        items[i] = item;
    }

    pop(): [number, number, number] {
        const { items } = this, [, from, to, when] = items[0], last = items[--this.size];
        let i = 0;
        for (;;) {
            let c = 2 * i + 1;
            if (c >= this.size) break;
            if (c + 1 < this.size && items[c + 1][0] < items[c][0]) c++;
            if (items[c][0] >= last[0]) break;
            items[i] = items[c];
            i = c;
        }
        items[i] = last;
        return [from, to, when];
    }
}
