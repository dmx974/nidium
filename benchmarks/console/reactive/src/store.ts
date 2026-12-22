/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The state of the console: the frame that is shown, the lamp, and the numbers of the header */

import { computed, ref } from "Reactive";
import { defineStore } from "Store";
import type { Stats } from "../../../shared/meter.js";
import { lampAt, type Lamp } from "../../shared/console.js";

export const useConsole = defineStore("console", () => {
    const frame = ref(0);
    const lamp = computed((): Lamp => lampAt(frame.value));
    const stats = ref<Stats>({ fps: 0, ms: "0.0" });

    function show(next: number): void {
        frame.value = next;
    }

    function setStats(next: Stats): void {
        stats.value = next;
    }

    return { frame, lamp, stats, show, setStats };
});
