/*
 * Where the story happens: in front of the doors of the city, and along its curbs.
 */
import { PLACES } from "../../world/places.ts";
import type { Place as Door } from "../../world/places.ts";
import type { Place } from "../jobs.ts";

export function door(name: string): Door {
    const found = PLACES.find((place) => place.name == name);
    if (!found) throw new Error("No such place: " + name);
    return found;
}

/* On foot in front of the door, or by the curb */
export function at(name: string): Place {
    const { x, z } = door(name);
    return { name, x, z };
}

export function curb(name: string): Place {
    const { carX, carZ } = door(name);
    return { name, x: carX, z: carZ };
}

/* So many meters out of the door, and along the wall (positive: to the left of who comes out) */
export function near(name: string, out: number, along: number): { x: number; z: number; yaw: number } {
    const { x, z, yaw } = door(name), s = Math.sin(yaw), c = Math.cos(yaw);
    return { x: x - s * out - c * along, z: z - c * out + s * along, yaw: yaw + Math.PI };
}
