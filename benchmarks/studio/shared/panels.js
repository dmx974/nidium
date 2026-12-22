/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The panels of glass: one for each effect, with six knobs in their ring of lights, a touchpad and four keys */

import { shadowAt } from "../../shared/relief.js";
import { EFFECTS, valueOf } from "./effects.js";
import { changed } from "./instrument.js";
import { PAD, PANEL, WIDTH } from "./layout.js";
import { tenth } from "./state.js";

const LEDS = 21;
const LED_OFF = "#8f959e";
const LIT = ["#2f8dff", "#19c37d", "#ff8f1f", "#a06bff"];
/* What each one does is in hands.js */
const KEYS = ["On", "Reset", "Random", "Close"];

/* The lights around a knob, from the bottom left to the bottom right */
const RING = Array.from({ length: LEDS }, (_, index) => {
    const angle = (0.75 + 1.5 * index / (LEDS - 1)) * Math.PI;
    return [tenth(42 + 39 * Math.cos(angle) - 2), tenth(42 + 39 * Math.sin(angle) - 2)];
});

function makeKnob(panel, parts, piece, x, y, spec, lit) {
    const { make } = parts;
    const knob = parts.at(panel, "p-knob", x, y);
    const leds = RING.map(([left, top]) => parts.at(knob, "p-led", left, top));
    const body = make(make(knob, "p-well", piece), "p-body", piece);
    const mark = make(body, "p-dimple", piece);
    parts.text(make(knob, "p-name"), spec[0]);
    const written = make(knob, "p-value");
    const text = changed((value) => parts.text(written, value));
    let shown = 0, shownX, shownY;

    return (position) => {
        const angle = (0.75 + 1.5 * position) * Math.PI;
        const x = tenth(20.5 + 16 * Math.cos(angle)), y = tenth(20.5 + 16 * Math.sin(angle));
        if (x !== shownX || y !== shownY) parts.place(mark, shownX = x, shownY = y);
        const count = Math.round(position * LEDS);
        for (; shown < count; shown++) parts.color(leds[shown], lit);
        while (shown > count) parts.color(leds[--shown], LED_OFF);
        text(spec[5](valueOf(spec, position)));
    };
}

function makePad(panel, parts, piece) {
    const { make } = parts;
    const pad = make(panel, "pad", piece);
    for (let line = 1; line < 6; line++) {
        const at = tenth(line * PAD.size / 6);
        parts.size(parts.at(pad, "pad-line", at, 0), 1, PAD.size);
        parts.size(parts.at(pad, "pad-line", 0, at), PAD.size, 1);
    }
    const vertical = make(pad, "pad-x"), horizontal = make(pad, "pad-y"), puck = make(pad, "pad-puck", piece);
    let shownX, shownY;

    return (across, up) => {
        const x = tenth(across * PAD.size), y = tenth((1 - up) * PAD.size);
        if (x === shownX && y === shownY) return;
        parts.left(vertical, shownX = x);
        parts.top(horizontal, shownY = y);
        parts.place(puck, tenth(x - PAD.puck / 2), tenth(y - PAD.puck / 2));
    };
}

function makePanel(stage, parts, index) {
    const { title, note, knobs: specs, pad: [across, up] } = EFFECTS[index];
    const { knob: grid, key: keys } = PANEL;
    const piece = parts.piece();
    const panel = parts.make(stage, "panel", piece);
    parts.text(parts.make(panel, "panel-title"), title);
    parts.text(parts.make(panel, "panel-note"), note);

    const knobs = specs.map((spec, i) =>
        makeKnob(panel, parts, piece, grid.x + i % grid.columns * grid.across, grid.y + Math.floor(i / grid.columns) * grid.down, spec, LIT[index]));
    const pad = makePad(panel, parts, piece);
    const buttons = KEYS.map((name, i) => {
        const key = parts.at(panel, "p-key", keys.x + i % 2 * keys.across, keys.y + (i >> 1) * keys.down, piece);
        parts.line(key, 28);
        parts.text(key, name);
        return key;
    });
    const on = changed((lit) => parts.color(buttons[0], lit ? "#a5ee9d" : "#eff0f1"));
    let sx, sy, shownX, shownY;

    return (state, lamp) => {
        const { x, y, knobs: positions, on: lit } = state.panels[index];
        const left = tenth(x), top = tenth(y);
        if (left !== shownX || top !== shownY) parts.place(panel, shownX = left, shownY = top);
        /* Out of the instrument nobody sees it */
        if (left > WIDTH || left < -PANEL.width) return;

        for (let i = 0; i < knobs.length; i++) knobs[i](positions[i]);
        pad(positions[across], positions[up]);
        on(lit);

        const direction = shadowAt(left + PANEL.width / 2, top + PANEL.height / 2, lamp);
        if (direction.sx !== sx || direction.sy !== sy) {
            ({ sx, sy } = direction);
            parts.light(piece, direction);
        }
    };
}

export function makePanels(stage, parts) {
    const panels = EFFECTS.map((_, index) => makePanel(stage, parts, index));
    return (state, lamp) => { for (const panel of panels) panel(state, lamp); };
}
