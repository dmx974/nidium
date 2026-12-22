/*
    What is kept, all of it on this device, in the private directory of the application: the last items
    of each source with what its server needs to answer "nothing new", what was liked, saved and seen,
    the choice of the sources, and the token of X under a key of its own.
*/

import type { FeedItem, Source, Topic } from "../sources/types.ts";
import { clamp } from "../util/numbers.ts";
import { later } from "../util/idle.ts";
import { flag } from "../util/options.ts";

const DB = require("DB");

/* What this file asks of a database */
interface KeyValue {
    get(key: string): unknown;
    set(key: string, value: unknown): void;
    delete(key: string): void;
    drop(): void;
    close(): void;
}

/* Another window of the application has the database: this one keeps what it learns until it closes */
class Memory implements KeyValue {
    private readonly values = new Map<string, unknown>();
    get(key: string): unknown { return this.values.get(key); }
    set(key: string, value: unknown): void { this.values.set(key, value); }
    delete(key: string): void { this.values.delete(key); }
    drop(): void { this.values.clear(); }
    close(): void { this.values.clear(); }
}

/* In the private directory of the application, in the cache of who uses it: never next to its files */
function openDatabase(name: string): KeyValue {
    try {
        return new DB("private://" + name) as KeyValue;
    } catch (_error) {
        console.warn("[meridian] another window has the database: nothing is kept by this one");
        return new Memory();
    }
}

export interface SourceCache {
    items: FeedItem[];
    /* When it answered last */
    at: number;
    etag?: string;
    modified?: string;
}

export interface Preferences {
    likes: Record<string, number>;
    saved: FeedItem[];
    seen: Record<string, number>;
    /* "Less like this" */
    hidden: Record<string, number>;
    /* What likes, saves and "less like this" add up to */
    sourceWeights: Record<string, number>;
    topicWeights: Partial<Record<Topic, number>>;
    /* The sources that were turned on or off by hand */
    enabled: Record<string, boolean>;
    custom: Source[];
    /* What is asked to a source instead of what it came with (the words that are searched on X) */
    targets: Record<string, string>;
}

const MAX_SEEN = 1500, MAX_SAVED = 200, HEAVIEST = 3;

function empty(): Preferences {
    return { likes: {}, saved: [], seen: {}, hidden: {}, sourceWeights: {}, topicWeights: {}, enabled: {}, custom: [], targets: {} };
}

export class Library {
    readonly preferences: Preferences;
    private readonly db: KeyValue;

    constructor(name: string, fresh: boolean = false) {
        if (fresh) openDatabase(name).drop();
        this.db = openDatabase(name);
        this.preferences = { ...empty(), ...this.read<Preferences>("preferences") };
    }

    private read<T>(key: string): T | undefined {
        try {
            return this.db.get(key) as T | undefined;
        } catch (_error) {
            /* Written by another version, or cut: as if it weren't there */
            return undefined;
        }
    }

    cacheOf(source: string): SourceCache | undefined {
        return this.read<SourceCache>("source:" + source);
    }

    keepCache(source: string, cache: SourceCache): void {
        later(() => this.db.set("source:" + source, cache), "source:" + source);
    }

    dropCache(source: string): void {
        this.db.delete("source:" + source);
    }

    /* Never in the preferences, never in an item, never shown again once it's typed */
    get token(): string {
        return this.read<string>("x.token") || "";
    }

    set token(value: string) {
        if (value) this.db.set("x.token", value);
        else this.db.delete("x.token");
    }

    /* Soon, and not while something moves */
    keep(): void {
        later(() => this.keepNow(), "preferences");
    }

    keepNow(): void {
        const { seen, saved } = this.preferences;
        const ids = Object.keys(seen);
        if (ids.length > MAX_SEEN) {
            ids.sort((a, b) => seen[a] - seen[b]);
            for (const id of ids.slice(0, ids.length - MAX_SEEN * 0.8)) delete seen[id];
        }
        if (saved.length > MAX_SAVED) saved.length = MAX_SAVED;
        this.db.set("preferences", this.preferences);
    }

    /* {{{ What someone does with an item, and what it teaches */
    private learn(item: FeedItem, amount: number): void {
        const { sourceWeights, topicWeights } = this.preferences;
        sourceWeights[item.source] = clamp((sourceWeights[item.source] || 0) + amount, -HEAVIEST, HEAVIEST);
        for (const topic of item.topics) {
            topicWeights[topic] = clamp((topicWeights[topic] || 0) + amount * 0.6, -HEAVIEST, HEAVIEST);
        }
        this.keep();
    }

    like(item: FeedItem, on: boolean): void {
        const { likes } = this.preferences;
        if (on == item.id in likes) return;
        if (on) likes[item.id] = Date.now();
        else delete likes[item.id];
        this.learn(item, on ? 0.5 : -0.5);
    }

    save(item: FeedItem, on: boolean): void {
        const { preferences } = this;
        if (on == preferences.saved.some((s) => s.id == item.id)) return;
        preferences.saved = on ? [item, ...preferences.saved] : preferences.saved.filter((s) => s.id != item.id);
        this.learn(item, on ? 0.35 : -0.35);
    }

    less(item: FeedItem): void {
        this.preferences.hidden[item.id] = Date.now();
        this.learn(item, -0.8);
    }

    see(item: FeedItem): void {
        this.preferences.seen[item.id] = Date.now();
        this.keep();
    }

    forgetTaste(): void {
        Object.assign(this.preferences, { sourceWeights: {}, topicWeights: {}, seen: {}, hidden: {} });
        this.keep();
    }
    /* }}} */

    close(): void {
        this.keepNow();
        this.db.close();
    }
}

let library: Library | undefined;

/* The one of the application. The self test has its own: it changes nothing of who uses the app */
export function useLibrary(): Library {
    library ||= flag("selftest") ? new Library("meridian_selftest", true) : new Library("meridian", flag("reset"));
    return library;
}
