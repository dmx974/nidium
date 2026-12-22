/*
 * What the builders of the city share: where they put what they make.
 */
import type { Random } from "../core/random.ts";
import type { Colliders } from "./colliders.ts";
import type { Instances, Rgb } from "./instances.ts";
import type { Lamps } from "./lamps.ts";
import type { Occluders } from "./occluders.ts";
import type { Place } from "./places.ts";

/* A place where a car is parked, and where it looks */
export interface ParkingSpot { readonly x: number; readonly z: number; readonly yaw: number }

/* The outline of a building or of a park, for the map */
export interface Footprint { readonly x: number; readonly z: number; readonly w: number; readonly d: number; readonly height: number }

export interface Site {
    readonly random: Random;
    readonly instances: Instances;
    readonly colliders: Colliders;
    readonly occluders: Occluders;
    readonly lamps: Lamps;
    readonly parking: ParkingSpot[];
    readonly footprints: Footprint[];
    readonly places: readonly Place[];
}

/* A rectangle of the ground, by its center */
export interface Lot { readonly x: number; readonly z: number; readonly w: number; readonly d: number }

/* Colors of paint, as the light sees them (linear) */
export const PASTELS: readonly Rgb[] = [
    [0.80, 0.48, 0.42], [0.46, 0.70, 0.58], [0.82, 0.68, 0.40], [0.42, 0.62, 0.72], [0.80, 0.77, 0.70], [0.82, 0.54, 0.34],
    [0.60, 0.50, 0.68], [0.78, 0.74, 0.66], [0.84, 0.60, 0.55]
];
export const EARTHS: readonly Rgb[] = [
    [0.62, 0.42, 0.28], [0.72, 0.60, 0.44], [0.70, 0.66, 0.58], [0.55, 0.34, 0.25], [0.74, 0.70, 0.62], [0.62, 0.52, 0.42], [0.50, 0.56, 0.52]
];
export const NEONS: readonly Rgb[] = [[1, 0.10, 0.35], [0.08, 0.75, 1], [1, 0.42, 0.06], [0.45, 0.16, 1], [0.05, 1, 0.55], [1, 0.75, 0.25]];
export const TRIM: Rgb = [0.82, 0.80, 0.75];

/* A building stops what moves, and shows on the map */
export function occupy(site: Site, lot: Lot, height: number): void {
    site.colliders.box(lot.x, lot.z, lot.w, lot.d, height);
    site.footprints.push({ ...lot, height });
}

export function plantPalm(site: Site, x: number, z: number, foot: number, scale: number): void {
    const { random, instances, colliders } = site, t = random.range(0.8, 1.15);
    instances.add("palm", {
        at: [x, foot, z], yaw: random.range(0, 6.283), size: [scale * random.range(0.9, 1.05), scale, scale * random.range(0.9, 1.05)],
        color: [t, t * random.range(0.92, 1.05), t * 0.95], params: [random.next()]
    });
    colliders.post(x, z, 0.22);
}

export function plantTree(site: Site, x: number, z: number, foot: number): void {
    const { random, instances, colliders } = site, t = random.range(0.75, 1.2), scale = random.range(0.85, 1.35);
    instances.add("tree", { at: [x, foot, z], yaw: random.range(0, 6.283), size: scale, color: [t, t, t * 0.9], params: [random.next()] });
    colliders.post(x, z, 0.25);
}

export function plantBush(site: Site, x: number, z: number, foot: number, scale = 1): void {
    const { random, instances } = site, t = random.range(0.8, 1.2);
    instances.add("bush", { at: [x, foot, z], yaw: random.range(0, 6.283), size: scale * random.range(0.8, 1.25), color: [t, t, t], params: [random.next()] });
}
