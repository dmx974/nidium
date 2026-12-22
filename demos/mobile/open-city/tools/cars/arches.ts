/*
 * The black liners in the arches of a car, for the levels that are seen from outside alone: the inside of the body isn't
 * drawn there (src/gpu/car-pass.ts), and one would see through the car above its wheels.
 */
import { lookOf } from "../../src/gpu/meshes/cars/looks.ts";
import { Stuff } from "../../src/gpu/shaders/vehicles/parts.ts";
import { SOLID_REACH } from "../../src/gpu/shaders/solid.ts";
import { SOLID_STRIDE } from "../../src/gpu/solid/mesher.ts";
import type { CarType } from "../../src/physics/car-types.ts";

/* How far from the outside of the body a liner ends, behind the wheel; how far around a place the skin is looked for */
const DEEP = 0.335, NEAR = 0.06;
/* What a vertex says it is: a material, seen from far, in half of the light */
const WHAT = Stuff.Rubber << 4 | 1 << 10 | 16 << 11;

export interface Arches { readonly vertices: Uint8Array; readonly triangles: readonly number[] }

/* How far from the middle the skin is around a place of the side. skin: the places of its vertices */
function widthAt(skin: Float64Array, y: number, z: number, least: number): number {
    let most = least;
    for (let i = 0; i < skin.length; i += 3) if (Math.hypot(skin[i + 1] - y, skin[i + 2] - z) < NEAR) most = Math.max(most, Math.abs(skin[i]));
    return most;
}

/* parts: how many flat pieces go over a wheel */
export function arches(car: CarType, skin: Float64Array, parts: number): Arches {
    /* Its flat pieces are around the opening of the skin, not across it */
    const radius = (car.R + lookOf(car).arch[1] + 0.005) / Math.cos(Math.PI / 2 / parts), half = car.W / 2, out: number[][] = [], triangles: number[] = [];
    const corner = (p: readonly [number, number, number], n: readonly [number, number, number]): number => out.push([...p, ...n]) - 1;
    for (const side of [1, -1]) for (const axle of [car.zf, car.zr]) {
        const x1 = side * (half - DEEP), low = car.clear + 0.02;
        /* From the ground, up, over the wheel and down */
        const line: [number, number, number, number][] = [[axle + radius, low, -1, 0]];
        for (let i = 0; i <= parts; i++) { const a = i / parts * Math.PI, c = Math.cos(a), s = Math.sin(a); line.push([axle + radius * c, car.R + radius * s, -c, -s]); }
        line.push([axle - radius, low, 1, 0]);
        const add = (a: number, b: number, c: number): void => { triangles.push(...side > 0 ? [a, b, c] : [a, c, b]); };
        const ring = line.map(([z, y, nz, ny]) => [corner([side * widthAt(skin, y, z, half - 0.06), y, z], [0, ny, nz]), corner([x1, y, z], [0, ny, nz]), corner([x1, y, z], [side, 0, 0])]);
        for (let i = 1; i < ring.length; i++) {
            const [a, b] = ring[i - 1], [c, d] = ring[i];
            add(a, b, c); add(c, b, d);
            if (i > 1) add(ring[0][2], ring[i][2], ring[i - 1][2]);
        }
    }
    const vertices = new Uint8Array(out.length * SOLID_STRIDE), shorts = new Int16Array(vertices.buffer), words = new Uint16Array(vertices.buffer);
    out.forEach(([x, y, z, nx, ny, nz], i) => {
        const at = i * SOLID_STRIDE / 2, l = Math.abs(nx) + Math.abs(ny) + Math.abs(nz), short = (v: number): number => Math.round(v * 32767);
        shorts[at] = short(x / SOLID_REACH); shorts[at + 1] = short(y / SOLID_REACH); shorts[at + 2] = short(z / SOLID_REACH); words[at + 3] = WHAT;
        /* An octahedron, whose lower half (z under 0) is folded over */
        const u = nx / l, v = ny / l, fold = Math.max(-nz / l, 0);
        shorts[at + 4] = short(u + (u >= 0 ? fold : -fold)); shorts[at + 5] = short(v + (v >= 0 ? fold : -fold));
    });
    return { vertices, triangles };
}
