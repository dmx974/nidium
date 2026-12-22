/*
 * The plan of the island: what the generator, the traffic, the physics and the shaders share.
 *
 * The sea and the beach are to the west (-x), the bay to the east. Avenues run along z (x = i * PX, i from 0, Ocean
 * Row, to NX), streets along x (z = Z0 + j * PZ). Meters; y is up; roads are at y = 0, sidewalks at CURB.
 * src/gpu/shaders/plan.ts has the same numbers and functions for the shaders: change both.
 */

export const PLAN = {
    PX: 92, PZ: 84, NX: 6, NZ: 12, Z0: -504,
    /* Half the width of a road, the width of a sidewalk, the height of its curb, the radius of the corners of a block */
    RW: 7.5, WALK: 4, CURB: 0.15, CORNER: 5,
    X1: 566, Z1: 518, SEA: -1.2, SHORE: -20,
    /* From the middle of the road: the center of the lane that is driven, the one of the cars parked along the curb */
    LANE: 1.9, PARKING: 6.3,
    /* Seconds between two greens */
    CYCLE: 24
} as const;

export enum Signal { Green, Yellow, Red }
/* Along z (an avenue) or along x (a street) */
export type Axis = 0 | 1;

export const nodeX = (i: number): number => i * PLAN.PX;
export const nodeZ = (j: number): number => PLAN.Z0 + j * PLAN.PZ;

/* The height of the ground out of the sidewalks: flat in the city, the beach to the west, rocks elsewhere */
export function groundHeight(x: number, z: number): number {
    const t = PLAN.SHORE - x;
    let h = 0;
    if (t > 0) h -= t * 0.0194 + (t > 62 ? Math.min((t - 62) * 0.06, 14) : 0);
    const o = Math.max(x - PLAN.X1, Math.abs(z) - PLAN.Z1);
    if (o > 5) h -= Math.min((o - 5) * 0.35, 10);
    return h;
}

/* The height where something stands: the blocks are one curb higher than the roads, and their corners are round */
export function standHeight(x: number, z: number): number {
    if (x > PLAN.SHORE && x < PLAN.X1 && z > -PLAN.Z1 && z < PLAN.Z1) return onRoad(x, z) || offCorner(x, z) ? 0 : PLAN.CURB;
    return groundHeight(x, z);
}

/* Next to a crossing, between the round corner of a block and the angle it would have */
function offCorner(x: number, z: number): boolean {
    if (x < 0 || x > PLAN.NX * PLAN.PX || Math.abs(z) > -PLAN.Z0) return false;
    const inX = PLAN.RW + PLAN.CORNER - Math.abs(x - Math.round(x / PLAN.PX) * PLAN.PX), inZ = PLAN.RW + PLAN.CORNER - Math.abs(z - nodeZ(Math.round((z - PLAN.Z0) / PLAN.PZ)));
    return inX > 0 && inZ > 0 && inX * inX + inZ * inZ > PLAN.CORNER * PLAN.CORNER;
}

export function onRoad(x: number, z: number): boolean {
    if (x < -PLAN.RW || x > PLAN.NX * PLAN.PX + PLAN.RW || Math.abs(z) > -PLAN.Z0 + PLAN.RW) return false;
    const i = Math.round(x / PLAN.PX), j = Math.round((z - PLAN.Z0) / PLAN.PZ);
    return Math.abs(x - i * PLAN.PX) < PLAN.RW || Math.abs(z - PLAN.Z0 - j * PLAN.PZ) < PLAN.RW;
}

/* The signal of the crossing (i, j) for who goes along an axis */
export function signalState(i: number, j: number, axis: Axis, time: number): Signal {
    let t = (time + ((i * 7 + j * 5) % 8) * 3) % PLAN.CYCLE;
    if (axis) t = (t + PLAN.CYCLE / 2) % PLAN.CYCLE;
    return t < 9.5 ? Signal.Green : t < 11.5 ? Signal.Yellow : Signal.Red;
}
