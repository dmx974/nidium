/* The items a reader finds: each once, dated, with their topics, and no more than what is kept */

import { topicsOf } from "./topics.ts";
import type { FeedItem, ReadContext } from "./types.ts";

export type Draft = Omit<FeedItem, "source" | "origin" | "author" | "topics"> & { author?: string };

/* A number of the network: positive, or nothing */
export function amount(value: unknown): number | undefined {
    const n = typeof value == "string" || typeof value == "number" ? Number(value) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export class Collector {
    private readonly items = new Map<string, FeedItem>();

    constructor(private readonly context: ReadContext) {}

    get full(): boolean {
        return this.items.size >= this.context.max;
    }

    add(draft: Draft): void {
        const { source, now } = this.context;
        if (this.full || this.items.has(draft.id) || !(draft.title || draft.text)) return;

        /* A summary that only says the title again */
        const text = draft.text && !draft.title.startsWith(draft.text) ? draft.text : undefined;
        const topics = topicsOf(`${draft.title} ${text || ""}`);
        for (const topic of source.topics || []) {
            if (!topics.includes(topic)) topics.push(topic);
        }
        this.items.set(draft.id, {
            ...draft,
            text,
            topics,
            source: source.id,
            origin: source.kind,
            author: draft.author || source.name,
            /* A date that can't be read is an old one, one of tomorrow is now */
            time: draft.time > 0 ? Math.min(draft.time, now) : 0
        });
    }

    /* The latest first */
    finish(): FeedItem[] {
        return [...this.items.values()].sort((a, b) => b.time - a.time);
    }
}
