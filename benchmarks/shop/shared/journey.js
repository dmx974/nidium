/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What the measure does to a list: the same journey for every version, by the clock and not by the frame,
    so the pictures have the same time to come whatever the frames are. A journey is legs, one after the
    other: { seconds, speed (points a second at its end) } or { jump: true } (somewhere else at once).
*/

const LEGS = [
    { name: "reading", seconds: 1.5, speed: 900 },
    { name: "flinging", seconds: 1.5, speed: 9000 },
    { name: "racing", seconds: 1.5, speed: 60000 },
    { name: "back", seconds: 1, speed: -3000 }
];

export const JOURNEY_SECONDS = LEGS.reduce((sum, { seconds }) => sum + seconds, 0);

/*
    Where a list is |seconds| after it left: { top, velocity } in points. The speed goes from the one of a
    leg to the next in a quarter of a second. |length| is what it can scroll, |lane| tells lists apart.
*/
export function journeyAt(seconds, length, lane = 0) {
    const round = Math.floor(seconds / JOURNEY_SECONDS);
    let left = seconds - round * JOURNEY_SECONDS;
    /* Each round starts somewhere else: a jump */
    let top = ((0.137 + 0.311 * lane + 0.2718 * round) % 0.9) * length;
    let speed = 0;

    for (const leg of LEGS) {
        const spent = Math.min(left, leg.seconds), ease = Math.min(spent, 0.25);
        const wanted = leg.speed * (1 + 0.15 * lane);
        top += speed * ease + (wanted - speed) * ease * ease / 0.5 + wanted * (spent - ease);
        speed += (wanted - speed) * ease / 0.25;
        left -= spent;
        if (left <= 0) break;
    }

    return { top, velocity: speed };
}
