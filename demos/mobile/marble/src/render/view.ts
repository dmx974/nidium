/* What a frame shows. The game writes into one of these, the renderer reads it : nothing is made per frame. */

import type { Theme } from "./themes.ts";
import type { Vec3 } from "../game/world.ts";

export interface MarblePose {
    x: number; y: number; z: number;
    radius: number;
    q: Float32Array;
    /* It flattens along (sx, sy, sz) when it lands */
    sx: number; sy: number; sz: number;
    squash: number;
    tint: Vec3;
}

export interface FrameView {
    eye: Vec3;
    target: Vec3;
    up: Vec3;
    /* Half of the vertical field of view, as a tangent */
    tanY: number;
    time: number;
    theme: number;
    sky: Theme;
    cloudTop: number;
    marble: MarblePose;
    ghost: MarblePose | null;
    /* How many of each effect the renderer's arrays hold */
    crystals: number;
    rings: number;
    halos: number;
    focus: number;
    dof: number;
    flash: number;
    exposure: number;
    saturation: number;
    aberration: number;
}

export function marblePose(): MarblePose {
    return { x: 0, y: 0, z: 0, radius: 0.4, q: new Float32Array([0, 0, 0, 1]), sx: 0, sy: 1, sz: 0, squash: 0, tint: [1, 0.5, 0.1] };
}
