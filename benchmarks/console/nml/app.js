/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The console made of the elements of the framework */

import { PANELS, STRIPS } from "../shared/console.js";
import { MATERIALS, shadowList } from "../shared/materials.js";
import { buildConsole } from "../shared/view.js";
import { begin, run } from "../../shared/meter.js";
import "../shared/surface.js";

const Elements = require("Elements");

begin();

/* The materials of the pieces that aren't named after theirs */
const MATERIAL_OF = { strip: "plate", groove: "slot", puck: "cap" };
/* For each strip and each panel, the elements that have a relief: [material, elements] */
const reliefs = new Map();

const stage = document.getElementById("stage");
const stats = document.getElementById("stats");

function relief(name, element) {
    const material = MATERIAL_OF[name] || name;
    if (!(material in MATERIALS)) return;

    let piece = element;
    while (piece.getParent() !== stage) piece = piece.getParent();
    if (!reliefs.has(piece)) reliefs.set(piece, new Map());
    const pieces = reliefs.get(piece);
    if (!pieces.has(material)) pieces.set(material, []);
    pieces.get(material).push(element);
}

const { update } = buildConsole(stage, {
    make(parent, name) {
        const element = Elements.Create(name === "light" || name === "grain" ? name : "span", { class: name });
        parent.add(element);
        relief(name, element);
        return element;
    },
    place(element, x, y) { element.left = x; element.top = y; },
    left(element, x) { element.left = x; },
    top(element, y) { element.top = y; },
    width(element, width) { element.width = width; },
    height(element, height) { element.height = height; },
    color(element, color) { element.style.backgroundColor = color; },
    text(element, text) { element.textContent = text; },
    light(piece, shadows) {
        for (const [material, elements] of reliefs.get(piece)) {
            const list = shadowList(material, shadows);
            for (const element of elements) element.style.boxShadow = list;
        }
    }
});

document.getElementById("title").textContent = PANELS ? `${PANELS} panels sliding over ${STRIPS} strips` : `${STRIPS} channel strips`;

run(update, ({ fps, ms }) => { stats.textContent = `${fps} fps, ${ms} ms`; }, { count: STRIPS });
