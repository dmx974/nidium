/*
    The items of all the sources, in one list per tab. A list that is being read doesn't move under the
    finger: what comes from the network is put after the next item.
*/

import type { FeedItem } from "../sources/types.ts";
import type { Preferences } from "./library.ts";
import { byTime, rank } from "./rank.ts";

export type TabId = "you" | "video" | "news" | "social";

export interface TabInfo {
    id: TabId;
    label: string;
    /* What the tab shows */
    has(item: FeedItem): boolean;
}

export const TABS: readonly TabInfo[] = [
    { id: "you", label: "For you", has: () => true },
    { id: "video", label: "Video", has: (item) => !!item.video },
    { id: "news", label: "News", has: (item) => item.origin == "articles" || item.origin == "youtube" },
    { id: "social", label: "Social", has: (item) => item.origin == "bluesky" || item.origin == "x" }
];

export interface List {
    items: FeedItem[];
    index: number;
}

export class Feed {
    readonly lists: Record<TabId, List> = {
        you: { items: [], index: 0 }, video: { items: [], index: 0 }, news: { items: [], index: 0 }, social: { items: [], index: 0 }
    };
    private readonly bySource = new Map<string, FeedItem[]>();
    /* The ids that were in the lists when they were last looked at from the top */
    private known = new Set<string>();

    constructor(private readonly preferences: Preferences) {}

    set(source: string, items: FeedItem[]): void {
        if (items.length) this.bySource.set(source, items);
        else this.bySource.delete(source);
    }

    /* Each item once: two feeds can have the same page */
    all(): FeedItem[] {
        const byId = new Map<string, FeedItem>();
        for (const items of this.bySource.values()) {
            for (const item of items) byId.set(item.id, item);
        }
        return [...byId.values()];
    }

    /* Makes the lists again. |fromTop|: entirely, otherwise what was read and the next item stay */
    arrange(fromTop: boolean = false): void {
        const all = this.all(), now = Date.now();

        for (const { id, has } of TABS) {
            const list = this.lists[id];
            const kept = fromTop ? [] : list.items.slice(0, list.index + 2);
            const keptIds = new Set(kept.map((item) => item.id));
            const rest = all.filter((item) => has(item) && !keptIds.has(item.id));
            list.items = [...kept, ...rank(rest, this.preferences, now, kept)];
            if (fromTop) list.index = 0;
        }
        if (fromTop) this.acknowledge();
    }

    /* What is there isn't new anymore */
    acknowledge(): void {
        this.known = new Set(this.all().map((item) => item.id));
    }

    /* How many items came since the lists were last made from the top */
    get news(): number {
        return this.known.size ? this.all().filter((item) => !this.known.has(item.id)).length : 0;
    }

    at(tab: TabId, index: number): FeedItem | undefined {
        return this.lists[tab].items[index];
    }

    /* Puts an item at the place that is read, for the ones opened from a search or from the saved ones */
    insert(tab: TabId, item: FeedItem): void {
        const list = this.lists[tab];
        const at = list.items.findIndex((other) => other.id == item.id);
        if (at >= 0) list.items.splice(at, 1);
        if (at >= 0 && at < list.index) list.index--;
        list.index = Math.min(list.index + (list.items.length ? 1 : 0), list.items.length);
        list.items.splice(list.index, 0, item);
    }

    drop(tab: TabId, item: FeedItem): void {
        const list = this.lists[tab];
        list.items = list.items.filter((other) => other.id != item.id);
        list.index = Math.min(list.index, Math.max(0, list.items.length - 1));
    }

    headlines(max: number): FeedItem[] {
        return byTime(this.all().filter((item) => item.origin == "articles")).slice(0, max);
    }

    search(query: string, max: number): FeedItem[] {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        if (!words.length) return [];
        const matches = (item: FeedItem): boolean => {
            const text = `${item.title} ${item.text || ""} ${item.author} ${item.topics.join(" ")}`.toLowerCase();
            return words.every((word) => text.includes(word));
        };
        return byTime(this.all().filter(matches)).slice(0, max);
    }
}
