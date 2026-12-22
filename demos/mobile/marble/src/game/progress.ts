/* What is kept between runs, in the private folder of the demo : stars, times, ghosts, settings */

export type Quality = "auto" | "high" | "low";

export interface LevelRecord {
    done: boolean;
    /* One bit a star : finished, all the crystals, under the par */
    stars: number;
    time: number;
}

export interface Settings {
    /* How far the world leans for the same drag */
    sensitivity: number;
    volume: number;
    muted: boolean;
    quality: Quality;
}

export interface Save {
    levels: Array<LevelRecord | null>;
    endless: number;
    settings: Settings;
}

export interface Result {
    time: number;
    bits: number;
    best: number;
    record: boolean;
}

export function emptySave(): Save {
    return { levels: [], endless: 0, settings: { sensitivity: 1, volume: 0.7, muted: false, quality: "auto" } };
}

interface Database {
    get(key: string): string | null | undefined;
    set(key: string, value: string): unknown;
}

export class Progress {
    private db: Database | null = null;
    readonly save: Save = emptySave();

    constructor(name: string) {
        try {
            const DB = require("DB");
            this.db = new DB(name) as unknown as Database;
        } catch (e) {
            console.log("[marble] nothing will be saved: " + (e as Error).message);
        }
        const kept = this.stored();
        if (kept) {
            this.save.levels = kept.levels ?? [];
            this.save.endless = kept.endless ?? 0;
            Object.assign(this.save.settings, kept.settings);
        }
    }

    /* What was written, as the next start will read it */
    stored(): Partial<Save> | null {
        return this.read<Partial<Save>>("save");
    }

    write(): void {
        this.db?.set("save", JSON.stringify(this.save));
    }

    /* The positions of the best run of a level, 20 a second */
    ghost(level: number): number[] | null {
        return this.read<number[]>("ghost" + level);
    }

    finish(level: number, time: number, bits: number, ghost: number[]): Result {
        const kept = this.save.levels[level] ?? { done: true, stars: 0, time: 0 };
        const record = !kept.time || time < kept.time;
        kept.done = true;
        kept.stars |= bits;
        if (record) {
            kept.time = Math.round(time * 100) / 100;
            this.db?.set("ghost" + level, JSON.stringify(ghost));
        }
        this.save.levels[level] = kept;
        this.write();
        return { time, bits, best: kept.time, record };
    }

    private read<T>(key: string): T | null {
        try {
            const text = this.db?.get(key);
            return text ? JSON.parse(text) as T : null;
        } catch {
            return null;
        }
    }
}

export function starCount(bits: number): number {
    return (bits & 1) + (bits >> 1 & 1) + (bits >> 2 & 1);
}
