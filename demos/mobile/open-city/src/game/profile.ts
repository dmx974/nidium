/*
 * What the player has: money, clothes, the car that waits at home, what was found. The part of a save the game knows.
 */
import type { Carried } from "./combat/arsenal.ts";

export interface KeptCar { type: number; color: [number, number, number]; finish: number; tuned: number }

export interface Progress {
    cash: number;
    story: string[];
    jobs: string[];
    finds: number[];
    outfits: number[];
    costume: number;
    armor: number;
    weapons: Carried;
    car: KeptCar;
    fares: number;
}

export const FIRST_CAR: KeptCar = { type: 0, color: [0.62, 0.10, 0.045], finish: 0, tuned: 1 };

export function newProgress(): Progress {
    return { cash: 250, story: [], jobs: [], finds: [], outfits: [0], costume: 0, armor: 0, weapons: [], car: { ...FIRST_CAR, color: [...FIRST_CAR.color] }, fares: 0 };
}
