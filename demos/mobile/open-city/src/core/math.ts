/*
 * Small helpers of the simulation. Nothing here allocates.
 */

export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

export function mix(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

export function smooth(from: number, to: number, v: number): number {
    const t = clamp((v - from) / (to - from), 0, 1);
    return t * t * (3 - 2 * t);
}

/* How far toward its target something goes in dt, whatever the frame rate */
export function ease(rate: number, dt: number): number {
    return 1 - Math.exp(-rate * dt);
}

/* What is left to turn from an angle to another, -PI to PI */
export function angleTo(from: number, to: number): number {
    let d = (to - from) % TAU;
    if (d > Math.PI) d -= TAU;
    else if (d < -Math.PI) d += TAU;
    return d;
}
