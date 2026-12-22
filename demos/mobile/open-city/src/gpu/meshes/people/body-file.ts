/*
 * The bodies as they are kept in a file: some looks (a head with its hair, a body with its clothes), which go on one of
 * two skeletons, the one of the women or the one of the men; and who has a name in the game. The looks of all the
 * others are put together by wardrobe.ts. tools/people makes the file.
 */
import { BONES } from "../../../animation/skeleton.ts";

/* What a part is made of: how the fragment shader draws it */
export enum Material { Skin, Eye, Hair, Cloth, Gear, Glasses }

/* Some triangles of the file: the first index and how many */
export interface Level { readonly first: number; readonly count: number }
/* A mesh of a look, its picture (assets/people/<picture>.jpg, and -n.jpg), and its levels, the most detailed first */
export interface Part { readonly material: Material; readonly picture: string; readonly base: number; readonly vertices: number; readonly levels: readonly Level[] }
export type Color = readonly [number, number, number];
/* The 4th is how much of it there is: 0 keeps the picture */
export type Dye = readonly [number, number, number, number];
export interface Look {
    readonly name: string;
    readonly woman: boolean;
    readonly hat: boolean;
    /* What its skin and its hair are in its pictures (linear) */
    readonly skin: Color;
    readonly hair: Color;
    readonly head: readonly Part[];
    readonly body: readonly Part[];
    /* The numbers of the looks whose head this body can have: its collar hides where their neck ends */
    readonly heads: readonly number[];
}
/* Somebody the game knows: whose head on whose body, and in what colors */
export interface Named { readonly name: string; readonly head: number; readonly body: number; readonly skin?: Color; /* What the color of the hair is multiplied by */ readonly hair?: Color; readonly top?: Dye; readonly bottom?: Dye }
/* Places in the mesh of a skeleton: between the eyes (and how far each one is), the mouth, the belt */
export interface Face { readonly eyes: readonly [number, number, number, number]; readonly mouth: Color; readonly belt: number }
/* The man, then the woman */
export interface BodyHead { readonly version: number; readonly looks: readonly Look[]; readonly named: readonly Named[]; readonly faces: readonly Face[]; readonly sizes: readonly [number, number] }

/*
 * A vertex: position (snorm16x4, REACH meters) and normal (octahedron, snorm16x2), its place in the picture
 * (unorm16x2), the four bones it follows (uint8x4) and how much (unorm8x4)
 */
export const VERTEX_BYTES = 24;
export const REACH = 2.5;
/* Three vectors a bone: from its parent; its place in the mesh; the turn from the mesh to the T pose */
export const BONE_FLOATS = 12;

export interface BodyFile {
    readonly head: BodyHead;
    readonly vertices: Uint8Array<ArrayBuffer>;
    readonly bones: Float32Array<ArrayBuffer>;
    readonly indices: Uint16Array<ArrayBuffer>;
}

const MAGIC = 0x59444f42;          /* BODY */
const VERSION = 2;

export function packBodies({ head, vertices, bones, indices }: BodyFile): ArrayBuffer {
    const text = Array.from(JSON.stringify(head), (c) => c.charCodeAt(0)), room = Math.ceil(text.length / 4) * 4;
    const out = new Uint8Array(12 + room + bones.byteLength + vertices.length + indices.byteLength);
    new Uint32Array(out.buffer, 0, 3).set([MAGIC, text.length, room]);
    out.set(text, 12);
    let at = 12 + room;
    for (const part of [new Uint8Array(bones.buffer, bones.byteOffset, bones.byteLength), vertices, new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength)]) { out.set(part, at); at += part.length; }
    return out.buffer;
}

export function readBodies(file: ArrayBuffer): BodyFile {
    const [magic, length, room] = new Uint32Array(file, 0, 3);
    if (magic != MAGIC) throw new Error("This isn't a file of bodies");
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 12, length))) as BodyHead, [vertices, indices] = head.sizes;
    if (head.version != VERSION) throw new Error("The file of the bodies is an older one: tools/people/bake-bodies.ts makes it");
    const boneBytes = head.faces.length * BONES * BONE_FLOATS * 4, a = 12 + room, b = a + boneBytes, c = b + vertices * VERTEX_BYTES;
    return { head, bones: new Float32Array(file, a, boneBytes / 4), vertices: new Uint8Array(file, b, vertices * VERTEX_BYTES), indices: new Uint16Array(file, c, indices) };
}
