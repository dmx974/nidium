/* The colors. A store getter gives the palette of the moment, and everything that is drawn follows it */

import OS from "OS";
import { FAMILY } from "./text.ts";

export interface Palette {
    dark: boolean;
    background: string;
    raised: string;
    field: string;
    line: string;
    pressed: string;
    text: string;
    muted: string;
    faint: string;
    accent: string;
    good: string;
    bad: string;
    /* What is over a chat, translucent */
    glass: string;
    /* The same where nothing is blurred */
    solid: string;
    hair: string;
    dim: string;
    mine: Bubble;
    their: Bubble;
    shadow: string;
    pill: string;
    doodle: string;
    /* The names of people, by their color */
    names: readonly string[];
}

export interface Bubble {
    /* The top and the bottom of its gradient */
    fill: readonly [string, string];
    text: string;
    meta: string;
    accent: string;
    /* What is written over |accent| */
    onAccent: string;
}

const LIGHT: Palette = {
    dark: false,
    background: "#ffffff", raised: "#f6f2ee", field: "#f1ece7", line: "#ece6e0", pressed: "#f3eee9",
    text: "#1b1714", muted: "#81776e", faint: "#b9afa6",
    accent: "#e2532b", good: "#1e9e6a", bad: "#d6334a",
    glass: "rgba(255, 253, 251, 0.78)", solid: "#fdfaf8", hair: "rgba(60, 30, 10, 0.1)", dim: "rgba(30, 18, 10, 0.36)",
    mine: { fill: ["#ffe4d6", "#ffd4c2"], text: "#2a1711", meta: "#ab5f43", accent: "#cf4a24", onAccent: "#ffffff" },
    their: { fill: ["#ffffff", "#ffffff"], text: "#1b1714", meta: "#8f847b", accent: "#e2532b", onAccent: "#ffffff" },
    shadow: "rgba(70, 30, 10, 0.13)", pill: "rgba(80, 40, 24, 0.38)", doodle: "rgba(120, 50, 20, 0.105)",
    names: ["#d8501f", "#cc3a72", "#2478b6", "#b86205", "#6b55cc", "#178762", "#c43a4c", "#4163c6"]
};

const DARK: Palette = {
    dark: true,
    background: "#141110", raised: "#1f1a18", field: "#241e1b", line: "#292220", pressed: "#1f1a18",
    text: "#f6f0eb", muted: "#9c9088", faint: "#6a605a",
    accent: "#ff6b40", good: "#43c98f", bad: "#ff5e70",
    glass: "rgba(24, 20, 19, 0.74)", solid: "#1a1615", hair: "rgba(255, 240, 230, 0.09)", dim: "rgba(0, 0, 0, 0.55)",
    mine: { fill: ["#b4482a", "#8a3140"], text: "#ffffff", meta: "#f3c3b2", accent: "#ffd9cb", onAccent: "#8a3140" },
    their: { fill: ["#272120", "#272120"], text: "#f6f0eb", meta: "#9c9088", accent: "#ff6b40", onAccent: "#ffffff" },
    shadow: "rgba(0, 0, 0, 0.25)", pill: "rgba(0, 0, 0, 0.42)", doodle: "rgba(255, 226, 210, 0.075)",
    names: ["#ff9468", "#ff8cb4", "#74c4f0", "#ffbe5c", "#b3a3ff", "#6fddb5", "#ff8f88", "#8fb2ff"]
};

export const paletteOf = (dark: boolean): Palette => dark ? DARK : LIGHT;

/* The top and the bottom of the picture of a person or of a chat, by its color */
export const DISCS: readonly (readonly [string, string])[] = [
    ["#ff9a62", "#e2532b"], ["#f58ab0", "#d23c77"], ["#6fc1e8", "#2b80c0"], ["#ffc459", "#ee8a1d"],
    ["#a693f2", "#6a53cf"], ["#6fd3ae", "#239571"], ["#f0857f", "#c43a4c"], ["#7ea7f2", "#3f62c9"]
];

export type WallName = "Dawn" | "Tide" | "Dusk" | "Moss";
export type FourColors = readonly [string, string, string, string];

/* What is behind a chat: four colors that melt into each other */
const WALLS: Record<WallName, { light: FourColors; dark: FourColors }> = {
    Dawn: { light: ["#f9c9a7", "#f3a79a", "#f8dfc0", "#ddb6c8"], dark: ["#3b1e2b", "#241426", "#4a2622", "#1a1526"] },
    Tide: { light: ["#a8dcd6", "#86bedb", "#ddebd0", "#b4cbea"], dark: ["#0f2e38", "#122039", "#17403f", "#10182c"] },
    Dusk: { light: ["#d3bef0", "#efb6cf", "#b5c2f2", "#f7d9c9"], dark: ["#2b1c48", "#421d3e", "#1b2049", "#2a1530"] },
    Moss: { light: ["#cfe0a8", "#a6cfa6", "#f2ebbe", "#b9ddc9"], dark: ["#1e3020", "#14261f", "#33381d", "#112121"] }
};

export const WALL_NAMES = Object.keys(WALLS) as WallName[];
export const wallColors = (name: WallName, dark: boolean): FourColors => WALLS[name][dark ? "dark" : "light"];

/* The controls of the UI kit in these colors */
export function kitTheme(p: Palette): Partial<NidiumUITheme> {
    return {
        fontFamily: FAMILY[0], fontFamilyStrong: OS.platform == "windows" ? "Segoe UI Semibold" : FAMILY[0],
        name: p.dark ? "dark" : "light",
        background: p.background, foreground: p.text, card: p.raised, cardForeground: p.text,
        popover: p.dark ? "#241e1b" : "#ffffff", popoverForeground: p.text,
        primary: p.accent, primaryForeground: "#ffffff", ring: p.accent,
        secondary: p.field, secondaryForeground: p.text, track: p.dark ? "#3a322e" : "#ddd5cd",
        muted: p.field, mutedForeground: p.muted, accent: p.pressed, accentForeground: p.text,
        destructive: p.bad, success: p.good, border: p.line, input: p.line
    };
}
