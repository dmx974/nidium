/*
    A chat as this client has it: the messages it read so far, the ones that wait to leave, and how far everybody is.
    A chat can have more messages than this: they are read by pages when they are looked at, and the pages that were
    read the longest ago go.
*/

import type { Activity, ChatInfo, ChatKind, Media, Member, Message, Quote } from "../protocol/types.ts";

/* The messages at the end of each chat that are always kept */
export const KEPT = 60;
export const PAGE = 50;
const PAGES = 40;
/* How long somebody is seen writing after the last time they said so */
const TYPING_MS = 5000;

/* A message that waits to leave */
export interface Draft {
    cid: string;
    chat: string;
    from: string;
    at: number;
    kind: "text" | "photo" | "voice";
    text: string;
    media?: Media;
    reply?: Quote;
    fwd?: { from: string };
    /* The message it's forwarded from */
    source?: { chat: string; seq: number };
    /* Its file has to leave first */
    upload?: boolean;
    /* Why the server doesn't want it */
    failed?: string;
}

export type Entry = Message | Draft;
export const isDraft = (entry: Entry): entry is Draft => !("seq" in entry);

/* Refused, waiting, the server has it, somebody received it, somebody read it */
export enum Status { Failed = -1, Waiting, Sent, Received, Read }

export interface SavedChat {
    info: ChatInfo;
    messages: Message[];
}

export class Chat {
    readonly id: string;
    kind: ChatKind = "direct";
    title = "";
    about = "";
    color = 0;
    owner?: string;
    open = false;
    pins: number[] = [];
    rev = 0;
    last = 0;
    read = 0;
    unread = 0;
    pin = 0;
    mute = false;
    arch = false;
    gen = 0;
    members = new Map<string, Member>();
    readonly messages = new Map<number, Message>();
    waiting: Draft[] = [];
    readonly typing = new Map<string, { what: Activity; until: number }>();
    /* The pages this client has, the last one read last, and the ones it asked for */
    private readonly pages = new Set<number>();
    readonly asked = new Set<number>();

    constructor(info: ChatInfo) {
        this.id = info.id;
        this.update(info);
        this.last = info.last;
    }

    /* What the server says of the chat. |last| moves with the messages: the ones that are missing are then known */
    update({ id, members, last, read, ...info }: ChatInfo): void {
        Object.assign(this, info);
        this.members = new Map(members.map((member) => [member.u, member]));
        this.read = Math.max(this.read, read);
    }

    /* {{{ Messages */

    /* The messages, then the ones that wait */
    get count(): number {
        return this.last + this.waiting.length;
    }

    /* Entry |index|, from 1. undefined: it isn't read yet */
    entry(index: number): Entry | undefined {
        return index > this.last ? this.waiting[index - this.last - 1] : this.messages.get(index);
    }

    /* The last one that says something */
    get latest(): Entry | null {
        for (let i = this.count; i > Math.max(0, this.count - 30); i--) {
            const entry = this.entry(i);
            if (!entry || entry.kind != "deleted") {
                return entry || null;
            }
        }
        return null;
    }

    /* A message that came or changed. True when it's a new one */
    put(message: Message): boolean {
        const old = this.messages.get(message.seq);
        if (old && message.rev && old.rev >= message.rev) {
            return false;
        }
        this.messages.set(message.seq, message);
        this.rev = Math.max(this.rev, message.rev);
        const isNew = message.seq > this.last;
        this.last = Math.max(this.last, message.seq);
        return isNew;
    }

    /* A page of the history: what this client already has may be newer */
    putPage(page: number, messages: Message[]): void {
        this.asked.delete(page);
        this.pages.delete(page);
        this.pages.add(page);
        for (const message of messages) {
            const old = this.messages.get(message.seq);
            if (!old || old.rev < message.rev) {
                this.messages.set(message.seq, message);
            }
        }
        if (this.pages.size > PAGES) {
            this.forgetPage(this.pages.values().next().value!);
        }
    }

    private forgetPage(page: number): void {
        this.pages.delete(page);
        for (let seq = page * PAGE + 1; seq <= Math.min((page + 1) * PAGE, this.last - KEPT); seq++) {
            this.messages.delete(seq);
        }
    }

    forgetMessages(): void {
        this.messages.clear();
        this.pages.clear();
        this.asked.clear();
    }

    /* }}} */
    /* {{{ People */

    /* How far the others are with a message of ours */
    status(entry: Entry, me: string): Status {
        if (isDraft(entry)) {
            return entry.failed ? Status.Failed : Status.Waiting;
        }
        let status = Status.Sent;
        for (const member of this.members.values()) {
            if (member.u != me && member.read >= entry.seq) {
                return Status.Read;
            }
            if (member.u != me && member.got >= entry.seq) {
                status = Status.Received;
            }
        }
        return status;
    }

    setTyping(user: string, what: Activity, now: number): void {
        if (what) {
            this.typing.set(user, { what, until: now + TYPING_MS });
        } else {
            this.typing.delete(user);
        }
    }

    forgetTyping(now: number): void {
        for (const [user, { until }] of this.typing) {
            if (until <= now) {
                this.typing.delete(user);
            }
        }
    }

    /* }}} */

    save(): SavedChat {
        const { id, kind, title, about, color, owner, open, pins, rev, last, read, unread, pin, mute, arch, gen } = this;
        const messages: Message[] = [];
        /* The end of the chat, without a hole */
        for (let seq = last; seq > last - KEPT && this.messages.has(seq); seq--) {
            messages.push(this.messages.get(seq)!);
        }
        const members = [...this.members.values()];
        return {
            info: { id, kind, title, about, color, owner, open, pins, rev, last, read, unread, pin, mute, arch, gen, members },
            messages
        };
    }

    static restore({ info, messages }: SavedChat): Chat {
        const chat = new Chat(info);
        for (const message of messages) {
            chat.messages.set(message.seq, message);
        }
        return chat;
    }
}
