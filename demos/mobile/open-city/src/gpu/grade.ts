/*
 * How the camera is set for the hour and the weather: its balance of white, its contrast, how black the black is. Never
 * so much that it's noticed.
 */
import type { SkyState } from "./scene.ts";

export interface Grade {
    /* What each color is multiplied by */
    red: number; green: number; blue: number;
    contrast: number;
    black: number;
    bloom: number;
    grain: number;
    saturation: number;
}

type Setting = readonly [red: number, green: number, blue: number, contrast: number, black: number, bloom: number, grain: number, saturation: number];

/* By day and at sunset the balance follows the sun: see gradeOf() */
const DAY: Setting = [1.0, 1.0, 1.0, 1.36, 0.0012, 0.035, 0.012, 1.17];
const LOW: Setting = [1.0, 1.0, 1.0, 1.34, 0.0012, 0.055, 0.014, 1.08];
/* The lamps are orange: a camera takes a part of it away, and leaves the rest */
const NIGHT: Setting = [0.86, 1.0, 1.22, 1.36, 0.0018, 0.075, 0.022, 1.04];
const RAIN: Setting = [0.98, 1.0, 1.05, 1.32, 0.0010, 0.055, 0.016, 0.96];

/* What the air lets through of the sun: its colors before it, and how thick the air is for each when it's overhead */
const SUN = [20, 19.6, 19] as const, AIR = [0.060, 0.137, 0.262] as const, LUM = [0.2126, 0.7152, 0.0722] as const;
/*
 * A camera set to daylight takes the sun of noon for white, or nearly (red over blue, as logarithms: 0.27 there), then it
 * follows the sun for a third of the way as it gets lower, and no further: a sunset stays one.
 */
const NOON = 0.27, NOON_BALANCED = 0.20, FOLLOWED = 0.3, MOST_BALANCED = 0.30;
const direct = [0, 0, 0];
function sunlight(height: number): number {
    const y = Math.max(height, 0.05);
    for (let k = 0; k < 3; k++) direct[k] = SUN[k] * Math.exp(-AIR[k] / y);
    return direct[0] * LUM[0] + direct[1] * LUM[1] + direct[2] * LUM[2];
}

/*
 * What an exposure meter held in the sun would say, 0 when there is no sun: the camera follows it in part, so that what
 * is in the sun isn't burnt because the rest of the picture is in the shade.
 */
export function sunExposure(sky: SkyState): number {
    const shown = smooth(0.0, 0.12, sky.sun.y) * (1 - sky.storm) * (1 - sky.night);
    return shown < 0.02 ? 0 : 1.5 / (sunlight(sky.sun.y) * 0.75 / Math.PI * shown + 0.4);
}

/*
 * What a camera adds when the sun is at the horizon: the meter keeps a dark place dark, which is right at night, but at
 * dawn the street only looks dark next to its sky, and who holds the camera opens it for the street.
 */
export function horizonLift(sky: SkyState): number {
    const height = sky.sun.y;
    return 1 + 0.45 * smooth(-0.07, 0.02, height) * (1 - smooth(0.12, 0.3, height)) * (1 - sky.storm * 0.5);
}

export function gradeOf(out: Grade, sky: SkyState): void {
    const height = sky.sun.y, day = smooth(0.05, 0.35, height), night = sky.night, low = Math.max(0, 1 - day - night), rain = sky.storm * (1 - night * 0.6);
    const whole = day * (1 - night) + low + night;
    const of = (k: number): number => (DAY[k] * day * (1 - night) + LOW[k] * low + NIGHT[k] * night) / whole * (1 - rain) + RAIN[k] * rain;
    out.red = of(0); out.green = of(1); out.blue = of(2);
    const all = sunlight(height), warm = Math.log(direct[0] / direct[2]);
    const part = Math.min(MOST_BALANCED, NOON_BALANCED + FOLLOWED * (warm - NOON)) / warm * (1 - night) * (1 - rain);
    out.red *= (all / direct[0]) ** part; out.green *= (all / direct[1]) ** part; out.blue *= (all / direct[2]) ** part;
    out.contrast = of(3); out.black = of(4); out.bloom = of(5); out.grain = of(6); out.saturation = of(7);
}

function smooth(a: number, b: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}
