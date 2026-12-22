/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The state of the application: the dots of the frame that is shown, and the numbers of the header */

import { ref, shallowRef } from "Reactive";
import { defineStore } from "Store";
import { COUNT, createDots, moveDots, type Dot } from "../../shared/scene.js";
import type { Stats } from "../../../shared/meter.js";

export type { Dot };

export const useFieldStore = defineStore("field", () => {
    const count = COUNT;
    const dots = shallowRef<Dot[]>(createDots());
    const stats = ref<Stats>({ fps: 0, ms: "0.0" });

    function move(frame: number): void {
        dots.value = moveDots(dots.value, frame);
    }

    function setStats(next: Stats): void {
        stats.value = next;
    }

    return { count, dots, stats, move, setStats };
});
