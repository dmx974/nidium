/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The session on nidium */

import { TITLE, show } from "../shared/show.js";
import { createEngine } from "./engine.js";

const screen = document.getElementById("screen");
const stats = document.getElementById("stats");

document.getElementById("title").textContent = TITLE;
show(createEngine(), screen.getContext("webgl2", { pixelRatio: window.devicePixelRatio, antialias: false }), {
    width: 1920, height: 1000,
    say(text) { stats.textContent = text; }
});
