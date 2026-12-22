/*
 * What grows on the island. Each plant is made twice: as it is, and with a few large leaves for the distance.
 */
import { TAU, clamp, mix } from "../../core/math.ts";
import type { Random } from "../../core/random.ts";
import { Material } from "./builder.ts";
import type { MeshBuilder, Point } from "./builder.ts";

const TRUNK_HEIGHT = 8.4;

/* A palm, 9 m high for a scale of 1: a trunk that leans, fronds that arch and hang, each one with its leaflets */
export function palm(mb: MeshBuilder, random: Random, fronds: number, leaflets: number, sides: number): void {
    const near = sides > 5, rings = near ? 40 : 5, trunk: Point[] = [];
    for (let k = 0; k <= rings; k++) {
        const t = k / rings, ring = near ? (k % 2 ? 0.955 : 1.03) : 1;
        trunk.push([0.7 * t * t, TRUNK_HEIGHT * t, 0, (0.17 - 0.06 * t + 0.16 * Math.exp(-t * 14)) * ring]);
    }
    mb.paint(Material.Bark, 0.36, 0.31, 0.25, 0);
    mb.sway = (p) => (p[1] / 9.5) ** 2 * 0.55;
    mb.tube(trunk, sides);
    mb.sway = null;
    if (near) crown(mb);
    for (let f = 0; f < fronds; f++) frond(mb, random, f, fronds, leaflets);
}

/* The husk of the old fronds, and the nuts */
function crown(mb: MeshBuilder): void {
    mb.paint(Material.Bark, 0.42, 0.34, 0.20, 0.43);
    mb.lathe(0.7, TRUNK_HEIGHT - 0.75, 0, [[0.12, 0], [0.26, 0.35], [0.22, 0.75], [0.08, 1.05]], 8, true);
    mb.paint(Material.Bark, 0.30, 0.30, 0.09, 0.45);
    for (let k = 0; k < 6; k++) {
        const a = k * 1.1, x = 0.7 + Math.cos(a) * 0.27, z = Math.sin(a) * 0.27;
        mb.lathe(x, TRUNK_HEIGHT - 0.45 - (k % 2) * 0.15, z, [[0, 0], [0.11, 0.09], [0.12, 0.18], [0, 0.29]], 6, true);
    }
}

function frond(mb: MeshBuilder, random: Random, f: number, fronds: number, leaflets: number): void {
    const a = f * 2.399963 + random.range(-0.15, 0.15), dx = Math.cos(a), dz = Math.sin(a);
    const age = f / fronds;                             /* the young ones stand, the old ones hang */
    const length = random.range(2.9, 3.6), up = mix(1.25, -0.35, Math.pow(age, 0.8)), droop = mix(1.4, 2.3, age);
    const green = mix(1.0, 0.72, age), dead = age > 0.93;
    /* The rib, from the crown (0) to its tip (1) */
    const rib = (t: number): [number, number, number] => {
        const r = length * t * Math.cos(up * 0.55 - droop * t * 0.35);
        return [0.7 + dx * r, TRUNK_HEIGHT + 0.12 + length * (Math.sin(up) * t - droop * 0.42 * t * t * t), dz * r];
    };
    /* The rib has a keel, or nothing of it would be seen from the side: the leaflets would hang in the air */
    const steps = Math.max(4, Math.round(leaflets / 3)), least = leaflets > 45 ? 0.006 : leaflets > 25 ? 0.011 : 0.018;
    mb.paint(Material.Leaf, dead ? 0.42 : 0.33 * green, 0.36 * green, 0.12, 0.5);
    for (let k = 0, previous: number[] = []; k <= steps; k++) {
        const t = k / steps, p = rib(t), w = 0.035 * (1 - t) + least;
        mb.setAlpha(0.45 + 0.45 * t);
        const row = [
            mb.vertex(p[0] - dz * w, p[1], p[2] + dx * w, -dz * 0.7, 0.7, dx * 0.7), mb.vertex(p[0] + dz * w, p[1], p[2] - dx * w, dz * 0.7, 0.7, -dx * 0.7),
            mb.vertex(p[0] - dx * w, p[1] - w * 1.7, p[2] - dz * w, 0, -0.6, 0)
        ];
        if (k) for (let q = 0; q < 3; q++) mb.quad(previous[q], previous[(q + 1) % 3], row[(q + 1) % 3], row[q]);
        previous = row;
    }
    const fine = leaflets > 45, half = leaflets > 45 ? 0.016 : leaflets > 25 ? 0.021 : 0.040;
    for (let k = 0; k < leaflets; k++) {
        const t = 0.10 + 0.90 * (k + 0.5) / leaflets, p = rib(t), q = rib(Math.min(1, t + 0.05));
        const len = 0.78 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.10)), 0.7) + 0.08;
        let ax = q[0] - p[0], ay = q[1] - p[1], az = q[2] - p[2];
        const l = Math.hypot(ax, ay, az) || 1;
        ax /= l; ay /= l; az /= l;
        const tint = random.range(0.82, 1.1) * green;
        if (dead) mb.paint(Material.Leaf, 0.40, 0.29, 0.13, 0.5 + 0.45 * t);
        else mb.paint(Material.Leaf, 0.155 * tint, 0.25 * tint, 0.055 * tint, 0.5 + 0.45 * t);
        for (let side = -1; side <= 1; side += 2) {
            const hang = 0.28 + 0.45 * age + random.range(0, 0.16), sx = -dz * side, sz = dx * side;
            if (fine) {
                /* A blade folded in two, that hangs more and more toward its tip */
                const wind = random.range(-0.10, 0.10), lift = 0.10 + 0.12 * (1 - age);
                let before: number[] = [];
                for (let q = 0; q <= 3; q++) {
                    const s = q / 3, out = len * s * (0.88 - 0.10 * s), w = half * (q == 3 ? 0.12 : 1.15 - 0.45 * s), fall = lift * len * s - (hang + 0.22) * len * s * s;
                    const x = p[0] + sx * out + ax * len * (0.50 * s + wind * s), y = p[1] + ay * len * 0.45 * s + fall, z = p[2] + sz * out + az * len * (0.50 * s + wind * s);
                    const row = [mb.vertex(x - ax * w, y - ay * w, z - az * w, sx * 0.5 - ax * 0.4, 1 - s * 0.4, sz * 0.5 - az * 0.4), mb.vertex(x + ax * w, y + ay * w, z + az * w, sx * 0.5 + ax * 0.4, 1 - s * 0.4, sz * 0.5 + az * 0.4)];
                    if (q) mb.quad(before[0], before[1], row[1], row[0]);
                    before = row;
                }
                continue;
            }
            const mx = p[0] + (sx * 0.5 + ax * 0.26) * len, my = p[1] + ay * 0.2 * len - hang * len * 0.25, mz = p[2] + (sz * 0.5 + az * 0.26) * len;
            const wx = ax * half, wy = ay * half, wz = az * half;
            const i = mb.vertex(p[0] - wx, p[1] - wy, p[2] - wz, sx * 0.45, 1, sz * 0.45);
            const j = mb.vertex(p[0] + wx, p[1] + wy, p[2] + wz, sx * 0.45, 1, sz * 0.45);
            const g = mb.vertex(mx + wx * 1.25, my + wy, mz + wz * 1.25, sx * 0.4, 0.9, sz * 0.4);
            const h = mb.vertex(mx - wx * 1.25, my - wy, mz - wz * 1.25, sx * 0.4, 0.9, sz * 0.4);
            const tip = mb.vertex(
                p[0] + (sx * 0.86 + ax * 0.55) * len, p[1] + ay * 0.4 * len - hang * len, p[2] + (sz * 0.86 + az * 0.55) * len,
                sx * 0.7, 0.7, sz * 0.7
            );
            mb.quad(i, j, g, h);
            mb.triangle(h, g, tip);
        }
    }
}

/* A palm from so far that a leaflet is less than a pixel: each frond is a strip folded in two. Also what casts its far shadow */
export function palmLow(mb: MeshBuilder): void {
    mb.paint(Material.Bark, 0.36, 0.31, 0.25, 0);
    mb.sway = (p) => (p[1] / 9.5) ** 2 * 0.55;
    mb.tube([[0, 0, 0, 0.24], [0.17, TRUNK_HEIGHT * 0.5, 0, 0.14], [0.7, TRUNK_HEIGHT, 0, 0.12]], 4);
    mb.sway = null;
    for (let f = 0; f < 18; f++) {
        const a = f * 2.399963, dx = Math.cos(a), dz = Math.sin(a), age = f / 18, green = mix(1.0, 0.72, age), top = TRUNK_HEIGHT + 0.12;
        let before: number[] = [];
        for (const [out, up, w, t] of [[0.1, 0, 0.10, 0], [1.3, mix(1.25, -0.05, age), 0.42, 0.45], [2.3, mix(1.0, -0.95, age), 0.36, 0.75], [3.0, mix(0.35, -2.0, age), 0.05, 1]] as const) {
            mb.paint(Material.Leaf, 0.15 * green, 0.24 * green, 0.053 * green, 0.5 + 0.45 * t);
            const x = 0.7 + dx * out, z = dz * out, y = top + up, down = y - w * 0.55;
            const row = [mb.vertex(x - dz * w, down, z + dx * w, -dz * 0.5, 1, dx * 0.5), mb.vertex(x, y, z, 0, 1, 0), mb.vertex(x + dz * w, down, z - dx * w, dz * 0.5, 1, -dx * 0.5)];
            if (before.length) { mb.quad(before[0], before[1], row[1], row[0]); mb.quad(before[1], before[2], row[2], row[1]); }
            before = row;
        }
    }
}

/* A leaf: pointed, folded along its rib, that bends down. From its foot along (dx, dy, dz), its face up. plain: two triangles, for the distance */
function leaf(mb: MeshBuilder, x: number, y: number, z: number, dx: number, dy: number, dz: number, long: number, wide: number, bend: number, light: Point, fine = false, plain = false): void {
    const l = Math.hypot(dx, dz) || 1, sx = -dz / l * wide, sz = dx / l * wide, [cx, cy, cz, round] = light;
    /* Lit half as itself, half as the ball it's on */
    const at = (t: number, side: number): number => {
        const px = x + dx * long * t + sx * side, py = y + dy * long * t - bend * long * t * t + Math.abs(side) * wide * 0.35, pz = z + dz * long * t + sz * side;
        return mb.vertex(px, py, pz, (px - cx) * round - dx * 0.35 - sx * side * 5, (py - cy) * round + 0.55, (pz - cz) * round - dz * 0.35 - sz * side * 5);
    };
    if (fine) {
        /* Rounder toward its foot, with a long tip that hangs */
        let before = [at(0, 0.10), at(0, 0), at(0, -0.10)];
        for (const [t, w] of [[0.16, 0.72], [0.38, 1], [0.62, 0.80], [0.84, 0.34]] as const) {
            const row = [at(t, w), at(t + 0.02, 0), at(t, -w)];
            mb.quad(before[0], row[0], row[1], before[1]);
            mb.quad(before[1], row[1], row[2], before[2]);
            before = row;
        }
        const end = at(1.02, 0);
        mb.triangle(before[0], end, before[1]);
        mb.triangle(before[1], end, before[2]);
        return;
    }
    if (plain) {
        const foot = at(0, 0), a = at(0.44, 1), tip = at(1, 0), b = at(0.44, -1);
        mb.quad(foot, a, tip, b);
        return;
    }
    const foot = at(0, 0), a = at(0.42, 1), m = at(0.45, 0), b = at(0.42, -1), tip = at(1, 0);
    mb.triangle(foot, a, m);
    mb.triangle(foot, m, b);
    mb.triangle(a, tip, m);
    mb.triangle(m, tip, b);
}

/* Four corners around a point, lit as the ball it's on: a clump of leaves from afar */
function clump(mb: MeshBuilder, random: Random, x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number): void {
    const a = random.next() * TAU, c = Math.cos(a) * size, s = Math.sin(a) * size;
    const u = random.range(-0.5, 0.5) * size, v = random.range(-0.5, 0.5) * size;
    const i = mb.vertex(x - c, y - u, z - s, nx, ny, nz), j = mb.vertex(x - s * 0.55, y + v, z + c * 0.55, nx, ny, nz);
    const k = mb.vertex(x + c, y + u, z + s, nx, ny, nz), l = mb.vertex(x + s * 0.55, y - v, z - c * 0.55, nx, ny, nz);
    mb.quad(i, j, k, l);
}

/* The balls a tree is made of */
const HEADS: readonly Point[] = [[0, 4.1, 0, 1.75], [1.3, 3.6, 0.5, 1.25], [-1.2, 3.8, -0.6, 1.3], [0.2, 3.7, 1.35, 1.2], [-0.3, 3.5, -1.4, 1.15]];

const LEAVES = 7200;

/*
 * A round tree of the avenues, 5.5 m high, with as many leaves as it's asked. The fewer, the larger: a tree is as dense
 * and as dark from any distance. A few large clumps (low) from very far
 */
export function tree(mb: MeshBuilder, random: Random, leaves: number, sides: number, low = false): void {
    const near = leaves == LEAVES, size = Math.sqrt(LEAVES / leaves), heads = HEADS;
    mb.paint(Material.Bark, 0.17, 0.13, 0.10, 0);
    mb.sway = (p) => p[1] / 9 * 0.25;
    mb.tube([[0, -0.05, 0, 0.30], [0.02, 0.18, 0, 0.21], [0.05, 1.2, 0, 0.17], [-0.05, 2.6, 0.08, 0.14]], sides);
    if (!low) for (const h of heads) mb.tube([[-0.03, 2.2, 0.05, 0.11], [h[0] * 0.35, h[1] - 1.0, h[2] * 0.35, 0.075], [h[0] * 0.75, h[1] - 0.2, h[2] * 0.75, 0.035]], near ? 7 : 4);
    if (near) for (const h of heads) for (let k = 0; k < 7; k++) {
        const a = random.next() * TAU, y = random.range(-0.2, 0.9), r = h[3] * 0.72;
        mb.tube([[h[0] * 0.5, h[1] - 0.6, h[2] * 0.5, 0.028], [h[0] + Math.cos(a) * r, h[1] + y * r * 0.7, h[2] + Math.sin(a) * r, 0.007]], 3);
    }
    mb.sway = null;
    for (let k = 0; k < leaves; k++) {
        const h = heads[k % heads.length], y = random.range(-0.75, 1), a = random.next() * TAU, r = Math.sqrt(1 - y * y), d = low ? random.range(0.72, 1.05) : random.range(0.60, 1.05);
        const nx = Math.cos(a) * r, nz = Math.sin(a) * r, t = random.range(0.6, 1.15) * (0.72 + 0.28 * y) * (low ? 1 : mix(0.55, 1.1, (d - 0.6) / 0.45));
        const x = h[0] + nx * h[3] * d, top = h[1] + y * h[3] * 0.72 * d, z = h[2] + nz * h[3] * d;
        mb.paint(Material.Leaf, 0.105 * t, 0.175 * t, 0.045 * t, 0.42);
        if (low) { clump(mb, random, x, top, z, nx, y + 0.35, nz, random.range(0.11, 0.21) * 4.6); continue; }
        const turn = a + random.range(-1.3, 1.3);
        leaf(mb, x, top, z, Math.cos(turn), random.range(-0.5, 0.45), Math.sin(turn), random.range(0.13, 0.22) * size, random.range(0.034, 0.052) * size, random.range(0.1, 0.5) / size, [h[0], h[1] - 0.6, h[2], 0.7], false, !near);
    }
}

/* A bush, with flowers. fine: seen from a step away, twice as many leaves, half as big */
export function bush(mb: MeshBuilder, random: Random, near: boolean, fine = false): void {
    if (near) for (let k = 0; k < 16; k++) {
        const a = random.next() * TAU, r = random.range(0.2, 0.5);
        mb.paint(Material.Bark, 0.14, 0.10, 0.07, 0.05).tube([[Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05, 0.014], [Math.cos(a) * r, random.range(0.35, 0.65), Math.sin(a) * r, 0.005]], 3);
    }
    for (let k = fine ? 3000 : near ? 1500 : 190; k > 0; k--) {
        const a = random.next() * TAU, y = random.next(), r = Math.sqrt(1 - y * y) * 0.6, d = near ? random.range(0.55, 1.05) : 1, t = random.range(0.6, 1.2) * (0.6 + 0.4 * y) * mix(0.5, 1, (d - 0.55) * 2);
        const x = Math.cos(a) * r * d, z = Math.sin(a) * r * d, top = clamp(y, 0.05, 1) * 0.75 * d;
        if (!near) {
            if (random.chance(0.10)) mb.paint(Material.Leaf, 0.62, 0.10, 0.26, 0.15);
            else mb.paint(Material.Leaf, 0.10 * t, 0.17 * t, 0.04 * t, 0.15);
            clump(mb, random, x, top, z, Math.cos(a) * r, y + 0.4, Math.sin(a) * r, 0.13);
            continue;
        }
        const turn = a + random.range(-1.1, 1.1);
        mb.paint(Material.Leaf, 0.10 * t, 0.17 * t, 0.04 * t, 0.15);
        leaf(mb, x, top, z, Math.cos(turn), random.range(-0.2, 0.7), Math.sin(turn), random.range(0.075, 0.125) * (fine ? 0.72 : 1), random.range(0.020, 0.031) * (fine ? 0.70 : 1), random.range(0.1, 0.6), [0, 0, 0, 1.1], fine);
    }
    if (!near) return;
    /* Five petals each, a stamen */
    for (let k = 0; k < 17; k++) {
        const a = random.next() * TAU, y = random.range(0.25, 1), r = Math.sqrt(1 - y * y) * 0.62, x = Math.cos(a) * r, z = Math.sin(a) * r, top = y * 0.79, t = random.range(0.75, 1.1), size = random.range(0.045, 0.065);
        for (let q = 0; q < 5; q++) {
            const b = q / 5 * TAU + a;
            mb.paint(Material.Leaf, 0.62 * t, 0.055 * t, 0.17 * t, 0.15);
            leaf(mb, x, top, z, Math.cos(b) * 0.8 + Math.cos(a) * 0.3, 0.42, Math.sin(b) * 0.8 + Math.sin(a) * 0.3, size, size * 0.42, 0.25, [x, top - 0.1, z, 6], fine);
        }
        mb.paint(Material.Cloth, 0.72, 0.50, 0.10, 0).tube([[x, top, z, 0.003], [x + Math.cos(a) * 0.03, top + 0.045, z + Math.sin(a) * 0.03, 0.002]], 3);
    }
}

/* Long stiff leaves from the ground, for the planters */
export function agave(mb: MeshBuilder, random: Random): void {
    for (let k = 0; k < 34; k++) {
        const a = k * 2.399963, up = mix(1.5, 0.35, k / 34), long = random.range(0.48, 0.72), t = random.range(0.8, 1.1), dx = Math.cos(a) * Math.cos(up), dz = Math.sin(a) * Math.cos(up);
        let before: number[] = [];
        for (let s = 0; s <= 5; s++) {
            const q = s / 5, w = 0.036 * Math.sqrt(1 - q * q) * (0.75 + q * 0.6), x = dx * long * q, y = Math.sin(up) * long * q - 0.12 * q * q * long, z = dz * long * q, sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
            mb.paint(Material.Leaf, 0.12 * t, 0.19 * t, 0.10 * t, 0.1 * q);
            const row = [mb.vertex(x + sx, y + w * 0.5, z + sz, sx * 14, 1, sz * 14), mb.vertex(x, y, z, 0, 1, 0), mb.vertex(x - sx, y + w * 0.5, z - sz, -sx * 14, 1, -sz * 14)];
            if (s) { mb.quad(before[0], row[0], row[1], before[1]); mb.quad(before[1], row[1], row[2], before[2]); }
            before = row;
        }
    }
}
