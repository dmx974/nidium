/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The studio in a browser: a page, Web Audio, WebGPU */

import { PICTURE } from "../shared/layout.js";
import { createPicture } from "../shared/picture.js";
import { createStudio } from "../shared/studio.js";
import { createEngine } from "../../audio/html/engine.js";
import { createControls } from "./controls.js";

const px = (value) => `${value}px`;
const stage = document.getElementById("stage");

const studio = createStudio(stage, {
    /* The elements that have the variables of the shadows: what is in them has them too */
    piece: () => [],
    make(parent, name, piece) {
        const element = document.createElement("div");
        element.className = name;
        parent.appendChild(element);
        if (piece && !piece.some((root) => root.contains(element))) piece.push(element);
        return element;
    },
    picture(parent, name) {
        const canvas = document.createElement("canvas");
        canvas.className = name;
        canvas.width = PICTURE.width * devicePixelRatio;
        canvas.height = PICTURE.height * devicePixelRatio;
        parent.appendChild(canvas);
        return canvas;
    },
    place(element, x, y) { element.style.left = px(x); element.style.top = px(y); },
    left(element, x) { element.style.left = px(x); },
    top(element, y) { element.style.top = px(y); },
    size(element, width, height) { element.style.width = px(width); element.style.height = px(height); },
    width(element, width) { element.style.width = px(width); },
    height(element, height) { element.style.height = px(height); },
    color(element, color) { element.style.backgroundColor = color; },
    text(element, text) { element.textContent = text; },
    line(element, height) { element.style.lineHeight = px(height); },
    light(piece, { sx, sy }) {
        for (const root of piece) { root.style.setProperty("--sx", sx); root.style.setProperty("--sy", sy); }
    }
});

const { hands, canvas } = studio;
addEventListener("mousedown", (e) => hands.down(e.clientX, e.clientY));
addEventListener("mousemove", (e) => hands.move(e.clientX, e.clientY));
addEventListener("mouseup", () => hands.up());
addEventListener("wheel", (e) => hands.wheel(e.deltaY, e.clientX, e.clientY));

const picture = await createPicture(navigator.gpu, canvas.getContext("webgpu"), { width: canvas.width, height: canvas.height });
const engine = await createEngine();
studio.play({ engine, set: createControls(engine.nodes) }, picture);
