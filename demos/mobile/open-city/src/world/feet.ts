/*
 * What stands on the ground, by cells of 4 m: the shaders darken the ground around each foot and along each wall, where
 * the sky doesn't get. The numbers are the ones of footing() (src/gpu/shaders/materials/read.ts).
 */
import { INSTANCE_FLOATS } from "./instances.ts";
import type { Site } from "./site.ts";

const CELL = 4, X = 160, Z = 272, EACH = 6, X0 = -64, Z0 = -544;

/* The meshes that stand on something: the radius of their foot, how dark they make the ground next to it */
const FEET: Readonly<Record<string, readonly [radius: number, dark: number]>> = {
    palm: [0.30, 0.55], tree: [0.20, 0.5], bush: [0.55, 0.62], lamp: [0.12, 0.5], signal: [0.12, 0.5], parasol: [0.24, 0.45], table: [0.80, 0.30], planter: [0.36, 0.55], agave: [0.2, 0.3], menu: [0.30, 0.4], news: [0.28, 0.5], meter: [0.06, 0.5], bicycle: [0.35, 0.3], rubbish: [0.5, 0.5], pole: [0.16, 0.55],
    bench: [0.55, 0.45], bin: [0.27, 0.6], hydrant: [0.17, 0.55], lounger: [0.45, 0.4], hut: [1.6, 0.45], machine: [0.8, 0.5]
};

export function packFeet(site: Site): Float32Array<ArrayBuffer> {
    const out = new Float32Array(X * Z * EACH * 4), used = new Uint8Array(X * Z);
    const put = (x0: number, x1: number, z0: number, z1: number, a: number, b: number, c: number, d: number): void => {
        for (let j = cell(z0, Z0); j <= cell(z1, Z0); j++) for (let i = cell(x0, X0); i <= cell(x1, X0); i++) {
            if (i < 0 || j < 0 || i >= X || j >= Z) continue;
            const at = j * X + i;
            if (used[at] == EACH) continue;
            const o = (at * EACH + used[at]++) * 4;
            out[o] = a; out[o + 1] = b; out[o + 2] = c; out[o + 3] = d;
        }
    };
    for (const f of site.footprints) {
        if (f.height < 0.5) continue;
        const w = f.w / 2 + 1.6, d = f.d / 2 + 1.6;
        put(f.x - w, f.x + w, f.z - d, f.z + d, f.x, f.z, f.w / 2, f.d / 2);
    }
    const { instances } = site;
    for (let k = 0; k < instances.count; k++) {
        const o = k * INSTANCE_FLOATS, d = instances.data, name = instances.nameOf(k), round = name == "cylinder" && d[o + 4] < 1.2 && d[o + 1] - d[o + 5] / 2 < 0.3;
        const foot = round ? [d[o + 4] / 2, 0.5] : FEET[name];
        if (!foot || (!round && d[o + 1] > 0.5)) continue;
        const radius = foot[0] * (round ? 1 : d[o + 4]), r = radius * 3 + 0.2, x = d[o], z = d[o + 2];
        put(x - r, x + r, z - r, z + r, x, z, -radius, foot[1]);
    }
    return out;
}

const cell = (a: number, from: number): number => Math.floor((a - from) / CELL);
