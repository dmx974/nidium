/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What both versions look like, and what they show */

export const ROW = 120;
export const PICTURE = 88;

export const INK = "#1b1f1d", MUTED = "#6e7672", GREEN = "#1f6b4f", RED = "#c2402c", GOLD = "#e0a126", OFF = "#c3c8c2";

/* The same list three times: each one is the whole shop, and starts at another product (|from|) */
export const LISTS = [
    { title: "All products", note: "the whole shop", from: 0 },
    { title: "Picked for you", note: "from what you liked", from: 731903 },
    { title: "New this week", note: "just in", from: 1402277 }
];

export const rgb = ([r, g, b]) => `rgb(${r}, ${g}, ${b})`;
/* What a row shows until its picture is there: the wall behind the product */
export const wall = ([r, g, b]) => rgb([r, g, b].map((part) => Math.round(214 + part * 0.08)));
