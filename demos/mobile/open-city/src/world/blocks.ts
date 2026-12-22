/*
 * What is on a block. Its sidewalks are 4 m wide; what is inside depends on where it is: hotels along Ocean Row, glass
 * towers in the center, apartments along the bay, houses and shops elsewhere, a park or a parking lot now and then.
 */
import { PLAN, nodeX, nodeZ } from "./plan.ts";
import { Side, condo, decoHotel, glassTower, house, terrace } from "./buildings.ts";
import { HOTELS } from "./signs.ts";
import { plantBush, plantPalm, plantTree } from "./site.ts";
import type { Lot, Site } from "./site.ts";

export enum BlockKind { Hotels, Towers, Condos, Houses, Park, Parking }
/* What the shader of the blocks paves the inside with */
enum Paving { Tiles, Lawn, Asphalt, Terracotta }

export const BLOCK_WIDTH = PLAN.PX - 2 * PLAN.RW;
export const BLOCK_DEPTH = PLAN.PZ - 2 * PLAN.RW;
const FOOT = PLAN.CURB;

export function kindOf(i: number, j: number): BlockKind {
    if (i == 0) return BlockKind.Hotels;
    if ((i == 2 && j == 4) || (i == 4 && j == 1) || (i == 3 && j == 10) || (i == 1 && j == 8)) return BlockKind.Park;
    if ((i == 1 && j == 2) || (i == 4 && j == 9) || (i == 2 && j == 7)) return BlockKind.Parking;
    if (i >= 3 && j >= 4 && j <= 8) return BlockKind.Towers;
    if (i == 5 || (i == 1 && j % 4 == 0)) return BlockKind.Condos;
    return BlockKind.Houses;
}

export function buildBlock(site: Site, i: number, j: number): void {
    const kind = kindOf(i, j), x = nodeX(i) + PLAN.PX / 2, z = nodeZ(j) + PLAN.PZ / 2;
    const paving = kind == BlockKind.Park ? Paving.Lawn : kind == BlockKind.Parking ? Paving.Asphalt : kind == BlockKind.Hotels ? Paving.Terracotta : Paving.Tiles;
    site.instances.add("block", { at: [x, 0, z], color: [BLOCK_WIDTH, BLOCK_DEPTH, 0], params: [paving, 0] });
    const inside: Lot = { x, z, w: BLOCK_WIDTH - 2 * PLAN.WALK, d: BLOCK_DEPTH - 2 * PLAN.WALK };
    switch (kind) {
        case BlockKind.Hotels: hotels(site, inside, j); break;
        case BlockKind.Towers: towers(site, inside); break;
        case BlockKind.Condos: apartments(site, inside); break;
        case BlockKind.Houses: houses(site, inside); break;
        case BlockKind.Park: park(site, inside); break;
        case BlockKind.Parking: parkingLot(site, inside); break;
    }
}

/* Cuts a length in lots of about the same size */
function cut(site: Site, length: number, wanted: number): { at: number; size: number }[] {
    const n = Math.max(1, Math.round(length / wanted)), sizes = Array.from({ length: n }, () => site.random.range(0.85, 1.15));
    const sum = sizes.reduce((a, b) => a + b, 0);
    let at = -length / 2;
    return sizes.map((s) => {
        const size = s / sum * length, lot = { at: at + size / 2, size };
        at += size;
        return lot;
    });
}

function hotels(site: Site, lot: Lot, j: number): void {
    const { random } = site, west = lot.x - lot.w / 2, yard = 5.5;
    cut(site, lot.d, 20).forEach((c, k) => {
        const depth = random.range(21, 27), width = c.size - 0.9, z = lot.z + c.at;
        decoHotel(site, { x: west + yard + depth / 2, z, w: depth, d: width }, random.int(3, 9), (j * 3 + k * 5) % HOTELS.length);
        terrace(site, west + 2.4, z, width);
        plantPalm(site, west + 1.2, z + c.size / 2, FOOT, random.range(0.75, 1.0));
    });
    /* Behind them, what looks at the next avenue */
    for (const c of cut(site, lot.d, 21)) {
        house(site, { x: lot.x + lot.w / 2 - 9, z: lot.z + c.at, w: 18, d: c.size - 0.3 }, random.int(1, 4), Side.East);
    }
    for (let k = 0; k < 5; k++) plantTree(site, lot.x + 6 + random.range(-2, 2), lot.z + (k - 2) * 12, FOOT);
}

function towers(site: Site, lot: Lot): void {
    const { random } = site;
    if (random.chance(0.45)) {
        glassTower(site, { x: lot.x, z: lot.z, w: lot.w - 12, d: lot.d - 10 }, random.int(26, 44));
    } else {
        for (const s of [-1, 1]) glassTower(site, { x: lot.x + s * lot.w / 4, z: lot.z, w: lot.w / 2 - 5, d: lot.d - 10 }, random.int(13, 34));
    }
    for (let k = 0; k < 8; k++) {
        plantTree(site, lot.x + (k - 3.5) * 8.4, lot.z + (k % 2 ? 1 : -1) * (lot.d / 2 - 1.6), FOOT);
    }
}

function apartments(site: Site, lot: Lot): void {
    const { random } = site;
    if (random.chance(0.5)) {
        for (const s of [-1, 1]) condo(site, { x: lot.x + s * 19, z: lot.z, w: 13, d: lot.d - 14 }, random.int(8, 20));
    } else {
        for (const s of [-1, 1]) condo(site, { x: lot.x, z: lot.z + s * 17, w: lot.w - 14, d: 13 }, random.int(8, 20));
    }
    for (let k = 0; k < 10; k++) {
        const a = k / 10 * 6.283;
        plantPalm(site, lot.x + Math.cos(a) * (lot.w / 2 - 1.5), lot.z + Math.sin(a) * (lot.d / 2 - 1.5), FOOT, random.range(0.7, 1));
        plantBush(site, lot.x + Math.cos(a + 0.3) * (lot.w / 2 - 2), lot.z + Math.sin(a + 0.3) * (lot.d / 2 - 2), FOOT, 1.2);
    }
}

/* Two rows along the avenues, two short ones along the streets, a yard in the middle */
function houses(site: Site, lot: Lot): void {
    const { random } = site, deep = 15;
    for (const [side, s] of [[Side.West, -1], [Side.East, 1]] as const) {
        for (const c of cut(site, lot.d, 17)) {
            if (random.chance(0.06)) continue;
            house(site, { x: lot.x + s * (lot.w - deep) / 2, z: lot.z + c.at, w: deep, d: c.size - 0.05 }, random.int(1, 5), side);
        }
    }
    for (const [side, s] of [[Side.North, -1], [Side.South, 1]] as const) {
        for (const c of cut(site, lot.w - 2 * deep - 3, 17)) {
            if (random.chance(0.12)) continue;
            house(site, { x: lot.x + c.at, z: lot.z + s * (lot.d - deep) / 2, w: c.size - 0.05, d: deep }, random.int(1, 4), side);
        }
    }
    for (let k = 0; k < 4; k++) plantTree(site, lot.x + random.range(-12, 12), lot.z + random.range(-10, 10), FOOT);
}

function park(site: Site, lot: Lot): void {
    const { random, instances: add, colliders } = site;
    for (let k = 0; k < 26; k++) {
        const x = lot.x + random.range(-0.48, 0.48) * lot.w, z = lot.z + random.range(-0.46, 0.46) * lot.d;
        /* The path of the shader (ground.ts) stays free */
        const lx = x - lot.x, lz = z - lot.z;
        if (Math.abs(lx * 0.7 + lz * 0.4 + 5 * Math.sin(lx * 0.09)) < 4) continue;
        if (k % 3) plantTree(site, x, z, FOOT);
        else plantPalm(site, x, z, FOOT, random.range(0.8, 1.15));
        plantBush(site, x + random.range(-3, 3), z + random.range(-3, 3), FOOT, 1.2);
    }
    for (let k = 0; k < 6; k++) {
        const x = lot.x + (k - 2.5) * 9, z = lot.z - ((x - lot.x) * 0.7 + 5 * Math.sin((x - lot.x) * 0.09)) / 0.4 + 5;
        if (Math.abs(z - lot.z) > lot.d / 2 - 2) continue;
        add.add("bench", { at: [x, FOOT, z], yaw: 0.9 });
        colliders.post(x, z, 0.6);
    }
}

function parkingLot(site: Site, lot: Lot): void {
    for (let k = -9; k < 9; k++) {
        for (const s of [-1, 1]) for (const r of [-1, 1]) {
            site.parking.push({ x: lot.x + (k + 0.5) * 2.8, z: lot.z + s * 12 + r * 2.7, yaw: r > 0 ? 0 : Math.PI });
        }
    }
    for (const s of [-1, 1]) for (const t of [-1, 1]) plantTree(site, lot.x + s * (lot.w / 2 - 2), lot.z + t * (lot.d / 2 - 2), FOOT);
}
