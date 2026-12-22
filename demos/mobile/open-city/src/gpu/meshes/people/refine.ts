/*
 * More triangles for who is seen from near, made from the ones of the file when the game starts: an edge that is long
 * and bends is cut in two, and its middle goes where the normals of its ends say the surface is (the curved triangles of
 * A. Vlachos). Both sides of a seam cut the same edges at the same places. Around a joint the edges are cut too, for the
 * elbow to be round once it's bent.
 *
 * A part takes up to 50 ms where JS isn't compiled (iOS): it's a generator, which stops every half a millisecond or so for
 * who runs it to go on at the next frame.
 */
import { REACH, VERTEX_BYTES } from "./body-file.ts";

export interface Refining {
    /* An edge under this many meters stays whole */
    readonly longest: number;
    /* What the normals of its ends must have between them (degrees), but for the ones four times longer */
    readonly bend: number;
    /* The same as longest where the ends don't follow the same bones */
    readonly joint: number;
    readonly passes: number;
}
export interface Mesh { readonly vertices: Uint8Array<ArrayBuffer>; readonly indices: Uint16Array<ArrayBuffer> }

const EMPTY = -1, TO_METERS = REACH / 32767;

/* Pairs of numbers, and one for each */
class Pairs {
    private readonly mask: number;
    private readonly a: Int32Array; private readonly b: Int32Array; readonly value: Int32Array;
    constructor(most: number) {
        const size = 1 << 32 - Math.clz32(most * 2);
        this.mask = size - 1;
        this.a = new Int32Array(size).fill(EMPTY); this.b = new Int32Array(size); this.value = new Int32Array(size);
    }
    /* Where a pair is, in any order: ~place when it wasn't there, and it is from now on */
    find(p: number, q: number): number {
        const lo = p < q ? p : q, hi = p < q ? q : p;
        let i = (Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b)) >>> 7 & this.mask;
        while (this.a[i] != EMPTY) {
            if (this.a[i] == lo && this.b[i] == hi) return i;
            i = i + 1 & this.mask;
        }
        this.a[i] = lo; this.b[i] = hi;
        return ~i;
    }
}

function grown<T extends Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer> | Int32Array<ArrayBuffer>>(list: T, size: number): T {
    if (list.length >= size) return list;
    const out = new (list.constructor as new (n: number) => T)(size);
    out.set(list as never);
    return out;
}

/* How many vertices, and triangles, between two stops */
const VERTICES = 128, TRIANGLES = 48 * 3;

export function* refining({ vertices, indices }: Mesh, { longest, bend, joint, passes }: Refining): Generator<void, Mesh, void> {
    const straight = Math.cos(bend * Math.PI / 180), first = vertices.length / VERTEX_BYTES;
    const words = new Int16Array(vertices.buffer, vertices.byteOffset, vertices.length / 2), marks = new Uint16Array(vertices.buffer, vertices.byteOffset, vertices.length / 2);
    /* Places (3), normals (3), pictures (2); bones (4) and weights (4) */
    let shape = new Float32Array(first * 8), held = new Uint8Array(first * 8), place = new Int32Array(first), count = first, places = 0;
    const known = new Map<number, number>();
    for (let i = 0; i < first; i++) {
        if (i % VERTICES == 0) yield;
        const w = i * VERTEX_BYTES / 2, o = i * 8, x = words[w], y = words[w + 1], z = words[w + 2], key = ((x + 32768) * 65536 + y + 32768) * 65536 + z + 32768;
        shape[o] = x * TO_METERS; shape[o + 1] = y * TO_METERS; shape[o + 2] = z * TO_METERS;
        let nx = words[w + 4] / 32767, ny = words[w + 5] / 32767;
        const nz = 1 - Math.abs(nx) - Math.abs(ny), fold = Math.max(-nz, 0);
        nx += nx >= 0 ? -fold : fold; ny += ny >= 0 ? -fold : fold;
        const l = Math.hypot(nx, ny, nz) || 1;
        shape[o + 3] = nx / l; shape[o + 4] = ny / l; shape[o + 5] = nz / l; shape[o + 6] = marks[w + 6]; shape[o + 7] = marks[w + 7];
        for (let k = 0; k < 8; k++) held[o + k] = vertices[i * VERTEX_BYTES + 16 + k];
        let at = known.get(key);
        if (at === undefined) known.set(key, at = places++);
        place[i] = at;
    }
    let triangles = new Int32Array(indices), size = triangles.length;
    const bones = new Int32Array(8), much = new Float32Array(8);

    for (let pass = 0; pass < passes; pass++) {
        /* One normal a place, whatever the seams that pass there */
        const n = new Float32Array(places * 3);
        for (let i = 0; i < count; i++) { if (i % 1024 == 0) yield; const o = place[i] * 3, s = i * 8 + 3; n[o] += shape[s]; n[o + 1] += shape[s + 1]; n[o + 2] += shape[s + 2]; }
        for (let o = 0; o < n.length; o += 3) { if (o % 3072 == 0) yield; const l = Math.sqrt(n[o] * n[o] + n[o + 1] * n[o + 1] + n[o + 2] * n[o + 2]), k = l > 0.3 ? 1 / l : 0; n[o] *= k; n[o + 1] *= k; n[o + 2] *= k; }
        const edges = new Pairs(size), sides = new Pairs(size), out = new Int32Array(size * 4), m = [0, 0, 0];
        let made = 0;
        const cut = (a: number, b: number): number => {
            const slot = edges.find(a, b);
            if (slot >= 0) return edges.value[slot];
            const pa = a * 8, pb = b * 8, na = place[a] * 3, nb = place[b] * 3, dx = shape[pb] - shape[pa], dy = shape[pb + 1] - shape[pa + 1], dz = shape[pb + 2] - shape[pa + 2], length = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const cos = n[na] * n[nb] + n[na + 1] * n[nb + 1] + n[na + 2] * n[nb + 2];
            let middle = -1;
            if (length > longest && (cos < straight || length > longest * 4) || length > joint && differ(held, pa, pb) > 40) {
                middle = count++;
                if (count > place.length) { shape = grown(shape, count * 16); held = grown(held, shape.length); place = grown(place, shape.length / 8); }
                const o = middle * 8, side = sides.find(place[a], place[b]);
                if (side < 0) sides.value[~side] = places++;
                place[middle] = sides.value[side < 0 ? ~side : side];
                /* Two normals that look away from each other are the two sides of something thin */
                const wa = cos > 0 ? dx * n[na] + dy * n[na + 1] + dz * n[na + 2] : 0, wb = cos > 0 ? -(dx * n[nb] + dy * n[nb + 1] + dz * n[nb + 2]) : 0;
                const x = shape[pa + 3] + shape[pb + 3], y = shape[pa + 4] + shape[pb + 4], z = shape[pa + 5] + shape[pb + 5], l = Math.sqrt(x * x + y * y + z * z) || 1;
                for (let k = 0; k < 3; k++) shape[o + k] = (shape[pa + k] + shape[pb + k]) / 2 - (wa * n[na + k] + wb * n[nb + k]) / 8;
                if (l > 0.1) { shape[o + 3] = x / l; shape[o + 4] = y / l; shape[o + 5] = z / l; }
                else for (let k = 3; k < 6; k++) shape[o + k] = shape[pa + k];
                shape[o + 6] = (shape[pa + 6] + shape[pb + 6]) / 2; shape[o + 7] = (shape[pa + 7] + shape[pb + 7]) / 2;
                between(held, pa, pb, o, bones, much);
            }
            return edges.value[~slot] = middle;
        };
        for (let t = 0; t < size; t += 3) {
            if (t % TRIANGLES == 0) yield;
            const v0 = triangles[t], v1 = triangles[t + 1], v2 = triangles[t + 2];
            m[0] = cut(v0, v1); m[1] = cut(v1, v2); m[2] = cut(v2, v0);
            const cuts = +(m[0] >= 0) + +(m[1] >= 0) + +(m[2] >= 0);
            if (!cuts) { out[made++] = v0; out[made++] = v1; out[made++] = v2; continue; }
            if (cuts == 3) { out[made++] = v0; out[made++] = m[0]; out[made++] = m[2]; out[made++] = m[0]; out[made++] = v1; out[made++] = m[1]; out[made++] = m[2]; out[made++] = m[1]; out[made++] = v2; out[made++] = m[0]; out[made++] = m[1]; out[made++] = m[2]; continue; }
            /* Turned so that the first edge is cut, and the last one isn't */
            let r = 0;
            while (m[r] < 0 || m[(r + 2) % 3] >= 0) r++;
            const a = triangles[t + r], b = triangles[t + (r + 1) % 3], c = triangles[t + (r + 2) % 3], ab = m[r], bc = m[(r + 1) % 3];
            if (bc < 0) { out[made++] = a; out[made++] = ab; out[made++] = c; out[made++] = ab; out[made++] = b; out[made++] = c; }
            else { out[made++] = ab; out[made++] = b; out[made++] = bc; out[made++] = a; out[made++] = ab; out[made++] = bc; out[made++] = a; out[made++] = bc; out[made++] = c; }
        }
        /* The numbers of the vertices are kept on 16 bits */
        if (made == size || count > 0xffff) break;
        triangles = out; size = made;
    }

    const used = size == indices.length ? first : count, bytes = new Uint8Array(used * VERTEX_BYTES), s16 = new Int16Array(bytes.buffer), u16 = new Uint16Array(bytes.buffer);
    bytes.set(vertices);
    for (let i = first; i < used; i++) {
        if (i % VERTICES == 0) yield;
        const w = i * VERTEX_BYTES / 2, o = i * 8, x = shape[o + 3], y = shape[o + 4], z = shape[o + 5], l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1, u = x / l, v = y / l;
        for (let k = 0; k < 3; k++) s16[w + k] = Math.round(shape[o + k] / TO_METERS);
        s16[w + 4] = Math.round((z < 0 ? (1 - Math.abs(v)) * (u < 0 ? -1 : 1) : u) * 32767); s16[w + 5] = Math.round((z < 0 ? (1 - Math.abs(u)) * (v < 0 ? -1 : 1) : v) * 32767);
        u16[w + 6] = shape[o + 6]; u16[w + 7] = shape[o + 7];
        for (let k = 0; k < 8; k++) bytes[i * VERTEX_BYTES + 16 + k] = held[o + k];
    }
    return { vertices: bytes, indices: new Uint16Array(triangles.subarray(0, size)) };
}

/* How much two vertices don't follow the same bones: 0 to 255 */
function differ(held: Uint8Array, a: number, b: number): number {
    let same = 0;
    for (let i = 0; i < 4; i++) {
        const w = held[a + 4 + i];
        if (!w) continue;
        for (let k = 0; k < 4; k++) if (held[b + k] == held[a + i]) { same += Math.min(w, held[b + 4 + k]); break; }
    }
    return 255 - same;
}

/* The four bones that matter the most to who is between two vertices */
function between(held: Uint8Array, a: number, b: number, to: number, bones: Int32Array, much: Float32Array): void {
    let n = 0;
    for (let v = a; ; v = b) {
        for (let k = 0; k < 4; k++) {
            const w = held[v + 4 + k];
            if (!w) continue;
            let i = 0;
            while (i < n && bones[i] != held[v + k]) i++;
            if (i == n) { bones[n] = held[v + k]; much[n++] = 0; }
            much[i] += w;
        }
        if (v == b) break;
    }
    let sum = 0, left = 255;
    for (let k = 0; k < Math.min(4, n); k++) {
        let best = k;
        for (let i = k + 1; i < n; i++) if (much[i] > much[best]) best = i;
        const bone = bones[best], w = much[best];
        bones[best] = bones[k]; much[best] = much[k]; bones[k] = bone; much[k] = w; sum += w;
    }
    for (let k = 3; k >= 0; k--) {
        const w = k < n ? k ? Math.round(much[k] / sum * 255) : left : 0;
        held[to + k] = k < n ? bones[k] : 0; held[to + 4 + k] = w; left -= w;
    }
}
