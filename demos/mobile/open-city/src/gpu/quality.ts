/*
 * How many pixels the scene is drawn in, and how much the shaders look at. The picture that is shown has twice as many
 * each way: the reconstruction makes it from several frames. "Auto" gives and takes some, to keep the frame rate.
 */
import { hasWeights } from "./neural/weights.ts";
import type { Size } from "./neural/layers.ts";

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
/* What auto goes between, starts from, and what it has to draw to look at more */
const LEAST = 0.22, MOST = 1.0, START = 0.6, DETAILED = 0.5;
/* Milliseconds a frame should last at most, and under which there is room for more */
const SLOW = 20.5, FAST = 17.4;

export interface Resolution { width: number; height: number }

export class QualityControl {
    level = Quality.Auto;
    private drawn = START;
    private average = 16.7;
    private wait = 90;

    get detail(): Detail {
        return this.level == Quality.Auto ? (this.drawn > DETAILED ? 1 : 0) : LEVELS[this.level].detail;
    }

    get reflections(): boolean {
        return this.level != Quality.Auto || this.drawn > 0.3;
    }

    /* True when the size to draw in changed */
    measure(milliseconds: number): boolean {
        if (this.level != Quality.Auto || milliseconds > 120) return false;
        this.average += (milliseconds - this.average) * 0.06;
        if (--this.wait > 0) return false;
        const before = this.drawn;
        if (this.average > SLOW) this.drawn = Math.max(LEAST, this.drawn * 0.82);
        else if (this.average < FAST) this.drawn = Math.min(MOST, this.drawn * 1.12);
        this.wait = this.drawn < before ? 45 : 150;
        return Math.abs(this.drawn - before) > 0.01;
    }

    /* The size to draw in for a picture of this size, half the one that is made of it */
    sceneSize(width: number, height: number): Resolution {
        const millions = this.level == Quality.Auto ? this.drawn : LEVELS[this.level].drawn, scale = Math.min(1, Math.sqrt(millions * 1e6 / (width * height)));
        /* By steps of 8, for a size that hardly changes to be the same */
        return { width: Math.max(64, Math.round(width * scale / 8) * 8), height: Math.max(64, Math.round(height * scale / 8) * 8) };
    }
}
