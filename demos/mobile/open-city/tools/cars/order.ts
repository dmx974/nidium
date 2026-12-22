/*
 * The order of the triangles, for a GPU that remembers the last vertices it worked out: next is the triangle that has the
 * most of them (T. Forsyth). A triangle keeps its first vertex: its material is the one of that vertex.
 */
const CACHE = 24;

export function ordered(list: Uint32Array): Uint32Array {
    const count = list.length / 3, around = new Map<number, number[]>(), used = new Uint8Array(count), out = new Uint32Array(list.length);
    list.forEach((v, i) => { const t = around.get(v); if (t) t.push(Math.floor(i / 3)); else around.set(v, [Math.floor(i / 3)]); });
    const left = new Map([...around].map(([v, t]) => [v, t.length]));
    let cache: number[] = [], next = 0;
    const score = (v: number): number => {
        const at = cache.indexOf(v);
        return (at < 0 ? 0 : at < 3 ? 0.75 : (1 - (at - 3) / (CACHE - 3)) ** 1.5) + 2 / Math.sqrt(left.get(v)!);
    };
    for (let k = 0; k < count; k++) {
        let best = -1, most = -1;
        for (const v of cache) for (const t of around.get(v)!) {
            if (used[t]) continue;
            const s = score(list[t * 3]) + score(list[t * 3 + 1]) + score(list[t * 3 + 2]);
            if (s > most) { most = s; best = t; }
        }
        if (best < 0) { while (used[next]) next++; best = next; }
        used[best] = 1;
        const three = [list[best * 3], list[best * 3 + 1], list[best * 3 + 2]];
        out.set(three, k * 3);
        for (const v of three) left.set(v, left.get(v)! - 1);
        cache = [...three, ...cache.filter((v) => !three.includes(v))].slice(0, CACHE);
    }
    return out;
}
