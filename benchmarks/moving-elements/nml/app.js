/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The elements of the framework, made and moved by hand */

import { COUNT, createDots, xOf, yOf } from "../shared/scene.js";
import { run } from "../../shared/meter.js";

const Elements = require("Elements");

const stage = document.getElementById("stage");
const stats = document.getElementById("stats");

document.getElementById("title").textContent = `${COUNT} moving elements`;

const elements = createDots().map((dot) => {
    const element = Elements.Create("span", { class: `dot c${dot.color}` });
    element.left = dot.x;
    element.top = dot.y;
    stage.add(element);
    return element;
});

function update(frame) {
    for (let i = 0; i < COUNT; i++) {
        elements[i].left = xOf(i, frame);
        elements[i].top = yOf(i, frame);
    }
}

run(update, ({ fps, ms }) => { stats.textContent = `${fps} fps, ${ms} ms`; }, { count: COUNT });
