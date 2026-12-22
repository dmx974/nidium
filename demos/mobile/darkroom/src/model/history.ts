/*
    Undo: a list of snapshots and where we are in it. A snapshot is taken once a gesture ends, never while a
    finger moves. `id` names the thumbnail of a step.
*/
import type { Settings } from "./settings.ts";

export interface Step {
    readonly id: number;
    readonly label: string;
    readonly state: string;
}

export class History {
    private steps: Step[];
    private at = 0;
    private serial = 0;

    constructor(settings: Settings, private readonly limit = 40) {
        this.steps = [{ id: 0, label: "Opened", state: JSON.stringify(settings) }];
    }

    get entries(): readonly Step[] { return this.steps; }
    get index(): number { return this.at; }
    get current(): Step { return this.steps[this.at]; }

    /* Returns the step added, null if nothing changed */
    push(settings: Settings, label: string): Step | null {
        const state = JSON.stringify(settings);
        if (state == this.current.state) return null;
        const step = { id: ++this.serial, label, state };
        this.steps = [...this.steps.slice(0, this.at + 1), step].slice(-this.limit);
        this.at = this.steps.length - 1;
        return step;
    }

    go(index: number): Settings | null {
        if (index < 0 || index >= this.steps.length) return null;
        this.at = index;
        return JSON.parse(this.current.state) as Settings;
    }
}
