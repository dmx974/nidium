/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { PictureLoader } from "./picture-loader.js";

export class Watch {
    constructor(pictures: PictureLoader<any>, rowHeight: number, count: number);
    /** The list is at |top|, goes to |target|, and shows these rows */
    moved(top: number, target: number, first: number, last: number): void;
}
