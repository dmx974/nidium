/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The elements of a page, made and moved by hand */

import { COUNT, createDots, xOf, yOf } from "../shared/scene.js";
import { run } from "../../shared/meter.js";

const stage = document.getElementById("stage");
const stats = document.getElementById("stats");

document.getElementById("title").textContent = `${COUNT} moving elements`;

const elements = createDots().map((dot) => {
    const element = document.createElement("div");
    element.className = `dot c${dot.color}`;
    element.style.left = `${dot.x}px`;
    element.style.top = `${dot.y}px`;
    stage.appendChild(element);
    return element;
});

function update(frame) {
    for (let i = 0; i < COUNT; i++) {
        const style = elements[i].style;
        style.left = `${xOf(i, frame)}px`;
        style.top = `${yOf(i, frame)}px`;
    }
}

run(update, ({ fps, ms }) => { stats.textContent = `${fps} fps, ${ms} ms`; }, { count: COUNT });
