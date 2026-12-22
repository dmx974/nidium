/*
 * The height of the sea for what floats and swims: the same waves as src/gpu/shaders/waves.ts, change both.
 */
import { PLAN, groundHeight } from "./plan.ts";

const WATERLINE = -81.86, ROLL = 7;

const strength = (k: number, z: number): number => 0.5 + 0.27 * Math.sin(z / 19 + k * 2.4) + 0.23 * Math.sin(z / 43 - k * 4.1 + 1);
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

function roller(x: number, z: number, t: number, storm: number): number {
    const u = WATERLINE - x, there = smooth(530, 490, Math.abs(z)) * smooth(72, 34, u) * smooth(-1, 2, u);
    if (there <= 0) return 0;
    const ph = (t + 8.05 * (Math.sqrt(0.0794 * Math.max(u, 0) + 0.35) - 0.592)) / ROLL + 0.13 * Math.sin(z / 71 + 0.7) + 0.05 * Math.sin(z / 27 + 2);
    const k = Math.floor(ph), f = ph - k, most = 0.80 * (0.0794 * Math.max(u, 0) + 0.10), wind = (1 + 0.8 * storm) * there;
    const r0 = (0.30 + 0.75 * strength(k, z)) * wind / most, r1 = (0.30 + 0.75 * strength(k + 1, z)) * wind / most;
    const s0 = most * r0 / (1 + r0 ** 4) ** 0.25, s1 = most * r1 / (1 + r1 ** 4) ** 0.25, wide = 0.13 - 0.10 * smooth(0.35, 1, r1);
    return s0 * Math.exp(-((f / 0.13) ** 1.25)) + s1 * Math.exp(-(((1 - f) / wide) ** 1.5)) - 0.07 * (s0 + s1);
}

/* In meters. time: scene.time, what the shaders have; storm: how hard it rains, 0 to 1 */
export function seaHeight(x: number, z: number, time: number, storm = 0): number {
    const deep = Math.min(Math.max((PLAN.SEA - groundHeight(x, z)) * 0.30, 0.04), 1) * (1 + 1.3 * storm);
    const swell = Math.sin(x * 0.115 + z * 0.021 + time * 0.95) * 0.17 + Math.sin(x * 0.071 - z * 0.05 + time * 0.71 + 1) * 0.14 + Math.sin(x * 0.21 + z * 0.12 + time * 1.4) * 0.07
        + Math.sin(x * 0.43 - z * 0.31 + time * 2.1) * 0.035 + Math.sin(x * 0.27 + z * 0.55 + time * 2.4) * 0.03;
    return PLAN.SEA + swell * deep + roller(x, z, time, storm);
}
