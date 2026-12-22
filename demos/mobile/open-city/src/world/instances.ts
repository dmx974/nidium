/*
 * What the city is made of: instances of the meshes of the catalog, 64 bytes each, as the shaders read them.
 */
import type { Catalog, MeshName } from "../gpu/meshes/catalog.ts";

/* What the shader of the buildings makes of an instance */
export enum Look {
    Plain = 0, Deco, Glass, Condo, House, Sign, VerticalSign, Rail, Awning, Neon = 10, Boards, Skyline, Boat, PlainRound
}

export type Rgb = readonly [number, number, number];
export type Vec3 = readonly [number, number, number];

export interface Placement {
    readonly at: Vec3;
    /* 1 by default: the mesh as it was made */
    readonly size?: Vec3 | number;
    readonly yaw?: number;
    readonly look?: Look;
    readonly color?: Rgb;
    readonly params?: readonly number[];
}

export const INSTANCE_FLOATS = 16;
const WHITE: Rgb = [1, 1, 1];

export class Instances {
    count = 0;
    data = new Float32Array(8192 * INSTANCE_FLOATS);
    /* The mesh of each one */
    meshes = new Uint32Array(8192);

    constructor(private readonly catalog: Catalog) {}

    add(mesh: MeshName, p: Placement): number {
        if (this.count == this.meshes.length) this.grow();
        const o = this.count * INSTANCE_FLOATS, d = this.data, color = p.color || WHITE, size = p.size === undefined ? 1 : p.size;
        d[o] = p.at[0]; d[o + 1] = p.at[1]; d[o + 2] = p.at[2]; d[o + 3] = p.yaw || 0;
        if (typeof size == "number") d[o + 4] = d[o + 5] = d[o + 6] = size;
        else d.set(size, o + 4);
        d[o + 7] = p.look || Look.Plain;
        d.set(color, o + 8);
        if (p.params) d.set(p.params, o + 12);
        this.meshes[this.count] = this.catalog.byName[mesh].id;
        return this.count++;
    }

    /* The name of the mesh of an instance */
    nameOf(i: number): string {
        return this.catalog.builder.meshes[this.meshes[i]].name;
    }

    /* A box given by its center on the ground of its foot: most of a city */
    box(x: number, foot: number, z: number, sx: number, sy: number, sz: number, look: Look, color: Rgb, params?: readonly number[]): void {
        this.add(look == Look.Rail ? "pane" : "box", { at: [x, foot + sy / 2, z], size: [sx, sy, sz], look, color, params });
    }

    private grow(): void {
        const data = new Float32Array(this.data.length * 2), meshes = new Uint32Array(this.meshes.length * 2);
        data.set(this.data);
        meshes.set(this.meshes);
        this.data = data;
        this.meshes = meshes;
    }
}
