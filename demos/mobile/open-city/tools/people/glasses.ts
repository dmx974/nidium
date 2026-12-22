/*
 * A pair of sunglasses for a head: measured on it (the nose, the temples), for some of the people to wear in the sun.
 */
import { Bone } from "../../src/animation/skeleton.ts";
import { Material } from "../../src/gpu/meshes/people/body-file.ts";
import type { Shape, Topology } from "./bodies.ts";
import { add, cross, scale, sub, unit } from "./quat.ts";
import type { V3 } from "./quat.ts";
import type { Look, Person } from "./rocketbox.ts";

/* Half of the width and of the height of a glass, where its middle is from the one of the face, how much it's square */
const GLASS = { w: 0.0275, h: 0.0215, x: 0.0335, y: -0.004, square: 2.7, rim: 0.0014 }, AROUND = 28, SIDES = 6;
/* Where the point is in the "picture": what it's made of */
const FRAME = 0.25, LENS = 0.75;

class Sketch {
    readonly positions: number[] = []; readonly normals: number[] = []; readonly uv: number[] = []; readonly triangles: number[] = [];
    point(p: V3, n: V3, u: number): number { this.positions.push(...p); this.normals.push(...n); this.uv.push(u, 0.5); return this.positions.length / 3 - 1; }
    /* A line with some thickness: across it, and along |up| */
    tube(line: readonly V3[], across: number, high: number, up: V3, closed: boolean): void {
        const rows = line.map((p, i) => {
            const before = line[closed ? (i + line.length - 1) % line.length : Math.max(0, i - 1)], after = line[closed ? (i + 1) % line.length : Math.min(line.length - 1, i + 1)];
            const along = unit(sub(after, before)), side = unit(cross(along, up)), top = unit(cross(side, along));
            return Array.from({ length: SIDES }, (_, k) => {
                const a = k / SIDES * 2 * Math.PI, n = add(scale(side, Math.cos(a)), scale(top, Math.sin(a)));
                return this.point(add(p, add(scale(side, Math.cos(a) * across), scale(top, Math.sin(a) * high))), n, FRAME);
            });
        });
        for (let i = 0; i < line.length - +!closed; i++) for (let k = 0; k < SIDES; k++) {
            const a = rows[i], b = rows[(i + 1) % rows.length], l = (k + 1) % SIDES;
            this.triangles.push(a[k], b[k], a[l], a[l], b[k], b[l]);
        }
    }
}

export function glassesFor({ parts, bones }: Person): { topology: Topology; shape: Shape; look: Look } {
    const head = parts.find((part) => part.topology.name == "head")!.shape.positions, [, y0, z0] = bones.bind[Bone.EyeL], out = new Sketch();
    const most = (axis: 0 | 2, keep: (x: number, y: number, z: number) => boolean): number => {
        let v = -1;
        for (let i = 0; i < head.length; i += 3) if (keep(Math.abs(head[i]), head[i + 1] - y0, head[i + 2] - z0)) v = Math.max(v, axis ? head[i + 2] : Math.abs(head[i]));
        return v;
    };
    /* In front of the lashes, and on the nose */
    const front = Math.max(most(2, (x, y) => x < 0.007 && Math.abs(y - 0.004) < 0.007) + 0.002, most(2, (x, y) => x > 0.012 && x < 0.055 && Math.abs(y) < 0.018) + 0.005);
    /* The hair some heads have there isn't what they rest on */
    const temple = Math.min(most(0, (_, y, z) => Math.abs(y - 0.012) < 0.014 && z > -0.075 && z < -0.035) + 0.002, GLASS.x + GLASS.w + 0.015);
    /* The front follows the face around, and leans */
    const at = (x: number, y: number): V3 => [x, y0 + y, front - x * x * 3.2 + (y - 0.01) * 0.10], normal = (x: number): V3 => unit([x * 6.4, -0.1, 1]);
    for (const side of [1, -1]) {
        const edge = Array.from({ length: AROUND }, (_, i): [number, number] => {
            const a = i / AROUND * 2 * Math.PI * side, c = Math.cos(a), s = Math.sin(a), p = 2 / GLASS.square;
            const v = Math.sign(s) * Math.abs(s) ** p, u = Math.sign(c) * Math.abs(c) ** p * (v < 0 ? 1 + v * 0.14 : 1);
            return [side * GLASS.x + u * GLASS.w, GLASS.y + v * GLASS.h];
        });
        const middle = out.point(at(side * GLASS.x, GLASS.y), normal(side * GLASS.x), LENS), ring = edge.map(([x, y]) => out.point(at(x, y), normal(x), LENS));
        ring.forEach((v, i) => out.triangles.push(middle, v, ring[(i + 1) % AROUND]));
        out.tube(edge.map(([x, y]) => at(x, y)), GLASS.rim, GLASS.rim, [0, 0, 1], true);
        /* To the ear, and down behind it */
        const hinge = at(side * (GLASS.x + GLASS.w), 0.008), ear: V3 = [side * temple, y0 + 0.010, z0 - 0.088];
        out.tube([hinge, [side * Math.max(temple, Math.abs(hinge[0]) + 0.003), hinge[1], hinge[2] - 0.012], [side * temple, y0 + 0.011, z0 - 0.045], ear, [side * (temple - 0.002), y0 - 0.004, z0 - 0.104], [side * (temple - 0.004), y0 - 0.024, z0 - 0.110]], 0.0011, 0.0024, [0, 1, 0], false);
    }
    const inner = GLASS.x - GLASS.w;
    out.tube([-1, -0.4, 0.4, 1].map((k) => at(k * inner, 0.006 + (1 - k * k) * 0.002)), 0.0015, 0.0018, [0, 1, 0], false);
    const n = out.positions.length / 3, joints = new Uint8Array(n * 4), weights = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { joints[i * 4] = Bone.Head; weights[i * 4] = 1; }
    return { look: "glasses", topology: { name: "glasses", material: Material.Glasses, uv: new Float32Array(out.uv), joints, weights, levels: [new Uint32Array(out.triangles)] }, shape: { positions: new Float32Array(out.positions), normals: new Float32Array(out.normals) } };
}
