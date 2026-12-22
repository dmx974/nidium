/*
 * What people added to the buildings and to the streets: coolers under the windows, pipes, lamps, meters, dishes,
 * planters, bicycles, poles and their wires. It has a random of its own: the buildings stay where they are.
 */
import { Random } from "../core/random.ts";
import { BlockKind, kindOf } from "./blocks.ts";
import { INSTANCE_FLOATS, Look } from "./instances.ts";
import type { MeshName } from "../gpu/meshes/catalog.ts";
import type { Rgb } from "./instances.ts";
import { PLAN, nodeX, nodeZ } from "./plan.ts";
import { NEONS } from "./site.ts";
import type { Site } from "./site.ts";

/* The windows of a facade as the shader has them: styleOf(), src/gpu/shaders/city/facade.ts */
interface Grid { readonly ground: number; readonly floor: number; readonly bay: number; readonly sill: number }
const GRIDS: Partial<Record<Look, Grid>> = {
    [Look.Deco]: { ground: 4.4, floor: 3.3, bay: 3.7, sill: 0.85 }, [Look.House]: { ground: 4.2, floor: 3.2, bay: 3.5, sill: 0.80 }
};
const FOOT = PLAN.CURB, QUARTER = Math.PI / 2, RUST: Rgb = [0.33, 0.29, 0.24];

export function furnish(site: Site, seed: number): void {
    const random = new Random(seed), { instances } = site, walls = instances.count;
    for (let k = 0; k < walls; k++) {
        const o = k * INSTANCE_FLOATS, d = instances.data, grid = GRIDS[d[o + 7] as Look];
        if (grid && instances.nameOf(k) == "box") wallsOf(site, random, grid, d[o], d[o + 2], d[o + 4], d[o + 5], d[o + 6], d[o + 7] == Look.House);
    }
    for (let i = 0; i <= PLAN.NX; i++) for (let j = 0; j < PLAN.NZ; j++) avenue(site, random, i, j);
    for (let j = 0; j <= PLAN.NZ; j++) for (let i = 0; i < PLAN.NX; i++) wires(site, random, i, j);
}

/* The four sides of a building */
function wallsOf(site: Site, random: Random, grid: Grid, x: number, z: number, w: number, h: number, d: number, old: boolean): void {
    const add = site.instances, floors = Math.floor((h - grid.ground - 0.5) / grid.floor);
    if (Math.min(w, d) < 5) return;
    for (const [nx, nz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const wide = nx ? d : w, bays = Math.max(1, Math.round(wide / grid.bay)), bay = wide / bays, yaw = Math.atan2(nx, nz), front = nx < 0 && !old;
        const put = (mesh: MeshName, u: number, y: number, more: { size?: readonly [number, number, number]; color?: Rgb } = {}): void => {
            add.add(mesh, { at: [x + nx * (w / 2 + 0.005) + (nx ? 0 : u), FOOT + y, z + nz * (d / 2 + 0.005) + (nx ? u : 0)], yaw, ...more });
        };
        const share = front ? 0 : old ? 0.22 : 0.10;
        for (let f = 0; f < floors; f++) for (let b = 0; b < bays; b++) {
            if (random.chance(share)) put("cooler", (b + 0.5) * bay - wide / 2 + random.range(-0.3, 0.3), grid.ground + f * grid.floor + grid.sill - 0.42);
        }
        if (front) continue;
        const u = wide / 2 - 0.35, color: Rgb = random.chance(0.5) ? RUST : [0.55, 0.53, 0.49];
        put("pipe", random.chance(0.5) ? u : -u, 0, { size: [1, h - 0.3, 1], color });
        if (random.chance(0.4)) put("meters", -u + 0.8, 1.45);
        if (old && random.chance(0.35)) put("dish", random.range(-0.4, 0.4) * wide, h - 0.9);
        if (random.chance(0.7)) for (const s of [-1, 1]) put("wallLamp", s * (bay * Math.floor(bays / 2) - (bays % 2 ? bay / 2 : 0)), 2.85);
    }
}

/* Along an avenue: what isn't a tree nor a lamp */
function avenue(site: Site, random: Random, i: number, j: number): void {
    const { instances: add, colliders } = site, x = nodeX(i), from = nodeZ(j) + PLAN.RW + 8, to = nodeZ(j + 1) - PLAN.RW - 8;
    for (const s of [-1, 1]) {
        if ((i == 0 && s < 0) || (i == PLAN.NX && s > 0)) continue;
        const edge = x + s * (PLAN.RW + 0.55), wall = x + s * (PLAN.RW + PLAN.WALK - 0.4), yaw = -s * QUARTER;
        for (let z = from + 1; z < to; z += 12.8) add.add("meter", { at: [edge, FOOT, z], yaw });
        for (let k = random.int(1, 3); k > 0; k--) add.add("news", { at: [edge + s * 0.15, FOOT, from + 34.6 + k * 0.62], yaw: yaw + Math.PI, color: random.pick(NEONS).map((c) => 0.05 + c * 0.45) as unknown as Rgb });
        for (let k = random.int(0, 4); k > 0; k--) add.add("bicycle", { at: [edge + s * 0.7, FOOT, from + 14.5 + k * 0.75], yaw: QUARTER + random.range(-0.06, 0.06), color: random.pick(NEONS).map((c) => 0.03 + c * 0.4) as unknown as Rgb });
        if (i > 0 && random.chance(0.6)) add.add("rubbish", { at: [wall, FOOT, random.range(from, to)], yaw: random.range(0, 6) });
        if (i > 0) continue;
        /* The terraces of Ocean Row: planters between them, the menu where one walks */
        for (let z = from - 3; z < to + 4; z += 10.2) {
            const px = x + PLAN.RW + PLAN.WALK + 0.55;
            add.add("planter", { at: [px, FOOT, z] });
            add.add("agave", { at: [px, FOOT + 0.42, z], yaw: random.range(0, 6), params: [random.next()] });
            colliders.post(px, z, 0.45, 0.5);
            if (random.chance(0.5)) add.add("menu", { at: [px - 0.2, FOOT, z + 3.4], yaw: QUARTER + random.range(-0.4, 0.4) });
        }
    }
}

/* Poles and wires over the streets of the poorer quarters */
function wires(site: Site, random: Random, i: number, j: number): void {
    const kind = kindOf(i, Math.min(j, PLAN.NZ - 1));
    if (kind != BlockKind.Houses && kind != BlockKind.Parking) return;
    const { instances: add, colliders } = site, z = nodeZ(j) + PLAN.RW + 3.4, from = nodeX(i) + PLAN.RW + 4.5, gap = (PLAN.PX - 2 * PLAN.RW - 9) / 2;
    for (let k = 0; k < 3; k++) {
        const x = from + k * gap;
        add.add("pole", { at: [x, FOOT, z], yaw: QUARTER });
        colliders.post(x, z, 0.18, 9);
        if (k == 2) continue;
        for (const [side, y, sag] of [[-1.05, 8.74, 0.7], [-0.45, 8.74, 0.62], [0.45, 8.74, 0.75], [1.05, 8.74, 0.66], [-0.65, 7.68, 0.95], [0.65, 7.68, 0.85]]) {
            add.add("wire", { at: [x + gap / 2 + 0.11, FOOT + y, z - side], yaw: QUARTER, size: [1, sag * random.range(0.9, 1.2), gap] });
        }
    }
}
