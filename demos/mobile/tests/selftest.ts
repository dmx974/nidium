/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* index.nml --selftest: swipes, taps and turns the home screen as a finger would, then quits. */
import type { HomeStore } from "../src/store.ts";

import { DEMOS } from "../src/data/demos.ts";

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function swipe(from: number, to: number, y: number): Promise<void> {
    window.touch("start", 1, from, y);
    for (let i = 1; i <= 6; i++) {
        await wait(16);
        window.touch("move", 1, from + (to - from) * i / 6, y);
    }
    window.touch("end", 1, to, y);
    await wait(700);
}

export async function selfTest(store: HomeStore): Promise<void> {
    let failed = 0;
    const check = (what: string, ok: boolean): void => {
        console.log(`${ok ? "ok" : "FAIL"} ${what}`);
        failed += ok ? 0 : 1;
    };

    await wait(500);
    store.show(0);
    await wait(600);
    const middle = store.height / 2, { width } = store;

    await swipe(width * 0.8, width * 0.2, middle);
    check("a swipe to the left brings the next demo", store.index == 1);
    await swipe(width * 0.2, width * 0.8, middle);
    check("a swipe to the right brings the one before", store.index == 0);
    await swipe(width * 0.2, width * 0.8, middle);
    check("nothing before the first one", store.index == 0);

    window.setSize(874, 402);
    await wait(400);
    if (store.width == 874) {
        const { low, cardWidth, cardHeight } = store.layout;

        check("the cards are wide in a low window", low && cardWidth > cardHeight);
        window.setSize(402, 874);
        await wait(400);
    } else {
        console.log("skipped: the window is the screen of a phone, home.test.ts has its layout on its side");
    }

    for (const demo of DEMOS) {
        check(`${demo.title} has its cover`, File.statSync(`covers/${demo.id}.jpg`) != null);
    }
    console.log(failed ? "SELFTEST FAIL" : "SELFTEST PASS");
    window.quit();
}
