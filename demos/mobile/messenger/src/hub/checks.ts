/* What a client says is checked with these: nothing it sends is trusted */

import { LIMITS } from "../protocol/wire.ts";

/* A request as it comes: any field can be anything */
export type Fields = Record<string, unknown>;

const NICK = /^[\p{L}\p{N}](?:[\p{L}\p{N} _.-]*[\p{L}\p{N}])?$/u;
/* Control characters, and the ones that turn a text around */
const HIDDEN = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;
const HIDDEN_BUT_LINES = /[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

export const isInt = (v: unknown, min: number, max: number): v is number =>
    typeof v == "number" && Number.isInteger(v) && v >= min && v <= max;

export const isId = (v: unknown): v is string =>
    typeof v == "string" && v.length > 0 && v.length <= LIMITS.cid && /^[\w-]+$/.test(v);

export const isRecord = (v: unknown): v is Fields => typeof v == "object" && v !== null && !Array.isArray(v);

/* A text without control characters, cut to |max|; "" for anything else */
export function clean(v: unknown, max: number, lines = false): string {
    if (typeof v != "string") {
        return "";
    }
    const text = v.slice(0, max * 4).replace(lines ? HIDDEN_BUT_LINES : HIDDEN, " ").trim().slice(0, max);
    /* Not half of a character at the end */
    const last = text.charCodeAt(text.length - 1);
    return last >= 0xd800 && last < 0xdc00 ? text.slice(0, -1) : text;
}

/* A nickname as it's kept, "" when it isn't one */
export function cleanNick(v: unknown): string {
    const nick = clean(v, LIMITS.nick).normalize("NFC");
    return nick.length >= 2 && NICK.test(nick) ? nick : "";
}

/* What the server doesn't do: the client is told why, with a code its program can read */
export class Refused extends Error {
    readonly code: string;
    /* How many ms to wait before it's asked again */
    readonly wait: number;

    constructor(code: string, text = code, wait = 0) {
        super(text);
        this.code = code;
        this.wait = wait;
    }
}

export function refuse(code: string, text?: string): never {
    throw new Refused(code, text);
}

/* So many per second, with some in advance */
export class Bucket {
    private left: number;
    private at = 0;

    constructor(private readonly rate: number, private readonly burst: number) {
        this.left = burst;
    }

    /* 0, or how many ms to wait */
    take(now: number, n = 1): number {
        this.left = Math.min(this.burst, this.left + (now - this.at) / 1000 * this.rate);
        this.at = now;
        if (this.left < n) {
            return Math.ceil((n - this.left) / this.rate * 1000);
        }
        this.left -= n;
        return 0;
    }
}
