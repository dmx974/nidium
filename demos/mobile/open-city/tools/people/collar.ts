/*
 * Which heads go on which bodies: the neck of a head ends somewhere, and the collar of the body has to be over that all
 * around it, or there is a hole between the two. So that more of them do, the neck of each head is made longer.
 */
import type { Shape, Topology } from "./bodies.ts";
import type { V3 } from "./quat.ts";

const PARTS = 24;

/* Around the neck, the lowest (or the highest) place of the open edge of a mesh; NaN where it has none */
export function edgeOf(positions: ArrayLike<number>, triangles: ArrayLike<number>, neck: V3, lowest: boolean): number[] {
    const names = new Map<string, number>(), at: V3[] = [], place = (i: number): number => {
        const p = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]] as const, key = p.map((v) => Math.round(v * 2000)).join();
        let name = names.get(key);
        if (name === undefined) { names.set(key, name = at.length); at.push([...p]); }
        return name;
    };
    const edges = new Map<string, [number, number, number]>(), out: number[] = Array(PARTS).fill(NaN);
    for (let t = 0; t < triangles.length; t++) {
        const a = place(triangles[t]), b = place(triangles[t % 3 == 2 ? t - 2 : t + 1]), key = a < b ? `${a} ${b}` : `${b} ${a}`, known = edges.get(key);
        if (known) known[2]++; else edges.set(key, [a, b, 1]);
    }
    for (const [a, b, faces] of edges.values()) {
        if (faces != 1) continue;
        for (let s = 0; s <= 1; s += 0.2) {
            const [x, y, z] = [0, 1, 2].map((k) => at[a][k] + (at[b][k] - at[a][k]) * s), dx = x - neck[0], dz = z - neck[2];
            if (Math.hypot(dx, dz) > 0.22 || y < neck[1] - 0.26 || y > neck[1] + 0.16) continue;
            const part = Math.floor((Math.atan2(dx, dz) / (2 * Math.PI) + 0.5) * PARTS) % PARTS;
            if (!(lowest ? out[part] < y : out[part] > y)) out[part] = y;
        }
    }
    return out;
}

/* How far the skin of the head ends over the collar at worst (m), where it doesn't go as low as the head made for this body */
export const gapOf = (head: readonly number[], collar: readonly number[], own: readonly number[]): number => Math.max(...head.map((y, i) => Number.isNaN(y - collar[i]) ? -1 : Math.min(y - collar[i], Number.isNaN(own[i]) ? 1 : y - own[i])));

/* The skin goes on straight down from where it ended, a little inside: what a wider collar shows is a neck */
export function longer(topology: Topology, shape: Shape, neck: V3, by: number): { topology: Topology; shape: Shape } {
    const { positions: p } = shape, [triangles] = topology.levels, edges = new Map<string, { a: number; b: number; faces: number }>();
    const place = (i: number): string => `${Math.round(p[i * 3] * 2000)},${Math.round(p[i * 3 + 1] * 2000)},${Math.round(p[i * 3 + 2] * 2000)}`;
    for (let t = 0; t < triangles.length; t++) {
        const a = triangles[t], b = triangles[t % 3 == 2 ? t - 2 : t + 1], from = place(a), to = place(b), key = from < to ? `${from} ${to}` : `${to} ${from}`, known = edges.get(key);
        if (known) known.faces++; else edges.set(key, { a, b, faces: 1 });
    }
    const lower = new Map<number, number>(), origin: number[] = [], more: number[] = [], count = topology.uv.length / 2;
    const under = (i: number): number => { let at = lower.get(i); if (at === undefined) { lower.set(i, at = count + origin.length); origin.push(i); } return at; };
    for (const { a, b, faces } of edges.values()) {
        const y = (p[a * 3 + 1] + p[b * 3 + 1]) / 2, x = (p[a * 3] + p[b * 3]) / 2, z = (p[a * 3 + 2] + p[b * 3 + 2]) / 2;
        if (faces != 1 || Math.hypot(x - neck[0], z - neck[2]) > 0.22 || y < neck[1] - 0.26 || y > neck[1] + 0.10) continue;
        more.push(b, a, under(a), b, under(a), under(b));
    }
    const grown = <T extends Float32Array | Uint8Array>(list: T, of: number, change?: (values: number[]) => number[]): T => {
        const out = new (list.constructor as new (n: number) => T)((count + origin.length) * of);
        out.set(list);
        origin.forEach((from, i) => { const values = [...list.subarray(from * of, from * of + of)]; out.set(change ? change(values) : values, (count + i) * of); });
        return out;
    };
    return {
        topology: { ...topology, uv: grown(topology.uv, 2), joints: grown(topology.joints, 4), weights: grown(topology.weights, 4), levels: [Uint32Array.from([...triangles, ...more])] },
        shape: { positions: grown(p, 3, ([x, y, z]) => [neck[0] + (x - neck[0]) * 0.97, y - by, neck[2] + (z - neck[2]) * 0.97]), normals: grown(shape.normals, 3) }
    };
}
