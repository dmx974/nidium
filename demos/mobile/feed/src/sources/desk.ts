/*
    Who asks the sources: each when its time has come, with what it said last ("nothing new" costs a few
    bytes), later and later when it fails, and never before the server allows it. Everything it gets is
    given to |onItems|, everything that can be shown of a source to |onState|.
*/

import type { FeedItem, Source } from "./types.ts";
import type { Library, SourceCache } from "../feed/library.ts";
import { DEFAULT_SOURCES, PROVIDERS } from "./catalog.ts";
import { NeedsToken } from "./x.ts";
import { fetchInTurn, isOffline } from "../net/http.ts";
import type { Answer } from "../net/http.ts";
import { inSlices } from "../util/idle.ts";
import { clamp } from "../util/numbers.ts";

export type SourceStatus = "off" | "waiting" | "asking" | "ok" | "token" | "error";

export interface SourceState {
    status: SourceStatus;
    /* Items that are kept */
    count: number;
    /* When it answered last, 0 before */
    at: number;
    error: string;
    /* When its server couldn't be reached at all, 0 when it answered, even to refuse */
    lostAt: number;
}

const KEPT = 25, MINUTE = 60000, LOOK_EVERY = 30000;
/* Pulled by hand, a source that just answered isn't asked again */
const MANUAL = 2 * MINUTE, LONGEST_WAIT = 6 * 60 * MINUTE;

const REASONS: Readonly<Record<number, string>> = {
    400: "refused the question", 401: "token refused", 403: "access refused", 404: "not found", 429: "asked too often"
};

/* A server that answered, and not what was asked */
class Refused extends Error {}

export class SourceDesk {
    readonly sources: Source[];
    onItems: (source: Source, items: FeedItem[]) => void = () => {};
    onState: (source: Source, state: SourceState) => void = () => {};

    private readonly states = new Map<string, SourceState>();
    private readonly failures = new Map<string, number>();
    /* Not before: what a server or its errors asked for */
    private readonly notBefore = new Map<string, number>();

    constructor(private readonly library: Library, sources: readonly Source[] = DEFAULT_SOURCES) {
        const { custom, targets } = library.preferences;
        this.sources = [...sources, ...custom].map((s) => ({ ...s, target: targets[s.id] || s.target }));
    }

    /* Gives what was kept, then asks what is due, from now on */
    start(): void {
        for (const source of this.sources) this.open(source);
        this.refresh();
        setInterval(() => this.refresh(), LOOK_EVERY);
    }

    isOn(source: Source): boolean {
        return this.library.preferences.enabled[source.id] ?? !source.optional;
    }

    stateOf(source: Source): SourceState {
        return this.states.get(source.id) || { status: "off", count: 0, at: 0, error: "", lostAt: 0 };
    }

    /* The latest answer of all */
    get lastAnswer(): number {
        return Math.max(0, ...[...this.states.values()].map((s) => s.at));
    }

    /* Several servers can't be reached, and none answered since: it's the network, not them */
    get offline(): boolean {
        const { lastAnswer } = this;
        return isOffline() || this.sources.filter((s) => this.isOn(s) && this.stateOf(s).lostAt > lastAnswer).length > 1;
    }

    turn(source: Source, on: boolean): void {
        this.library.preferences.enabled[source.id] = on;
        this.library.keep();
        this.open(source);
        if (on) void this.ask(source);
    }

    add(source: Source): boolean {
        if (this.sources.some((s) => s.id == source.id)) return false;
        this.sources.push(source);
        this.library.preferences.custom.push(source);
        this.turn(source, true);
        return true;
    }

    remove(source: Source): void {
        const { preferences } = this.library;
        this.sources.splice(this.sources.indexOf(source), 1);
        preferences.custom = preferences.custom.filter((s) => s.id != source.id);
        this.library.dropCache(source.id);
        this.library.keep();
        this.states.delete(source.id);
        this.onItems(source, []);
    }

    /* Asks something else to a source */
    retarget(source: Source, target: string): void {
        source.target = this.library.preferences.targets[source.id] = target;
        this.library.keep();
        this.askAgain(source);
    }

    /* At once, whatever it answered before: its token or its question changed */
    askAgain(source: Source): void {
        this.failures.delete(source.id);
        this.notBefore.delete(source.id);
        this.library.dropCache(source.id);
        if (this.isOn(source)) void this.ask(source);
    }

    /* Asks the sources that are due. |manual|: someone pulled the feed. Ends when they all answered */
    async refresh(manual: boolean = false): Promise<void> {
        await Promise.all(this.sources.filter((s) => this.isDue(s, manual)).map((s) => this.ask(s)));
    }

    private isDue(source: Source, manual: boolean): boolean {
        const { status, at } = this.stateOf(source), now = Date.now();
        const interval = manual ? MANUAL : PROVIDERS[source.kind].minutes * MINUTE;
        const free = (this.notBefore.get(source.id) || 0) <= now;
        return this.isOn(source) && status != "asking" && (status != "token" || manual) && free && now - at >= interval;
    }

    private set(source: Source, change: Partial<SourceState>): void {
        const state = { ...this.stateOf(source), ...change };
        this.states.set(source.id, state);
        this.onState(source, state);
    }

    /* What was kept of a source, or nothing once it's off */
    private open(source: Source): void {
        const on = this.isOn(source), cache = on ? this.library.cacheOf(source.id) : undefined;
        this.set(source, { status: on ? "waiting" : "off", count: cache?.items.length || 0, at: cache?.at || 0, error: "" });
        this.onItems(source, cache?.items || []);
    }

    private async ask(source: Source): Promise<void> {
        const provider = PROVIDERS[source.kind], cache = this.library.cacheOf(source.id);

        this.set(source, { status: "asking", error: "" });
        try {
            const { url, headers = {}, redirects } = provider.request(source);
            const known: Record<string, string> = {};
            if (cache?.etag) known["If-None-Match"] = cache.etag;
            if (cache?.modified) known["If-Modified-Since"] = cache.modified;

            const answer = await fetchInTurn(url, { headers: { ...headers, ...known }, redirects });
            const items = answer.status == 304 && cache ? cache.items : await this.read(source, answer);
            this.accept(source, answer, items);
        } catch (error) {
            this.refuse(source, error);
        }
    }

    private read(source: Source, answer: Answer<string>): Promise<FeedItem[]> {
        if (answer.status != 200) {
            const wait = Number(answer.headers["retry-after"]);
            if (wait > 0) this.notBefore.set(source.id, Date.now() + wait * 1000);
            throw new Refused(REASONS[answer.status] || (answer.status >= 500 ? "the server has a problem" : "answered " + answer.status));
        }
        return inSlices(PROVIDERS[source.kind].read(answer.body, { source, now: Date.now(), max: KEPT }))
            .catch(() => { throw new Refused("an answer that can't be read"); });
    }

    private accept(source: Source, answer: Answer<string>, items: FeedItem[]): void {
        /* Turned off, or removed, meanwhile */
        if (!this.sources.includes(source) || !this.isOn(source)) return;

        const { etag, "last-modified": modified } = answer.headers;
        const cache: SourceCache = { items, at: Date.now(), etag, modified };
        this.failures.delete(source.id);
        this.library.keepCache(source.id, cache);
        this.set(source, { status: "ok", count: items.length, at: cache.at, lostAt: 0 });
        if (answer.status != 304) this.onItems(source, items);
    }

    private refuse(source: Source, error: unknown): void {
        if (error instanceof NeedsToken) {
            return this.set(source, { status: "token", error: error.message });
        }
        /* One minute, then two, four... and more when the server said so */
        const failures = (this.failures.get(source.id) || 0) + 1;
        const wait = clamp(MINUTE * Math.pow(2, failures - 1), MINUTE, LONGEST_WAIT);
        this.failures.set(source.id, failures);
        this.notBefore.set(source.id, Math.max(this.notBefore.get(source.id) || 0, Date.now() + wait));
        this.set(source, {
            status: "error", error: error instanceof Error ? error.message : "failed",
            lostAt: error instanceof Refused ? 0 : Date.now()
        });
    }
}
