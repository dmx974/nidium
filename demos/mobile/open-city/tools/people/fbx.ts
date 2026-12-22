/*
 * Reads what a character needs of a binary FBX file: its meshes, their materials, the bones and who follows which.
 * The file is data from elsewhere: only numbers and names are taken out of it.
 */
import { inflateSync } from "node:zlib";

type Value = number | string | boolean | Float64Array | Int32Array | Uint8Array;
export interface FbxNode { name: string; values: Value[]; children: FbxNode[] }

export function parseFbx(data: Uint8Array<ArrayBuffer>): FbxNode[] {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength), text = (at: number, n: number): string => new TextDecoder("latin1").decode(data.subarray(at, at + n));
    if (text(0, 18) != "Kaydara FBX Binary") throw new Error("This isn't a binary FBX file");
    const wide = view.getUint32(23, true) >= 7500, long = (at: number): number => wide ? Number(view.getBigUint64(at, true)) : view.getUint32(at, true), size = wide ? 8 : 4;
    const array = (at: number, item: number): [Uint8Array<ArrayBuffer>, number, number] => {
        const n = view.getUint32(at, true), packed = view.getUint32(at + 4, true), bytes = view.getUint32(at + 8, true), raw = new Uint8Array(data.subarray(at + 12, at + 12 + bytes));
        /* A copy: the slice of a Buffer is a view of a memory that is used again */
        return [packed ? new Uint8Array(inflateSync(raw)) : raw.slice(0, n * item), n, at + 12 + bytes];
    };
    const node = (start: number): [FbxNode | null, number] => {
        const end = long(start), count = long(start + size), length = data[start + size * 3];
        let at = start + size * 3 + 1;
        if (!end) return [null, at + length];
        const out: FbxNode = { name: text(at, length), values: [], children: [] };
        at += length;
        for (let i = 0; i < count; i++) {
            const kind = String.fromCharCode(data[at++]);
            if (kind == "Y") { out.values.push(view.getInt16(at, true)); at += 2; }
            else if (kind == "C") out.values.push(data[at++] != 0);
            else if (kind == "I") { out.values.push(view.getInt32(at, true)); at += 4; }
            else if (kind == "F") { out.values.push(view.getFloat32(at, true)); at += 4; }
            else if (kind == "D") { out.values.push(view.getFloat64(at, true)); at += 8; }
            else if (kind == "L") { out.values.push(Number(view.getBigInt64(at, true))); at += 8; }
            else if (kind == "S" || kind == "R") { const n = view.getUint32(at, true); out.values.push(kind == "S" ? text(at + 4, n) : data.subarray(at + 4, at + 4 + n)); at += 4 + n; }
            else if (kind == "d" || kind == "f" || kind == "i" || kind == "l" || kind == "b") {
                const [raw, n, next] = array(at, kind == "d" || kind == "l" ? 8 : kind == "b" ? 1 : 4);
                out.values.push(kind == "d" ? new Float64Array(raw.buffer, 0, n) : kind == "f" ? new Float64Array(new Float32Array(raw.buffer, 0, n)) : kind == "i" ? new Int32Array(raw.buffer, 0, n) : kind == "l" ? new Float64Array(Array.from(new BigInt64Array(raw.buffer, 0, n), Number)) : raw);
                at = next;
            } else throw new Error(`A value of an unknown kind in the FBX file: ${kind}`);
        }
        while (at < end) { const [child, next] = node(at); at = next; if (!child) break; out.children.push(child); }
        return [out, end];
    };
    const nodes: FbxNode[] = [];
    for (let at = 27; at < data.length - 170;) { const [one, next] = node(at); if (!one) break; nodes.push(one); at = next; }
    return nodes;
}

export const child = (node: FbxNode | undefined, name: string): FbxNode | undefined => node?.children.find((c) => c.name == name);
export const property = (node: FbxNode, name: string): Value[] | undefined => child(node, "Properties70")?.children.find((p) => p.values[0] == name)?.values.slice(4);

/* What is connected to what: the objects of a file by their numbers */
export class FbxScene {
    readonly objects = new Map<number, FbxNode>();
    private readonly under = new Map<number, number[]>();
    private readonly over = new Map<number, number[]>();
    constructor(readonly nodes: FbxNode[]) {
        for (const object of nodes.find((n) => n.name == "Objects")!.children) this.objects.set(object.values[0] as number, object);
        for (const { values: [, a, b] } of nodes.find((n) => n.name == "Connections")!.children) {
            (this.under.get(b as number) || this.under.set(b as number, []).get(b as number)!).push(a as number);
            (this.over.get(a as number) || this.over.set(a as number, []).get(a as number)!).push(b as number);
        }
    }
    static nameOf(node: FbxNode): string { return (node.values[1] as string).split("\0")[0]; }
    all(kind: string, sort?: string): FbxNode[] { return [...this.objects.values()].filter((o) => o.name == kind && (!sort || o.values[2] == sort)); }
    below(node: FbxNode, kind?: string): FbxNode[] { return (this.under.get(node.values[0] as number) || []).map((id) => this.objects.get(id)!).filter((o) => o && (!kind || o.name == kind)); }
    above(node: FbxNode, kind?: string): FbxNode[] { return (this.over.get(node.values[0] as number) || []).map((id) => this.objects.get(id)!).filter((o) => o && (!kind || o.name == kind)); }
}
