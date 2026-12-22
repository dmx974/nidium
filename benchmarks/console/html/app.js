/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The console made of the elements of a page */

import { PANELS, STRIPS } from "../shared/console.js";
import { buildConsole } from "../shared/view.js";
import { begin, run } from "../../shared/meter.js";

begin();

const px = (value) => `${value}px`;
const stats = document.getElementById("stats");

const { update } = buildConsole(document.getElementById("stage"), {
    make(parent, name) {
        const element = document.createElement("div");
        element.className = name;
        parent.appendChild(element);
        return element;
    },
    place(element, x, y) { element.style.left = px(x); element.style.top = px(y); },
    left(element, x) { element.style.left = px(x); },
    top(element, y) { element.style.top = px(y); },
    width(element, width) { element.style.width = px(width); },
    height(element, height) { element.style.height = px(height); },
    color(element, color) { element.style.backgroundColor = color; },
    text(element, text) { element.textContent = text; },
    /* materials.css has the shadows, which follow these two */
    light(piece, { sx, sy }) { piece.style.setProperty("--sx", sx); piece.style.setProperty("--sy", sy); }
});

document.getElementById("title").textContent = PANELS ? `${PANELS} panels sliding over ${STRIPS} strips` : `${STRIPS} channel strips`;

run(update, ({ fps, ms }) => { stats.textContent = `${fps} fps, ${ms} ms`; }, { count: STRIPS });
