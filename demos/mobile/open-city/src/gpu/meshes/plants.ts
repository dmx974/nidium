/*
 * What grows on the island. The further a plant is, the fewer and the larger its leaves: each leaf has a rank, the first
 * ones to go shrink to nothing while the others grow (src/gpu/shaders/leaves.ts), so that a plant is as dense from any
 * distance, nothing pops, and no leaf gets thinner than a pixel. The levels of a plant are therefore the beginnings of
 * one list. The same parts are made three times: finely for a few meters, plainly, and with a triangle per leaf from afar.
 */
import { TAU, clamp, mix } from "../../core/math.ts";
import type { Random } from "../../core/random.ts";
import { rankOf } from "../shaders/leaves.ts";
import { Material } from "./builder.ts";
import type { MeshBuilder, Point } from "./builder.ts";

const TRUNK_HEIGHT = 8.4;

/* How the leaves of a plant grow while others go: a leaflet gets wider, the leaf of a tree larger */
export const WIDER = 1, LARGER = 0.5;

/* Makes the leaves of the list from one to another; all is how many there are */
export type LeafMaker = (from: number, to: number) => void;

export enum Detail { Fine, Plain, Bare }

/* What a plant is made of. make() makes all but its leaves */
export interface Plant {
    readonly leaves: number;
    make(mb: MeshBuilder, detail: Detail): LeafMaker;
}

interface Frond { dx: number; dz: number; age: number; length: number; up: number; droop: number; green: number; dead: boolean }
interface Leaflet { frond: Frond; t: number; side: number; hang: number; wind: number; tint: number }

const FRONDS = 28, LEAFLETS = 40, HALF_WIDTH = 0.021;

/* A palm, 9 m high for a scale of 1: a trunk that leans, fronds that arch and hang, each one with its leaflets */
export class Palm implements Plant {
    readonly leaves = FRONDS * LEAFLETS * 2;
    private readonly fronds: Frond[] = [];
    private readonly leaflets: Leaflet[] = [];

    constructor(random: Random) {
        for (let f = 0; f < FRONDS; f++) {
            /* The young ones stand, the old ones hang */
            const a = f * 2.399963 + random.range(-0.15, 0.15), age = f / FRONDS;
            const frond: Frond = {
                dx: Math.cos(a), dz: Math.sin(a), age, length: random.range(2.9, 3.6), up: mix(1.25, -0.35, Math.pow(age, 0.8)), droop: mix(1.4, 2.3, age),
                green: mix(1.0, 0.72, age), dead: age > 0.95
            };
            this.fronds.push(frond);
            for (let k = 0; k < LEAFLETS; k++) for (let side = -1; side <= 1; side += 2) this.leaflets.push({
                frond, t: 0.10 + 0.90 * (k + 0.5) / LEAFLETS, side, hang: 0.28 + 0.45 * age + random.range(0, 0.16), wind: random.range(-0.10, 0.10), tint: random.range(0.82, 1.1) * frond.green
            });
        }
        /* What is left of a frond is even at any distance: every other leaflet goes, then every other one of the rest */
        const turn = new Map(this.leaflets.map((l) => [l, halves(Math.round((l.t - 0.10) / 0.90 * LEAFLETS - 0.5)) + random.range(0, 0.02)]));
        this.leaflets.sort((a, b) => (turn.get(a) || 0) - (turn.get(b) || 0));
    }

    make(mb: MeshBuilder, detail: Detail): LeafMaker {
        const fine = detail == Detail.Fine, bare = detail == Detail.Bare, rings = fine ? 40 : bare ? 4 : 7, trunk: Point[] = [];
        for (let k = 0; k <= rings; k++) {
            const t = fine ? k / rings : (k / rings) ** 1.8, ring = fine ? (k % 2 ? 0.955 : 1.03) : 1;
            trunk.push([0.7 * t * t, TRUNK_HEIGHT * t, 0, (0.17 - 0.06 * t + 0.16 * Math.exp(-t * 14)) * ring]);
        }
        mb.paint(Material.Bark, 0.36, 0.31, 0.25, 0);
        mb.sway = (p) => (p[1] / 9.5) ** 2 * 0.55;
        mb.tube(trunk, fine ? 12 : bare ? 4 : 6);
        mb.sway = null;
        crown(mb, detail);
        for (const frond of this.fronds) midrib(mb, frond, detail);
        return (from, to) => {
            for (let k = from; k < to; k++) leaflet(mb, this.leaflets[k], rankOf(k, this.leaves, WIDER), detail);
            mb.fixed();
        };
    }
}

/* 0, 1/2, 1/4, 3/4, 1/8...: the numbers under any share of it are as far from each other as can be */
function halves(k: number): number {
    let sum = 0;
    for (let part = 0.5; k > 0; k = Math.floor(k / 2), part /= 2) sum += (k % 2) * part;
    return sum;
}

/* The husk of the old fronds, and the nuts */
function crown(mb: MeshBuilder, detail: Detail): void {
    const fine = detail == Detail.Fine;
    mb.paint(Material.Bark, 0.42, 0.34, 0.20, 0.43);
    mb.lathe(0.7, TRUNK_HEIGHT - 0.75, 0, [[0.12, 0], [0.26, 0.35], [0.22, 0.75], [0.08, 1.05]], fine ? 8 : 5, true);
    if (detail == Detail.Bare) return;
    mb.paint(Material.Bark, 0.30, 0.30, 0.09, 0.45);
    for (let k = 0; k < 6; k++) {
        const a = k * 1.1, x = 0.7 + Math.cos(a) * 0.27, z = Math.sin(a) * 0.27;
        mb.lathe(x, TRUNK_HEIGHT - 0.45 - (k % 2) * 0.15, z, fine ? [[0, 0], [0.11, 0.09], [0.12, 0.18], [0, 0.29]] : [[0, 0], [0.13, 0.14], [0, 0.29]], fine ? 6 : 4, true);
    }
}

/* The rib of a frond, from the crown (0) to its tip (1) */
function ribAt(f: Frond, t: number): [number, number, number] {
    const r = f.length * t * Math.cos(f.up * 0.55 - f.droop * t * 0.35);
    return [0.7 + f.dx * r, TRUNK_HEIGHT + 0.12 + f.length * (Math.sin(f.up) * t - f.droop * 0.42 * t * t * t), f.dz * r];
}

/* It has a keel, or nothing of it would be seen from the side: the leaflets would hang in the air. From far, the keel alone, and its top */
function midrib(mb: MeshBuilder, f: Frond, detail: Detail): void {
    /* Pale from near; from far it's narrower than a pixel, and would sparkle in the green */
    const { dx, dz } = f, fine = detail == Detail.Fine, steps = [14, 5, 3][detail], pale = [1, 0.55, 0.2][detail];
    mb.paint(Material.Leaf, f.dead ? 0.42 : mix(0.155, 0.33, pale) * f.green, mix(0.25, 0.36, pale) * f.green, mix(0.055, 0.12, pale), 0.5);
    for (let k = 0, previous: number[] = []; k <= steps; k++) {
        const t = k / steps, p = ribAt(f, t), w = 0.030 * (1 - t) + 0.009;
        mb.setAlpha(0.45 + 0.45 * t);
        mb.around(p[0], p[1], p[2], 1);
        const row = [
            mb.vertex(p[0] - dz * w, p[1], p[2] + dx * w, -dz * 0.7, 0.7, dx * 0.7), mb.vertex(p[0] + dz * w, p[1], p[2] - dx * w, dz * 0.7, 0.7, -dx * 0.7),
            mb.vertex(p[0] - dx * w, p[1] - w * 1.7, p[2] - dz * w, 0, -0.6, 0)
        ];
        if (k) for (let q = fine ? 0 : 1; q < 3; q++) mb.quad(previous[q], previous[(q + 1) % 3], row[(q + 1) % 3], row[q]);
        previous = row;
    }
    mb.fixed();
}

/* A blade folded in two, that hangs more and more toward its tip */
function leaflet(mb: MeshBuilder, { frond, t, side, hang, wind, tint }: Leaflet, rank: number, detail: Detail): void {
    const { dx, dz, age } = frond, fine = detail == Detail.Fine, bare = detail == Detail.Bare, p = ribAt(frond, t), next = ribAt(frond, Math.min(1, t + 0.05));
    const long = 0.80 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.10)), 0.7) + 0.08, sx = -dz * side, sz = dx * side, lift = 0.10 + 0.12 * (1 - age);
    let ax = next[0] - p[0], ay = next[1] - p[1], az = next[2] - p[2];
    const l = Math.hypot(ax, ay, az) || 1;
    ax /= l; ay /= l; az /= l;
    if (t == 1 || l < 1e-3) return;
    if (frond.dead) mb.paint(Material.Leaf, 0.40, 0.29, 0.13, 0.5 + 0.45 * t);
    else mb.paint(Material.Leaf, 0.155 * tint, 0.25 * tint, 0.055 * tint, 0.5 + 0.45 * t);
    let before: number[] = [];
    for (const s of fine ? [0, 1 / 3, 2 / 3, 1] : bare ? [0, 1] : [0, 0.5, 1]) {
        const out = long * s * (0.88 - 0.10 * s), w = HALF_WIDTH * (s == 1 ? 0.12 : bare ? 1.5 : 1.15 - 0.45 * s), fall = lift * long * s - (hang + 0.22) * long * s * s;
        const x = p[0] + sx * out + ax * long * (0.50 + wind) * s, y = p[1] + ay * long * 0.45 * s + fall, z = p[2] + sz * out + az * long * (0.50 + wind) * s;
        mb.around(x, y, z, rank);
        const corner = (way: number): number => mb.vertex(x + ax * w * way, y + ay * w * way, z + az * w * way, sx * 0.5 + ax * 0.4 * way, 1 - s * 0.4, sz * 0.5 + az * 0.4 * way);
        if (!fine && s == 1) { mb.triangle(before[0], before[1], corner(0)); return; }
        const row = [corner(-1), corner(1)];
        if (s) mb.quad(before[0], before[1], row[1], row[0]);
        before = row;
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

/* How much of it is made: with a long tip and a fold, folded, two triangles, or one of the same size */
enum Cut { Fine, Folded, Plain, Bare }

/* A leaf: from its foot along (dx, dy, dz), its face up */
interface Leaf { x: number; y: number; z: number; dx: number; dy: number; dz: number; long: number; wide: number; bend: number; light: Point; color: readonly [number, number, number] }

/* Pointed, folded along its rib, it bends down */
function leaf(mb: MeshBuilder, { x, y, z, dx, dy, dz, long, wide, bend, light, color }: Leaf, rank: number, sway: number, cut: Cut): void {
    const l = Math.hypot(dx, dz) || 1, sx = -dz / l * wide, sz = dx / l * wide, [cx, cy, cz, round] = light;
    /* Lit half as itself, half as the ball it's on */
    const at = (t: number, side: number): number => {
        const px = x + dx * long * t + sx * side, py = y + dy * long * t - bend * long * t * t + Math.abs(side) * wide * 0.35, pz = z + dz * long * t + sz * side;
        return mb.vertex(px, py, pz, (px - cx) * round - dx * 0.35 - sx * side * 5, (py - cy) * round + 0.55, (pz - cz) * round - dz * 0.35 - sz * side * 5);
    };
    mb.paint(Material.Leaf, color[0], color[1], color[2], sway);
    mb.around(x + dx * long * 0.45, y + dy * long * 0.45, z + dz * long * 0.45, rank);
    if (cut == Cut.Plain) {
        mb.quad(at(0, 0), at(0.44, 1), at(1, 0), at(0.44, -1));
        return;
    }
    if (cut == Cut.Bare) {
        mb.triangle(at(0.2, 1.2), at(1.03, 0), at(0.2, -1.2));
        return;
    }
    if (cut == Cut.Folded) {
        const foot = at(0, 0), a = at(0.42, 1), m = at(0.45, 0), b = at(0.42, -1), tip = at(1, 0);
        mb.triangle(foot, a, m);
        mb.triangle(foot, m, b);
        mb.triangle(a, tip, m);
        mb.triangle(m, tip, b);
        return;
    }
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
}

/* The balls a tree is made of */
const HEADS: readonly Point[] = [[0, 4.1, 0, 1.75], [1.3, 3.6, 0.5, 1.25], [-1.2, 3.8, -0.6, 1.3], [0.2, 3.7, 1.35, 1.2], [-0.3, 3.5, -1.4, 1.15]];

/* A round tree of the avenues, 5.5 m high */
export class Tree implements Plant {
    readonly leaves = 5200;
    private readonly list: Leaf[] = [];
    private readonly twigs: Point[][] = [];

    constructor(random: Random) {
        for (const h of HEADS) for (let k = 0; k < 7; k++) {
            const a = random.next() * TAU, y = random.range(-0.2, 0.9), r = h[3] * 0.72;
            this.twigs.push([[h[0] * 0.5, h[1] - 0.6, h[2] * 0.5, 0.028], [h[0] + Math.cos(a) * r, h[1] + y * r * 0.7, h[2] + Math.sin(a) * r, 0.007]]);
        }
        for (let k = 0; k < this.leaves; k++) {
            const h = HEADS[k % HEADS.length], y = random.range(-0.75, 1), a = random.next() * TAU, r = Math.sqrt(1 - y * y), d = random.range(0.60, 1.05);
            const nx = Math.cos(a) * r, nz = Math.sin(a) * r, t = random.range(0.6, 1.15) * (0.72 + 0.28 * y) * mix(0.55, 1.1, (d - 0.6) / 0.45), turn = a + random.range(-1.3, 1.3);
            this.list.push({
                x: h[0] + nx * h[3] * d, y: h[1] + y * h[3] * 0.72 * d, z: h[2] + nz * h[3] * d, dx: Math.cos(turn), dy: random.range(-0.5, 0.45), dz: Math.sin(turn),
                long: random.range(0.155, 0.255), wide: random.range(0.040, 0.061), bend: random.range(0.1, 0.5), light: [h[0], h[1] - 0.6, h[2], 0.7], color: [0.105 * t, 0.175 * t, 0.045 * t]
            });
        }
    }

    make(mb: MeshBuilder, detail: Detail): LeafMaker {
        const fine = detail == Detail.Fine, cut = fine ? Cut.Folded : detail == Detail.Bare ? Cut.Bare : Cut.Plain;
        mb.paint(Material.Bark, 0.17, 0.13, 0.10, 0);
        mb.sway = (p) => p[1] / 9 * 0.25;
        const bare = detail == Detail.Bare;
        mb.tube(bare ? [[0, -0.05, 0, 0.26], [0.05, 0.9, 0, 0.18], [-0.05, 2.6, 0.08, 0.14]] : [[0, -0.05, 0, 0.30], [0.02, 0.18, 0, 0.21], [0.05, 1.2, 0, 0.17], [-0.05, 2.6, 0.08, 0.14]], fine ? 10 : bare ? 4 : 5);
        for (const h of HEADS) {
            const foot: Point = [-0.03, 2.2, 0.05, 0.11], end: Point = [h[0] * 0.75, h[1] - 0.2, h[2] * 0.75, 0.035];
            mb.tube(bare ? [foot, end] : [foot, [h[0] * 0.35, h[1] - 1.0, h[2] * 0.35, 0.075], end], fine ? 7 : 3);
        }
        if (fine) for (const twig of this.twigs) mb.tube(twig, 3);
        mb.sway = null;
        return (from, to) => {
            for (let k = from; k < to; k++) leaf(mb, this.list[k], rankOf(k, this.leaves, LARGER), 0.42, cut);
            mb.fixed();
        };
    }
}

/* A bush, with flowers, which are among the leaves that stay: five petals each, and a stamen */
export class Bush implements Plant {
    readonly leaves = 1500;
    private readonly list: (Leaf | Leaf[])[] = [];
    private readonly stems: Point[][] = [];

    constructor(random: Random) {
        for (let k = 0; k < 16; k++) {
            const a = random.next() * TAU, r = random.range(0.2, 0.5);
            this.stems.push([[Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05, 0.014], [Math.cos(a) * r, random.range(0.35, 0.65), Math.sin(a) * r, 0.005]]);
        }
        for (let k = 0; k < this.leaves; k++) this.list.push(k < 102 && k % 6 == 3 ? flower(random) : bushLeaf(random));
    }

    make(mb: MeshBuilder, detail: Detail): LeafMaker {
        const fine = detail == Detail.Fine;
        mb.paint(Material.Bark, 0.14, 0.10, 0.07, 0.05);
        for (const stem of this.stems) mb.tube(stem, 3);
        return (from, to) => {
            for (let k = from; k < to; k++) {
                const q = this.list[k], rank = rankOf(k, this.leaves, LARGER);
                if (!Array.isArray(q)) { leaf(mb, q, rank, 0.15, fine ? Cut.Fine : Cut.Folded); continue; }
                for (const petal of q) leaf(mb, petal, rank, 0.15, fine ? Cut.Fine : Cut.Plain);
                if (!fine) continue;
                const { x, y, z } = q[0];
                mb.fixed();
                mb.paint(Material.Cloth, 0.72, 0.50, 0.10, 0).tube([[x, y, z, 0.003], [x * 1.05, y + 0.045, z * 1.05, 0.002]], 3);
            }
            mb.fixed();
        };
    }
}

function bushLeaf(random: Random): Leaf {
    const a = random.next() * TAU, y = random.next(), r = Math.sqrt(1 - y * y) * 0.6, d = random.range(0.55, 1.05), t = random.range(0.6, 1.2) * (0.6 + 0.4 * y) * mix(0.5, 1, (d - 0.55) * 2);
    const turn = a + random.range(-1.1, 1.1);
    return {
        x: Math.cos(a) * r * d, y: clamp(y, 0.05, 1) * 0.75 * d, z: Math.sin(a) * r * d, dx: Math.cos(turn), dy: random.range(-0.2, 0.7), dz: Math.sin(turn),
        long: random.range(0.075, 0.125), wide: random.range(0.024, 0.036), bend: random.range(0.1, 0.6), light: [0, 0, 0, 1.1], color: [0.10 * t, 0.17 * t, 0.04 * t]
    };
}

function flower(random: Random): Leaf[] {
    const a = random.next() * TAU, y = random.range(0.25, 1), r = Math.sqrt(1 - y * y) * 0.62, x = Math.cos(a) * r, z = Math.sin(a) * r, top = y * 0.79, t = random.range(0.75, 1.1), size = random.range(0.045, 0.065);
    return Array.from({ length: 5 }, (_, q): Leaf => {
        const b = q / 5 * TAU + a;
        return {
            x, y: top, z, dx: Math.cos(b) * 0.8 + Math.cos(a) * 0.3, dy: 0.42, dz: Math.sin(b) * 0.8 + Math.sin(a) * 0.3, long: size, wide: size * 0.42, bend: 0.25,
            light: [x, top - 0.1, z, 6], color: [0.62 * t, 0.055 * t, 0.17 * t]
        };
    });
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
