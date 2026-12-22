/*
 * The story: which mission is next, where it starts, and the one that runs.
 */
import { Outcome } from "../missions.ts";
import type { JobStatus } from "../missions.ts";
import type { Game } from "../game.ts";
import type { Task } from "../listener.ts";
import type { Place } from "../jobs.ts";
import { PEOPLE } from "./cast.ts";
import type { Mission } from "./mission.ts";
import { HARBOUR } from "./missions/harbour.ts";
import { HOME } from "./missions/home.ts";
import { STORM } from "./missions/storm.ts";
import { Lost, Stage } from "./stage.ts";
import type { Beat, Script } from "./stage.ts";

export const MISSIONS: readonly Mission[] = [...HOME, ...HARBOUR, ...STORM];

/* Meters around its marker, on foot */
const REACH = 2.2;

export class Story {
    readonly done = new Set<string>();
    mission: Mission | null = null;
    /* The one that ended last, and why it was lost */
    last: Mission | null = null;
    reason = "";
    /* Its marker starts it; a test leaves it alone */
    open = true;
    readonly stage: Stage;
    private script: Script | null = null;
    private beat: Beat | null = null;
    /* One walks out of the marker before it starts again */
    private inside = true;

    constructor(private readonly game: Game) {
        this.stage = new Stage(game);
    }

    /* The next one; null once it's all told */
    get next(): Mission | null { return MISSIONS.find((mission) => !this.done.has(mission.id)) ?? null; }
    get runs(): boolean { return this.mission != null; }
    get inScene(): boolean { return this.stage.inScene; }
    get goal(): Place | null { return this.stage.goal; }
    get marker(): Place | null { return this.mission ? null : this.next?.start ?? null; }

    /* As the interface shows it, like a job */
    get task(): Task | null {
        const { last } = this;
        return last && { id: last.id, title: last.title, from: PEOPLE[last.from].name, brief: last.brief, done: last.gift ? `${last.title}, done. ${last.gift}.` : `${last.title}, done.`, story: true };
    }

    begin(mission: Mission): void {
        const { stage } = this;
        this.stop();
        this.mission = this.last = mission;
        this.reason = "";
        this.script = mission.play(stage);
    }

    skip(): void { this.stage.skips = true; }

    /* The player was caught, or gave up */
    lose(reason: string): Outcome {
        if (!this.mission) return Outcome.None;
        this.reason = reason;
        this.stop();
        this.inside = true;
        return Outcome.Lost;
    }

    step(dt: number): Outcome {
        const { script, stage } = this;
        if (!script) return this.waits();
        try {
            stage.step(dt);
            /* Several beats can end at the same step */
            for (let k = 0; k < 20; k++) {
                if (this.beat && !this.beat(k == 0 ? dt : 0)) return Outcome.None;
                const next = script.next();
                if (next.done) return this.win();
                this.beat = next.value;
            }
        } catch (error) {
            if (error instanceof Lost) return this.lose(error.message);
            throw error;
        }
        return Outcome.None;
    }

    describe(status: JobStatus): void {
        const { mission, stage } = this;
        if (!mission) return;
        status.title = mission.title;
        status.objective = stage.objective;
        status.seconds = Math.ceil(stage.seconds);
        status.progress = stage.progress;
        status.place = 0;
    }

    private waits(): Outcome {
        const { next, game } = this, { player } = game;
        if (!next || !this.open || game.missions.job || game.cab.runs || game.leaving || game.heat.level > 0 || player.car || player.isDown) return Outcome.None;
        const near = Math.hypot(player.x - next.start.x, player.z - next.start.z) < REACH;
        if (!near) this.inside = false;
        if (!near || this.inside) return Outcome.None;
        this.begin(next);
        return Outcome.Started;
    }

    private win(): Outcome {
        if (this.mission) this.done.add(this.mission.id);
        this.stop();
        return Outcome.Won;
    }

    private stop(): void {
        this.script = this.beat = null;
        this.mission = null;
        this.stage.clear();
    }
}
