/* A sample picture: a fragment shader, sampled several times per pixel. */
export interface Scene {
    readonly id: string;
    readonly title: string;
    readonly w: number;
    readonly h: number;
    /* Samples per pixel at full size, and for a thumbnail */
    readonly samples: number;
    readonly thumb: number;
    /* Exposure, vignette, saturation of the resolve */
    readonly look: readonly number[];
    readonly code: string;
}
