/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The wall: what every version does with its players, and what is measured of them */

import { begin, run } from "../../shared/meter.js";
import { CLIP, CLIPS } from "./clip.js";
import { JOURNEY, actionAt, placeOf } from "./wall.js";

export const TITLE = `${CLIPS} videos, ${CLIP.width} by ${CLIP.height} at ${CLIP.rate} pictures per second, that play and seek together`;

/*
    A video that goes where the hand is: one seek at a time, then the last place that was asked meanwhile.
    A seek is over when its picture is there.
*/
class Scrubbed {
    constructor(player) {
        this.player = player;
        this.wanted = -1;
        this.asked = 0;
        this.busy = false;
        this.waits = [];
        this.onRest = () => {};
    }

    /* Once the last place that was asked is there */
    get rest() { return new Promise((resolve) => { if (this.busy) this.onRest = resolve; else resolve(); }); }

    to(seconds) {
        this.wanted = seconds;
        if (!this.busy) this.next();
    }

    next() {
        this.busy = this.wanted >= 0;
        if (!this.busy) return;
        this.asked = performance.now();
        this.player.seek(this.wanted);
        this.wanted = -1;
    }

    /* The player calls it when the picture is shown */
    arrived() {
        if (!this.busy) return;
        this.waits.push(performance.now() - this.asked);
        this.next();
        if (!this.busy) this.onRest();
    }
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

/*
    |players|: [{ play(), pause(), seek(seconds), shown: the pictures shown since the start, time: the one of
    the last picture shown, place({ x, y, scale }) }]. Each one calls the function onSeek it's given.
*/
export async function show(players, { say }) {
    const hands = players.map((player) => {
        const hand = new Scrubbed(player);
        player.onSeek = () => hand.arrived();
        return hand;
    });
    const first = Promise.all(hands.map((hand) => { hand.to(0); return hand.rest; }));
    const place = { x: 0, y: 0, scale: 1 };
    const spreads = [];
    const shown = () => players.reduce((sum, { shown }) => sum + shown, 0);
    const starts = [];
    let startedAt = 0, doing = "", since = 0, playedFor = 0, played = 0, before = 0;

    /* All of them from the same picture, at the same time: they go there first, and nobody starts alone */
    const playFrom = async (from) => {
        const asked = performance.now(), action = doing;
        for (const hand of hands) hand.to(from);
        await Promise.all(hands.map((hand) => hand.rest));
        if (doing !== action) return;
        for (const player of players) player.play();
        starts.push(performance.now() - asked);
    };

    /* What was shown while they played */
    const settle = (now) => {
        if (doing && doing !== "scrub") {
            played += shown() - before;
            playedFor += (now - since) / 1000;
        }
    };

    /* Every decoder is there, with its first picture */
    await first;
    for (const hand of hands) hand.waits.length = 0;
    begin();

    run(() => {
        const now = performance.now();
        startedAt ||= now;

        const seconds = (now - startedAt) / 1000, action = actionAt(seconds);

        if (action.name !== doing) {
            settle(now);
            doing = action.name;
            since = now;
            before = shown();
            if (doing === "scrub") {
                for (const player of players) player.pause();
            } else {
                playFrom(action.from);
            }
        }
        if (doing === "scrub") {
            for (const hand of hands) hand.to(action.to);
        } else if (now - since > 500) {
            let first = Infinity, last = 0;
            for (const { time } of players) { first = Math.min(first, time); last = Math.max(last, time); }
            spreads.push(last - first);
        }

        for (let index = 0; index < players.length; index++) {
            placeOf(index, seconds, place);
            players[index].place(place);
        }
    }, ({ fps, ms }) => say(`${fps} fps, ${ms} ms`), {
        count: players.length,
        more() {
            settle(performance.now());
            const waits = hands.flatMap((hand) => hand.waits);
            return { video: {
                /* The pictures shown out of the ones they have in this time */
                kept: played / (playedFor * CLIP.rate * players.length),
                spread: mean(spreads) * 1000,
                start: mean(starts),
                seeks: waits.length / players.length / (JOURNEY / 3),
                wait: mean(waits)
            } };
        }
    });
}
