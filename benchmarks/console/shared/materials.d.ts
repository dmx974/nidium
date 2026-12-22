/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { Lamp } from "./console.js";

/** The direction of the shadows at a place, away from the lamp: -1 to 1 */
export interface Shadows { readonly sx: number; readonly sy: number }

export interface Shadow {
    readonly x: number;
    readonly y: number;
    readonly blur: number;
    readonly spread: number;
    readonly color: string;
    readonly inset: boolean;
}

export type Material = "plate" | "skirt" | "body" | "dimple" | "key" | "slot" | "cap" | "glass" | "panel";

export const MATERIALS: Readonly<Record<Material, unknown>>;

export function shadowAt(x: number, y: number, lamp: Lamp): Shadows;
export function shadowList(material: Material, shadows: Shadows): readonly Shadow[];
