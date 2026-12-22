/*
 * The edges of the island: The Strand (the promenade by the beach), the beach, the marina on the bay, the boats at sea
 * and the skyline of the other shore.
 */
import { PLAN, groundHeight, nodeZ } from "./plan.ts";
import { Look } from "./instances.ts";
import type { Rgb } from "./instances.ts";
import { NEONS, TRIM, plantBush, plantPalm } from "./site.ts";
import type { Site } from "./site.ts";
import { lamp } from "./streets.ts";

const FOOT = PLAN.CURB, STRAND_PAVING = 4, TILES = 0;
const CLOTHS: readonly Rgb[] = [[0.75, 0.12, 0.10], [0.05, 0.32, 0.45], [0.80, 0.50, 0.06], [0.10, 0.42, 0.30], [0.72, 0.25, 0.32]];

export function buildEdges(site: Site): void {
    const long = 2 * -PLAN.Z0 + 2 * PLAN.RW, east = PLAN.NX * PLAN.PX + PLAN.RW, wide = PLAN.X1 - PLAN.SHORE;
    strip(site, (PLAN.SHORE - PLAN.RW) / 2, 0, -PLAN.RW - PLAN.SHORE, long, STRAND_PAVING);
    strip(site, (east + PLAN.X1) / 2, 0, PLAN.X1 - east, long, TILES);
    for (const s of [-1, 1]) strip(site, (PLAN.SHORE + PLAN.X1) / 2, s * (long / 2 + PLAN.Z1) / 2, wide, PLAN.Z1 - long / 2, TILES);
}

/* A sidewalk along an edge; the shader reads its size in its color */
function strip(site: Site, x: number, z: number, w: number, d: number, paving: number): void {
    const deep = 1.4;
    site.instances.add("strip", { at: [x, FOOT - deep / 2, z], size: [w, deep, d], color: [w, d, 0], params: [paving, 1] });
}

/* The Strand and the beach in front of the block j */
export function furnishBeach(site: Site, j: number): void {
    const { random, instances: add, colliders } = site, from = nodeZ(j), to = nodeZ(j + 1);
    const wall = PLAN.SHORE + 0.3;
    /* A low wall along the sand, with an opening in the middle for who walks down */
    for (const s of [-1, 1]) {
        const z = (from + to) / 2 + s * 24;
        add.box(wall, FOOT, z, 0.5, 0.55, 36, Look.Plain, TRIM);
        colliders.box(wall, z, 0.5, 36, 0.8);
    }
    for (let z = from + 6; z < to; z += 12) {
        plantPalm(site, -17.3 + random.range(-0.3, 0.3), z, FOOT, random.range(1.0, 1.35));
        if (random.chance(0.6)) plantPalm(site, -9.0, z + 6, FOOT, random.range(0.9, 1.2));
        else plantBush(site, -9.0, z + 6, FOOT, 1.2);
    }
    for (const z of [from + 22, to - 20]) lamp(site, -8.7, z, 0);
    for (const z of [from + 30, from + 50]) {
        add.add("bench", { at: [-15.4, FOOT, z], yaw: -Math.PI / 2 });
        colliders.post(-15.4, z, 0.6);
    }
    if (j % 2 == 0) {
        add.add("hut", { at: [-56, groundHeight(-56, from), from + 12], yaw: -Math.PI / 2, size: 1, color: CLOTHS[j / 2 % CLOTHS.length] });
        colliders.box(-56, from + 12, 3, 3, 3);
    }
    /* Parasols and their loungers, in rows that look at the sea */
    const cloth = CLOTHS[j % CLOTHS.length];
    for (let r = 0; r < 3; r++) {
        for (let z = from + 5; z < to - 3; z += 5.2) {
            if (!random.chance(j % 3 == 1 ? 0.35 : 0.72)) continue;
            const x = -33 - r * 8 + random.range(-0.5, 0.5), y = groundHeight(x, z);
            if (Math.abs(x + 56) < 5 && Math.abs(z - from - 12) < 6) continue;
            add.add("parasol", { at: [x, y, z], yaw: random.range(0, 1), color: random.chance(0.8) ? cloth : random.pick(CLOTHS) });
            colliders.post(x, z, 0.1);
            for (const s of [-1, 1]) add.add("lounger", { at: [x - 0.6, y, z + s * 0.95], yaw: -Math.PI / 2 + random.range(-0.1, 0.1), color: cloth });
        }
    }
}

export function buildMarina(site: Site): void {
    const { random, instances: add } = site, wood: Rgb = [0.42, 0.30, 0.20];
    /* The helipad, between two piers */
    add.box(575, -0.75, 97, 14, 0.95, 14, Look.Plain, [0.42, 0.42, 0.41]);
    site.colliders.box(575, 97, 14, 14, 0.2, -0.75);
    for (let z = -430; z <= 440; z += 62) {
        /* A pier, and the boats on its two sides */
        add.box(603, -0.55, z, 72, 0.35, 3, Look.Boards, wood);
        site.colliders.box(603, z, 72, 3, -0.2, -0.55);
        for (let x = 576; x < 640; x += 12) add.box(x, -4, z, 0.35, 4.6, 3.3, Look.Plain, [0.25, 0.2, 0.15]);
        for (let x = 588; x < 636; x += 7.5) {
            for (const s of [-1, 1]) {
                if (random.chance(0.35)) continue;
                const size = random.range(0.75, 1.1);
                /* Room for the one that is lent, at Pier Nine and at the ferry landing */
                if (s < 0 && (z == -182 || z == 314)) continue;
                site.colliders.box(x, z + s * (9.5 + 0.5 * size), 4 * size, 13 * size, PLAN.SEA + 2 * size, PLAN.SEA - 0.7);
                add.add("boat", { at: [x, PLAN.SEA, z + s * 9.5], yaw: s > 0 ? 0 : Math.PI, size, look: Look.Boat, color: [0.8, 0.8, 0.78] });
            }
        }
    }
}

export function buildHorizon(site: Site): void {
    const { random, instances: add } = site;
    for (let k = 0; k < 16; k++) {
        add.add("boat", { at: [random.range(-150, -900), PLAN.SEA, random.range(-900, 700)], yaw: random.range(0, 6.283), size: random.range(1, 2.2), look: Look.Boat, color: [0.85, 0.85, 0.82] });
    }
    /* The other shore: a low land, and towers that are only shapes in the haze */
    const land = (x: number, z: number, w: number, d: number): void => add.box(x, -6, z, w, 7.5, d, Look.Plain, [0.12, 0.17, 0.08]);
    land(1750, -300, 700, 3000);
    land(-300, -2500, 1700, 520);
    const tower = (x: number, z: number, tallest: number): void => {
        const height = 25 + tallest * random.next() ** 2.2;
        add.box(x, 0, z, random.range(24, 60), height, random.range(24, 60), Look.Skyline, random.pick([[0.5, 0.52, 0.55], [0.6, 0.55, 0.5], [0.4, 0.46, 0.52]] as Rgb[]), [random.next()]);
    };
    for (let k = 0; k < 90; k++) tower(random.range(1420, 1900), random.range(-1500, 1000), 230 * Math.exp(-((((k % 30) - 15) / 12) ** 2)) + 50);
    for (let k = 0; k < 46; k++) tower(random.range(-1000, 420), random.range(-2620, -2300), 190);
    /* A lighthouse on the rocks, north of the beach */
    const x = -58, z = -541, foot = groundHeight(x, z);
    add.add("cylinder", { at: [x, foot + 11, z], size: [4.6, 24, 4.6], look: Look.PlainRound, color: [0.82, 0.80, 0.76] });
    add.add("cylinder", { at: [x, foot + 14, z], size: [4.75, 4, 4.75], look: Look.PlainRound, color: [0.62, 0.10, 0.07] });
    add.add("cylinder", { at: [x, foot + 23.4, z], size: [6.4, 0.5, 6.4], look: Look.PlainRound, color: [0.2, 0.2, 0.2] });
    add.add("cylinder", { at: [x, foot + 25, z], size: [2.6, 2.8, 2.6], look: Look.Neon, color: NEONS[5] });
    add.add("cylinder", { at: [x, foot + 27, z], size: [4, 1.2, 4], look: Look.PlainRound, color: [0.62, 0.10, 0.07] });
    site.colliders.box(x, z, 5, 5, 25);
}
