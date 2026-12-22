/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Where the application runs, and what it was asked: --name=value for nidium, ?name=value in a browser */

export const inNidium = typeof __nidium__ !== "undefined";

const given = new Map();

if (inNidium) {
    for (const arg of process.argv) {
        const m = /^--([\w-]+)=(.*)$/.exec(arg);
        if (m) given.set(m[1], m[2]);
    }
} else {
    for (const [name, value] of new URLSearchParams(location.search)) given.set(name, value);
}

export function numberOption(name, fallback) {
    const value = Number(given.get(name));
    return given.has(name) && Number.isFinite(value) ? value : fallback;
}

export function textOption(name, fallback) {
    return given.has(name) ? given.get(name) : fallback;
}
