/* The few shapes everything is drawn with, made once. */

/* A box with rounded edges, as directions : for each vertex which corner it belongs to and its normal. The
 * vertex shader places it with the half sizes and the radius of each instance, so one mesh is every box,
 * every column, every rail. */
export interface Mesh {
    vertices: Float32Array;
    indices?: Uint16Array;
}

export function roundedBox(): Mesh {
    const samples = [[-1, 1], [-1, 0.45], [-1, 0], [1, 0], [1, 0.45], [1, 1]];
    const n = samples.length, verts: number[] = [], index: number[] = [];
    const axes: Array<[number, number]> = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
    for (const [a, sign] of axes) {
        const u = (a + 1) % 3, v = (a + 2) % 3, base = verts.length / 6;
        for (let j = 0; j < n; j++) {
            for (let i = 0; i < n; i++) {
                const corner = [0, 0, 0], normal = [0, 0, 0];
                corner[a] = sign;
                corner[u] = samples[i][0];
                corner[v] = samples[j][0];
                normal[a] = sign;
                normal[u] = samples[i][0] * samples[i][1];
                normal[v] = samples[j][0] * samples[j][1];
                const l = Math.hypot(...normal);
                verts.push(...corner, normal[0] / l, normal[1] / l, normal[2] / l);
            }
        }
        for (let j = 0; j + 1 < n; j++) {
            for (let i = 0; i + 1 < n; i++) {
                const k = base + j * n + i;
                if (sign > 0) index.push(k, k + 1, k + n + 1, k, k + n + 1, k + n);
                else index.push(k, k + n + 1, k + 1, k, k + n, k + n + 1);
            }
        }
    }
    return { vertices: new Float32Array(verts), indices: new Uint16Array(index) };
}

export function sphere(rings = 28, sectors = 44): Mesh {
    const verts: number[] = [], index: number[] = [];
    for (let r = 0; r <= rings; r++) {
        const p = Math.PI * r / rings;
        for (let s = 0; s <= sectors; s++) {
            const a = 2 * Math.PI * s / sectors;
            verts.push(Math.sin(p) * Math.cos(a), Math.cos(p), Math.sin(p) * Math.sin(a));
        }
    }
    for (let r = 0; r < rings; r++) {
        for (let s = 0; s < sectors; s++) {
            const k = r * (sectors + 1) + s;
            index.push(k, k + 1, k + sectors + 2, k, k + sectors + 2, k + sectors + 1);
        }
    }
    return { vertices: new Float32Array(verts), indices: new Uint16Array(index) };
}

/* Flat faces : the normal comes from the derivatives in the shader */
export function octahedron(): Mesh {
    const v = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], out: number[] = [];
    for (const x of [0, 1]) for (const y of [2, 3]) for (const z of [4, 5]) out.push(...v[x], ...v[y], ...v[z]);
    return { vertices: new Float32Array(out) };
}

/* A torus as two angles per vertex */
export function torus(major = 48, minor = 8): Mesh {
    const verts: number[] = [], index: number[] = [];
    for (let i = 0; i <= major; i++) {
        for (let j = 0; j <= minor; j++) verts.push(2 * Math.PI * i / major, 2 * Math.PI * j / minor, 0, 0);
    }
    for (let i = 0; i < major; i++) {
        for (let j = 0; j < minor; j++) {
            const k = i * (minor + 1) + j;
            index.push(k, k + minor + 1, k + minor + 2, k, k + minor + 2, k + 1);
        }
    }
    return { vertices: new Float32Array(verts), indices: new Uint16Array(index) };
}
