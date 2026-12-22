/*
 * What stands on a sidewalk, made of what it's made of: tubes, slats, sheets. Y up, the foot at 0, its front at +z.
 */
import { TAU } from "../../../core/math.ts";
import { Material } from "../builder.ts";
import type { MeshBuilder, Point } from "../builder.ts";

type P3 = readonly [x: number, y: number, z: number];

const tube = (mb: MeshBuilder, points: readonly P3[], radius: number, sides = 6): void => {
    mb.tube(points.map(([x, y, z]): Point => [x, y, z, radius]), sides);
};

/* A round table on three feet, and its chairs around */
export function cafeTable(mb: MeshBuilder, near: boolean): void {
    const sides = near ? 28 : 10;
    mb.paint(Material.Metal, 0.10, 0.10, 0.10, 0).cylinder(0, 0.05, 0, 0.026, 0.67, near ? 10 : 5);
    for (let k = 0; k < 3; k++) {
        const a = k / 3 * TAU, c = Math.cos(a), s = Math.sin(a);
        tube(mb, [[0, 0.16, 0], [c * 0.13, 0.10, s * 0.13], [c * 0.26, 0.018, s * 0.26]], 0.015, near ? 6 : 3);
    }
    mb.paint(Material.Gloss, 0.50, 0.48, 0.44, 0).lathe(0, 0.715, 0, [[0, 0], [0.36, 0], [0.375, 0.006], [0.375, 0.022], [0.367, 0.028], [0, 0.028]], sides);
    if (near) {                                         /* what waits for who sits down */
        mb.paint(Material.Metal, 0.62, 0.62, 0.62, 0).box(0.05, 0.775, -0.06, 0.10, 0.065, 0.055, 0.4);
        mb.paint(Material.Matte, 0.62, 0.61, 0.58, 0).box(0.05, 0.786, -0.06, 0.092, 0.075, 0.044, 0.4);
        mb.paint(Material.Glass, 0, 0, 0, 0).lathe(-0.12, 0.743, 0.08, [[0.028, 0], [0.036, 0.11], [0.033, 0.11], [0.025, 0.01]], 12);
        mb.paint(Material.Gloss, 0.60, 0.58, 0.54, 0).lathe(-0.02, 0.743, 0.19, [[0.03, 0], [0.075, 0.012], [0.078, 0.016], [0.02, 0.006]], 16);
        mb.lathe(-0.02, 0.750, 0.19, [[0.022, 0], [0.038, 0.05], [0.034, 0.05], [0.018, 0.006]], 12);
    }
    for (let k = 0; k < 3; k++) {
        const a = k * 2.1 + 0.15, c = Math.cos(a), s = Math.sin(a);
        chair(mb, c * 0.70, s * 0.70, c, s, near);
    }
}

/* Bent tubes, a woven seat and a woven back; (c, s) goes to its back */
function chair(mb: MeshBuilder, x: number, z: number, c: number, s: number, near: boolean): void {
    const at = (out: number, y: number, side: number): P3 => [x + c * out - s * side, y, z + s * out + c * side], sides = near ? 6 : 3;
    mb.paint(Material.Metal, 0.09, 0.085, 0.08, 0);
    for (const side of [-1, 1]) {
        tube(mb, [at(-0.21, 0, side * 0.21), at(-0.19, 0.22, side * 0.20), at(-0.17, 0.445, side * 0.19)], 0.0115, sides);
        tube(mb, [at(0.25, 0, side * 0.20), at(0.18, 0.24, side * 0.19), at(0.17, 0.45, side * 0.19), at(0.22, 0.66, side * 0.19), at(0.26, 0.82, side * 0.165)], 0.0115, sides);
        if (near) tube(mb, [at(-0.17, 0.45, side * 0.20), at(-0.18, 0.60, side * 0.225), at(-0.14, 0.655, side * 0.23), at(0.02, 0.66, side * 0.23), at(0.215, 0.65, side * 0.20)], 0.010, 6);
    }
    tube(mb, [at(0.26, 0.82, -0.165), at(0.285, 0.865, -0.09), at(0.29, 0.875, 0), at(0.285, 0.865, 0.09), at(0.26, 0.82, 0.165)], 0.0115, sides);
    tube(mb, [at(-0.17, 0.445, -0.19), at(-0.195, 0.445, -0.10), at(-0.20, 0.445, 0), at(-0.195, 0.445, 0.10), at(-0.17, 0.445, 0.19)], 0.0115, sides);
    if (near) tube(mb, [at(0.20, 0.20, -0.195), at(-0.19, 0.20, -0.20)], 0.008, 4);
    if (near) tube(mb, [at(0.20, 0.20, 0.195), at(-0.19, 0.20, 0.20)], 0.008, 4);
    mb.paint(Material.Cloth, 1, 1, 1, 1);
    sheet(mb, near ? 6 : 2, (u, v) => { const o = (v - 0.5) * 0.37, w = (u - 0.5) * 0.38; return at(o - 0.01, 0.452 - 0.030 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI), w); }, 0.012);
    sheet(mb, near ? 6 : 2, (u, v) => { const w = (u - 0.5) * 0.355, h = 0.55 + v * 0.30 - 0.035 * v * (2 * u - 1) ** 2; return at(0.198 + (h - 0.55) * 0.30 + 0.022 * Math.sin(u * Math.PI), h, w); }, 0.010);
}

/* A sheet with a thickness: its two faces and what goes around */
function sheet(mb: MeshBuilder, n: number, point: (u: number, v: number) => P3, thick: number): void {
    const normal = (u: number, v: number): P3 => {
        const e = 0.02, a = point(u + e, v), b = point(u - e, v), c = point(u, v + e), d = point(u, v - e), p = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], q = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
        const x = p[1] * q[2] - p[2] * q[1], y = p[2] * q[0] - p[0] * q[2], z = p[0] * q[1] - p[1] * q[0], l = Math.hypot(x, y, z) || 1;
        return [x / l, y / l, z / l];
    };
    const face = (side: number): number => {
        const base = mb.vertexCount;
        for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
            const u = i / n, v = j / n, p = point(u, v), m = normal(u, v), h = thick / 2 * side;
            mb.vertex(p[0] + m[0] * h, p[1] + m[1] * h, p[2] + m[2] * h, m[0] * side, m[1] * side, m[2] * side);
        }
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const o = base + j * (n + 1) + i;
            if (side > 0) mb.quad(o, o + 1, o + n + 2, o + n + 1);
            else mb.quad(o, o + n + 1, o + n + 2, o + 1);
        }
        return base;
    };
    const a = face(1), b = face(-1), w = n + 1;
    for (let k = 0; k < n; k++) {
        for (const [i, j] of [[k + 1, k], [n * w + k, n * w + k + 1], [k * w, (k + 1) * w], [(k + 1) * w + n, k * w + n]]) mb.quad(a + i, a + j, b + j, b + i);
    }
}

/* A parasol: its weight, its pole, eight ribs, a cloth that sags between them and its valance */
export function parasol(mb: MeshBuilder, near: boolean): void {
    const sides = near ? 12 : 5, steps = near ? 5 : 1, across = near ? 4 : 1;
    mb.paint(Material.Matte, 0.30, 0.29, 0.27, 0).lathe(0, 0, 0, near ? [[0.27, 0], [0.27, 0.06], [0.24, 0.085], [0.05, 0.095], [0.045, 0.24], [0, 0.24]] : [[0.27, 0], [0.26, 0.08], [0, 0.10]], near ? 20 : 7);
    mb.paint(Material.Gloss, 0.36, 0.23, 0.12, 0).cylinder(0, 0.08, 0, 0.022, 2.42, sides);
    if (near) mb.paint(Material.Metal, 0.5, 0.5, 0.5, 0).lathe(0, 1.62, 0, [[0.024, 0], [0.042, 0.01], [0.042, 0.07], [0.024, 0.08]], 12);
    const rim = 1.34, low = 1.98, top = 2.44;
    for (let k = 0; k < 8; k++) {
        const a = k / 8 * TAU, b = (k + 1) / 8 * TAU;
        if (near) {
            mb.paint(Material.Gloss, 0.36, 0.23, 0.12, 0);
            tube(mb, [[Math.cos(a) * 0.04, top - 0.03, Math.sin(a) * 0.04], [Math.cos(a) * rim * 0.5, (top + low) / 2 + 0.028, Math.sin(a) * rim * 0.5], [Math.cos(a) * rim, low - 0.012, Math.sin(a) * rim]], 0.008, 4);
            tube(mb, [[Math.cos(a) * 0.04, 1.67, Math.sin(a) * 0.04], [Math.cos(a) * rim * 0.52, (top + low) / 2 + 0.018, Math.sin(a) * rim * 0.52]], 0.006, 4);
        }
        /* The cloth, from the top to the rim: lower between two ribs */
        const point = (u: number, v: number): P3 => {
            const w = a + (b - a) * u, chord = Math.cos((b - a) / 2) / Math.cos((u - 0.5) * (b - a)), r = rim * v * chord, sag = 0.055 * v * v * Math.sin(u * Math.PI);
            return [Math.cos(w) * r, top + (low - top) * (v * 0.86 + v * v * 0.14) - sag, Math.sin(w) * r];
        };
        const stripe = k % 2;
        mb.paint(Material.Cloth, stripe ? 0.66 : 0.92, stripe ? 0.64 : 0.92, stripe ? 0.59 : 0.92, stripe ? 0 : 1);
        const base = mb.vertexCount, m = (a + b) / 2;
        for (let j = 0; j <= steps; j++) for (let i = 0; i <= across; i++) {
            const p = point(i / across, 0.02 + 0.98 * j / steps), bow = (i / across - 0.5) * 0.35;
            mb.vertex(p[0], p[1], p[2], Math.cos(m) * 0.36 - Math.sin(m) * bow, 1, Math.sin(m) * 0.36 + Math.cos(m) * bow);
        }
        for (let j = 0; j < steps; j++) for (let i = 0; i < across; i++) { const o = base + j * (across + 1) + i; mb.quad(o, o + 1, o + across + 2, o + across + 1); }
        const hem = mb.vertexCount, teeth = near ? 12 : 1;
        for (let i = 0; i <= teeth; i++) {
            const u = i / teeth, p = point(u, 1), drop = near ? 0.13 + 0.045 * Math.abs(Math.sin(u * Math.PI * 3)) : 0.16, w = a + (b - a) * u;
            mb.vertex(p[0], p[1], p[2], Math.cos(w), 0.1, Math.sin(w));
            mb.vertex(p[0] * 1.004, p[1] - drop, p[2] * 1.004, Math.cos(w), 0.1, Math.sin(w));
            if (i) mb.quad(hem + i * 2 - 2, hem + i * 2, hem + i * 2 + 1, hem + i * 2 - 1);
        }
    }
    mb.paint(Material.Gloss, 0.36, 0.23, 0.12, 0).lathe(0, top, 0, [[0.05, -0.01], [0.055, 0.02], [0.02, 0.05], [0.028, 0.08], [0, 0.11]], near ? 12 : 5, true);
}

export function bench(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.30, 0.185, 0.10, 0);
    for (let k = 0; k < 6; k++) mb.box(0, 0.455 - 0.012 * Math.sin(k / 5 * Math.PI), -0.19 + k * 0.082, 1.75, 0.03, 0.066);
    for (let k = 0; k < 4; k++) mb.box(0, 0.56 + k * 0.088, -0.262 - k * 0.028, 1.75, 0.068, 0.026);
    mb.paint(Material.Metal, 0.05, 0.055, 0.05, 0);
    for (const x of [-0.72, 0.72]) {
        tube(mb, [[x, 0.01, 0.23], [x, 0.22, 0.20], [x, 0.43, 0.22], [x, 0.435, 0], [x, 0.43, -0.2], [x, 0.60, -0.29], [x, 0.90, -0.375]], 0.018, 8);
        tube(mb, [[x, 0.43, -0.16], [x, 0.24, -0.20], [x, 0.01, -0.31]], 0.018, 8);
        tube(mb, [[x, 0.43, 0.21], [x, 0.60, 0.23], [x, 0.655, 0.18], [x, 0.66, -0.05], [x, 0.655, -0.29]], 0.016, 8);
        mb.box(x, 0.006, 0.23, 0.07, 0.012, 0.10).box(x, 0.006, -0.31, 0.07, 0.012, 0.10);
    }
}

/* A bin of flat bars around a can */
export function bin(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.03, 0.03, 0.03, 0).cylinder(0, 0.05, 0, 0.235, 0.80, 16);
    mb.paint(Material.Gloss, 1, 1, 1, 1);
    for (let k = 0; k < 22; k++) { const a = k / 22 * TAU; mb.box(Math.sin(a) * 0.275, 0.46, Math.cos(a) * 0.275, 0.048, 0.80, 0.009, a); }
    for (const y of [0.05, 0.45, 0.84]) mb.lathe(0, y, 0, [[0.284, 0], [0.284, 0.04], [0.262, 0.04], [0.262, 0], [0.284, 0]], 22);
    mb.lathe(0, 0.86, 0, [[0.29, 0.02], [0.30, 0.045], [0.21, 0.10], [0.13, 0.115], [0.125, 0.09], [0.13, -0.05]], 22, true);
    mb.paint(Material.Matte, 0.42, 0.42, 0.40, 0).box(0.05, 0.93, 0.02, 0.12, 0.10, 0.08, 0.6).box(-0.05, 0.92, -0.04, 0.07, 0.13, 0.07, 1.3);
}

export function hydrant(mb: MeshBuilder): void {
    mb.paint(Material.Gloss, 1, 1, 1, 1);
    mb.lathe(0, 0, 0, [[0.165, 0], [0.165, 0.035], [0.115, 0.04], [0.105, 0.06], [0.105, 0.47], [0.115, 0.48]], 18);
    mb.lathe(0, 0.48, 0, [[0.15, 0], [0.15, 0.03], [0.118, 0.034], [0.112, 0.09], [0.085, 0.15], [0.035, 0.185], [0.033, 0.20], [0, 0.205]], 18, true);
    const mouth = (x: number, z: number, r: number, y: number): void => {
        const n = (o: number): Point => [x * o, y, z * o, 0], p = [0.08, 0.145, 0.146, 0.185, 0.186].map((o, k): Point => { const q = n(o); return [q[0], q[1], q[2], k < 2 ? r * 0.85 : k < 4 ? r : 0.001]; });
        mb.tube(p, 12);
        tube(mb, [[x * 0.18, y, z * 0.18], [x * 0.215, y, z * 0.215]], 0.016, 5);
    };
    mouth(1, 0, 0.045, 0.38); mouth(-1, 0, 0.045, 0.38); mouth(0, 1, 0.062, 0.33);
    mb.paint(Material.Metal, 0.35, 0.33, 0.30, 0);
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU + 0.2; mb.cylinder(Math.cos(a) * 0.140, 0.035, Math.sin(a) * 0.140, 0.012, 0.018, 6); }
}

/* A trough of concrete for plants */
export function planter(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.42, 0.40, 0.36, 0).lathe(0, 0, 0, [[0.34, 0], [0.44, 0.42], [0.47, 0.43], [0.47, 0.49], [0.41, 0.49], [0.40, 0.42]], 24);
    mb.paint(Material.Matte, 0.07, 0.05, 0.035, 0).cylinder(0, 0.38, 0, 0.405, 0.045, 24);
}

/* The menu of a terrace, on its two legs */
export function menuBoard(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.26, 0.15, 0.08, 0);
    for (const s of [-1, 1]) {
        const lean = (y: number): number => s * (0.24 - y * 0.20);
        for (const x of [-0.30, 0.30]) tube(mb, [[x, 0, lean(0)], [x, 1.12, lean(1.12)]], 0.018, 4);
        for (const y of [0.20, 1.10]) tube(mb, [[-0.30, y, lean(y)], [0.30, y, lean(y)]], 0.018, 4);
        mb.paint(Material.Matte, 0.02, 0.023, 0.022, 0);
        const a = mb.vertex(-0.28, 0.22, lean(0.22) + s * 0.004, 0, 0.2, s), b = mb.vertex(0.28, 0.22, lean(0.22) + s * 0.004, 0, 0.2, s), c = mb.vertex(0.28, 1.08, lean(1.08) + s * 0.004, 0, 0.2, s), d = mb.vertex(-0.28, 1.08, lean(1.08) + s * 0.004, 0, 0.2, s);
        if (s > 0) mb.quad(a, b, c, d); else mb.quad(b, a, d, c);
        mb.paint(Material.Matte, 0.52, 0.51, 0.46, 0);     /* what the chalk says */
        for (let k = 0; k < 9; k++) {
            const w = k ? 0.10 + 0.13 * Math.abs(Math.sin(k * 5.1)) : 0.20, y = 0.98 - k * 0.075, h = k ? 0.012 : 0.030, z = lean(y) + s * 0.010, x = k ? -0.12 : 0;
            const e = mb.vertex(x - w / (k ? 2 : 1), y - h, z, 0, 0.2, s), f = mb.vertex(x + w, y - h, z, 0, 0.2, s), g = mb.vertex(x + w, y + h, z, 0, 0.2, s), i = mb.vertex(x - w / (k ? 2 : 1), y + h, z, 0, 0.2, s);
            if (s > 0) mb.quad(e, f, g, i); else mb.quad(f, e, i, g);
        }
        mb.paint(Material.Matte, 0.26, 0.15, 0.08, 0);
    }
}

/* Where the news was, before the phones */
export function newsBox(mb: MeshBuilder): void {
    mb.paint(Material.Metal, 0.25, 0.25, 0.25, 0).box(0, 0.015, 0, 0.42, 0.03, 0.40).cylinder(0, 0.03, 0, 0.04, 0.42, 10);
    mb.paint(Material.Gloss, 1, 1, 1, 1).box(0, 0.76, 0, 0.50, 0.64, 0.42).box(0, 1.10, -0.03, 0.46, 0.05, 0.34);
    mb.paint(Material.Matte, 0.50, 0.48, 0.43, 0).box(0, 0.86, 0.212, 0.36, 0.30, 0.004);
    mb.paint(Material.Matte, 0.06, 0.06, 0.06, 0).box(0, 0.95, 0.2145, 0.30, 0.045, 0.002).box(-0.08, 0.84, 0.2145, 0.14, 0.12, 0.002).box(0.09, 0.87, 0.2145, 0.12, 0.012, 0.002).box(0.09, 0.84, 0.2145, 0.12, 0.012, 0.002).box(0.09, 0.81, 0.2145, 0.12, 0.012, 0.002);
    mb.paint(Material.Metal, 0.6, 0.6, 0.6, 0);
    tube(mb, [[-0.12, 0.615, 0.215], [-0.12, 0.62, 0.25], [0.12, 0.62, 0.25], [0.12, 0.615, 0.215]], 0.010, 6);
}

export function parkingMeter(mb: MeshBuilder): void {
    mb.paint(Material.Metal, 0.30, 0.30, 0.30, 0).lathe(0, 0, 0, [[0.09, 0], [0.09, 0.015], [0.032, 0.03], [0.030, 1.08], [0.05, 1.10], [0.05, 1.14]], 12);
    mb.paint(Material.Gloss, 0.11, 0.12, 0.13, 0).lathe(0, 1.14, 0, [[0.05, 0], [0.082, 0.06], [0.085, 0.24], [0.078, 0.32], [0.045, 0.375], [0, 0.39]], 16, true);
    mb.paint(Material.Glass, 0, 0, 0, 0).box(0, 1.40, 0.079, 0.095, 0.085, 0.012);
    mb.paint(Material.Metal, 0.6, 0.6, 0.6, 0).box(0, 1.27, 0.082, 0.05, 0.075, 0.010);
}

/* A hoop for two bicycles, and one of them */
export function bicycle(mb: MeshBuilder): void {
    mb.paint(Material.Metal, 0.55, 0.55, 0.55, 0);
    tube(mb, [[0.13, 0, -0.35], [0.13, 0.70, -0.35], [0.13, 0.84, -0.22], [0.13, 0.84, 0.22], [0.13, 0.70, 0.35], [0.13, 0, 0.35]], 0.024, 8);
    const wheel = (z: number): void => {
        const ring = (r: number, thick: number, sides: number): void => {
            mb.tube(Array.from({ length: 29 }, (_, k): Point => [0, 0.34 + Math.sin(k / 28 * TAU) * r, z + Math.cos(k / 28 * TAU) * r, thick]), sides);
        };
        mb.paint(Material.Matte, 0.025, 0.025, 0.025, 0);
        ring(0.325, 0.016, 5);
        mb.paint(Material.Metal, 0.6, 0.6, 0.6, 0);
        ring(0.303, 0.009, 4);
        for (let k = 0; k < 14; k++) { const a = k / 14 * TAU; tube(mb, [[k % 2 ? 0.022 : -0.022, 0.34, z], [0, 0.34 + Math.sin(a) * 0.30, z + Math.cos(a) * 0.30]], 0.0014, 3); }
    };
    wheel(-0.52); wheel(0.52);
    mb.paint(Material.Gloss, 1, 1, 1, 1);
    tube(mb, [[0, 0.30, -0.06], [0, 0.80, -0.20]], 0.016, 6);
    tube(mb, [[0, 0.30, -0.06], [0, 0.74, 0.34]], 0.017, 6);
    tube(mb, [[0, 0.76, -0.18], [0, 0.80, 0.33]], 0.015, 6);
    for (const x of [-0.045, 0.045]) { tube(mb, [[x, 0.34, -0.52], [x * 0.4, 0.30, -0.06]], 0.009, 4); tube(mb, [[x, 0.34, -0.52], [x * 0.3, 0.74, -0.18]], 0.008, 4); tube(mb, [[x, 0.34, 0.52], [x, 0.60, 0.40], [0, 0.72, 0.35]], 0.010, 5); }
    mb.paint(Material.Metal, 0.5, 0.5, 0.5, 0);
    tube(mb, [[0, 0.72, 0.35], [0, 0.96, 0.29]], 0.012, 6);
    tube(mb, [[-0.29, 0.98, 0.16], [-0.24, 0.98, 0.27], [0, 0.96, 0.31], [0.24, 0.98, 0.27], [0.29, 0.98, 0.16]], 0.011, 6);
    tube(mb, [[0.09, 0.14, -0.06], [0.05, 0.30, -0.06], [-0.05, 0.30, -0.06], [-0.09, 0.46, -0.06]], 0.009, 5);
    mb.paint(Material.Matte, 0.03, 0.025, 0.02, 0).box(0, 0.885, -0.22, 0.13, 0.045, 0.24).box(0, 0.885, -0.08, 0.05, 0.035, 0.10).box(0.10, 0.13, -0.06, 0.09, 0.02, 0.07).box(-0.10, 0.46, -0.06, 0.09, 0.02, 0.07);
}

/* Bags and boxes somebody left at the foot of a wall */
export function rubbish(mb: MeshBuilder): void {
    for (const [x, z, r, t] of [[-0.28, 0.02, 0.27, 0.0], [0.24, 0.10, 0.24, 1.7], [0.02, 0.36, 0.20, 3.1]]) {
        const sides = 16;
        mb.paint(Material.Gloss, 0.022, 0.022, 0.025, 0);
        const base = mb.vertexCount;
        for (let j = 0; j <= 8; j++) for (let i = 0; i <= sides; i++) {
            const a = (i % sides) / sides * TAU, v = j / 8, fold = 1 + 0.07 * Math.sin(a * 5 + t + v * 3) + 0.05 * Math.sin(a * 11 + v * 9), w = r * fold * (v < 0.75 ? Math.sqrt(Math.max(0, 1 - ((v - 0.35) / 0.52) ** 2)) : v < 0.9 ? 0.17 : 0.34);
            mb.vertex(x + Math.cos(a) * w, v * r * 1.9, z + Math.sin(a) * w, Math.cos(a) + 0.4 * Math.cos(a * 5 + t), 0.4, Math.sin(a) + 0.4 * Math.sin(a * 7));
            if (j && i) { const o = base + j * (sides + 1) + i; mb.quad(o - 1, o, o - sides - 1, o - sides - 2); }
        }
    }
    mb.paint(Material.Matte, 0.33, 0.22, 0.125, 0).box(0.66, 0.14, 0.05, 0.42, 0.28, 0.34, 0.3).box(0.62, 0.37, 0.02, 0.34, 0.18, 0.28, -0.2);
}
