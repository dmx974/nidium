/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { begin, run } from "../../shared/meter.js";
import { textOption } from "../../shared/options.js";
import { shadowAt } from "../../shared/relief.js";
import { COUNT, grouped, productFrom } from "../shared/catalog.js";
import { ICONS } from "../shared/icons.js";
import { lampOf } from "../shared/materials.js";
import { measure } from "../shared/measure.js";
import { PictureLoader } from "../shared/picture-loader.js";
import { LISTS, ROW } from "../shared/theme.js";
import { Watch } from "../shared/watch.js";
import { VirtualList } from "./list.js";
import { Row } from "./row.js";

begin();

/* {{{ The shapes of the icons, once */
document.body.insertAdjacentHTML("beforeend", `<svg width="0" height="0" style="position: absolute">${Object.entries(ICONS)
    .map(([name, path]) => `<symbol id="${name}" viewBox="0 0 24 24"><path d="${path}" fill="inherit" stroke="inherit" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></symbol>`)
    .join("")}</svg>`);
/* }}} */

const liked = new Set();
let cart = 0;
const servers = textOption("servers", "").split(",");
const slider = document.querySelector("input");
let lamp = lampOf(slider.valueAsNumber, window.innerWidth);

function open(url) {
    const image = new Image();
    image.src = url;
    return { ready: image.decode().then(() => image), close: () => { image.src = ""; } };
}

function makeList({ title, note, from }, lane) {
    const root = document.createElement("section");
    root.className = "list";
    root.innerHTML = `<div class="list-head"><h2>${title}</h2><span class="list-note">${note}</span><span class="list-count">${grouped(COUNT)} products</span></div><div class="view"></div>`;
    document.querySelector("main").append(root);

    const rowOf = (index) => list.rows.find((row) => row.index === index);
    const pictures = new PictureLoader({
        open,
        urlOf: (index) => `${servers[lane] ? `http://127.0.0.1:${servers[lane]}` : ""}/picture/${lane}-${index}-${productFrom(from, index).picture}.jpg`,
        shown: (index, picture) => rowOf(index)?.setPicture(picture)
    });
    const watch = new Watch(pictures, ROW, COUNT);
    const view = root.querySelector(".view");
    /* The middle of a card in the window */
    let x = 0, y = 0;
    const settle = () => { const at = view.getBoundingClientRect(); x = at.left + at.width / 2; y = at.top + ROW / 2; };
    const list = new VirtualList(view, {
        count: COUNT, rowHeight: ROW, create: () => new Row(),
        bind: (row, index) => {
            const product = productFrom(from, index);
            row.show(index, product, liked.has(product.index), pictures.get(index));
        },
        placed: (row, top) => row.light(shadowAt(x, y + top, lamp)),
        moved: ({ top, target, first, last }) => watch.moved(top, target, first, last)
    });

    root.addEventListener("click", ({ target }) => {
        const button = target.closest(".action"), row = button && list.rows.find(({ element }) => element.contains(button));
        if (!row) return;
        const { index, title, reference } = row.product;
        if (button.matches(".like")) {
            if (!liked.delete(index)) liked.add(index);
            row.like(liked.has(index));
        } else if (button.matches(".add")) {
            cart++;
        } else {
            navigator.clipboard.writeText(`${title}, ${reference}`);
        }
        tell();
    });
    return { list, pictures, watch, settle };
}

const stats = document.querySelector(".stats");
const tell = () => { stats.textContent = `${liked.size} liked, ${cart} in the cart`; };
const lists = LISTS.map(makeList);

function settle() {
    for (const { list, settle } of lists) {
        settle();
        list.layout();
    }
}

window.addEventListener("resize", settle);
settle();
tell();

function setLight(light) {
    lamp = lampOf(light, window.innerWidth);
    slider.value = light;
}

slider.addEventListener("input", () => {
    setLight(slider.valueAsNumber);
    for (const { list } of lists) list.layout();
});

measure(run, lists.map(({ list, pictures, watch }) => ({
    pictures, watch,
    moveTo: (top) => list.scrollTo(top, false),
    rows: () => list.rows.filter(({ index }) => index >= list.first && index <= list.last)
})), ({ fps, ms }) => { stats.textContent = `${fps} fps, ${ms} ms`; }, setLight);
