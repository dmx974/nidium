/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What both versions do at each frame, and what they say of it */

import { begin, run } from "../../shared/meter.js";
import { BINS, GROUPS, TRACKS, moveOf } from "./session.js";
import { createView } from "./view.js";

export const TITLE = `${TRACKS} tracks: EQ, flanger and spectrum on each one, ${GROUPS} compressors and reverbs`;

/*
    |engine|: { move(track, gains), spectrum(track, bins), stats() }, stats() being { load: the part of the time
    of the sound its computation takes, gaps, made: seconds of sound }
*/
export function show(engine, gl, { width, height, say }) {
    begin();

    const view = createView(gl, width, height);
    const bins = new Float32Array(BINS);
    let first = null, startedAt = 0;

    const since = () => {
        const now = engine.stats(), seconds = (performance.now() - startedAt) / 1000;
        return { load: now.load, gaps: now.gaps - first.gaps, kept: (now.made - first.made) / seconds, threads: now.threads };
    };

    run((frame) => {
        if (!first && engine.stats().made > 0.5) {
            first = engine.stats();
            startedAt = performance.now();
        }

        const { first: from, last, gains } = moveOf(frame);
        for (let track = from; track < last; track++) engine.move(track, gains);
        for (let track = 0; track < TRACKS; track++) {
            engine.spectrum(track, bins);
            view.set(track, bins);
        }
        view.draw();
    }, ({ fps, ms }) => {
        const audio = first ? since() : { load: 0, gaps: 0 };
        say(`audio ${(audio.load * 100).toFixed(0)} %, ${audio.gaps} gaps    ${fps} fps, ${ms} ms`);
    }, { count: TRACKS, more: () => ({ audio: since() }) });
}
