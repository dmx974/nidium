/*
 * The walks and the runs made up from numbers, in every direction and at every speed: the manner the feet have
 * without a capture.
 */
import { gait } from "./gait.ts";
import type { Going, Manner } from "./gait.ts";
import { mirror } from "./take.ts";
import type { Take } from "./take.ts";

const ramp = (from: number, to: number, start: number, seconds: number) => (t: number): number => { const u = Math.min(1, Math.max(0, (t - start) / seconds)); return from + (to - from) * u * u * (3 - 2 * u); };

export function steps(manner: Manner = {}, most = 6.6): Take[] {
    const takes: Take[] = [], add = (name: string, seconds: number, going: (t: number) => Going, both = true): void => {
        const take = gait(name, seconds, going, manner);
        takes.push(take);
        if (both) takes.push(mirror(take));
    };
    add("stands", 6, () => ({ speed: 0 }));
    for (const v of [0.7, 1.1, 1.4, 1.8, 2.4, 3.2, 4.0, 4.8, 5.6, 6.5]) {
        if (v > most) continue;
        add(`${v} m/s`, 4, () => ({ speed: v }), false);
        /* It starts, it stops, it turns while it goes */
        add(`starts to ${v}`, 2.6, (t) => ({ speed: ramp(0, v, 0.4, 0.35 + v * 0.13)(t) }));
        add(`stops from ${v}`, 2.8, (t) => ({ speed: ramp(v, 0, 0.8, 0.3 + v * 0.09)(t) }));
        for (const turn of [0.8, 1.8, 3.2]) if (turn * v < 12) add(`turns at ${v}`, 2.6, (t) => ({ speed: v * (1 - 0.06 * turn), turn: ramp(0, turn, 0.3, 0.4)(t) - ramp(0, turn, 1.6, 0.4)(t) }));
    }
    if (most > 5) { add("goes faster", 5, (t) => ({ speed: ramp(1.4, 6.4, 0.8, 2.6)(t) })); add("slows down", 5, (t) => ({ speed: ramp(6.4, 1.4, 0.8, 2.2)(t) })); }
    for (const turn of [1.6, 3.4]) add("turns in place", 2.6, (t) => ({ speed: 0.12 * (ramp(0, 1, 0.3, 0.3)(t) - ramp(0, 1, 1.5, 0.3)(t)), turn: ramp(0, turn, 0.3, 0.3)(t) - ramp(0, turn, 1.4, 0.4)(t) }));
    for (const v of [0.9, 1.6]) {
        add("goes aside", 3, (t) => ({ speed: 0, aside: ramp(0, v, 0.3, 0.4)(t) }));
        add("goes back", 3, (t) => ({ speed: -ramp(0, v, 0.3, 0.4)(t) }));
        add("goes across", 3, () => ({ speed: v * 0.7, aside: v * 0.7 }));
    }
    return takes;
}
