/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { Direction, Lamp, Material } from "../../shared/relief.js";

export const MATERIALS: Readonly<Record<"card" | "frame" | "chip" | "key" | "bead", Material>>;
export const CARD_COLORS: readonly string[];
export function cardStep(direction: Direction): number;
export function lampOf(light: number, width: number): Lamp;
export function swing(seconds: number): number;
