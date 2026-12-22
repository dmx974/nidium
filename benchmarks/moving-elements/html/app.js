/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The elements of a page, made and moved by hand */

import { COUNT, createDots, xOf, yOf } from "../shared/scene.js";
import { run } from "../../shared/meter.js";
import { inNidium } from "../../shared/options.js";

const stage = document.getElementById("stage");
const stats = document.getElementById("stats");

document.getElementById("title").textContent = `${COUNT} moving elements`;

/* Chrome moves an element 1.7 times faster with a transform. The DOM of nidium has none */
const move = inNidium ? (style, x, y) => { style.left = `${x}px`; style.top = `${y}px`; } : (style, x, y) => { style.transform = `translate(${x}px, ${y}px)`; };

const elements = createDots().map((dot) => {
    const element = document.createElement("div");
    element.className = `dot c${dot.color}`;
    move(element.style, dot.x, dot.y);
    stage.appendChild(element);
    return element;
});

function update(frame) {
    for (let i = 0; i < COUNT; i++) {
        move(elements[i].style, xOf(i, frame), yOf(i, frame));
    }
}

run(update, ({ fps, ms }) => { stats.textContent = `${fps} fps, ${ms} ms`; }, { count: COUNT });
