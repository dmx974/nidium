/*
 * What stands in the streets, on the beach, on the roofs and in the marina. The foot of each one is at the origin.
 */
import { TAU } from "../../core/math.ts";
import { PLAN } from "../../world/plan.ts";
import { Material } from "./builder.ts";
import type { MeshBuilder } from "./builder.ts";

/* A block with its sidewalks: a slab whose corners are round */
export function block(mb: MeshBuilder): void {
    const w = PLAN.PX - 2 * PLAN.RW, d = PLAN.PZ - 2 * PLAN.RW, r = PLAN.CORNER, steps = 6, top = PLAN.CURB;
    mb.paint(Material.Matte, 1, 1, 1);
    const center = mb.vertex(0, top, 0, 0, 1, 0), base = mb.vertexCount, count = 4 * (steps + 1);
    for (let i = 0; i < count; i++) {
        const quarter = Math.floor(i / (steps + 1)), a = (quarter + (i % (steps + 1)) / steps) * Math.PI / 2;
        const c = Math.cos(a), s = Math.sin(a);
        const x = (quarter == 0 || quarter == 3 ? 1 : -1) * (w / 2 - r) + c * r, z = (quarter < 2 ? 1 : -1) * (d / 2 - r) + s * r;
        mb.vertex(x, top, z, 0, 1, 0);
        mb.vertex(x, top, z, c, 0, s);
        mb.vertex(x, -0.05, z, c, 0, s);
    }
    for (let i = 0; i < count; i++) {
        const a = base + i * 3, b = base + ((i + 1) % count) * 3;
        mb.triangle(center, b, a);
        mb.quad(a + 1, b + 1, b + 2, a + 2);
    }
}

/* Its arm goes over the road along +x */
export function streetLamp(mb: MeshBuilder): void {
    mb.paint(Material.Metal, 0.18, 0.20, 0.21, 0);
    mb.lathe(0, 0, 0, [[0.16, 0], [0.16, 0.5], [0.085, 0.62], [0.06, 7.6]], 8);
    mb.tube([[0, 7.5, 0, 0.055], [0.35, 8.05, 0, 0.05], [1.1, 8.3, 0, 0.045], [2.3, 8.35, 0, 0.04]], 6);
    mb.box(2.6, 8.33, 0, 0.95, 0.10, 0.30);
    mb.paint(Material.Lamp, 1, 0.9, 0.75, 0).box(2.6, 8.265, 0, 0.8, 0.03, 0.22);
}

/* A mast at the corner, an arm along +x; the lenses look to +z */
export function trafficLight(mb: MeshBuilder): void {
    mb.paint(Material.Metal, 0.14, 0.15, 0.15, 0).cylinder(0, 0, 0, 0.09, 5.9, 8);
    mb.tube([[0, 5.6, 0, 0.07], [3.1, 5.8, 0, 0.055], [6.2, 5.85, 0, 0.045]], 6);
    const lenses = [[1, 0.03, 0.01], [1, 0.45, 0.01], [0.05, 0.9, 0.45]];
    for (const [x, y] of [[5.6, 5.55], [2.4, 5.5], [0, 3.2]]) {
        mb.paint(Material.Matte, 0.06, 0.055, 0.03, 0).box(x, y, 0.13, 0.34, 1.02, 0.18);
        lenses.forEach(([r, g, b], k) => {
            mb.paint(Material.Red + k, r, g, b, 0);
            disk(mb, x, y + 0.31 - k * 0.31, 0.226, 0.115);
        });
    }
}

function disk(mb: MeshBuilder, x: number, y: number, z: number, radius: number): void {
    const center = mb.vertex(x, y, z, 0, 0, 1);
    for (let i = 0; i <= 10; i++) {
        const a = i / 10 * TAU, q = mb.vertex(x + Math.cos(a) * radius, y + Math.sin(a) * radius, z, 0, 0, 1);
        if (i) mb.triangle(center, q - 1, q);
    }
}

export function lounger(mb: MeshBuilder): void {
    mb.paint(Material.Gloss, 0.75, 0.74, 0.70, 0).box(0, 0.28, 0, 0.62, 0.05, 1.3);
    for (const x of [-0.27, 0.27]) for (const z of [-0.55, 0.55]) mb.box(x, 0.13, z, 0.05, 0.28, 0.05);
    mb.paint(Material.Cloth, 1, 1, 1, 1).box(0, 0.335, 0, 0.56, 0.06, 1.28);
    /* Its back, raised */
    const a = mb.vertex(-0.28, 0.36, -0.62, 0, 0.7, 0.7), b = mb.vertex(0.28, 0.36, -0.62, 0, 0.7, 0.7);
    mb.quad(a, b, mb.vertex(0.28, 0.72, -0.98, 0, 0.7, 0.7), mb.vertex(-0.28, 0.72, -0.98, 0, 0.7, 0.7));
}

/* The hut of the lifeguards, on its posts, with a ramp to the sand */
export function lifeguardHut(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.75, 0.70, 0.62, 0);
    for (const x of [-1.2, 1.2]) for (const z of [-1.2, 1.2]) mb.box(x, 0.7, z, 0.16, 2.2, 0.16);
    mb.box(0, 1.82, 0.3, 3.6, 0.12, 4.2);
    for (let k = 0; k < 7; k++) mb.box(0, 1.7 - k * 0.27, 2.6 + k * 0.28, 1.2, 0.06, 0.3);
    mb.paint(Material.Gloss, 1, 1, 1, 1).box(0, 3.0, 0, 2.5, 2.2, 2.4);
    mb.paint(Material.Glass, 0, 0, 0, 0).box(0, 3.2, 0.02, 2.0, 1.1, 2.42).box(0.02, 3.2, 0, 2.54, 1.1, 1.7);
    mb.paint(Material.Gloss, 0.95, 0.75, 0.25, 0).box(0, 4.18, 0.2, 3.3, 0.14, 3.6);
    mb.paint(Material.Gloss, 0.85, 0.85, 0.82, 0).box(0, 2.4, 2.35, 3.5, 0.06, 0.06);
    for (const x of [-1.75, 1.75]) mb.box(x, 2.4, 0.3, 0.06, 0.06, 4.1);
    for (const x of [-1.75, 0, 1.75]) mb.box(x, 2.1, 2.35, 0.06, 0.6, 0.06);
}

/* On the roofs: a machine with its two fans, a tank */
export function roofMachine(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.55, 0.55, 0.53, 0).box(0, 0.55, 0, 1.8, 1.1, 1.2);
    mb.paint(Material.Metal, 0.15, 0.15, 0.15, 0);
    for (const x of [-0.4, 0.45]) mb.lathe(x, 1.1, 0, [[0.38, 0], [0.38, 0.12], [0, 0.10]], 10);
}

export function waterTank(mb: MeshBuilder): void {
    mb.paint(Material.Matte, 0.46, 0.36, 0.26, 0).lathe(0, 1.6, 0, [[1.25, 0], [1.25, 2.6], [1.32, 2.62], [0, 3.6]], 14);
    mb.paint(Material.Metal, 0.16, 0.16, 0.16, 0);
    for (const x of [-0.8, 0.8]) for (const z of [-0.8, 0.8]) mb.box(x, 0.8, z, 0.12, 1.6, 0.12);
}

/* A motor yacht of 13 m; its bow is at +z */
export function boat(mb: MeshBuilder): void {
    const sections = 14, half = 7, across = half * 2 + 1, base = mb.vertexCount;
    const width = (t: number): number => Math.pow(1 - Math.pow(t, 2.6), 0.7), deck = (t: number): number => 1.35 + 0.75 * t * t;
    mb.paint(Material.Gloss, 0.85, 0.85, 0.83, 0);
    for (let s = 0; s <= sections; s++) {
        const t = s / sections, w = 2.1 * width(t) + 0.02;
        for (let k = 0; k < across; k++) {
            const u = (k - half) / half, a = Math.abs(u);
            mb.vertex(Math.sign(u) * w * Math.pow(a, 0.45), -0.7 + (deck(t) + 0.7) * a * a, -6 + 13 * t + a * a * 0.9 * t, u, -0.25, t * 0.5);
            if (s && k) mb.quad(base + (s - 1) * across + k - 1, base + (s - 1) * across + k, base + s * across + k, base + s * across + k - 1);
        }
    }
    mb.paint(Material.Matte, 0.52, 0.36, 0.20, 0);
    for (let s = 0; s <= sections; s++) {
        const t = s / sections, w = 2.0 * width(t) + 0.01, y = deck(t) - 0.2, z = -6 + 13.6 * t;
        const a = mb.vertex(-w, y, z, 0, 1, 0), b = mb.vertex(w, y, z, 0, 1, 0);
        if (s) mb.quad(a - 2, a, b, b - 2);
    }
    mb.paint(Material.Gloss, 0.88, 0.88, 0.86, 0).box(0, 2.0, -0.6, 3.0, 1.6, 6.0).box(0, 3.35, -1.2, 2.6, 0.12, 4.6);
    mb.paint(Material.Glass, 0, 0, 0, 0).box(0, 2.25, -0.55, 3.06, 0.62, 5.7).box(0, 3.05, 0.3, 2.3, 0.5, 0.1);
    mb.paint(Material.Metal, 0.7, 0.7, 0.7, 0).cylinder(0, 3.4, -2.6, 0.04, 2.0, 6);
}
