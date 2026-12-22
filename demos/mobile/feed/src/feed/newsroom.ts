/*
    Between the sources and the interface: what the desk gets goes in the feed, and what can be shown of
    it in the store. The components call it for what changes the sources.
*/

import { DEFAULT_SOURCES, sourceFrom } from "../sources/catalog.ts";
import { SourceDesk } from "../sources/desk.ts";
import type { Source } from "../sources/types.ts";
import { setTokenReader } from "../sources/x.ts";
import { useFeedStore } from "../store.ts";
import { later } from "../util/idle.ts";
import { Feed } from "./feed.ts";
import { useLibrary } from "./library.ts";

const HEADLINES = 12;
/* The first list waits this long for the quickest sources; what comes during the first round isn't "new" */
const GATHER = 700, FIRST_ROUND = 15000;

export class Newsroom {
    readonly library = useLibrary();
    readonly feed = new Feed(this.library.preferences);
    /* The lists changed */
    onChange: () => void = () => {};
    private desk = new SourceDesk(this.library, []);
    private readonly store = useFeedStore();
    private state: "empty" | "gathering" | "open" = "empty";
    private opened = 0;

    start(sources: readonly Source[] = DEFAULT_SOURCES): void {
        setTokenReader(() => this.library.token);
        this.store.hasToken = !!this.library.token;
        this.desk = new SourceDesk(this.library, sources);
        this.desk.onItems = (source, items) => {
            this.feed.set(source.id, items);
            if (this.state == "open") return later(() => this.arrange(), "arrange");
            if (this.state == "empty" && items.length) {
                this.state = "gathering";
                setTimeout(() => this.open(), GATHER);
            }
        };
        this.desk.onState = () => later(() => this.showSources(), "sources");
        this.desk.start();
    }

    /* The lists from the top again, with all that came */
    fromTop(): void {
        this.feed.arrange(true);
        this.show();
    }

    private open(): void {
        this.state = "open";
        this.opened = Date.now();
        this.fromTop();
    }

    async refresh(): Promise<void> {
        this.store.refreshing = true;
        await this.desk.refresh(true);
        this.store.refreshing = false;
        this.fromTop();
    }

    private arrange(): void {
        this.feed.arrange();
        if (Date.now() - this.opened < FIRST_ROUND) this.feed.acknowledge();
        this.show();
    }

    private show(): void {
        const { feed, store } = this;
        store.$patch({
            fresh: feed.news,
            headlines: feed.headlines(HEADLINES),
            loading: store.loading && !feed.lists.you.items.length
        });
        this.onChange();
    }

    private showSources(): void {
        const { desk, store } = this;
        const sources = desk.sources.map((source) => ({ ...source, ...desk.stateOf(source), on: desk.isOn(source) }));
        const asked = sources.filter((s) => s.on && s.status != "token" && s.status != "waiting");
        store.$patch({
            sources,
            updated: desk.lastAnswer,
            offline: desk.offline,
            loading: store.loading && !asked.every((s) => s.status == "error")
        });
    }

    /* {{{ What the sheet of the sources does */
    private find(id: string): Source | undefined {
        return this.desk.sources.find((source) => source.id == id);
    }

    turn(id: string, on: boolean): void {
        const source = this.find(id);
        if (source) this.desk.turn(source, on);
    }

    remove(id: string): void {
        const source = this.find(id);
        if (source) this.desk.remove(source);
        this.showSources();
    }

    /* What was typed: a channel, a handle or the address of a feed. Gives what to say */
    add(typed: string): string {
        const source = sourceFrom(typed);
        if (!source) return "This isn't a channel id, a handle nor the https address of a feed";
        return this.desk.add(source) ? `${source.name} added` : "This source is there already";
    }

    /* An empty one forgets it */
    setToken(token: string): void {
        this.library.token = token.trim();
        this.store.hasToken = !!this.library.token;
        for (const source of this.desk.sources) {
            if (source.kind == "x") this.desk.askAgain(source);
        }
    }

    /* The words that are searched on X */
    setQuery(id: string, query: string): void {
        const source = this.find(id);
        if (source && query.trim()) this.desk.retarget(source, query.trim());
    }
    /* }}} */
}

let newsroom: Newsroom | undefined;

export function useNewsroom(): Newsroom {
    newsroom ||= new Newsroom();
    return newsroom;
}
