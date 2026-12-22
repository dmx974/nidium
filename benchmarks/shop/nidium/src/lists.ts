/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The lists that are on screen, for the measure */

import type { MeasuredList } from "../../shared/measure.js";
import { useShop } from "./store.ts";

/* What the shop asks of <ui-virtual-list> */
export interface VirtualListElement extends NidiumElement {
    readonly scroller: { readonly pos: number; readonly target: number };
    scrollTo(top: number, animate?: boolean): void;
}

const lists: MeasuredList[] = [];
let ready: (lists: MeasuredList[]) => void;

export const measured = new Promise<MeasuredList[]>((resolve) => { ready = resolve; });

export function addList(lane: number, list: MeasuredList): void {
    lists[lane] = list;
    if (lists.filter(Boolean).length === useShop().columns) ready(lists);
}
