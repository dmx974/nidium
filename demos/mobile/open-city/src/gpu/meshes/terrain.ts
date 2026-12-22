/*
 * The ground, a grid whose lines are where its profile bends, and the sea, rings around the eye that grow with the
 * distance. Both are points (x, z): the shaders give the height.
 */
import { TAU } from "../../core/math.ts";

export interface FlatMesh { readonly points: Float32Array<ArrayBuffer>; readonly indices: Uint32Array<ArrayBuffer> }

export function buildGround(): FlatMesh {
    const xs = [
        -700, -340, -200, -160, -130, -110, -100, -94, -90, -87, -84.5, -82, -79, -76, -72, -66, -58, -48, -38, -28, -20,
        0, 100, 200, 300, 400, 500, 566, 571, 574, 580, 588, 600, 700
    ];
    const zs = [-700, -556, -540, -532, -526, -523, -518];
    for (let z = -480; z <= 480; z += 48) zs.push(z);
    zs.push(518, 523, 526, 532, 540, 556, 700);
    const points: number[] = [], indices: number[] = [], across = xs.length;
    zs.forEach((z, j) => xs.forEach((x, i) => {
        points.push(x, z);
        if (i && j) {
            const b = j * across + i, a = b - across;
            indices.push(a - 1, b - 1, b, a - 1, b, a);
        }
    }));
    return { points: new Float32Array(points), indices: new Uint32Array(indices) };
}

export function buildSea(): FlatMesh {
    const sides = 96, rings = 64, points: number[] = [0, 0], indices: number[] = [];
    for (let k = 0, r = 3; k < rings; k++, r *= 1.135) {
        for (let i = 0; i < sides; i++) {
            const a = i / sides * TAU, here = 1 + k * sides + i, next = 1 + k * sides + (i + 1) % sides;
            points.push(Math.cos(a) * r, Math.sin(a) * r);
            if (k) indices.push(here - sides, next - sides, next, here - sides, next, here);
            else indices.push(0, next, here);
        }
    }
    return { points: new Float32Array(points), indices: new Uint32Array(indices) };
}

/* The sea along the beach, fine enough for a wave to stand up and fall: (offshore distance - 10000, z from the eye) */
/* fine: 1, or how many times bigger its cells are. rows: the z of its lines, whose triangles follow each other */
export function buildSurf(fine: number): FlatMesh & { readonly rows: Float32Array } {
    const us: number[] = [], zs: number[] = [0], points: number[] = [], indices: number[] = [];
    for (let u = -12; u <= 64; u += (u < 30 ? 0.28 : 0.5) * fine) us.push(u);
    for (let z = 0.6 * fine, step = 0.6 * fine; z < 400; step *= 1.035, z += step) { zs.push(z); zs.unshift(-z); }
    zs.forEach((z, j) => us.forEach((u, i) => {
        points.push(u - 10000, z);
        if (i && j) {
            const b = j * us.length + i, a = b - us.length;
            indices.push(a - 1, b, b - 1, a - 1, a, b);
        }
    }));
    return { points: new Float32Array(points), indices: new Uint32Array(indices), rows: new Float32Array(zs) };
}
