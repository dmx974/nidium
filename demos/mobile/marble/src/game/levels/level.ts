import type { Builder } from "../builder.ts";

export interface Level {
    name: string;
    hint: string;
    /* The time of the third star, in seconds */
    par: number;
    build(b: Builder): void;
}
