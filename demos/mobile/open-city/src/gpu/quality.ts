/*
 * How many pixels the scene is drawn in, and how much the shaders look at. The picture that is shown has twice as many
 * each way: the reconstruction makes it from several frames. "Auto" gives and takes some, to keep the frame rate.
 */
import { hasWeights } from "./neural/weights.ts";
import type { Size } from "./neural/layers.ts";
import { FASTEST, Pace, SIXTY } from "./pace.ts";

export enum Quality { Auto, Phone, High, Cinema }

/* How the picture is made of what is drawn: stretched, from the frames before, or by a network that learned it */
export enum Reconstruction { Off, Temporal, Neural }
export const DEFAULT_RECONSTRUCTION = Reconstruction.Temporal;

/* The bigger network where there is time for it: auto never draws as much as Cinema */
export function networkOf(quality: Quality): Size { return quality == Quality.Cinema ? "large" : "small"; }

/* What the settings offer at a quality: the last one only when the game has the network it uses */
export function reconstructionsOf(quality: Quality): string { return hasWeights(networkOf(quality)) ? "Off|Temporal|Neural" : "Off|Temporal"; }

/* How many samples the shaders take, and how far the details are drawn */
export type Detail = 0 | 1 | 2;

/* Millions of pixels drawn: four times as many are shown */
const LEVELS: Record<Exclude<Quality, Quality.Auto>, { drawn: number; detail: Detail }> = {
    [Quality.Phone]: { drawn: 0.375, detail: 0 },
    [Quality.High]: { drawn: 0.75, detail: 1 },
    [Quality.Cinema]: { drawn: 1.3, detail: 2 }
};
/* What auto goes between and starts from; what a machine that isn't a phone has to draw to look at more */
const LEAST = 0.22, START = 0.6, DETAILED = 0.5, PHONE = LEVELS[Quality.Phone].drawn, MOST = 1.0, MOST_PHONE = LEVELS[Quality.High].drawn;
/* A phone would rather have 120 pictures a second than sharper ones: between these sizes, else 60 with what they leave */
const LEAST_FAST = 0.3, MOST_FAST = 0.5;
/* Milliseconds that are judged as a whole, and that are left out before: a change of size, of settings or of place makes a few
 * long frames that say nothing of the ones after */
const STRETCH = 1500, SETTLE = 600, START_UP = 3000;
/* The share of late pictures over which the picture has to be smaller, and under which there is room for more */
const SLOW = 0.08, FAST = 0.04;
/* A smaller picture is only worth its loss when the time falls with it: what is left of the time at most, and under the size of Phone */
const USEFUL = 0.97, WORTH = 0.92;
/* How late a picture is late, in ms: half a refresh of the fastest display */
const LATE = FASTEST / 2;
/* A step down; a step up, and once one was too much */
const DOWN = 0.82, UP = 1.25, CAREFUL = 1.12;
/* Milliseconds before a bigger picture is tried once one was too slow: twice as long each time a try fails, since the
 * reconstruction starts again with each size, which shows */
const REMEMBERED = 20000, LONGEST = 160000;

export interface Resolution { width: number; height: number }

export class QualityControl {
    /* The refreshes that are drawn */
    readonly pace: Pace;
    private chosen = Quality.Auto;
    private readonly phone: boolean;
    private drawn: number;
    private clock = 0;
    /* The stretch that is counted: when it starts, its pictures, their time, how many missed 60 a second and the pace */
    private start = START_UP;
    private count = 0;
    private time = 0;
    private slow = 0;
    private late = 0;
    /* The size before the last step down, while what the step gained isn't known yet, and the time a frame took then */
    private from = 0;
    private before = 0;
    /* The size before the last step up, to go back to; until when none is tried; the size under which nothing is gained */
    private held = 0;
    private nextTry = 0;
    private remembered = REMEMBERED;
    private up = UP;
    private floor = 0;
    private floorUntil = 0;
    /* The size that held on a phone at 60 pictures a second, while there are 120, and the other way */
    private other = PHONE;

    constructor() {
        const { platform } = require("OS");
        this.phone = platform == "ios";
        this.drawn = this.phone ? PHONE : START;
        this.pace = new Pace();
    }

    get level(): Quality { return this.chosen; }
    set level(level: Quality) {
        this.chosen = level;
        this.from = 0;
        this.settle();
    }

    /* What comes next isn't like what came before: it isn't judged with it */
    settle(): void {
        this.start = Math.max(this.start, this.clock + SETTLE);
        this.count = this.time = this.slow = this.late = 0;
    }

    /* Whether the refresh at this time (of requestAnimationFrame) is to be drawn */
    due(now: number): boolean { return this.pace.due(now); }

    get detail(): Detail {
        return this.level == Quality.Auto ? (!this.phone && this.drawn > DETAILED ? 1 : 0) : LEVELS[this.level].detail;
    }

    get reflections(): boolean {
        return this.level != Quality.Auto || this.drawn > 0.3;
    }

    /* milliseconds: since the last picture. True when the size to draw in changed */
    measure(milliseconds: number): boolean {
        if (milliseconds > 120) return false;
        const { pace } = this;
        this.clock += milliseconds;
        if (this.clock < this.start) return false;
        this.count++;
        /* One long frame isn't many slow ones */
        this.time += Math.min(milliseconds, this.goal * 2);
        if (milliseconds > this.goal + LATE) this.slow++;
        if (milliseconds > pace.period + LATE) this.late++;
        if (this.clock < this.start + STRETCH) return false;
        const { drawn, count } = this, { period } = pace;
        this.start = this.clock;
        if (this.level == Quality.Auto) this.fit(this.slow / count, this.time / count);
        /* Judged when the size can't help anymore */
        if (this.drawn != drawn) this.settle();
        else if (pace.judge(this.late / count, this.clock)) {
            if (this.phone && this.level == Quality.Auto && (period == FASTEST || pace.period == FASTEST)) this.trade();
            this.settle();
        }
        this.count = this.time = this.slow = this.late = 0;
        return this.drawn != drawn;
    }

    /* Between 120 pictures a second and 60, each has its size */
    private trade(): void {
        const { drawn } = this;
        this.drawn = this.other;
        this.other = drawn;
        this.from = this.held = this.floor = this.nextTry = 0;
    }

    /* The time a picture has: a machine that isn't a phone would rather have sharper ones than more than 60 a second */
    private get goal(): number { return this.phone ? this.pace.period : Math.max(SIXTY, this.pace.period); }

    /* slow: the share of the pictures that missed the goal; average: their time */
    private fit(slow: number, average: number): void {
        const { drawn, clock, from, held, goal } = this, fast = goal < SIXTY, least = fast ? LEAST_FAST : LEAST;
        this.from = 0;
        /* What doesn't hold 120 in the smallest size goes to 60, at another size: nothing to compare */
        if (!fast && from && slow > SLOW && average > this.before * (drawn < PHONE - 0.001 ? WORTH : USEFUL)) {
            this.floor = from; this.floorUntil = clock + LONGEST;
            this.drawn = from;
        } else if (slow > SLOW) {
            const step = held || Math.max(drawn * DOWN, drawn > PHONE + 0.001 ? PHONE : least);
            const next = clock < this.floorUntil ? Math.max(step, this.floor) : step;
            if (next > drawn - 0.01) return;
            this.remembered = held ? Math.min(LONGEST, this.remembered * 2) : REMEMBERED;
            this.nextTry = clock + this.remembered;
            this.up = CAREFUL;
            /* Back from a try, there is nothing to learn: the size before was good */
            if (!held) { this.from = drawn; this.before = average; }
            this.held = 0;
            this.drawn = next;
        } else if (slow < FAST && goal <= SIXTY && clock > this.nextTry) {
            const next = Math.min(fast ? MOST_FAST : this.phone ? MOST_PHONE : MOST, drawn * this.up);
            if (next < drawn + 0.01) return;
            this.held = drawn;
            this.drawn = next;
        }
    }

    /* The size to draw in for a picture of this size, half the one that is made of it */
    sceneSize(width: number, height: number): Resolution {
        const millions = this.level == Quality.Auto ? this.drawn : LEVELS[this.level].drawn, scale = Math.min(1, Math.sqrt(millions * 1e6 / (width * height)));
        /* By steps of 8, for a size that hardly changes to be the same */
        return { width: Math.max(64, Math.round(width * scale / 8) * 8), height: Math.max(64, Math.round(height * scale / 8) * 8) };
    }
}
