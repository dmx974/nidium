/*
 * Where the mesher looks for the motorbike, the boat and the helicopter, and how finely at each level.
 */
import { Shape } from "../../../physics/car-types.ts";
import type { CarType } from "../../../physics/car-types.ts";
import type { Volume } from "../../solid/mesher.ts";
import { Part } from "../../shaders/vehicles/parts.ts";

type Where = readonly [kind: Part, from: readonly [number, number, number], to: readonly [number, number, number], cells: readonly [number, number, number], more?: number, mirror?: boolean];

/*
 * How much bigger than what they are written with the cells of each part are, in the first level (under 6 m) and in the
 * second. What is round and plain takes more; rods, sheets and what has a small relief take less.
 */
const SIZES: Partial<Record<Part, readonly [number, number]>> = {
    [Part.Skin]: [1.75, 1.9], [Part.Tyre]: [1.7, 2], [Part.Rim]: [1.2, 1.45], [Part.Seats]: [1.7, 2], [Part.Handle]: [1.15, 1.4],
    [Part.Mirror]: [1.15, 1.5], [Part.Wiper]: [1.15, 1.4], [Part.Plate]: [1.15, 1.4], [Part.Steering]: [1, 1.35], [Part.Exhaust]: [0.9, 1.35],
    [Part.BikeBody]: [1.35, 1.55], [Part.BikeFork]: [1.2, 1.45], [Part.BoatBody]: [1.6, 1.85], [Part.HeliBody]: [1.55, 1.8], [Part.HeliSeal]: [1.45, 1.6],
    [Part.Rotor]: [1.5, 1.8], [Part.BoatRails]: [1, 1.35], [Part.BoatRim]: [1.1, 1.35], [Part.BoatRub]: [1.6, 1.8], [Part.Outboard]: [1.5, 1.8], [Part.Propeller]: [1.1, 1.4], [Part.TailRotor]: [1, 1.35]
};
const PLAIN: readonly [number, number] = [1.65, 1.95];
/* The first level (0) or the second (1), from the volumes of a vehicle as they are written */
export const sized = (list: Volume[], level: 0 | 1): Volume[] => list.map((v) => ({ ...v, cell: v.cell * (SIZES[v.kind as Part] || PLAIN)[level] }));

/* The third level: all of the parts still, as fine as a small picture shows them from 3 m. A seat is as thin as its cells already */
const LIGHTER: Partial<Record<Part, number>> = { [Part.Skin]: 1.25, [Part.Seats]: 1, [Part.Cabin]: 1.15, [Part.Steering]: 1.2, [Part.DoorCard]: 1.2, [Part.BikeSaddle]: 1.2 };
export const lighter = (list: Volume[]): Volume[] => list.map((v) => ({ ...v, cell: v.cell * (LIGHTER[v.kind as Part] || 1.5) }));

/* The cells of each level: near, middle, far (0: not there) */
const BIKE: readonly Where[] = [
    [Part.BikeBody, [-0.30, 0.08, -1.10], [0.30, 1.06, 0.50], [0.0088, 0.021, 0.05]],
    [Part.BikeSaddle, [-0.18, 0.68, -0.78], [0.18, 0.90, 0.02], [0.0125, 0, 0]],
    [Part.BikeFork, [-0.46, 0.20, 0.22], [0.46, 1.32, 1.08], [0.0082, 0.021, 0.05]],
    ...[0.72, -0.70].flatMap((z): Where[] => [
        [Part.Tyre, [-0.12, 0, z - 0.33], [0.12, 0.65, z + 0.33], [0.0130, 0.028, 0.05], z],
        [Part.Rim, [-0.09, 0.08, z - 0.24], [0.09, 0.56, z + 0.24], [0.0082, 0.020, 0], z],
        [Part.Brake, [-0.08, 0.13, z - 0.19], [0.08, 0.50, z + 0.19], [0.0090, 0, 0], z]
    ])
];
const BOAT: readonly Where[] = [
    [Part.BoatBody, [-1.36, -0.52, -3.72], [1.36, 2.06, 3.72], [0.026, 0.056, 0.11]],
    [Part.BoatGlass, [-1.0, 0.85, 0.05], [1.0, 1.45, 0.95], [0.018, 0.05, 0]],
    [Part.BoatRub, [0, 0.62, -3.60], [1.36, 1.22, 3.72], [0.0165, 0, 0], 0, true],
    [Part.BoatRails, [0, 0.76, -2.12], [1.14, 1.96, -1.50], [0.016, 0, 0], 1, true],
    [Part.BoatRails, [0, 0.80, 1.10], [1.12, 1.42, 3.52], [0.0112, 0.045, 0], 0, true],
    [Part.BoatRim, [0, 0.90, 0.10], [0.95, 1.42, 0.92], [0.0078, 0, 0], 0, true],
    [Part.Steering, [0.20, 0.80, -0.06], [0.64, 1.24, 0.32], [0.013, 0, 0]],
    [Part.Outboard, [-0.30, -0.90, -4.24], [0.30, 1.40, -3.42], [0.016, 0.040, 0.09]],
    [Part.Propeller, [-0.22, -0.75, -4.18], [0.22, -0.30, -3.96], [0.0085, 0, 0]]
];
const HELI: readonly Where[] = [
    [Part.HeliBody, [-1.16, -0.03, -1.30], [1.16, 2.84, 2.36], [0.027, 0.058, 0.12]],
    [Part.HeliBody, [-0.90, 0.95, -5.66], [0.90, 2.84, -1.17], [0.027, 0.058, 0.12]],
    [Part.HeliGlass, [-1.16, 0.70, -1.10], [1.16, 2.40, 2.36], [0.030, 0.058, 0.12]],
    [Part.HeliSeal, [0, 0.86, -1.02], [1.10, 2.20, 2.24], [0.0130, 0, 0], 0, true],
    [Part.Rotor, [-4.62, 2.38, -4.52], [4.62, 2.84, 4.72], [0.026, 0.060, 0.09]],
    [Part.TailRotor, [0.0, 1.30, -6.02], [0.28, 2.66, -4.70], [0.014, 0.030, 0]]
];

export function craftLevels(t: CarType, type: number, fine: number): Volume[][] {
    const parts = t.shape == Shape.Bike ? BIKE : t.shape == Shape.Boat ? BOAT : HELI;
    const [close, middle, far] = [0, 1, 2].map((level) => parts.filter(([, , , cells]) => cells[level]).map(([kind, from, to, cells, more, mirror]) => (
        { kind, type, from, to, cell: cells[level] * fine, mirror, coarse: level > 0, more: [more || 0, 0, 0, 0] as const }
    )));
    const second = sized(close, 1), larger = (list: Volume[], by: number): Volume[] => list.map((v) => ({ ...v, cell: v.cell * by }));
    return [sized(close, 0), second, lighter(second), larger(middle, 1.5), larger(far, 1.6)];
}
