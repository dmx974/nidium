/* The look: one accent, the font of the system, and a hue of its own for each source */

const OS = require("OS");

export type Rgb = [number, number, number];

export const ACCENT = "#ffb545";

const APPLE = OS.platform == "mac" || OS.platform == "ios";
export const FONT: string = APPLE ? ".AppleSystemUIFont" : OS.platform == "windows" ? "Segoe UI" : "sans-serif";

/* From its name, so it's always the same */
export function hueOf(name: string): number {
    let hash = 7;
    for (let i = 0; i < name.length; i++) hash = (hash * 33 + name.charCodeAt(i)) >>> 0;
    return hash % 360;
}

export function hslToRgb(hue: number, saturation: number, light: number): Rgb {
    const a = saturation * Math.min(light, 1 - light);
    const channel = (n: number): number => {
        const k = (n + hue / 30) % 12;
        return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [channel(0), channel(8), channel(4)];
}
