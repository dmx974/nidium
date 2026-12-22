/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The session in a browser */

import { TITLE, show } from "../shared/show.js";
import { createEngine } from "./engine.js";

const screen = document.querySelector("canvas");
const stats = document.querySelector(".stats");

document.querySelector(".title").textContent = TITLE;
screen.width = 1920 * devicePixelRatio;
screen.height = 1000 * devicePixelRatio;
show(await createEngine(), screen.getContext("webgl2", { antialias: false, alpha: false }), {
    width: 1920, height: 1000,
    say(text) { stats.textContent = text; }
});
