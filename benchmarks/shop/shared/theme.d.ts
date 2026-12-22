/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { Rgb } from "./catalog.js";

export const ROW: number;
export const PICTURE: number;
export const INK: string;
export const MUTED: string;
export const GREEN: string;
export const RED: string;
export const GOLD: string;
export const OFF: string;
export const LISTS: readonly { readonly title: string; readonly note: string; readonly from: number }[];

export function rgb(color: Rgb): string;
export function wall(color: Rgb): string;
