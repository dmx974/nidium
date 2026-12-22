/*
 * From meshes to the file of the bodies (src/gpu/meshes/people/body-file.ts says what is in it).
 */
import { BONES, BONE_PARENT, Bone } from "../../src/animation/skeleton.ts";
import { BONE_FLOATS, REACH, VERTEX_BYTES, packBodies } from "../../src/gpu/meshes/people/body-file.ts";
import type { Face, Look, Material, Named, Part } from "../../src/gpu/meshes/people/body-file.ts";
import { lerp } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";

/* What a mesh is but for its shape */
export interface Topology {
    name: string;
    material: Material;
    /* Two numbers a vertex; four bones and four weights */
    uv: Float32Array;
    joints: Uint8Array;
    weights: Float32Array;
    /* Triangles, the most detailed first */
    levels: Uint32Array[];
}
export interface Shape { positions: Float32Array; normals: Float32Array }
/* Where each bone is in the T pose, where it is in the mesh, and how it turns from the mesh to the T pose */
export interface Bones { rest: V3[]; bind: V3[]; turn: Quat[] }

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class BodyMaker {
    private readonly vertices: Uint8Array[] = [];
    private readonly indices: Uint32Array[] = [];
    private readonly bones: number[] = [];
    private readonly faces: Face[] = [];
    private count = 0; private indexCount = 0;

    part({ name, material, uv, joints, weights, levels: lists }: Topology, { positions, normals }: Shape, picture: string): Part {
        const n = uv.length / 2, bytes = new Uint8Array(n * VERTEX_BYTES), view = new DataView(bytes.buffer), s16 = (at: number, v: number): void => view.setInt16(at, Math.round(clamp(v, -1, 1) * 32767), true);
        if (n > 65536 || positions.length != n * 3) throw new Error(`${name}: ${n} vertices, ${positions.length / 3} places`);
        for (let i = 0; i < n; i++) {
            const o = i * VERTEX_BYTES, x = normals[i * 3], y = normals[i * 3 + 1], z = normals[i * 3 + 2], l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1, u = x / l, v = y / l, fold = z < 0;
            for (let k = 0; k < 3; k++) s16(o + k * 2, positions[i * 3 + k] / REACH);
            s16(o + 8, fold ? (1 - Math.abs(v)) * (u < 0 ? -1 : 1) : u); s16(o + 10, fold ? (1 - Math.abs(u)) * (v < 0 ? -1 : 1) : v);
            for (let k = 0; k < 2; k++) view.setUint16(o + 12 + k * 2, Math.round(clamp(uv[i * 2 + k], 0, 1) * 65535), true);
            let left = 255, most = 0;
            for (let k = 0; k < 4; k++) {
                const w = Math.round(weights[i * 4 + k] * 255);
                bytes[o + 16 + k] = joints[i * 4 + k]; bytes[o + 20 + k] = w;
                left -= w;
                if (w > bytes[o + 20 + most]) most = k;
            }
            /* Their sum is one, exactly */
            bytes[o + 20 + most] += left;
        }
        const levels = lists.map((list) => {
            this.indices.push(list);
            this.indexCount += list.length;
            return { first: this.indexCount - list.length, count: list.length };
        });
        this.vertices.push(bytes);
        this.count += n;
        return { material, picture, base: this.count - n, vertices: n, levels };
    }

    skeleton(bones: Bones): void {
        /* How long its legs are, next to the ones the clips were made with */
        const leg = bones.rest[51][1] - bones.rest[54][1], size = leg / (0.90 - 0.082), { bind } = bones;
        for (let b = 0; b < BONES; b++) {
            const p = BONE_PARENT[b], at = bones.rest[b], from = p < 0 ? [0, 0, 0] : bones.rest[p];
            this.bones.push(at[0] - from[0], at[1] - from[1], at[2] - from[2], b ? 0 : size, ...bind[b], 0, ...bones.turn[b]);
        }
        const eyes = lerp(bind[Bone.EyeL], bind[Bone.EyeR], 0.5), mouth = lerp(bind[Bone.LipTop], bind[Bone.LipLow], 0.5), short = (v: number): number => +v.toFixed(5);
        this.faces.push({ eyes: [short(eyes[0]), short(eyes[1]), short(eyes[2]), short(Math.abs(bind[Bone.EyeL][0] - bind[Bone.EyeR][0]) / 2)], mouth: [short(mouth[0]), short(mouth[1]), short(mouth[2])], belt: short(bind[Bone.Hips][1]) });
    }

    pack(looks: Look[], named: Named[]): ArrayBuffer {
        const vertices = new Uint8Array(this.count * VERTEX_BYTES);
        /* An even number of them: the GPU takes four bytes at a time */
        const indices = new Uint16Array(this.indexCount + (this.indexCount & 1));
        let at = 0;
        for (const list of this.vertices) { vertices.set(list, at); at += list.length; }
        at = 0;
        for (const list of this.indices) { indices.set(list, at); at += list.length; }
        if (this.bones.length != this.faces.length * BONES * BONE_FLOATS) throw new Error("Bones are missing");
        return packBodies({ head: { version: 2, looks, named, faces: this.faces, sizes: [this.count, indices.length] }, vertices, bones: new Float32Array(this.bones), indices });
    }
}
