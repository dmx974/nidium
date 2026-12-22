/*
 * Builds the meshes of what doesn't move, all in one vertex buffer and one index buffer. A vertex is 20 bytes: its
 * position, its normal with a material, its color with either how much the color of the instance tints it, or how much
 * the wind moves it (leaves and trunks).
 */
import { TAU, clamp } from "../../core/math.ts";
import { LEAF_REACH } from "../shaders/leaves.ts";

export enum Material { Matte = 0, Metal = 1, Glass = 2, Lamp = 3, Leaf = 4, Bark = 5, Red = 6, Yellow = 7, Green = 8, Wire = 9, Gloss = 11, Cloth = 12 }

/* The views that show a mesh, as bits: the eye, the three cascades of the shadow, a face of the environment */
export enum Views { Eye = 1, Near = 2, Middle = 4, Far = 8, Env = 16 }

export interface MeshOptions {
    /* 0: a unit box, whose size is the one of the instance */
    radius?: number;
    /* Meters beyond which it isn't drawn */
    far?: number;
    views?: number;
    leaves?: Leaves;
    /* The radius of its thin parts: from far they get as wide as a pixel */
    thin?: number;
}

/* The leaves of a plant grow from this many meters on; how much they have grown at least and at most in this level */
export interface Leaves { readonly from: number; readonly least: number; readonly most: number }

export interface Mesh {
    readonly id: number;
    readonly name: string;
    /* In the index buffer */
    readonly first: number;
    readonly count: number;
    /* The height of its center and its radius around it, for a scale of one */
    readonly center: number;
    readonly radius: number;
    readonly far: number;
    readonly views: number;
    readonly leaves: Leaves | null;
    readonly thin: number;
    /* The last part of its distance where the next one takes over, each one in a part of the pixels; 0: at once */
    fade: number;
    /* Too fine for a small picture */
    fine: boolean;
    /* The mesh that replaces it from lodDistance on, -1 without */
    next: number;
    lodDistance: number;
}

export type Point = readonly [x: number, y: number, z: number, radius: number];

export const VERTEX_BYTES = 20;
/* What the vertices of the leaves have besides, in a buffer of its own: from the middle of the leaf, and its rank */
export const LEAF_BYTES = 4;

export class MeshBuilder {
    readonly meshes: Mesh[] = [];
    readonly indices: number[] = [];
    vertexCount = 0;
    /* The sway of a tube at a point, when it's a trunk */
    sway: ((p: Point) => number) | null = null;

    private readonly buffer: ArrayBuffer;
    private readonly floats: Float32Array;
    private readonly signed: Int8Array;
    private readonly bytes: Uint8Array<ArrayBuffer>;
    private material: Material = Material.Matte;
    private color: [number, number, number] = [255, 255, 255];
    private alpha = 255;
    private readonly offsets: Int8Array<ArrayBuffer>;
    private leafEnd = 0;
    private middle: readonly [x: number, y: number, z: number, rank: number] | null = null;
    /* Where the mesh that is being made starts */
    private firstVertex = 0;
    private firstIndex = 0;

    constructor(maxVertices: number) {
        this.buffer = new ArrayBuffer(maxVertices * VERTEX_BYTES);
        this.floats = new Float32Array(this.buffer);
        this.signed = new Int8Array(this.buffer);
        this.bytes = new Uint8Array(this.buffer);
        this.offsets = new Int8Array(maxVertices * LEAF_BYTES);
    }

    get vertices(): Uint8Array<ArrayBuffer> {
        return this.bytes.subarray(0, this.vertexCount * VERTEX_BYTES);
    }

    /* As far as the last plant: they are made first */
    get leafOffsets(): Int8Array<ArrayBuffer> {
        return this.offsets.subarray(0, this.leafEnd * LEAF_BYTES);
    }

    /* The next vertices are the corners of a leaf that grows around this point */
    around(x: number, y: number, z: number, rank: number): void {
        this.middle = [x, y, z, rank];
    }

    /* The next ones stay where they are */
    fixed(): void {
        this.middle = null;
    }

    /* What the next vertices are made of */
    paint(material: Material, r: number, g: number, b: number, alpha = 1): this {
        this.material = material;
        this.color[0] = r * 255; this.color[1] = g * 255; this.color[2] = b * 255;
        this.alpha = alpha * 255;
        return this;
    }

    setAlpha(alpha: number): void {
        this.alpha = 255 * clamp(alpha, 0, 1);
    }

    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
        const i = this.vertexCount++, f = i * 5, b = i * VERTEX_BYTES;
        const l = 127 / (Math.hypot(nx, ny, nz) || 1);
        this.floats[f] = x; this.floats[f + 1] = y; this.floats[f + 2] = z;
        this.signed[b + 12] = nx * l; this.signed[b + 13] = ny * l; this.signed[b + 14] = nz * l;
        this.signed[b + 15] = this.material;
        this.bytes[b + 16] = this.color[0]; this.bytes[b + 17] = this.color[1]; this.bytes[b + 18] = this.color[2];
        this.bytes[b + 19] = this.alpha;
        const o = i * LEAF_BYTES, m = this.middle, k = 127 / LEAF_REACH;
        if (!m) { this.offsets[o + 3] = 127; return i; }
        this.offsets[o] = Math.round(clamp((x - m[0]) * k, -127, 127));
        this.offsets[o + 1] = Math.round(clamp((y - m[1]) * k, -127, 127));
        this.offsets[o + 2] = Math.round(clamp((z - m[2]) * k, -127, 127));
        this.offsets[o + 3] = Math.round(m[3] * 127);
        return i;
    }

    triangle(a: number, b: number, c: number): void {
        this.indices.push(a, b, c);
    }

    quad(a: number, b: number, c: number, d: number): void {
        this.indices.push(a, b, c, a, c, d);
    }

    /* What was added since the last call is the next mesh */
    finish(name: string, options: MeshOptions = {}): Mesh {
        const from = this.firstVertex;
        let low = Infinity, high = -Infinity, radius = 0;
        for (let i = from; i < this.vertexCount; i++) {
            low = Math.min(low, this.floats[i * 5 + 1]);
            high = Math.max(high, this.floats[i * 5 + 1]);
        }
        const center = (low + high) / 2;
        for (let i = from; i < this.vertexCount; i++) {
            radius = Math.max(radius, Math.hypot(this.floats[i * 5], this.floats[i * 5 + 1] - center, this.floats[i * 5 + 2]));
        }
        /* The culling keeps what has no bounds in every view */
        if (!Number.isFinite(center + radius)) throw new Error(`The mesh "${name}" has a vertex that is no number`);
        const mesh = this.add(name, options, this.firstIndex, this.indices.length - this.firstIndex, center, options.radius === undefined ? radius : options.radius);
        this.firstVertex = this.vertexCount;
        this.firstIndex = this.indices.length;
        return mesh;
    }

    /* The beginning of a mesh, up to this index, as another one */
    beginning(name: string, of: Mesh, end: number, options: MeshOptions): Mesh {
        return this.add(name, options, of.first, end - of.first, of.center, of.radius);
    }

    private add(name: string, options: MeshOptions, first: number, count: number, center: number, radius: number): Mesh {
        if (options.leaves) this.leafEnd = this.vertexCount;
        const mesh: Mesh = {
            id: this.meshes.length, name, first, count, center, radius, far: options.far || 1e9, views: options.views || 31, leaves: options.leaves || null, thin: options.thin || 0,
            fade: 0, fine: false, next: -1, lodDistance: 1e9
        };
        this.meshes.push(mesh);
        return mesh;
    }

    box(x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0): this {
        const c = Math.cos(yaw), s = Math.sin(yaw), half = [sx / 2, sy / 2, sz / 2];
        for (let face = 0; face < 6; face++) {
            const axis = face >> 1, sign = face & 1 ? -1 : 1, corners: number[] = [];
            const nx = axis == 0 ? sign : 0, ny = axis == 1 ? sign : 0, nz = axis == 2 ? sign : 0;
            for (let k = 0; k < 4; k++) {
                const p = [0, 0, 0];
                p[axis] = sign * half[axis];
                p[(axis + 1) % 3] = (k == 1 || k == 2 ? 1 : -1) * sign * half[(axis + 1) % 3];
                p[(axis + 2) % 3] = (k >= 2 ? 1 : -1) * half[(axis + 2) % 3];
                corners.push(this.vertex(
                    x + p[0] * c + p[2] * s, y + p[1], z + p[2] * c - p[0] * s, nx * c + nz * s, ny, nz * c - nx * s
                ));
            }
            this.quad(corners[0], corners[1], corners[2], corners[3]);
        }
        return this;
    }

    /* A surface of revolution around y: [radius, y] from the bottom up */
    lathe(x: number, y: number, z: number, profile: readonly (readonly [number, number])[], sides: number, soft = false): this {
        const slope = (a: number, b: number): [number, number] => {
            const dr = profile[b][0] - profile[a][0], dy = profile[b][1] - profile[a][1], l = Math.hypot(dr, dy) || 1;
            return [dy / l, -dr / l];
        };
        for (let k = 0; k < profile.length - 1; k++) {
            const [r0, y0] = profile[k], [r1, y1] = profile[k + 1], flat = slope(k, k + 1);
            const n0 = soft && k > 0 ? slope(k - 1, k + 1) : flat, n1 = soft && k < profile.length - 2 ? slope(k, k + 2) : flat;
            const base = this.vertexCount;
            for (let i = 0; i <= sides; i++) {
                const a = i / sides * TAU, c = Math.cos(a), s = Math.sin(a), q = base + i * 2;
                this.vertex(x + s * r0, y + y0, z + c * r0, s * n0[0], n0[1], c * n0[0]);
                this.vertex(x + s * r1, y + y1, z + c * r1, s * n1[0], n1[1], c * n1[0]);
                if (i < sides) this.quad(q, q + 2, q + 3, q + 1);
            }
        }
        return this;
    }

    /* A disk that looks at +z */
    disk(x: number, y: number, z: number, radius: number, sides = 20): this {
        const center = this.vertex(x, y, z, 0, 0, 1);
        for (let i = 0; i <= sides; i++) {
            const a = i / sides * TAU, q = this.vertex(x + Math.cos(a) * radius, y + Math.sin(a) * radius, z, 0, 0, 1);
            if (i) this.triangle(center, q - 1, q);
        }
        return this;
    }

    cylinder(x: number, y: number, z: number, radius: number, height: number, sides: number): this {
        return this.lathe(x, y, z, [[radius, 0], [radius, height], [0, height]], sides);
    }

    tube(points: readonly Point[], sides: number): this {
        const base = this.vertexCount;
        for (let k = 0; k < points.length; k++) {
            const p = points[k], a = points[Math.max(0, k - 1)], b = points[Math.min(points.length - 1, k + 1)];
            let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
            const l = Math.hypot(dx, dy, dz);
            dx /= l; dy /= l; dz /= l;
            /* Two directions across it */
            const up = Math.abs(dy) > 0.9;
            let sx = up ? 0 : -dz, sy = up ? dz : 0, sz = up ? -dy : dx;
            const q = Math.hypot(sx, sy, sz);
            sx /= q; sy /= q; sz /= q;
            const tx = sy * dz - sz * dy, ty = sz * dx - sx * dz, tz = sx * dy - sy * dx;
            if (this.sway) this.setAlpha(this.sway(p));
            for (let i = 0; i <= sides; i++) {
                const w = i / sides * TAU, c = Math.cos(w), s = Math.sin(w);
                const nx = sx * c + tx * s, ny = sy * c + ty * s, nz = sz * c + tz * s;
                this.vertex(p[0] + nx * p[3], p[1] + ny * p[3], p[2] + nz * p[3], nx, ny, nz);
                if (k && i < sides) {
                    const o = base + (k - 1) * (sides + 1) + i;
                    this.quad(o, o + 1, o + sides + 2, o + sides + 1);
                }
            }
        }
        return this;
    }
}
