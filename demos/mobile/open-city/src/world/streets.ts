/*
 * What stands along the streets: lamps, palms, traffic lights, bins and hydrants, and the places where cars park.
 */
import { PLAN, nodeX, nodeZ } from "./plan.ts";
import type { Axis } from "./plan.ts";
import { plantPalm, plantTree } from "./site.ts";
import type { Site } from "./site.ts";

const FOOT = PLAN.CURB, HALF_TURN = Math.PI;
/* From the middle of the road to the trunks and the masts */
const EDGE = PLAN.RW + 0.9;

/* The two sidewalks of an avenue, from the crossing (i, j) to the next one */
export function furnishAvenue(site: Site, i: number, j: number): void {
    const { random, instances: add, colliders } = site, x = nodeX(i), from = nodeZ(j) + PLAN.RW + 7, to = nodeZ(j + 1) - PLAN.RW - 7;
    for (const s of [-1, 1]) {
        if ((i == 0 && s < 0) || (i == PLAN.NX && s > 0)) continue;      /* the sea front and the bay have their own */
        const palms = i % 2 == 0;
        for (let z = from + 2; z < to; z += 11) {
            if (palms) plantPalm(site, x + s * EDGE, z, FOOT, random.range(0.95, 1.2));
            else plantTree(site, x + s * EDGE, z, FOOT);
        }
        lamp(site, x + s * EDGE, (from + to) / 2 + s * 14 + 1.5, s > 0 ? HALF_TURN : 0);
        parkAlong(site, x + s * PLAN.PARKING, from + 4, to - 4, s, 0);
        const bin = from + random.range(4, 30);
        add.add("bin", { at: [x + s * EDGE, FOOT, bin], color: [0.08, 0.20, 0.19] });
        colliders.post(x + s * EDGE, bin, 0.3);
        add.add("hydrant", { at: [x + s * (EDGE - 0.2), FOOT, to - 3], color: [0.75, 0.42, 0.05] });
        colliders.post(x + s * (EDGE - 0.2), to - 3, 0.2);
    }
}

/* The two sidewalks of a street, from the crossing (i, j) to the next one */
export function furnishStreet(site: Site, i: number, j: number): void {
    const z = nodeZ(j), from = nodeX(i) + PLAN.RW + 7, to = nodeX(i + 1) - PLAN.RW - 7;
    for (const s of [-1, 1]) {
        if ((j == 0 && s < 0) || (j == PLAN.NZ && s > 0)) continue;
        lamp(site, (from + to) / 2 + s * 16, z + s * EDGE, s > 0 ? HALF_TURN / 2 : -HALF_TURN / 2);
        for (let x = from + 5; x < to; x += 17) plantTree(site, x, z + s * EDGE, FOOT);
        parkAlong(site, z + s * PLAN.PARKING, from + 4, to - 4, s, 1);
    }
}

export function furnishCrossing(site: Site, i: number, j: number): void {
    const x = nodeX(i), z = nodeZ(j), out = PLAN.RW + 0.7, { instances: add, colliders } = site;
    const mast = (dx: number, dz: number, yaw: number, axis: Axis): void => {
        add.add("signal", { at: [x + dx, FOOT, z + dz], yaw, params: [0, i, j, axis] });
        colliders.post(x + dx, z + dz, 0.15);
    };
    /* Past the crossing, on the right of who comes: its lenses look at them, its arm goes over their lanes */
    if (j < PLAN.NZ) mast(-out, out, HALF_TURN, 0);     /* going +z, in the lanes at -x */
    if (j > 0) mast(out, -out, 0, 0);
    if (i < PLAN.NX) mast(out, out, -HALF_TURN / 2, 1);
    if (i > 0) mast(-out, -out, HALF_TURN / 2, 1);
}

/* A lamp whose arm goes over the road */
export function lamp(site: Site, x: number, z: number, yaw: number): void {
    site.instances.add("lamp", { at: [x, FOOT, z], yaw });
    site.colliders.post(x, z, 0.2);
    site.lamps.street(x + Math.cos(yaw) * 2.6, 8.3, z - Math.sin(yaw) * 2.6);
}

/* Cars look where the traffic of their side goes: +z at -x, +x at +z */
function parkAlong(site: Site, line: number, from: number, to: number, side: number, axis: Axis): void {
    for (let a = from; a < to; a += 6.4) {
        if (!site.random.chance(0.52)) continue;
        if (axis == 0) site.parking.push({ x: line, z: a, yaw: side < 0 ? 0 : HALF_TURN });
        else site.parking.push({ x: a, z: line, yaw: side > 0 ? HALF_TURN / 2 : -HALF_TURN / 2 });
    }
}
