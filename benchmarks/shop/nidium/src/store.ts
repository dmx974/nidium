/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The state of the interface. What moves at each frame isn't there: the lists have it */

import { computed, reactive, ref } from "Reactive";
import { defineStore } from "Store";
import type { Stats } from "../../../shared/meter.js";
import { lampOf } from "../../shared/materials.js";
import { LISTS } from "../../shared/theme.js";

const LIST_WIDTH = 600;

export const useShop = defineStore("shop", () => {
    const width = ref(window.innerWidth);
    const columns = computed(() => Math.max(1, Math.min(LISTS.length, Math.floor(width.value / LIST_WIDTH))));
    const liked = reactive(new Set<number>());
    const cart = ref(0);
    /* The lamp over the page, from the left (0) to the right (1) */
    const light = ref(0.3);
    const lamp = computed(() => lampOf(light.value, width.value));
    const stats = ref<Stats | null>(null);

    function resize(): void {
        width.value = window.innerWidth;
    }

    function setLight(value: number): void {
        light.value = value;
    }

    /* Says whether it's liked now */
    function toggle(index: number): boolean {
        if (liked.delete(index)) return false;
        liked.add(index);
        return true;
    }

    function add(): void {
        cart.value++;
    }

    function setStats(next: Stats): void {
        stats.value = next;
    }

    return { columns, light, lamp, liked, cart, stats, resize, setLight, toggle, add, setStats };
});
