/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The shadows of the materials, for a piece whose middle is at (x, y): what it's made of takes them from there */

import type { Lamp } from "../../shared/console.js";
import { MATERIALS, shadowAt, shadowList, type Material, type Shadow } from "../../shared/materials.js";

export type Relief = Readonly<Partial<Record<Material, readonly Shadow[]>>>;

const STRIP: readonly Material[] = ["plate", "skirt", "body", "dimple", "key", "slot", "cap", "glass"];
const PANEL: readonly Material[] = ["panel", "skirt", "body", "dimple", "slot", "cap"];

const reliefOf = (materials: readonly Material[]) => (x: number, y: number, lamp: Lamp): Relief => {
    const direction = shadowAt(x, y, lamp), relief: Partial<Record<Material, readonly Shadow[]>> = {};
    for (const material of materials) relief[material] = shadowList(material, direction);
    /* Made at each frame, never changed: frozen, it's given as it is instead of being followed */
    return Object.freeze(relief);
};

export const stripRelief = reliefOf(STRIP);
export const panelRelief = reliefOf(PANEL);
