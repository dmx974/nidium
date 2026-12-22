/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The styles of the instrument, written once: make-styles.js makes studio.nss of them for nidium and
    studio.css for the browser. Everything is placed: left and top are in the parent.
*/

import { BANK, CASE, CHANNEL, HEIGHT, LAMP, PAD, PANEL, PICTURE, SCREEN, SOFT, WIDTH } from "./layout.js";
import { PIECES, boxShadowRule } from "./materials.js";

const box = ({ x, y, width, height }) => ({ left: x, top: y, width, height });
const text = (size, color, more) => ({ fontSize: size, color, ...more });
const key = (radius, size, color, background) => ({ radius, fontSize: size, color, backgroundColor: background, textAlign: "center" });
const line = (height, size, color, more) => ({ height, lineHeight: height, fontSize: size, color, ...more });

export const STYLES = {
    stage: { left: 0, top: 0, width: WIDTH, height: HEIGHT, backgroundColor: "#cfd2d6", overflow: "hidden" },
    case: { ...box(CASE), radius: 34, backgroundColor: "#eceef0" },
    /* What is over everything: the light of the lamp and the dark far from it, its color, the grain of the plastic */
    light: { width: 4400, height: 4400 },
    tint: { left: 0, top: 0, width: WIDTH, height: HEIGHT },
    grain: { left: 0, top: 0, width: WIDTH, height: HEIGHT },

    /* What is printed on the case */
    brand: { left: 66, top: 27, width: 200, ...line(32, 25, "#20252d", { fontWeight: "bold" }) },
    model: { left: 178, top: 25, width: 400, ...line(18, 13, "#2f353e", { fontWeight: "bold" }) },
    kind: { left: 178, top: 43, width: 400, ...line(16, 11, "#5b626d") },
    range: { left: 902, top: 34, width: 300, ...line(18, 12, "#2f353e", { textAlign: "right", fontWeight: "bold" }) },

    /* The screen */
    screen: { ...box(SCREEN), radius: 16, backgroundColor: "#07080a" },
    picture: { ...box(PICTURE) },
    glare: { left: 0, top: 0, width: SCREEN.width, height: SCREEN.height, radius: 16, overflow: "hidden" },
    reflection: { width: 420, height: 1500, rotate: 24 },
    status: { left: 16, top: 9, width: 700, ...line(18, 12, "#d7dbe2") },
    stats: { left: 560, top: 9, width: 392, ...line(18, 12, "#35e07a", { textAlign: "right" }) },
    quadrant: { width: 440, ...line(16, 11, "#e8d44a") },
    number: { width: 120, ...line(15, 11, "#5fe3e8", { fontFamily: "Consolas" }) },
    hexa: { width: 460, ...line(14, 11, "#5fe3e8", { fontFamily: "Consolas" }) },
    menu: { left: 962, top: 30, width: 176, height: 488, radius: 4, backgroundColor: "#1d2128" },
    "menu-title": { left: 962, top: 7, width: 176, ...line(18, 12, "#ffffff", { textAlign: "center", fontWeight: "bold" }) },
    "menu-name": { left: 962, width: 176, ...line(18, 12, "#ffffff", { textAlign: "center", fontWeight: "bold" }) },
    "menu-value": { left: 962, width: 176, ...line(16, 11, "#9fd0ff", { textAlign: "center" }) },
    "menu-line": { left: 966, width: 168, height: 1, backgroundColor: "#343a45" },
    soft: { left: SOFT.x, width: SOFT.width, height: SOFT.height, radius: 7, backgroundColor: "#566273" },

    /* The keys */
    plate: { radius: 10, backgroundColor: "#f3f4f5" },
    title: { left: 0, top: 9, height: 16, lineHeight: 16, ...text(12, "#2a3038", { textAlign: "center", fontWeight: "bold" }) },
    "key-light": key(7, 12, "#20252d", "#f6f7f8"),
    "key-dark": key(9, 12, "#ffffff", "#566273"),
    "key-blue": key(8, 12, "#10233f", "#8db9ff"),
    "key-green": key(8, 12, "#12331a", "#a5ee9d"),
    arrow: { width: 48, height: 34, ...key(9, 16, "#ffffff", "#566273") },
    well: { radius: 78, width: 156, height: 156, backgroundColor: "#d3d5d8" },
    skirt: { left: 12, top: 12, width: 132, height: 132, radius: 66, backgroundColor: "#f1f2f3" },
    top: { left: 24, top: 24, width: 108, height: 108, radius: 54, backgroundColor: "#f4f5f6" },
    dimple: { width: 30, height: 30, radius: 15, backgroundColor: "#e4e6e8" },
    bead: { width: 6, height: 6, radius: 3, backgroundColor: "#a9adb4" },

    /* The lamp */
    lamprow: { ...box(LAMP), radius: 10, backgroundColor: "#f3f4f5" },
    label: { height: 16, lineHeight: 16, ...text(12, "#2a3038", { fontWeight: "bold" }) },
    groove: { height: 8, radius: 4, backgroundColor: "#24282f" },
    level: { left: 3, top: 3, height: 2, radius: 1, backgroundColor: "#ffc247" },
    puck: { top: -13, width: 34, height: 34, radius: 17, backgroundColor: "#f4f5f6" },
    glow: { left: 11, top: 11, width: 12, height: 12, radius: 6, backgroundColor: "#ffc247" },

    /* A channel of the bank */
    bank: { ...box(BANK), radius: 12, backgroundColor: "#d3d6d9" },
    channel: { width: BANK.pitch, height: BANK.row },
    "ch-knob": { left: 1, top: 2, width: 12, height: 12, radius: 6, backgroundColor: "#eceef0" },
    "ch-mark": { width: 2.4, height: 2.4, radius: 1.2, backgroundColor: "#3a424e" },
    "ch-key": { left: 1.5, width: 11, height: 10, ...key(2.5, 7, "#39414d", "#e6e8ea"), lineHeight: 10 },
    "ch-slot": { left: 3, top: CHANNEL.faderTop, width: 3, height: CHANNEL.fader, radius: 1.5, backgroundColor: "#1b1e24" },
    "ch-fill": { left: 4, width: 1, backgroundColor: "#38a8ff" },
    "ch-cap": { left: 0, width: 9, height: CHANNEL.cap, radius: 2, backgroundColor: "#566273" },
    "ch-line": { left: 1, top: 7, width: 7, height: 1.6, backgroundColor: "#f4f5f7" },
    "ch-glass": { left: 10.5, top: CHANNEL.faderTop, width: 2.5, height: CHANNEL.fader, backgroundColor: "#14171c" },
    "ch-level": { left: 0, width: 2.5 },
    group: { width: BANK.pitch * 8, ...line(10, 8, "#4a515c", { textAlign: "center" }) },

    /* The panels */
    panel: { width: PANEL.width, height: PANEL.height, radius: 18, backgroundColor: "rgba(232, 235, 239, 0.58)", backdropFilter: "blur(16px) saturate(150%)" },
    "panel-title": { left: 24, top: 14, width: 300, ...line(22, 16, "#1f252e", { fontWeight: "bold" }) },
    "panel-note": { left: 24, top: 36, width: 400, ...line(16, 11, "#4b535f") },
    "p-knob": { width: 84, height: 112 },
    "p-led": { width: 4, height: 4, radius: 2, backgroundColor: "#8f959e" },
    "p-well": { left: 11, top: 11, width: 62, height: 62, radius: 31, backgroundColor: "#d3d6da" },
    "p-body": { left: 6, top: 6, width: 50, height: 50, radius: 25, backgroundColor: "#f2f3f4" },
    "p-dimple": { width: 9, height: 9, radius: 4.5, backgroundColor: "#4a5361" },
    "p-name": { left: 0, top: 84, width: 84, ...line(13, 11, "#262c35", { textAlign: "center", fontWeight: "bold" }) },
    "p-value": { left: 0, top: 97, width: 84, ...line(13, 10, "#4b535f", { textAlign: "center" }) },
    pad: { left: PAD.x, top: PAD.y, width: PAD.size, height: PAD.size, radius: 10, backgroundColor: "#0b0e13" },
    "pad-line": { backgroundColor: "rgba(120, 190, 255, 0.14)" },
    "pad-x": { top: 0, width: 1, height: PAD.size, backgroundColor: "rgba(120, 190, 255, 0.6)" },
    "pad-y": { left: 0, width: PAD.size, height: 1, backgroundColor: "rgba(120, 190, 255, 0.6)" },
    "pad-puck": { width: PAD.puck, height: PAD.puck, radius: PAD.puck / 2, backgroundColor: "#f4f5f6" },
    "p-key": { width: 60, height: 28, ...key(7, 11, "#20252d", "#eff0f1") }
};

/*
    What no style of nidium says: gradients. nidium/surface.js paints them, and they are backgrounds for the
    browser. [place, color] from the center for the light, from the left for the reflection
*/
export const GRADIENTS = {
    light: { round: true, stops: [[0, "rgba(255, 252, 246, 0.2)"], [0.1, "rgba(255, 252, 246, 0.09)"], [0.24, "rgba(255, 252, 246, 0)"], [0.24, "rgba(14, 18, 30, 0)"], [0.5, "rgba(14, 18, 30, 0.2)"], [0.8, "rgba(14, 18, 30, 0.5)"], [1, "rgba(14, 18, 30, 0.7)"]] },
    reflection: { round: false, stops: [[0, "rgba(255, 255, 255, 0)"], [0.08, "rgba(255, 255, 255, 0.07)"], [0.62, "rgba(255, 255, 255, 0.045)"], [0.64, "rgba(255, 255, 255, 0)"], [0.7, "rgba(255, 255, 255, 0)"], [0.72, "rgba(255, 255, 255, 0.04)"], [0.9, "rgba(255, 255, 255, 0.025)"], [0.92, "rgba(255, 255, 255, 0)"], [1, "rgba(255, 255, 255, 0)"]] }
};

const gradient = ({ round, stops }) =>
    `${round ? "radial-gradient(circle closest-side" : "linear-gradient(90deg"}, ${stops.map(([at, color]) => `${color} ${at * 100}%`).join(", ")})`;

const DASHED = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const PLAIN = new Set(["fontWeight", "opacity"]);
const written = (name, value) => (typeof value === "number" && !PLAIN.has(name) ? `${value}px` : value);
const FONT = "Segoe UI";

export const css = () => Object.entries(STYLES).map(([name, style]) => {
    const rules = Object.entries(style).map(([property, value]) => {
        if (property === "fontFamily") return `font-family: ${value}, monospace`;
        if (property === "rotate") return `transform: rotate(${value}deg)`;
        return `${property === "radius" ? "border-radius" : DASHED(property)}: ${written(property, value)}`;
    });
    if (GRADIENTS[name]) rules.push(`background-image: ${gradient(GRADIENTS[name])}`);
    if (name === "grain") rules.push('background-image: url("../../console/shared/grain.png")');
    if (PIECES[name]) rules.push(`box-shadow: ${boxShadowRule(PIECES[name])}`);
    return `.${name} { position: absolute; ${rules.join("; ")}; }`;
}).join("\n");

export const nss = () => Object.entries(STYLES).map(([name, { overflow, ...style }]) =>
    `${JSON.stringify(name)}: ${JSON.stringify({ position: "relative", fontFamily: FONT, ...style, ...overflow && { overflow: false } })}`
).join(",\n");
