/*
 * The buildings. A facade is one box: its windows and its shops are made by the shader. What gives the outline is
 * instances: ledges, parapets, balconies, awnings, signs, what is on the roofs.
 */
import { PLAN } from "./plan.ts";
import { Look } from "./instances.ts";
import type { Rgb } from "./instances.ts";
import { HOTELS, SHOPS } from "./signs.ts";
import { EARTHS, NEONS, PASTELS, TRIM, occupy, plantBush } from "./site.ts";
import type { Lot, Site } from "./site.ts";

/* The heights the shader of the facades counts with (styleOf(), src/gpu/shaders/city/facade.ts) */
const DECO = { ground: 4.4, floor: 3.3, lintel: 2.46 }, GLASS = { ground: 5.5, floor: 3.8 };
const CONDO = { ground: 4.6, floor: 3.1 }, HOUSE = { ground: 4.2, floor: 3.2 };

/* The sides of a building that see a street */
export enum Side { West, East, North, South }
const NORMALS: Record<Side, readonly [number, number]> = {
    [Side.West]: [-1, 0], [Side.East]: [1, 0], [Side.North]: [0, -1], [Side.South]: [0, 1]
};

const FOOT = PLAN.CURB;
/* On which side of a slab the wall it stands out of is: the shader makes it darker there (ledge()) */
const WALL = { east: 1, west: 2, south: 3, north: 4 };
const BEHIND: Record<Side, number> = { [Side.West]: WALL.east, [Side.East]: WALL.west, [Side.North]: WALL.south, [Side.South]: WALL.north };

/* A hotel of Ocean Row, whose front looks at the sea (west) */
export function decoHotel(site: Site, lot: Lot, floors: number, name: number): void {
    const { random, instances: add } = site;
    const color = PASTELS[(name * 4 + random.int(0, 1)) % PASTELS.length], neon = random.pick(NEONS), seed = random.next();
    const height = DECO.ground + floors * DECO.floor + 0.7, front = lot.x - lot.w / 2, round = random.chance(0.55) ? 2.6 : 0;
    const middle = lot.d - 2 * round, facade = [seed, 1];

    add.box(lot.x + round / 2, FOOT, lot.z, lot.w - round, height, lot.d, Look.Deco, color, facade);
    site.occluders.box(lot.x + round / 2, lot.z, lot.w - round, lot.d, FOOT + height);
    if (round) {
        add.box(front + round / 2, FOOT, lot.z, round, height, middle, Look.Deco, color, facade);
        for (const s of [-1, 1]) {
            add.add("cylinder", { at: [front + round, FOOT + height / 2, lot.z + s * (lot.d / 2 - round)], size: [round * 2, height, round * 2], look: Look.Deco, color, params: facade });
        }
    }
    /* An eyebrow over each row of windows, around the corners when they are round */
    for (let f = 0; f < floors; f++) {
        const y = FOOT + DECO.ground + f * DECO.floor + DECO.lintel;
        add.box(front - 0.02, y, lot.z, 1.15, 0.13, middle + (round ? 0 : 0.9), Look.Plain, TRIM, [0, WALL.east]);
        if (!round) continue;
        for (const s of [-1, 1]) {
            add.add("cylinder", { at: [front + round, y + 0.065, lot.z + s * (lot.d / 2 - round)], size: [round * 2 + 1.12, 0.13, round * 2 + 1.12], look: Look.PlainRound, color: TRIM });
        }
    }
    parapet(site, lot, FOOT + height, TRIM, round);
    /* The stepped front of the roof, underlined by its neon */
    const crest = middle * 0.42;
    add.box(front + 0.35, FOOT + height, lot.z, 0.5, 1.7, crest, Look.Plain, color);
    add.box(front + 0.35, FOOT + height, lot.z, 0.6, 2.6, crest * 0.45, Look.Plain, TRIM);
    add.box(front + 0.02, FOOT + height + 0.15, lot.z, 0.09, 0.09, middle, Look.Neon, neon);
    add.box(front - 0.62, FOOT + DECO.ground + (floors - 1) * DECO.floor + DECO.lintel + 0.02, lot.z, 0.07, 0.07, middle * 0.98, Look.Neon, neon);
    penthouse(site, lot, FOOT + height, color, seed);
    /* The canopy of the entrance, its name over it, and the same name up a sign that drivers read */
    add.box(front - 1.5, FOOT + 3.55, lot.z, 3.2, 0.28, 6.4, Look.Plain, TRIM, [0, WALL.east]);
    add.box(front - 3.12, FOOT + 3.64, lot.z, 0.08, 0.08, 6.4, Look.Neon, neon);
    for (const s of [-1, 1]) add.add("cylinder", { at: [front - 2.7, FOOT + 1.78, lot.z + s * 2.9], size: [0.2, 3.56, 0.2], look: Look.PlainRound, color: TRIM });
    add.box(front - 2.6, FOOT + 3.86, lot.z, 0.24, 1.3, 5.2, Look.Sign, neon, [name]);
    const tall = Math.min(9.2, height - DECO.ground - 1), side = random.chance(0.5) ? 1 : -1, signZ = lot.z + side * (middle / 2 - 0.6);
    add.box(front - 1.35, FOOT + height - tall + 0.8, signZ, tall / 4, tall, 0.36, Look.VerticalSign, neon, [name]);
    add.box(front - 0.3, FOOT + height - tall * 0.6, signZ, 0.9, 0.12, 0.12, Look.Plain, [0.1, 0.1, 0.1]);
    site.lamps.neon(front - 3.4, 4.2, lot.z, neon, 13);
    site.lamps.neon(front - 2.4, FOOT + height - tall * 0.5, signZ, neon, 13);
    occupy(site, lot, height);
}

/* The terrace of a cafe in front of a hotel */
export function terrace(site: Site, x: number, z: number, depth: number): void {
    const { random, instances: add } = site, color = random.pick(NEONS), cloth: Rgb = [0.25 + color[0] * 0.5, 0.2 + color[1] * 0.4, 0.2 + color[2] * 0.4];
    for (let s = -1; s <= 1; s += 2) {
        for (let k = 0; k < 2; k++) {
            const at: [number, number, number] = [x + random.range(-0.4, 0.4), FOOT, z + s * (4.6 + k * 2.7)];
            if (at[2] < z - depth / 2 + 1 || at[2] > z + depth / 2 - 1) continue;
            add.add("table", { at, yaw: random.range(0, 6), color: cloth });
            add.add("parasol", { at: [at[0], FOOT, at[2]], yaw: random.range(0, 1), color: cloth });
            site.colliders.post(at[0], at[2], 0.45);
        }
        for (let k = 0; k < 3; k++) plantBush(site, x + 2 - k * 1.8, z + s * (depth / 2 - 0.4), FOOT, 0.8);
    }
}

export function glassTower(site: Site, lot: Lot, floors: number): void {
    const { random, instances: add } = site, seed = random.next();
    const tint: Rgb = random.pick([[0.16, 0.30, 0.36], [0.22, 0.27, 0.32], [0.30, 0.30, 0.27], [0.12, 0.24, 0.30], [0.34, 0.25, 0.17]] as Rgb[]);
    const podium = GLASS.ground + GLASS.floor * 2 + 0.6, height = GLASS.ground + floors * GLASS.floor + 0.6;
    const w = lot.w * random.range(0.56, 0.72), d = lot.d * random.range(0.56, 0.72);
    add.box(lot.x, FOOT, lot.z, lot.w, podium, lot.d, Look.Glass, tint, [seed, 1]);
    site.occluders.box(lot.x, lot.z, lot.w, lot.d, FOOT + podium);
    parapet(site, lot, FOOT + podium, [0.55, 0.55, 0.54], 0);
    for (let k = 0; k < 5; k++) plantBush(site, lot.x + (k - 2) * lot.w * 0.18, lot.z + (lot.d / 2 - 1.5) * (k % 2 ? 1 : -1), FOOT + podium, 1.6);
    if (random.chance(0.3)) {
        site.occluders.box(lot.x, lot.z, w * 0.7, w * 0.7, FOOT + height);
        add.add("cylinder", { at: [lot.x, FOOT + height / 2, lot.z], size: [w, height, w], look: Look.Glass, color: tint, params: [seed, 0] });
        add.add("cylinder", { at: [lot.x, FOOT + height + 0.5, lot.z], size: [w + 0.5, 1, w + 0.5], look: Look.PlainRound, color: [0.5, 0.5, 0.5] });
    } else {
        /* Set back as it goes up, with fins at the corners */
        const steps = random.int(1, 3);
        for (let s = 0; s < steps; s++) {
            const share = 1 - s / steps * 0.42, top = GLASS.ground + Math.round(floors * (s + 1) / steps) * GLASS.floor + 0.6;
            site.occluders.box(lot.x, lot.z, w * share, d * share, FOOT + top);
            add.box(lot.x, FOOT, lot.z, w * share, top, d * share, Look.Glass, tint, [seed + s * 0.1, 0]);
            for (const a of [-1, 1]) for (const b of [-1, 1]) add.box(lot.x + a * w * share / 2, FOOT, lot.z + b * d * share / 2, 0.7, top + 1.4, 0.7, Look.Plain, [0.60, 0.60, 0.58]);
            add.box(lot.x, FOOT + top, lot.z, w * share + 0.3, 0.9, d * share + 0.3, Look.Plain, [0.5, 0.5, 0.49]);
        }
    }
    add.box(lot.x, FOOT + height, lot.z, w * 0.3, 4, d * 0.3, Look.Plain, [0.45, 0.45, 0.45]);
    if (floors > 24) {
        add.add("cylinder", { at: [lot.x, FOOT + height + 13, lot.z], size: [0.4, 20, 0.4], look: Look.PlainRound, color: [0.6, 0.6, 0.6] });
        add.box(lot.x, FOOT + height + 23, lot.z, 0.5, 0.5, 0.5, Look.Neon, [1, 0.05, 0.03]);
    }
    occupy(site, lot, height);
}

/* A slab of apartments: a balcony along each floor, on its two long sides */
export function condo(site: Site, lot: Lot, floors: number): void {
    const { random, instances: add } = site, color: Rgb = random.pick([[0.78, 0.77, 0.73], [0.74, 0.70, 0.62], [0.70, 0.75, 0.76]] as Rgb[]);
    const height = CONDO.ground + floors * CONDO.floor + 0.6, alongZ = lot.d > lot.w, long = Math.max(lot.w, lot.d) - 1.2;
    add.box(lot.x, FOOT, lot.z, lot.w, height, lot.d, Look.Condo, color, [random.next(), 1]);
    site.occluders.box(lot.x, lot.z, lot.w, lot.d, FOOT + height);
    const out = (alongZ ? lot.w : lot.d) / 2;
    for (let f = 0; f < floors; f++) {
        const y = FOOT + CONDO.ground + f * CONDO.floor - 0.1, deep = 1.7 + 0.5 * Math.sin(f * 0.55 + lot.x);
        for (const s of [-1, 1]) {
            const slab = out + deep / 2, rail = out + deep;
            if (alongZ) {
                add.box(lot.x + s * slab, y, lot.z, deep, 0.2, long, Look.Plain, TRIM, [0, s > 0 ? WALL.west : WALL.east]);
                add.box(lot.x + s * rail, y + 0.2, lot.z, 0.05, 1.05, long, Look.Rail, TRIM);
            } else {
                add.box(lot.x, y, lot.z + s * slab, long, 0.2, deep, Look.Plain, TRIM, [0, s > 0 ? WALL.north : WALL.south]);
                add.box(lot.x, y + 0.2, lot.z + s * rail, long, 1.05, 0.05, Look.Rail, TRIM);
            }
        }
    }
    /* The walls between two neighbours: one from the first balcony to the last */
    const foot = FOOT + CONDO.ground, tall = (floors - 1) * CONDO.floor, flats = Math.round(long / 6.4), thin = 1.15;
    for (let k = 0; k <= flats; k++) {
        const at = (k / flats - 0.5) * (long - 0.2);
        for (const s of [-1, 1]) {
            if (alongZ) add.box(lot.x + s * (out + thin / 2), foot, lot.z + at, thin, tall, 0.14, Look.Plain, color);
            else add.box(lot.x + at, foot, lot.z + s * (out + thin / 2), 0.14, tall, thin, Look.Plain, color);
        }
    }
    parapet(site, lot, FOOT + height, TRIM, 0);
    roofs(site, lot, FOOT + height);
    occupy(site, lot, height);
}

/* A house of a few floors over a shop, whose front is one of its sides */
export function house(site: Site, lot: Lot, floors: number, front: Side): void {
    const { random, instances: add } = site, color = random.chance(0.45) ? random.pick(PASTELS) : random.pick(EARTHS);
    const height = HOUSE.ground + floors * HOUSE.floor + 0.6, shop = random.chance(0.75);
    parapet(site, lot, FOOT + height, TRIM, 0);
    add.box(lot.x, FOOT + HOUSE.ground - 0.1, lot.z, lot.w + 0.35, 0.25, lot.d + 0.35, Look.Plain, TRIM);
    /* The shader makes the wall darker under the awning */
    const own = random.next();
    const awning = shop && shopFront(site, lot, front) ? front + 1 : 0;
    add.box(lot.x, FOOT, lot.z, lot.w, height, lot.d, Look.House, color, [own, shop ? 1 : 0, awning]);
    site.occluders.box(lot.x, lot.z, lot.w, lot.d, FOOT + height);
    roofs(site, lot, FOOT + height);
    occupy(site, lot, height);
}

/* Gives whether it has an awning */
function shopFront(site: Site, lot: Lot, front: Side): boolean {
    const { random, instances: add } = site, [nx, nz] = NORMALS[front], neon = random.pick(NEONS);
    const width = nx ? lot.d : lot.w, x = lot.x + nx * lot.w / 2, z = lot.z + nz * lot.d / 2;
    const name = HOTELS.length + random.int(0, SHOPS.length - 1), long = Math.min(5.6, width * 0.7);
    /* Along the wall, and out of it */
    const put = (out: number, foot: number, thick: number, tall: number, wide: number, look: Look, color: Rgb, params?: readonly number[]): void =>
        add.box(x + nx * out, foot, z + nz * out, nx ? thick : wide, tall, nx ? wide : thick, look, color, params);
    put(0.16, FOOT + 4.35, 0.22, long / 4, long, Look.Sign, neon, [name]);
    const awning = random.chance(0.7);
    if (awning) {
        const dye = random.pick(PASTELS);
        put(1.0, FOOT + 3.05, 1.9, 0.10, width - 0.8, Look.Awning, [dye[0] * 0.8, dye[1] * 0.6, dye[2] * 0.6], [0, BEHIND[front]]);
        put(1.93, FOOT + 2.72, 0.05, 0.36, width - 0.8, Look.Awning, [dye[0] * 0.8, dye[1] * 0.6, dye[2] * 0.6]);
    }
    site.lamps.neon(x + nx * 1.6, 4.6, z + nz * 1.6, neon, 10);
    return awning;
}

function parapet(site: Site, lot: Lot, y: number, color: Rgb, round: number): void {
    const add = site.instances, w = lot.w - round, x = lot.x + round / 2;
    for (const s of [-1, 1]) {
        add.box(x, y - 0.1, lot.z + s * (lot.d / 2 - 0.12), w + 0.3, 0.85, 0.34, Look.Plain, color);
        add.box(lot.x + s * (lot.w / 2 - 0.12), y - 0.1, lot.z, 0.34, 0.85, lot.d - round * 2, Look.Plain, color);
    }
}

function penthouse(site: Site, lot: Lot, y: number, color: Rgb, seed: number): void {
    site.instances.box(lot.x + 2.5, y, lot.z, lot.w * 0.5, 3.4, lot.d * 0.5, Look.Plain, color, [seed]);
    roofs(site, { x: lot.x + 4, z: lot.z, w: lot.w * 0.8, d: lot.d }, y);
}

function roofs(site: Site, lot: Lot, y: number): void {
    const { random, instances: add } = site;
    for (let k = random.int(1, 4); k > 0; k--) {
        add.add("machine", { at: [lot.x + random.range(-0.36, 0.36) * lot.w, y, lot.z + random.range(-0.36, 0.36) * lot.d], yaw: random.chance(0.5) ? 0 : Math.PI / 2 });
    }
    if (random.chance(0.22)) add.add("tank", { at: [lot.x + random.range(-0.25, 0.25) * lot.w, y, lot.z + random.range(-0.25, 0.25) * lot.d] });
}
