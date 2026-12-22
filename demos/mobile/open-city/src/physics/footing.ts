/*
 * What one stands on: the ground, or the top of something that isn't higher than a step.
 */
import type { Colliders } from "../world/colliders.ts";
import { PLAN, standHeight } from "../world/plan.ts";

const STEP = 0.45;
/* How far out one goes, on or in the water, or over it */
export const OPEN = { x0: -420, x1: 1000, z0: -900, z1: 900 } as const;
/* From that depth on one swims */
export const SWIMS = 1.15;

export function floorAt(colliders: Colliders, x: number, z: number, feet: number): number {
    const ground = standHeight(x, z), top = colliders.top(x, z, feet + STEP);
    return top > ground ? top : ground;
}

/* What went too far is carried back */
export function stayNear(what: { x: number; z: number }, dt: number): void {
    const { x0, x1, z0, z1 } = OPEN, back = 1 - Math.exp(-0.5 * dt);
    if (what.x < x0) what.x += (x0 - what.x) * back; else if (what.x > x1) what.x += (x1 - what.x) * back;
    if (what.z < z0) what.z += (z0 - what.z) * back; else if (what.z > z1) what.z += (z1 - what.z) * back;
}

/* How deep the water is at a place; 0 or less: it's dry */
export function depthAt(x: number, z: number): number {
    return PLAN.SEA - standHeight(x, z);
}
