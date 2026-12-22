/*
 * The levels of the vehicles as they are kept in assets/cars.bin, which tools/cars makes: all the vertices, in the
 * layout of src/gpu/solid/mesher.ts, then all the indices, of 16 bits, counted from the first vertex of their type.
 */
import { SOLID_STRIDE } from "../../solid/mesher.ts";
import type { SolidRange } from "../../solid/mesher.ts";

/* With all of the parts; then to be seen from further and further */
export const KEPT = 5;

export interface KeptType {
    readonly base: number;
    /* Its indices are the ones of what is opaque, then the ones of the glass */
    readonly levels: readonly SolidRange[];
}
export interface CarFile { readonly types: readonly KeptType[]; readonly vertices: Uint8Array<ArrayBuffer>; readonly indices: Uint16Array<ArrayBuffer> }

const MAGIC = 0x53524143;          /* CARS */
const VERSION = 1, HEAD = 5, RECORD = 1 + KEPT * 3;

export function packCars({ types, vertices, indices }: CarFile): ArrayBuffer {
    const head = (HEAD + types.length * RECORD) * 4, out = new ArrayBuffer(head + vertices.length + Math.ceil(indices.length / 2) * 4), u = new Uint32Array(out);
    u.set([MAGIC, VERSION, types.length, vertices.length, indices.length]);
    types.forEach(({ base, levels }, i) => u.set([base, ...levels.flatMap(({ first, count, glass }) => [first, count, glass])], HEAD + i * RECORD));
    new Uint8Array(out).set(vertices, head);
    new Uint16Array(out, head + vertices.length, indices.length).set(indices);
    return out;
}

export function readCars(file: ArrayBuffer): CarFile {
    const [magic, version, count, bytes, indices] = new Uint32Array(file, 0, HEAD);
    if (magic != MAGIC || version != VERSION || bytes % SOLID_STRIDE) throw new Error("assets/cars.bin is of another version: see tools/cars");
    const u = new Uint32Array(file, HEAD * 4, count * RECORD), head = (HEAD + count * RECORD) * 4;
    const types = Array.from({ length: count }, (_, i): KeptType => {
        const at = i * RECORD;
        return { base: u[at], levels: Array.from({ length: KEPT }, (_, k) => ({ first: u[at + 1 + k * 3], count: u[at + 2 + k * 3], glass: u[at + 3 + k * 3] })) };
    });
    return { types, vertices: new Uint8Array(file, head, bytes), indices: new Uint16Array(file, head + bytes, indices) };
}
