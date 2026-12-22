/*
 * What people fixed to the walls and to the poles, their back at z = 0, their front at +z.
 */
import { TAU } from "../../../core/math.ts";
import { Material } from "../builder.ts";
import type { MeshBuilder, Point } from "../builder.ts";

/* The machine that cools a room, on its bracket: its pipe, its fan behind a grille */
export function cooler(mb: MeshBuilder, near: boolean): void {
    mb.paint(Material.Matte, 0.52, 0.51, 0.47, 0).box(0, 0, 0.21, 0.80, 0.54, 0.29);
    if (!near) {
        /* The grille over the dark is one gray from here */
        mb.paint(Material.Matte, 0.13, 0.13, 0.125, 0).disk(-0.11, 0, 0.356, 0.21);
        mb.paint(Material.Metal, 0.22, 0.17, 0.13, 0).box(-0.28, -0.34, 0.012, 0.03, 0.38, 0.024).box(0.28, -0.34, 0.012, 0.03, 0.38, 0.024);
        mb.paint(Material.Matte, 0.42, 0.41, 0.38, 0).tube([[0.49, -0.16, 0.03, 0.017], [0.49, -1.25, 0.03, 0.017]], 4);
        return;
    }
    mb.paint(Material.Matte, 0.03, 0.03, 0.03, 0).disk(-0.11, 0, 0.356, 0.21);
    mb.paint(Material.Metal, 0.42, 0.42, 0.40, 0);
    for (let k = 0; k < 6; k++) ring(mb, -0.11, 0, 0.364, 0.035 + k * 0.034);
    for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI; mb.box(-0.11, 0, 0.367, 0.42 * Math.abs(Math.cos(a)) + 0.006, 0.42 * Math.abs(Math.sin(a)) + 0.006, 0.004); }
    mb.paint(Material.Matte, 0.30, 0.30, 0.28, 0);
    for (let k = 0; k < 9; k++) mb.box(0.27, -0.18 + k * 0.045, 0.357, 0.17, 0.010, 0.006);
    mb.paint(Material.Metal, 0.22, 0.17, 0.13, 0);
    for (const x of [-0.28, 0.28]) mb.box(x, -0.285, 0.18, 0.03, 0.03, 0.36).box(x, -0.40, 0.012, 0.03, 0.26, 0.024);
    mb.paint(Material.Matte, 0.42, 0.41, 0.38, 0).tube([[0.38, -0.16, 0.22, 0.017], [0.47, -0.18, 0.16, 0.017], [0.49, -0.30, 0.05, 0.017], [0.49, -1.25, 0.03, 0.017]], 6);
}

function ring(mb: MeshBuilder, x: number, y: number, z: number, r: number): void {
    mb.tube(Array.from({ length: 21 }, (_, k): Point => [x + Math.cos(k / 20 * TAU) * r, y + Math.sin(k / 20 * TAU) * r, z, 0.0032]), 3);
}

/* One meter of a pipe down a wall, its collar at the top */
export function pipe(mb: MeshBuilder): void {
    mb.paint(Material.Gloss, 1, 1, 1, 1).cylinder(0, 0, 0.085, 0.048, 1, 10);
    mb.lathe(0, 0.90, 0.085, [[0.05, 0], [0.06, 0.004], [0.06, 0.07], [0.05, 0.074]], 10);
    mb.box(0, 0.93, 0.03, 0.03, 0.03, 0.06);
}

export function wallLamp(mb: MeshBuilder): void {
    mb.paint(Material.Metal, 0.06, 0.055, 0.05, 0).box(0, 0, 0.012, 0.13, 0.20, 0.024);
    mb.tube([[0, 0.02, 0.02, 0.011], [0, 0.07, 0.10, 0.011], [0, 0.07, 0.17, 0.011]], 6);
    mb.lathe(0, 0.05, 0.17, [[0.09, 0], [0.085, 0.02], [0.03, 0.055], [0, 0.07]], 14);
    mb.lathe(0, -0.16, 0.17, [[0.05, 0], [0.055, 0.02]], 14);
    mb.paint(Material.Lamp, 1, 0.8, 0.5, 0).lathe(0, -0.14, 0.17, [[0.048, 0], [0.072, 0.18]], 14);
}

/* A box of meters and the conduit that goes up from it */
export function meters(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.36, 0.37, 0.36, 0).box(0, 0, 0.08, 0.42, 0.56, 0.16).box(0.50, 0.05, 0.06, 0.28, 0.38, 0.12);
    mb.paint(Material.Glass, 0, 0, 0, 0).disk(-0.09, 0.10, 0.165, 0.075).disk(0.10, 0.10, 0.165, 0.075);
    mb.paint(Material.Metal, 0.40, 0.40, 0.40, 0).cylinder(-0.12, 0.28, 0.05, 0.02, 2.6, 8).cylinder(0.50, 0.24, 0.05, 0.014, 2.64, 8);
}

export function dish(mb: MeshBuilder, near: boolean): void {
    mb.paint(Material.Metal, 0.4, 0.4, 0.4, 0).tube([[0, 0, 0, 0.018], [0, 0.02, 0.18, 0.018], [0, 0.20, 0.24, 0.018]], 6);
    const rows = near ? 5 : 2, sides = near ? 18 : 8;
    mb.paint(Material.Matte, 0.50, 0.50, 0.48, 0);
    for (const face of [1, -1]) {
        const base = mb.vertexCount;
        for (let j = 0; j <= rows; j++) for (let i = 0; i <= sides; i++) {
            const a = i / sides * TAU, r = j / rows * 0.33, x = Math.cos(a) * r, y = Math.sin(a) * r, q = r * r * 0.9;
            mb.vertex(x, 0.26 + y * 0.86 + q * 0.5, 0.28 + q * 0.86 - y * 0.5 + face * 0.003, -x * 1.6 * face, (0.5 - y * 1.4) * face, 0.86 * face);
            if (j && i) { const o = base + j * (sides + 1) + i; if (face > 0) mb.quad(o - 1, o - sides - 2, o - sides - 1, o); else mb.quad(o - 1, o, o - sides - 1, o - sides - 2); }
        }
    }
    mb.paint(Material.Metal, 0.35, 0.35, 0.35, 0).tube([[0, 0.02, 0.42, 0.007], [0, 0.34, 0.66, 0.007]], 5).box(0, 0.36, 0.67, 0.05, 0.09, 0.08);
}

/* A pole of the old quarters, 9 m: its arms, its insulators, a transformer */
export function pole(mb: MeshBuilder, near: boolean): void {
    mb.paint(Material.Bark, 0.17, 0.125, 0.09, 0).tube([[0, 0, 0, 0.15], [0, 4.5, 0, 0.13], [0, 9.2, 0, 0.10]], near ? 12 : 5);
    mb.paint(Material.Matte, 0.19, 0.14, 0.10, 0).box(0, 8.55, 0.11, 2.3, 0.12, 0.10).box(0, 7.55, 0.11, 1.5, 0.11, 0.09);
    mb.paint(Material.Metal, 0.3, 0.3, 0.3, 0).tube([[0.75, 8.52, 0.12, 0.012], [0, 7.95, 0.12, 0.012], [-0.75, 8.52, 0.12, 0.012]], near ? 4 : 3);
    mb.paint(Material.Gloss, 0.20, 0.23, 0.22, 0);
    for (const x of [-1.05, -0.45, 0.45, 1.05]) mb.lathe(x, 8.61, 0.11, [[0.02, 0], [0.05, 0.03], [0.03, 0.06], [0.05, 0.09], [0.02, 0.14], [0, 0.15]], near ? 10 : 3);
    for (const x of [-0.65, 0.65]) mb.lathe(x, 7.6, 0.11, [[0.02, 0], [0.045, 0.03], [0.025, 0.06], [0, 0.10]], near ? 10 : 3);
    mb.paint(Material.Gloss, 0.27, 0.28, 0.27, 0).lathe(0.02, 6.05, -0.42, [[0, 0], [0.25, 0.02], [0.26, 0.05], [0.26, 0.86], [0.27, 0.88], [0.24, 0.95], [0, 0.98]], near ? 18 : 7);
    mb.paint(Material.Metal, 0.3, 0.3, 0.3, 0).box(0, 6.3, -0.16, 0.12, 0.08, 0.14).box(0, 6.8, -0.16, 0.12, 0.08, 0.14);
    for (const x of [-0.12, 0.14]) mb.tube([[x, 7.0, -0.42, 0.02], [x, 7.16, -0.42, 0.012], [x * 2, 7.6, -0.2, 0.008], [x * 5, 8.6, 0.1, 0.008]], near ? 4 : 3);
    mb.box(0.13, 1.5, 0.05, 0.03, 2.6, 0.03);
}

/* A wire between two points one meter apart along z, that hangs by one meter */
export function wire(mb: MeshBuilder): void {
    mb.paint(Material.Wire, 0.018, 0.018, 0.02, 0).tube(Array.from({ length: 13 }, (_, k): Point => { const t = k / 12; return [0, -4 * t * (1 - t), t - 0.5, 0.009]; }), 4);
}
