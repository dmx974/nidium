/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The movement of the cards and their layout, without a window: nidium-cli test . */
import { DeckMotion } from "../src/motion/deck-motion.ts";
import { layoutOf } from "../src/layout.ts";

function check(what: string, ok: boolean): void {
    if (!ok) {
        throw new Error(`failed: ${what}`);
    }
    console.log(`ok ${what}`);
}

function settle(motion: DeckMotion): number {
    let frames = 0;

    while (motion.step(1 / 60) && frames < 600) {
        frames++;
    }

    return frames;
}

const none = { top: 0, right: 0, bottom: 0, left: 0 };

const thrown = new DeckMotion(7);
thrown.grab();
for (let i = 0; i < 5; i++) {
    thrown.drag(0.05, 0.016);
}
check("a quick finger brings the next card", thrown.release() == 1);
const frames = settle(thrown);
check(`it's there in less than a second (${frames} frames)`, thrown.position == 1 && frames < 60);

const held = new DeckMotion(7, 3);
held.grab();
held.drag(0.3, 0.016);
check("a finger that stopped brings the card back", held.release(true) == 3);

const last = new DeckMotion(7, 6);
last.grab();
last.drag(0.9, 0.016);
last.drag(0.9, 0.016);
check("nothing after the last card", last.release() == 6);

for (const [width, height] of [[402, 874], [375, 667], [874, 402], [320, 360], [1280, 820]]) {
    const layout = layoutOf(width, height, none);

    check(`the card fits in ${width} by ${height}`,
          layout.cardWidth <= width && layout.cardHeight <= layout.deckHeight && layout.cardWidth > 100);
}

process.exit(0);
