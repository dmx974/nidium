/*
    A history of any length that nobody stores. Each entry is worked out of its number, always the same, so a chat of
    100 000 messages costs nothing until it's read. The chat says that it's generated.
*/

import type { Message } from "../protocol/types.ts";

const OPENINGS = [
    "Buoy {n} is back online.", "Wind {k} knots, veering west.", "Crossed the {n}th mile marker.",
    "Swell is down to {k} dm.", "Coffee is out again.", "Two terns on the rail since dawn.",
    "Fog bank ahead, slowing to {k} knots.", "Battery bank at {p} percent.", "Relay {n} answered on the second try.",
    "Nothing on the radar.", "Clear sky, you can see the whole coast.", "Rain for the next hour or so.",
    "Checked the lines, all good.", "Engine {k} is running a little warm.", "Who left the hatch open?",
    "Swapped the lamp on mast {k}."
];
const SEQUELS = [
    "I will look at it after the watch.", "Logged.", "Same reading as yesterday, give or take.",
    "We should be there before dark if this holds.",
    "The forecast says otherwise, but the forecast has been wrong all week.", "Can somebody confirm?",
    "Taking a picture for the board.",
    "It took a while, the cable had salt in every connector and the spare was in the wrong crate.", "Easy night."
];
const SHORT = [
    "Copy.", "On it.", "Ha!", "Seen it too.", "👍", "Thanks 🙏", "Good watch, everyone.", "🌊🌊", "Noted.", "Same here.",
    "Beautiful out there."
];
/* Seven minutes between two of them */
const PACE = 420000;

/* 32 bits of noise from two numbers */
function mix(a: number, b: number): number {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
    return h >>> 0;
}

function fill(template: string, noise: number, seq: number): string {
    return template
        .replace("{n}", String(seq % 977 + 1))
        .replace("{k}", String(4 + (noise >>> 8) % 29))
        .replace("{p}", String(11 + (noise >>> 6) % 88));
}

/* Entry |seq| (from 1) of |count|, the last one at |end| (ms); |crew| is the ids of who writes */
export function generated(seq: number, count: number, end: number, crew: string[]): Message {
    const h = mix(seq, 1), g = mix(seq, 2);
    /* The same person writes a few entries in a row now and then */
    const who = mix(h % 3 == 0 ? seq : seq - seq % 3, 3) % crew.length;
    let text = SHORT[g % SHORT.length];

    if (h % 5) {
        text = fill(OPENINGS[g % OPENINGS.length], h, seq);
        if (h % 3 == 0) {
            text += " " + SEQUELS[(g >>> 8) % SEQUELS.length];
        }
    }
    return { seq, from: crew[who], at: end - (count - seq) * PACE - h % 300000, kind: "text", text, rev: 0 };
}
