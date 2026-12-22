import type { Cast } from "./cast.ts";
import type { Script, Stage } from "./stage.ts";
import type { Place } from "../jobs.ts";

/* A part of the story */
export interface Mission {
    readonly id: string;
    readonly title: string;
    /* Who asks, and what for: the page of the phone */
    readonly from: Cast;
    readonly brief: string;
    readonly start: Place;
    readonly pay: number;
    /* What it gives besides money, as it's said */
    readonly gift?: string;
    play(stage: Stage): Script;
}
