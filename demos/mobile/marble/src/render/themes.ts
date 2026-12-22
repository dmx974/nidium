/* What a world looks like : the palette of its sky and of its grade */

import type { Vec3 } from "../game/world.ts";

export interface Theme {
    /* The direction of the light, and where the disk is seen in the sky */
    sun: Vec3;
    disk: Vec3;
    sunColor: Vec3;
    haze: number;
    zenith: Vec3;
    stars: number;
    horizon: Vec3;
    aurora: number;
    below: Vec3;
    cloudLit: Vec3;
    cloudDark: Vec3;
    rays: number;
    lift: Vec3;
    saturation: number;
    gain: Vec3;
    exposure: number;
    /* What glows : the crystals, the gates, what is inside the marble */
    tint: Vec3;
    /* The same for the interface */
    accent: string;
}

const dir = (x: number, y: number, z: number): Vec3 => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
};

export const THEMES: Theme[] = [
    {   // Dawn temples : warm stone, a low sun, a rose sea of clouds
        sun: dir(-0.62, 0.66, 0.18), disk: dir(-0.2, 0.075, -0.98), sunColor: [1.75, 1.3, 0.88], haze: 0.006,
        zenith: [0.05, 0.17, 0.55], stars: 0, horizon: [0.92, 0.38, 0.2], aurora: 0, below: [0.4, 0.24, 0.45],
        cloudLit: [0.92, 0.54, 0.42], cloudDark: [0.17, 0.13, 0.36],
        rays: 0.3, lift: [0.012, 0.0, 0.028], saturation: 1.28, gain: [1.03, 0.98, 0.93], exposure: 0.64,
        tint: [1.0, 0.2, 0.22], accent: "#ffc46b"
    },
    {   // Neon night : dark glass and light
        sun: dir(0.35, 0.75, 0.55), disk: dir(0.14, 0.09, -0.98), sunColor: [0.5, 0.28, 0.75], haze: 0.008,
        zenith: [0.004, 0.005, 0.025], stars: 1, horizon: [0.085, 0.008, 0.13], aurora: 0, below: [0.006, 0.003, 0.028],
        cloudLit: [0.075, 0.014, 0.16], cloudDark: [0.004, 0.005, 0.022],
        rays: 0.4, lift: [0.012, 0.0, 0.05], saturation: 1.15, gain: [0.98, 0.98, 1.06], exposure: 0.95,
        tint: [0.1, 0.9, 1.0], accent: "#46e6ff"
    },
    {   // Aurora ice : blue hour, green light in the sky
        sun: dir(0.55, 0.62, 0.3), disk: dir(0.3, 0.1, -0.95), sunColor: [0.78, 0.98, 1.25], haze: 0.009,
        zenith: [0.006, 0.022, 0.07], stars: 0.85, horizon: [0.04, 0.16, 0.27], aurora: 1, below: [0.04, 0.1, 0.2],
        cloudLit: [0.2, 0.36, 0.56], cloudDark: [0.028, 0.062, 0.135],
        rays: 0.25, lift: [0.0, 0.018, 0.045], saturation: 1.05, gain: [0.95, 1.01, 1.05], exposure: 0.92,
        tint: [0.2, 1.0, 0.7], accent: "#7dffd0"
    }
];

/* A palette of its own that moves towards the one of a world */
export class Palette {
    readonly now: Theme = copy(THEMES[0]);

    towards(theme: number, k: number): void {
        const to = THEMES[theme], now = this.now;
        for (const key of Object.keys(to) as Array<keyof Theme>) {
            const a = now[key], b = to[key];
            if (Array.isArray(a) && Array.isArray(b)) {
                for (let i = 0; i < 3; i++) a[i] += (b[i] - a[i]) * k;
            } else if (typeof a === "number" && typeof b === "number") {
                (now[key] as number) = a + (b - a) * k;
            }
        }
        now.accent = to.accent;
    }
}

function copy(t: Theme): Theme {
    return JSON.parse(JSON.stringify(t)) as Theme;
}
