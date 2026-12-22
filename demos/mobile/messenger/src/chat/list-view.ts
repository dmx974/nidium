/*
    What the list of the messages does, without its elements: it keeps the run of rows of the open chat in step with the
    client, and moves it. The component (components/message-list.nts) gives it the elements and the gestures.
*/

import { paintMessage, type BubbleState } from "./bubble-paint.ts";
import type { Box, BubbleRecord, MessageRecord } from "./bubble-layout.ts";
import { MessageRun, type RunHost } from "./message-run.ts";
import { Records } from "./records.ts";
import { RowSlot } from "./row-slot.ts";
import { animate, ease } from "../motion/motion.ts";
import { Scroller } from "../motion/scroller.ts";
import { Emitter } from "../net/emitter.ts";
import { isDraft, type Chat, type Entry } from "../net/chat.ts";
import { entryKey } from "../rows.ts";
import type { Conversation } from "../conversation.ts";
import type { Session } from "../session.ts";
import type { AppStore } from "../store.ts";

export type ListEvents = {
    /* The space of the rows is at another place, or another message is the last one seen */
    moved: [scroll: number];
    /* Nothing moves anymore */
    rested: [];
    /* The list of the slots is longer */
    slots: [];
};

/* The rows made before the first message is shown: what a phone needs */
const READY = 28;

/* A bubble alone, to draw it over the rest */
export interface HeldBubble extends Box { rowX: number; rowY: number; isMine: boolean }

const TAIL = 8;

export class ListView extends Emitter<ListEvents> implements RunHost<RowSlot> {
    readonly slots: RowSlot[] = Array.from({ length: READY }, () => new RowSlot());
    readonly run = new MessageRun<RowSlot>(this);
    readonly scroller = new Scroller(this.run);
    chat: Chat | null = null;
    private free = [...this.slots];
    private records: Records | null = null;
    private width = 0;
    /* It's at the end, or on its way there: what comes is followed. Only a person who scrolls away changes it */
    private follows = true;
    private readonly places = new Map<string, { index: number; y: number } | null>();
    private flash = { index: 0, strength: 0 };
    /* Reused for each row that is painted */
    private readonly state: BubbleState = { status: 0, picture: null, progress: null, voice: { playing: false, at: 0 } };
    private readonly uploads = new Map<string, number>();

    constructor(private readonly session: Session, private readonly conversation: Conversation, private readonly store: AppStore) {
        super();
        this.listen();
    }

    /* {{{ Which chat, and its size */

    open(chat: Chat | null): void {
        this.leave();
        this.chat = chat;
        this.records = null;
        if (!chat) {
            return;
        }
        this.records = new Records(chat, this.look(chat));
        const place = this.places.get(chat.id);
        const unread = chat.unread > 0 && chat.read < chat.last ? chat.read + 1 : 0;
        this.records.unreadAt = unread;
        if (place) {
            this.run.goTo(place.index, place.y);
        } else if (unread && chat.unread > 4) {
            this.run.goTo(unread, this.run.top + 30);
        } else {
            this.run.toEnd();
        }
        this.follows = this.run.isAtEnd;
    }

    /* Where one was is where one comes back, unless it was the end */
    private leave(): void {
        this.scroller.stop();
        if (this.chat) {
            const row = this.run.isAtEnd ? undefined : this.run.rowAt(this.run.top);
            this.places.set(this.chat.id, row ? { index: row.index, y: row.top + this.run.scroll } : null);
        }
        this.run.clear();
    }

    private look(chat: Chat) {
        const { palette, insets, isWide } = this.store, book = this.session.client!.book;
        return {
            width: this.width, left: isWide ? 0 : insets.left, right: insets.right, palette, me: book.myId,
            named: chat.kind == "group", channel: chat.kind == "channel", person: (id: string) => book.people.get(id)
        };
    }

    setView(width: number, height: number, top: number, bottom: number): void {
        if (width != this.width) {
            this.width = width;
            this.restyle();
        }
        this.run.setView(height, top, bottom);
    }

    /* Another width, or other colors: every message is made again */
    restyle(): void {
        if (this.chat && this.records) {
            this.records.setLook(this.look(this.chat));
            this.run.relayout();
            this.settle();
        }
    }

    /* }}} */
    /* {{{ What the run asks */

    count(): number {
        return this.chat?.count || 0;
    }

    record(index: number): MessageRecord {
        const record = this.records!.at(index);
        if (record.kind == "hole") {
            this.session.client?.readPage(this.chat!, index);
        }
        return record;
    }

    takeRow(): RowSlot {
        let row = this.free.pop();
        if (!row) {
            row = new RowSlot();
            this.slots.push(row);
            this.emit("slots");
        }
        row.show(true);
        return row;
    }

    releaseRow(row: RowSlot): void {
        row.show(false);
        this.free.push(row);
    }

    rowChanged(row: RowSlot): void {
        row.resize();
    }

    rowMoved(row: RowSlot): void {
        row.move();
    }

    scrolled(): void {
        if (this.scroller.moving && !this.scroller.isGliding) {
            this.follows = this.run.isAtEnd;
        }
        this.emit("moved", this.run.scroll);
        if (this.run.rows.length) {
            this.conversation.seen(this.run.lastSeen);
        }
    }

    rested(): void {
        this.follows = this.run.isAtEnd;
        this.emit("rested");
    }

    /* }}} */
    /* {{{ Moving */

    private settle(): void {
        if (!this.scroller.moving) {
            this.run.settle();
        }
    }

    toEnd(smooth = true): void {
        this.follows = true;
        const gap = smooth ? this.run.reachEnd() : null;
        this.scroller.stop();
        if (gap === null) {
            this.run.toEnd();
        } else if (gap < 0) {
            this.scroller.by(gap);
        }
    }

    /* To a message, from wherever one is, and it lights */
    jump(index: number): void {
        const { run } = this, y = run.top + (run.height - run.top - run.bottom) * 0.34;
        const row = run.rows.find((each) => each.index == index);
        this.scroller.stop();
        this.follows = false;
        if (row) {
            this.scroller.by(y - row.top - run.scroll, 11);
        } else {
            run.goTo(index, y);
        }
        animate(1500, (k) => {
            this.flash = { index, strength: Math.min(1, (1 - k) * 1.8) };
            run.rows.find((each) => each.index == index)?.repaint();
        }, undefined, ease.linear);
    }

    /* }}} */
    /* {{{ What happens in the chat */

    private listen(): void {
        const { session } = this;
        const here = (fn: () => void) => (chat: Chat): void => {
            if (chat === this.chat && this.records) {
                fn();
            }
        };
        const relayout = here(() => {
            this.run.relayout();
            this.settle();
            if (this.follows && !this.run.isAtEnd && !this.scroller.isGliding) {
                this.toEnd();
            }
        });
        session.on("page", relayout);
        session.on("reset", relayout);
        session.on("sent", relayout);
        session.on("changed", (chat, entry, update) => {
            if (update && "ratio" in update && update.ratio !== undefined) {
                this.uploads.set(entry.cid || "", update.ratio);
            }
            relayout(chat);
            if (chat === this.chat) {
                this.rowOf(entryKey(entry))?.repaint();
            }
        });
        session.on("marks", here(() => this.run.rows.forEach((row) => {
            if (row.record?.kind == "bubble" && row.record.mine) {
                row.repaint();
            }
        })));
        session.on("added", (chat, entry) => here(() => this.added(entry))(chat));
        session.on("file", (id) => this.repaintFile(id));
        session.on("picture", (id) => this.repaintFile(id));
        session.player.on("changed", (key) => this.rowOf(key)?.repaint());
    }

    private repaintFile(id: string): void {
        for (const row of this.run.rows) {
            if (row.record && "entry" in row.record && row.record.entry.media?.id == id) {
                row.repaint();
            }
        }
    }

    /* A new message at the end. The list follows when it was there, or when the message is ours */
    private added(entry: Entry): void {
        const { run } = this, mine = entry.from == this.session.client?.me, follows = mine || this.follows;
        if (!run.rows.length) {
            run.toEnd();
            return;
        }
        if (mine) {
            this.records!.unreadAt = 0;
        }
        /* What is there keeps its place: the new one is under */
        run.relayout("top");
        if (follows) {
            this.toEnd();
            const row = this.rowOf(entryKey(entry));
            if (row) {
                this.enter(row, mine);
            }
        }
    }

    private enter(row: RowSlot, mine: boolean): void {
        const origin = mine ? 1 : 0.06;
        row.stop = animate(300, (k) => row.pop(0.72 + 0.28 * k, Math.min(1, k * 1.6), origin), () => {
            row.stop = null;
            row.pop(1, 1, 0.5);
        }, ease.back);
    }

    /* }}} */
    /* {{{ Painting a row */

    /* The row a message is shown in, when it's one of the ones that are on the screen */
    rowOf(key: string): RowSlot | null {
        return this.run.rows.find(({ record }) => record && "entry" in record && entryKey(record.entry) == key) || null;
    }

    /* Where the bubble of a row is in the window, with its tail, and where the row starts in it */
    placeOf(row: RowSlot | null): HeldBubble | null {
        const { record } = row || {};
        if (!row || record?.kind != "bubble") {
            return null;
        }
        const { box, mine, height } = record, left = this.store.isWide ? this.store.listWidth : 0;
        const rowX = box.x - TAIL, rowY = box.y - 2;
        return {
            x: left + rowX, y: row.top + this.run.scroll + rowY, w: box.w + 2 * TAIL, h: Math.min(box.h + 4, height - rowY),
            rowX, rowY, isMine: mine
        };
    }

    paintRow(row: RowSlot, ctx: CanvasRenderingContext2D, width: number): void {
        const { record } = row, { client } = this.session;
        if (!record || !client || !this.chat) {
            return;
        }
        const { palette, insets, isWide } = this.store;
        if (record.kind == "bubble") {
            if (row.index == this.flash.index && this.flash.strength > 0) {
                ctx.save();
                ctx.globalAlpha = 0.25 * this.flash.strength;
                ctx.fillStyle = palette.accent;
                ctx.fillRect(0, record.box.y - 3, width, record.box.h + 6);
                ctx.restore();
            }
            this.fillState(record);
        }
        paintMessage(ctx, record, this.state, palette, width, isWide ? 0 : insets.left);
    }

    private fillState({ entry, mine }: BubbleRecord): void {
        const { state } = this, client = this.session.client!;
        state.status = mine ? this.chat!.status(entry, client.me) : 0;
        state.voice = this.session.player.stateOf(entryKey(entry));
        state.picture = null;
        state.progress = null;
        if (entry.media && entry.kind == "photo") {
            state.picture = this.session.pictures!.get(entry.media.id);
            state.progress = state.picture ? null : client.files.ratio(entry.media.id);
        }
        if (isDraft(entry) && entry.upload && !entry.failed) {
            state.progress = this.uploads.get(entry.cid) || 0;
        }
    }

    /* }}} */
}
