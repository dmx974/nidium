/*
    What the interface shows, in one reactive store. The components read it; its actions, and the two
    engines behind (feed/newsroom.ts: the sources; feed/screen.ts: what is on the screen), change it.
    Nothing here changes at each frame.
*/

import { TABS } from "./feed/feed.ts";
import type { TabId } from "./feed/feed.ts";
import { useLibrary } from "./feed/library.ts";
import type { PlaybackState } from "./media/playback.ts";
import { setMuted } from "./media/sound.ts";
import type { SourceState } from "./sources/desk.ts";
import type { FeedItem, Source } from "./sources/types.ts";

const { defineStore } = require("Store");
/* What is kept on the disk is the item itself, not what follows its changes */
const { toRaw } = require("Reactive");

export type SheetId = "search" | "saved" | "sources" | "details";
export type Quality = "auto" | "high" | "low";

export interface Insets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

/* A source and its state, as its row shows them */
export interface SourceRow extends Source, SourceState {
    on: boolean;
}

/* Where things are, for the size of the window */
export interface Layout {
    wide: boolean;
    /* What the tabs and the bar of the application take, with what the system covers */
    top: number;
    bottom: number;
    left: number;
    right: number;
    /* The text of an item */
    textWidth: number;
    textLeft: number;
    textBottom: number;
}

export const HEADER = 44, TICKER = 30, BAR = 54, SIDE_BAR = 64, RAIL = 60;

export function layoutOf(width: number, height: number, insets: Insets): Layout {
    const wide = width > height && width >= 560;
    const left = insets.left + (wide ? SIDE_BAR : 0), right = insets.right;
    const bottom = wide ? Math.max(insets.bottom, 10) : insets.bottom + BAR;
    const room = width - left - right - RAIL - 28;

    return {
        wide, left, right, bottom,
        top: insets.top + HEADER + TICKER,
        textWidth: Math.max(200, Math.min(room, wide ? Math.max(360, width * 0.42) : 460)),
        textLeft: left + 16,
        textBottom: bottom + 26
    };
}

interface FeedState {
    width: number;
    height: number;
    insets: Insets;

    tab: TabId;
    /* The items of the three pages, and which one is read */
    pages: Array<FeedItem | null>;
    current: number;
    expanded: boolean;

    playback: PlaybackState | "none";
    position: number;
    duration: number;
    muted: boolean;

    loading: boolean;
    refreshing: boolean;
    offline: boolean;
    /* When a source answered last */
    updated: number;
    /* Items that came since the feed was opened */
    fresh: number;
    headlines: FeedItem[];
    sources: SourceRow[];
    hasToken: boolean;

    likes: Record<string, boolean>;
    saved: FeedItem[];
    sheet: SheetId | "";
    quality: Quality;
}

export interface FeedStore extends FeedState {
    readonly layout: Layout;
    readonly item: FeedItem | null;
    readonly tabIndex: number;
    $patch(partial: Partial<FeedState>): void;
    open(sheet: SheetId | ""): void;
    mute(on: boolean): void;
    like(item: FeedItem, on?: boolean): void;
    save(item: FeedItem, on?: boolean): void;
    sourceName(item: FeedItem): string;
}

export const useFeedStore: () => FeedStore = defineStore("feed", {
    state: (): FeedState => {
        const { likes, saved } = useLibrary().preferences;
        return {
            width: 0,
            height: 0,
            insets: { top: 0, right: 0, bottom: 0, left: 0 },

            tab: "you",
            pages: [null, null, null],
            current: 0,
            expanded: false,

            playback: "none",
            position: 0,
            duration: 0,
            muted: true,

            loading: true,
            refreshing: false,
            offline: false,
            updated: 0,
            fresh: 0,
            headlines: [],
            sources: [],
            hasToken: false,

            likes: Object.fromEntries(Object.keys(likes).map((id) => [id, true])),
            saved: [...saved],
            sheet: "",
            quality: "auto"
        };
    },

    getters: {
        layout: (state: FeedState): Layout => layoutOf(state.width, state.height, state.insets),
        item: (state: FeedState): FeedItem | null => state.pages[state.current],
        tabIndex: (state: FeedState): number => TABS.findIndex((tab) => tab.id == state.tab)
    },

    actions: {
        open(this: FeedStore, sheet: SheetId | ""): void {
            this.sheet = sheet;
        },
        mute(this: FeedStore, on: boolean): void {
            this.muted = on;
            setMuted(on);
        },
        like(this: FeedStore, item: FeedItem, on: boolean = !this.likes[item.id]): void {
            useLibrary().like(toRaw(item), on);
            this.likes = { ...this.likes, [item.id]: on };
        },
        save(this: FeedStore, item: FeedItem, on: boolean = !this.saved.some((s) => s.id == item.id)): void {
            useLibrary().save(toRaw(item), on);
            this.saved = [...useLibrary().preferences.saved];
        },
        sourceName(this: FeedStore, item: FeedItem): string {
            return this.sources.find((s) => s.id == item.source)?.name || item.author;
        }
    }
});
