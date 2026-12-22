/*
    What the interface shows, and what the person chose. The components read it. What comes from the chats is written by
    session.ts and conversation.ts, as plain rows: the chats themselves stay in the client (net/), which knows nothing of
    this.
*/

import { defineStore } from "Store";
import { paletteOf, wallColors, type FourColors, type Palette, type WallName } from "./design/palette.ts";
import { DEFAULT_SERVER } from "./net/linking.ts";
import type { ConnectionState } from "./net/connection.ts";
import type { Status } from "./net/chat.ts";
import type { ChatKind } from "./protocol/types.ts";

export type Look = "auto" | "light" | "dark";
/* Where the messages go: a server, or the one that lives in the application */
export type Mode = "none" | "server" | "demo";

export interface Insets { top: number; right: number; bottom: number; left: number }

/* A line of the list of the chats */
export interface ChatRow {
    id: string;
    title: string;
    color: number;
    kind: ChatKind;
    online: boolean;
    isBot: boolean;
    /* Who said the last thing, in a group, and what it was; or who is writing */
    who: string;
    preview: string;
    typing: boolean;
    time: string;
    /* null when the last message is somebody else's */
    status: Status | null;
    unread: number;
    pinned: boolean;
    mute: boolean;
    archived: boolean;
}

export interface MemberRow { id: string; nick: string; color: number; about: string; isBot: boolean; online: boolean; owner: boolean }

/* The chat that is open */
export interface ChatView {
    id: string;
    title: string;
    kind: ChatKind;
    color: number;
    about: string;
    subtitle: string;
    isActive: boolean;
    canWrite: boolean;
    canInvite: boolean;
    isDirect: boolean;
    mute: boolean;
    pinned: { seq: number; text: string; count: number } | null;
    members: MemberRow[];
    total: number;
}

/* What the composer answers to, or changes */
export interface Quoted { kind: "reply" | "edit"; seq: number; title: string; text: string }

/* The menu of a message: the message by its key, and where it was held */
export interface MenuView { key: string; x: number; y: number }

export interface AppState {
    width: number;
    height: number;
    insets: Insets;
    scheme: string;

    look: Look;
    wall: WallName;
    sound: boolean;
    nick: string;
    color: number;
    server: string;
    mode: Mode;

    connection: ConnectionState;
    /* In how many seconds it's tried again */
    retryIn: number;
    refusal: string;

    chats: ChatRow[];
    archived: ChatRow[];
    showsArchive: boolean;
    chat: ChatView | null;
    quoted: Quoted | null;
    menu: MenuView | null;
    /* The key of the message whose picture fills the window */
    viewer: string;
    /* The number of the message that goes to another chat, 0 for none */
    forwarding: number;
    /* Another application ran this one: its button to go back is over the list */
    canLeave: boolean;
}

export interface AppStore extends AppState {
    readonly isDark: boolean;
    readonly palette: Palette;
    readonly wallColors: FourColors;
    /* The list and the chat side by side */
    readonly isWide: boolean;
    readonly listWidth: number;
    readonly chatWidth: number;
    readonly unread: number;
    $patch(partial: Partial<AppState>): void;
    resize(): void;
    openMenu(menu: MenuView): void;
    closeMenu(): void;
    setQuoted(quoted: Quoted | null): void;
}

const WIDE = 700;

export const useAppStore: () => AppStore = defineStore("tern", {
    state: (): AppState => ({
        width: 402, height: 874, insets: { top: 0, right: 0, bottom: 0, left: 0 }, scheme: "light",
        look: "auto", wall: "Dawn", sound: true, nick: "", color: 0, server: DEFAULT_SERVER, mode: "none",
        connection: "off", retryIn: 0, refusal: "",
        chats: [], archived: [], showsArchive: false,
        chat: null, quoted: null, menu: null, viewer: "", forwarding: 0, canLeave: false
    }),

    getters: {
        isDark: (state: AppState): boolean => state.look == "auto" ? state.scheme == "dark" : state.look == "dark",
        palette(this: AppStore): Palette {
            return paletteOf(this.isDark);
        },
        wallColors(this: AppStore): FourColors {
            return wallColors(this.wall, this.isDark);
        },
        isWide: (state: AppState): boolean => state.width >= WIDE,
        listWidth(this: AppStore): number {
            return this.isWide ? Math.round(Math.max(300, Math.min(380, this.width * 0.34))) + this.insets.left : this.width;
        },
        chatWidth(this: AppStore): number {
            return this.isWide ? this.width - this.listWidth : this.width;
        },
        unread: (state: AppState): number => state.chats.reduce((sum, chat) => sum + (chat.mute ? 0 : chat.unread), 0)
    },

    actions: {
        /* What the window says of itself, at each step of a rotation */
        resize(this: AppStore): void {
            const { top, right, bottom, left } = window.safeAreaInsets as Insets;
            this.$patch({
                width: window.innerWidth, height: window.innerHeight, scheme: String(window.colorScheme || "light"),
                insets: { top, right, bottom, left }
            });
        },
        openMenu(this: AppStore, menu: MenuView): void {
            this.menu = menu;
        },
        closeMenu(this: AppStore): void {
            this.menu = null;
        },
        setQuoted(this: AppStore, quoted: Quoted | null): void {
            this.quoted = quoted;
        }
    }
}) as unknown as () => AppStore;
