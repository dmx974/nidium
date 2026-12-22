/* Where the menu of a message goes: around it, and the message moves when there is no room */

import type { Box } from "./bubble-layout.ts";
import type { AppStore } from "../store.ts";

const GAP = 8;
const BAR_HEIGHT = 52;

export interface MenuPlace {
    /* The tops of the three, and the left sides of the two around the message */
    top: number;
    message: number;
    actions: number;
    bar: number;
    card: number;
}

export function placeMenu({ width, height, insets }: AppStore, held: Box & { isMine?: boolean },
                          size: { bar: number; card: number; height: number }): MenuPlace {
    const over = BAR_HEIGHT + GAP, all = over + held.h + GAP + size.height;
    const highest = insets.top + GAP, lowest = height - insets.bottom - GAP - all;
    /* The actions are always in the window, a message that is too long goes out at the top */
    const top = Math.min(lowest, Math.max(highest, held.y - over));
    const actions = top + over + held.h + GAP;
    const beside = (w: number): number => {
        const x = held.isMine ? held.x + held.w - w : held.x;
        return Math.max(insets.left + GAP, Math.min(width - insets.right - GAP - w, x));
    };
    return { top: Math.max(highest, top), message: top + over, actions, bar: beside(size.bar), card: beside(size.card) };
}
