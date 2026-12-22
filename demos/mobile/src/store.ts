/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The state of the home screen: the window, and the demo that is in front. The movement of the cards
    isn't here: it changes at each frame, and motion/deck-motion.ts has it.
*/
import type { DeckLayout, Insets } from "./layout.ts";
import type { Demo } from "./data/demos.ts";

import DB from "DB";
import { defineStore } from "Store";
import { layoutOf } from "./layout.ts";
import { DEMOS } from "./data/demos.ts";

export interface HomeState {
    width: number;
    height: number;
    insets: Insets;
    /* The demo in front, a place in DEMOS */
    index: number;
    /* A demo is being opened: nothing moves anymore */
    opening: boolean;
}

export interface HomeStore extends HomeState {
    readonly layout: DeckLayout;
    readonly demo: Demo;
    $patch(partial: Partial<HomeState>): void;
    followWindow(): void;
    show(index: number): void;
    open(): void;
}

/* What the window says of itself: its size, and what the system covers of it */
function windowState(): Pick<HomeState, "width" | "height" | "insets"> {
    const { top = 0, right = 0, bottom = 0, left = 0 } = (window.safeAreaInsets || {}) as Partial<Insets>;

    return { width: window.innerWidth, height: window.innerHeight, insets: { top, right, bottom, left } };
}

/* The demo that was in front, for when one comes back here: this application starts again then */
const memory = new DB("private://home");

function remembered(): number {
    const index = Number(memory.get("index"));

    return index > 0 && index < DEMOS.length ? Math.floor(index) : 0;
}

export const useHomeStore: () => HomeStore = defineStore("home", {
    state: (): HomeState => ({
        ...windowState(),
        index: remembered(),
        opening: false
    }),

    getters: {
        layout: (state: HomeState): DeckLayout => layoutOf(state.width, state.height, state.insets),
        demo: (state: HomeState): Demo => DEMOS[state.index]
    },

    actions: {
        followWindow(this: HomeStore): void {
            this.$patch(windowState());
        },
        show(this: HomeStore, index: number): void {
            const next = Math.max(0, Math.min(DEMOS.length - 1, index));

            if (next != this.index && !this.opening) {
                this.index = next;
                memory.set("index", next);
            }
        },
        open(this: HomeStore): void {
            if (!this.opening) {
                this.opening = true;
                /* The card has the time to come forward */
                setTimeout(() => document.run(`${this.demo.id}/index.nml`), 260);
            }
        }
    }
});
