/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* A row: made once, then given another product each time it comes back. Only what differs is written */

import { COLORS } from "../shared/catalog.js";
import { CARD_COLORS, cardStep } from "../shared/materials.js";
import { GOLD, GREEN, INK, OFF, RED, rgb, wall } from "../shared/theme.js";

const template = document.createElement("template");
const icon = (name, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24"><use href="#${name}"></use></svg>`;

template.innerHTML = `
<article class="row"><div class="card">
    <div class="picture"></div>
    <div class="body">
        <div class="line"><span class="maker"> </span><span class="reference"> </span></div>
        <h3 class="title"> </h3>
        <p class="description"> </p>
        <div class="facts">${icon("star", 13).repeat(5)}<span class="reviews"> </span>
            <span class="chip">${icon("truck", 12)}<span class="delivery"> </span></span><span class="chip stock"> </span></div>
    </div>
    <div class="side">
        <span class="price"> </span>
        <div class="deal"><span class="before"> </span><span class="off"> </span></div>
        <div class="swatches"><i class="swatch"></i><i class="swatch"></i><i class="swatch"></i></div>
        <div class="actions">
            <button-like class="action like">${icon("heart", 15)}<span class="likes"> </span></button-like>
            <button-share class="action share">${icon("share-2", 15)}</button-share>
            <button-add class="action add">${icon("shopping-cart", 15)}</button-add>
        </div>
    </div>
</div></article>`.trim();

export class Row {
    constructor() {
        const root = this.element = template.content.firstElementChild.cloneNode(true);
        const text = (name) => root.querySelector(name).firstChild;

        this.index = -1;
        this.product = null;
        this.card = root.firstElementChild;
        this.sx = this.sy = this.step = NaN;
        this.pictured = false;
        this.texts = Object.fromEntries(["maker", "reference", "title", "description", "reviews", "delivery", "stock", "price", "before", "off", "likes"]
            .map((name) => [name, text("." + name)]));
        this.frame = root.querySelector(".picture");
        this.stars = [...root.querySelectorAll(".facts > svg")];
        this.stock = root.querySelector(".stock");
        this.swatches = [...root.querySelectorAll(".swatch")];
        this.heart = root.querySelector(".like svg");
        root.querySelector(".share svg").style.stroke = INK;
        root.querySelector(".add svg").style.stroke = "#ffffff";
        root.querySelector(".chip svg").style.stroke = GREEN;
    }

    show(index, product, liked, picture) {
        const { texts } = this;
        this.index = index;
        this.product = product;
        for (const name of ["maker", "reference", "title", "description", "reviews", "delivery", "stock", "price", "before", "off"]) {
            if (texts[name].data !== product[name]) texts[name].data = product[name];
        }
        this.stars.forEach((star, i) => { star.style.fill = star.style.stroke = i * 2 < product.stars - 1 ? GOLD : OFF; });
        this.stock.classList.toggle("low", product.low);
        this.swatches.forEach((swatch, i) => { swatch.style.backgroundColor = rgb(COLORS[product.swatches[i]].rgb); });
        this.frame.style.backgroundColor = wall(COLORS[product.color].rgb);
        this.like(liked);
        this.setPicture(picture);
    }

    /* Which way its shadows go: materials.css has them, they follow these two */
    light(direction) {
        const { sx, sy } = direction, { style } = this.element, step = cardStep(direction);
        if (sx !== this.sx) style.setProperty("--sx", this.sx = sx);
        if (sy !== this.sy) style.setProperty("--sy", this.sy = sy);
        if (step !== this.step) this.card.style.backgroundColor = CARD_COLORS[this.step = step];
    }

    like(liked) {
        this.texts.likes.data = String(this.product.likes + (liked ? 1 : 0));
        this.heart.style.stroke = liked ? RED : INK;
        this.heart.style.fill = liked ? RED : "none";
    }

    /* The very image that was decoded: another <img> of the same URL would be decoded again */
    setPicture(picture) {
        this.pictured = Boolean(picture);
        if (picture) this.frame.replaceChildren(picture);
        else if (this.frame.firstChild) this.frame.replaceChildren();
    }
}
