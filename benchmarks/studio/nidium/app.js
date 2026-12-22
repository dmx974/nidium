/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The studio on nidium: elements of the framework, its audio graph, its WebGPU */

import { PAINTED } from "./surface.js";
import "../shared/studio.nss";
import { PICTURE } from "../shared/layout.js";
import { PIECES, shadowList } from "../shared/materials.js";
import { createPicture } from "../shared/picture.js";
import { createStudio } from "../shared/studio.js";
import { createEngine } from "../../audio/nidium/engine.js";
import { createControls } from "./controls.js";

const Elements = require("Elements");

const stage = document.getElementById("stage");

const studio = createStudio(stage, {
    /* The elements of a piece, by material */
    piece: () => new Map(),
    make(parent, name, piece) {
        const element = Elements.Create(name in PAINTED ? name : "span", { class: name });
        parent.add(element);
        const material = PIECES[name];
        if (piece && material) piece.has(material) ? piece.get(material).push(element) : piece.set(material, [element]);
        return element;
    },
    picture(parent, name) {
        const canvas = Elements.Create("canvas", { class: name });
        parent.add(canvas);
        return canvas;
    },
    place(element, x, y) { element.left = x; element.top = y; },
    left(element, x) { element.left = x; },
    top(element, y) { element.top = y; },
    size(element, width, height) { element.width = width; element.height = height; },
    width(element, width) { element.width = width; },
    height(element, height) { element.height = height; },
    color(element, color) { element.style.backgroundColor = color; },
    text(element, text) { element.textContent = text; },
    line(element, height) { element.style.lineHeight = height; },
    light(piece, direction) {
        for (const [material, elements] of piece) {
            const list = shadowList(material, direction);
            for (const element of elements) element.style.boxShadow = list;
        }
    }
});

const { hands, canvas } = studio;
window.on("mousedown", (e) => hands.down(e.clientX, e.clientY));
window.on("mousemove", (e) => hands.move(e.clientX, e.clientY));
window.on("mouseup", () => hands.up());
window.on("wheel", (e) => hands.wheel(e.yrel, e.x, e.y));

const ratio = window.devicePixelRatio;
const picture = await createPicture(__nidium__.gpu, canvas.getContext("webgpu"), { width: PICTURE.width * ratio, height: PICTURE.height * ratio });
const engine = createEngine();
studio.play({ engine, set: createControls(engine.nodes) }, picture);
