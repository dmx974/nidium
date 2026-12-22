/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The measured journey, for lists of any version:

        { moveTo(top), rows(), pictures }     where to go, the rows in view

    setLight(0 to 1) moves the lamp. A row that is seen without its picture is what a shop must not show:
    "complete" is the part of the rows in view that had theirs, over the time each frame stayed.
*/

import { numberOption } from "../../shared/options.js";
import { COUNT } from "./catalog.js";
import { journeyAt } from "./journey.js";
import { swing } from "./materials.js";
import { ROW } from "./theme.js";

export function measure(run, lists, show, setLight) {
    /* Without a measure the lists wait for a hand */
    if (!numberOption("measure", 0) && numberOption("freeze", -1) < 0) return;

    let begun = 0, previous = 0, complete = 0, seen = 0;

    run((frame) => {
        const now = performance.now();

        begun ||= now;
        if (previous) {
            for (const list of lists) {
                for (const { pictured } of list.rows()) {
                    seen += now - previous;
                    if (pictured) complete += now - previous;
                }
            }
        }
        previous = now;

        const seconds = numberOption("freeze", -1) >= 0 ? frame / 60 : (now - begun) / 1000;
        setLight(swing(seconds));
        lists.forEach((list, lane) => list.moveTo(Math.round(journeyAt(seconds, COUNT * ROW, lane).top)));
    }, show, {
        count: lists.length,
        more: () => ({
            complete: Math.round(1000 * complete / seen) / 10,
            asked: lists.reduce((sum, { pictures }) => sum + pictures.counts.asked, 0),
            dropped: lists.reduce((sum, { pictures }) => sum + pictures.counts.dropped, 0)
        })
    });
}
