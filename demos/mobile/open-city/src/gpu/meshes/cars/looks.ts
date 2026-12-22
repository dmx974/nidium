/*
 * What makes each car itself, next to its sizes (src/physics/car-types.ts): how its body is bent, its lamps, its grille.
 * Packed as the Shape of src/gpu/shaders/vehicles/shape.ts. Meters, but for what is said to be a part of the half width.
 */
import { CAR_TYPES } from "../../../physics/car-types.ts";
import type { CarType } from "../../../physics/car-types.ts";

export enum HeadLamps { Projectors, Round, Slim, Square }
export enum TailLamps { Blocks, Bar, Ring, Round }

type Four = readonly [number, number, number, number];

interface Look {
    /* How much the front and the tail lean, over their height */
    readonly lean: readonly [number, number];
    /* The lean of the side glass, how much narrower the front and the tail are, how hollow the doors are */
    readonly side: Four;
    /* The wings, the gap around the wheels, the radius of the shoulder, of the corners */
    readonly arch: Four;
    /* Start (part of the half width), height, half of how tall, how far it goes back; then its slant and its kind */
    readonly head: Four; readonly headMore: readonly [number, HeadLamps];
    readonly tail: Four; readonly tailMore: readonly [number, TailLamps];
    /* The grille: from, to, half width (part); the intake under it: its top, its half width (part) */
    readonly grille: readonly [number, number, number]; readonly intake: readonly [number, number];
    readonly plates: readonly [number, number];
    readonly exhausts: number;
    /* The first pillar, the last one, how much the roof falls to the front and to the back */
    readonly glass: Four;
    readonly rails?: boolean;
    /* The rims, the height of the plastic along the sills, the wing on the tail, the bump of the hood (0 to 1) */
    readonly trim: Four;
}

const LOOKS: Record<string, Look> = {
    "Mistral": {
        lean: [0.20, 0.10], side: [0.42, 0.22, 0.10, 0.024], arch: [0.045, 0.035, 0.10, 0.52], head: [0.42, 0.575, 0.042, 0.62], headMore: [0.10, HeadLamps.Slim],
        tail: [0.36, 0.70, 0.045, 0.34], tailMore: [0.04, TailLamps.Bar], grille: [0.33, 0.44, 0.34], intake: [0.30, 0.74], plates: [0.375, 0.47], exhausts: 4,
        glass: [0.07, 0.15, 0.03, 0.06], trim: [0, 0.05, 1, 0]
    },
    "Corsa Nova": {
        lean: [0.12, 0.08], side: [0.36, 0.16, 0.09, 0.020], arch: [0.022, 0.035, 0.09, 0.42], head: [0.50, 0.655, 0.058, 0.60], headMore: [0.07, HeadLamps.Projectors],
        tail: [0.46, 0.80, 0.062, 0.36], tailMore: [0.05, TailLamps.Ring], grille: [0.47, 0.64, 0.42], intake: [0.33, 0.66], plates: [0.44, 0.60], exhausts: 2,
        glass: [0.075, 0.13, 0.03, 0.05], trim: [1, 0.05, 0, 0]
    },
    "Sierra Alta": {
        lean: [0.08, 0.05], side: [0.26, 0.14, 0.07, 0.022], arch: [0.040, 0.050, 0.08, 0.36], head: [0.52, 0.86, 0.060, 0.50], headMore: [0.03, HeadLamps.Projectors],
        tail: [0.60, 1.00, 0.110, 0.32], tailMore: [0.02, TailLamps.Ring], grille: [0.60, 0.86, 0.46], intake: [0.46, 0.62], plates: [0.55, 0.78], exhausts: 2,
        glass: [0.08, 0.15, 0.02, 0.06], rails: true, trim: [3, 0.17, 0, 0]
    },
    "Porter": {
        lean: [0.10, 0.03], side: [0.10, 0.12, 0.03, 0.012], arch: [0.020, 0.045, 0.07, 0.34], head: [0.58, 0.86, 0.095, 0.42], headMore: [0.14, HeadLamps.Projectors],
        tail: [0.80, 1.05, 0.190, 0.16], tailMore: [0.0, TailLamps.Blocks], grille: [0.60, 0.74, 0.50], intake: [0.44, 0.64], plates: [0.50, 0.62], exhausts: 0,
        glass: [0.09, 0.12, 0.05, 0.03], trim: [4, 0.16, 0, 0]
    },
    "Brisa": {
        lean: [0.10, 0.05], side: [0.32, 0.16, 0.10, 0.022], arch: [0.028, 0.038, 0.09, 0.42], head: [0.54, 0.70, 0.066, 0.60], headMore: [0.14, HeadLamps.Projectors],
        tail: [0.66, 0.92, 0.095, 0.30], tailMore: [0.04, TailLamps.Blocks], grille: [0.55, 0.63, 0.44], intake: [0.40, 0.62], plates: [0.40, 0.62], exhausts: 0,
        glass: [0.075, 0.15, 0.03, 0.05], trim: [2, 0.09, 0, 0]
    },
    "Patrol": {
        lean: [0.10, 0.07], side: [0.34, 0.14, 0.08, 0.020], arch: [0.026, 0.038, 0.08, 0.40], head: [0.50, 0.675, 0.060, 0.52], headMore: [0.05, HeadLamps.Projectors],
        tail: [0.48, 0.82, 0.062, 0.32], tailMore: [0.02, TailLamps.Blocks], grille: [0.46, 0.68, 0.44], intake: [0.34, 0.70], plates: [0.42, 0.60], exhausts: 2,
        glass: [0.075, 0.13, 0.03, 0.05], trim: [4, 0.05, 0, 0]
    },
    "Cab": {
        lean: [0.09, 0.07], side: [0.32, 0.13, 0.08, 0.018], arch: [0.020, 0.038, 0.08, 0.38], head: [0.52, 0.680, 0.064, 0.50], headMore: [0.03, HeadLamps.Projectors],
        tail: [0.50, 0.82, 0.070, 0.30], tailMore: [0.0, TailLamps.Blocks], grille: [0.52, 0.66, 0.44], intake: [0.38, 0.62], plates: [0.43, 0.60], exhausts: 2,
        glass: [0.075, 0.13, 0.03, 0.05], trim: [3, 0.05, 0, 0]
    },
    "Saeta": {
        lean: [0.15, 0.12], side: [0.46, 0.20, 0.06, 0.032], arch: [0.060, 0.026, 0.11, 0.42], head: [0.52, 0.545, 0.034, 0.78], headMore: [0.16, HeadLamps.Slim],
        tail: [0.44, 0.71, 0.036, 0.30], tailMore: [0.0, TailLamps.Round], grille: [0.0, 0.0, 0.0], intake: [0.36, 0.80], plates: [0.24, 0.42], exhausts: 4,
        glass: [0.065, 0.20, 0.03, 0.07], trim: [2, 0.06, 2, 0]
    },
    "Vela": {
        lean: [0.12, 0.12], side: [0.36, 0.20, 0.18, 0.018], arch: [0.034, 0.034, 0.13, 0.50], head: [0.72, 0.655, 0.085, 0.60], headMore: [0.0, HeadLamps.Round],
        tail: [0.64, 0.72, 0.050, 0.40], tailMore: [0.0, TailLamps.Round], grille: [0.40, 0.56, 0.36], intake: [0.0, 0.0], plates: [0.34, 0.52], exhausts: 2,
        glass: [0.07, 0.10, 0.02, 0.05], trim: [5, 0.03, 0, 0]
    },
    "Rancho": {
        lean: [0.05, 0.02], side: [0.20, 0.10, 0.02, 0.020], arch: [0.055, 0.060, 0.07, 0.28], head: [0.60, 0.88, 0.085, 0.36], headMore: [0.0, HeadLamps.Projectors],
        tail: [0.84, 0.96, 0.130, 0.14], tailMore: [0.0, TailLamps.Blocks], grille: [0.70, 0.96, 0.54], intake: [0.52, 0.60], plates: [0.60, 0.62], exhausts: 2,
        glass: [0.08, 0.08, 0.02, 0.02], trim: [4, 0.16, 0, 0.6]
    },
    "Responder": {
        lean: [0.10, 0.02], side: [0.08, 0.12, 0.02, 0.010], arch: [0.018, 0.045, 0.06, 0.30], head: [0.58, 0.90, 0.095, 0.42], headMore: [0.14, HeadLamps.Projectors],
        tail: [0.82, 1.10, 0.190, 0.14], tailMore: [0.0, TailLamps.Blocks], grille: [0.62, 0.78, 0.50], intake: [0.46, 0.64], plates: [0.52, 0.62], exhausts: 0,
        glass: [0.09, 0.12, 0.05, 0.02], trim: [4, 0.14, 0, 0]
    },
    "Comodoro": {
        lean: [0.03, 0.04], side: [0.30, 0.06, 0.05, 0.026], arch: [0.012, 0.045, 0.05, 0.20], head: [0.62, 0.66, 0.080, 0.24], headMore: [0.0, HeadLamps.Square],
        tail: [0.62, 0.70, 0.070, 0.20], tailMore: [0.0, TailLamps.Blocks], grille: [0.54, 0.74, 0.54], intake: [0.0, 0.0], plates: [0.40, 0.48], exhausts: 1,
        glass: [0.07, 0.16, 0.02, 0.03], trim: [5, 0.03, 0, 0.3]
    },
    "Cazador": {
        lean: [0.04, 0.06], side: [0.36, 0.08, 0.06, 0.030], arch: [0.050, 0.040, 0.07, 0.26], head: [0.70, 0.63, 0.078, 0.30], headMore: [0.0, HeadLamps.Round],
        tail: [0.40, 0.78, 0.055, 0.20], tailMore: [0.0, TailLamps.Bar], grille: [0.54, 0.72, 0.88], intake: [0.36, 0.60], plates: [0.42, 0.52], exhausts: 4,
        glass: [0.07, 0.16, 0.02, 0.05], trim: [0, 0.04, 1, 1]
    }
};

/* How many vec4f a Shape has */
export const SHAPE_FLOATS = 17 * 4;

/* The Shape of every type, in their order */
export function packShapes(): Float32Array<ArrayBuffer> {
    const out = new Float32Array(CAR_TYPES.length * SHAPE_FLOATS);
    CAR_TYPES.forEach((type, i) => { pack(out, i * SHAPE_FLOATS, type, LOOKS[type.name] || LOOKS["Corsa Nova"]); });
    return out;
}

function pack(out: Float32Array, at: number, t: CarType, k: Look): void {
    const closed = t.kind == 3 || t.kind == 4, seat = t.seats[0];
    out.set([
        t.L, t.W, t.H, t.belt, t.zf, t.zr, t.R, t.clear, ...t.zs, t.zB, t.zC, t.kind, t.shape || 0,
        t.nose, t.deck, ...k.lean, ...k.side, ...k.arch, ...k.head, ...k.headMore, k.grille[0], k.grille[1],
        k.grille[2], k.intake[0], k.intake[1], k.plates[0], ...k.tail, ...k.tailMore, k.plates[1], k.exhausts, ...k.glass,
        t.open ? 1 : 0, t.bed ? 1 : 0, closed ? 1 : 0, k.rails ? 1 : 0, ...k.trim, ...seat, t.seats.length / 2, ...t.wheelAt.slice(0, 4)
    ], at);
}

/* The lamps are looked for where they are */
export const lookOf = (t: CarType): Look => LOOKS[t.name] || LOOKS["Corsa Nova"];
