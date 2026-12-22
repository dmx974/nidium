/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { Stats, run } from "../../shared/meter.js";

export interface MeasuredList {
    readonly pictures: { readonly counts: { readonly asked: number; readonly dropped: number } };
    moveTo(top: number): void;
    /** The rows in view */
    rows(): readonly { readonly pictured: boolean }[];
}

export function measure(start: typeof run, lists: readonly MeasuredList[], show: (stats: Stats) => void, setLight: (light: number) => void): void;
