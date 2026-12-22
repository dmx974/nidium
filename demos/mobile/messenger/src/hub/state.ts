/*
    What the server knows: accounts, chats, messages, files. It only changes by operations (apply()), which are what the
    log keeps, so the state is always what the log gives when it's read from its start.

    A chat numbers its messages (seq: 1, 2, 3... without holes) and its changes (rev): a client that comes back says the
    last change it has of each chat, and gets what came since.
*/

import type { ChatFlags, ChatInfo, ChatKind, Media, Member, Message, Person, Role } from "../protocol/types.ts";
import type { Session } from "./session.ts";
import { LIMITS } from "../protocol/wire.ts";
import { generated } from "./archive.ts";
import { isInt } from "./checks.ts";

/* {{{ What the log keeps */

export interface Account {
    id: string;
    nick: string;
    color: number;
    about: string;
    bot: boolean;
    /* The secret of its first device, and its name */
    token: string;
    device?: string;
    at: number;
}

/* A device of an account. The first one is made of the account itself */
export interface LinkedDevice {
    id: string;
    name: string;
    token: string;
    at: number;
}

export interface ChatSeed {
    id: string;
    kind: ChatKind;
    title: string;
    about: string;
    color: number;
    at: number;
    owner?: string;
    open?: boolean;
    /* A direct chat with oneself */
    self?: boolean;
    /* One of the chats of the bots, made once */
    seed?: number;
    /* The first |gen| messages are generated, written by |crew| */
    gen?: number;
    crew?: string[];
    members: { u: string; role?: Role }[];
}

export type NewEntry = Omit<Message, "seq" | "rev">;

export type Operation =
    | { op: "user"; u: Partial<Account> & { id: string } }
    | { op: "link"; u: string; d: LinkedDevice }
    | { op: "unlink"; u: string; id: string }
    | { op: "seen"; u: string; at: number }
    | { op: "chat"; c: ChatSeed }
    | { op: "join"; c: string; u: string; role: Role }
    | { op: "leave"; c: string; u: string }
    | { op: "msg"; c: string; m: NewEntry }
    | { op: "mark"; c: string; u: string; read: number; got: number }
    | { op: "flag"; c: string; u: string; f: Partial<ChatFlags> & { read?: number } }
    | { op: "pin"; c: string; seq: number; on: boolean }
    | { op: "edit"; c: string; seq: number; text: string; at: number }
    | { op: "del"; c: string; seq: number }
    | { op: "re"; c: string; seq: number; u: string; e: string };

/* }}} */

export interface User extends Account {
    seen: number;
    chats: Set<string>;
    online: Set<Session>;
    devices: Map<string, LinkedDevice>;
}

export interface Seat extends Member, Partial<ChatFlags> {}

export interface Room extends Omit<ChatSeed, "members" | "gen"> {
    gen: number;
    members: Map<string, Seat>;
    /* The messages after the generated ones, and the generated ones somebody changed */
    messages: Message[];
    changed: Map<number, Message>;
    /* The number of a message by its author and the id they gave it */
    known: Map<string, number>;
    pins: number[];
    rev: number;
}

export interface StoredFile {
    id: string;
    size: number;
    mime: string;
    /* Who sent it, and the chats it was sent in: who can open it */
    by: string;
    chats: Set<string>;
}

/* More changes than that, and a client gets the end of the chat instead */
const CATCH_UP = 300;
const LAST_PAGE = 40;
const FIRST = "first";

export class State {
    readonly users = new Map<string, User>();
    readonly nicks = new Map<string, User>();
    readonly chats = new Map<string, Room>();
    readonly files = new Map<string, StoredFile>();
    fileBytes = 0;
    private nextUser = 1;
    private nextChat = 1;

    newUserId(): string {
        return "u" + this.nextUser.toString(36);
    }

    newChatId(): string {
        return "c" + this.nextChat.toString(36);
    }

    /* {{{ Changing */

    apply(op: Operation): void {
        switch (op.op) {
            case "user": return this.applyUser(op.u);
            case "seen": {
                const user = this.users.get(op.u);
                if (user) {
                    user.seen = op.at;
                }
                return;
            }
            case "link":
                this.users.get(op.u)?.devices.set(op.d.id, op.d);
                return;
            case "unlink":
                this.users.get(op.u)?.devices.delete(op.id);
                return;
            case "chat": return this.applyChat(op.c);
        }

        const room = this.chats.get(op.c);
        if (!room) {
            throw new Error("no chat " + op.c);
        }
        switch (op.op) {
            case "join":
                this.sit(room, op.u, op.role);
                break;
            case "leave":
                room.members.delete(op.u);
                this.users.get(op.u)?.chats.delete(room.id);
                break;
            case "msg":
                this.append(room, op.m);
                break;
            case "mark": {
                const seat = room.members.get(op.u);
                if (seat) {
                    seat.read = Math.max(seat.read, op.read);
                    seat.got = Math.max(seat.got, op.got, seat.read);
                }
                break;
            }
            case "flag":
                Object.assign(room.members.get(op.u) || {}, op.f);
                break;
            case "pin":
                room.pins = room.pins.filter((seq) => seq != op.seq).concat(op.on ? op.seq : []).slice(-LIMITS.pins);
                break;
            default:
                this.change(room, op);
        }
    }

    private applyUser(u: Partial<Account> & { id: string }): void {
        const old = this.users.get(u.id);
        if (old) {
            Object.assign(old, u);
            return;
        }
        const user = Object.assign({ seen: 0, chats: new Set(), online: new Set(), devices: new Map() }, u) as User;
        if (!user.bot) {
            user.devices.set(FIRST, { id: FIRST, name: user.device || "First device", token: user.token, at: user.at });
        }
        this.users.set(user.id, user);
        this.nicks.set(user.nick.toLowerCase(), user);
        this.nextUser = Math.max(this.nextUser, parseInt(user.id.slice(1), 36) + 1);
    }

    private applyChat(seed: ChatSeed): void {
        const room: Room = Object.assign({}, seed, {
            gen: seed.gen || 0,
            members: new Map<string, Seat>(),
            messages: [],
            changed: new Map<number, Message>(),
            known: new Map<string, number>(),
            pins: [],
            rev: 0
        });
        this.chats.set(room.id, room);
        this.nextChat = Math.max(this.nextChat, parseInt(room.id.slice(1), 36) + 1);
        for (const member of seed.members) {
            this.sit(room, member.u, member.role);
        }
    }

    private sit(room: Room, id: string, role: Role = "member"): void {
        const user = this.users.get(id);
        if (user && !room.members.has(id)) {
            const last = this.last(room);
            room.members.set(id, { u: id, role, read: last, got: last });
            user.chats.add(room.id);
        }
    }

    private append(room: Room, entry: NewEntry): void {
        const message: Message = Object.assign({}, entry, { seq: this.last(room) + 1, rev: ++room.rev });
        room.messages.push(message);
        if (message.cid) {
            room.known.set(message.from + ":" + message.cid, message.seq);
        }
        if (message.media) {
            this.keepFile(message.media, message.from).chats.add(room.id);
        }
        const seat = room.members.get(message.from);
        if (seat) {
            seat.read = seat.got = message.seq;
        }
    }

    private change(room: Room, op: Extract<Operation, { op: "edit" | "del" | "re" }>): void {
        const message = this.message(room, op.seq);
        if (!message) {
            throw new Error("no message " + op.seq);
        }
        if (op.seq <= room.gen) {
            /* A generated one becomes a stored one */
            room.changed.set(op.seq, message);
        }
        message.rev = ++room.rev;

        if (op.op == "edit") {
            message.text = op.text;
            message.edited = op.at;
        } else if (op.op == "del") {
            message.kind = "deleted";
            message.text = "";
            delete message.media;
            delete message.reply;
            delete message.fwd;
            delete message.re;
            room.pins = room.pins.filter((seq) => seq != op.seq);
        } else {
            react(message, op.u, op.e);
        }
    }

    /* The file of a message, or one that was just received */
    keepFile(media: Pick<Media, "id" | "size" | "mime">, by: string): StoredFile {
        let file = this.files.get(media.id);
        if (!file) {
            file = { id: media.id, size: media.size, mime: media.mime, by, chats: new Set() };
            this.files.set(media.id, file);
            this.fileBytes += media.size;
        }
        return file;
    }

    /* }}} */
    /* {{{ Reading */

    last(room: Room): number {
        return room.gen + room.messages.length;
    }

    message(room: Room, seq: number): Message | null {
        if (seq < 1 || seq > this.last(room)) {
            return null;
        }
        if (seq > room.gen) {
            return room.messages[seq - room.gen - 1];
        }
        return room.changed.get(seq) || generated(seq, room.gen, room.at, room.crew || []);
    }

    unread(room: Room, seat: Seat): number {
        const last = this.last(room);
        let count = Math.max(0, room.gen - seat.read);
        for (let seq = Math.max(seat.read, room.gen) + 1; seq <= last; seq++) {
            const message = room.messages[seq - room.gen - 1];
            if (message.from != seat.u && message.kind != "deleted" && message.kind != "service") {
                count++;
            }
        }
        return count;
    }

    /* What a member is told of a chat */
    info(room: Room, seat: Seat): ChatInfo {
        const { id, kind, title, about, color, owner, gen, pins, rev } = room;
        const members = [...room.members.values()].map(({ u, role, read, got }) => ({ u, role, read, got }));
        return {
            id, kind, title, about, color, owner, gen, pins, rev, members,
            open: !!room.open,
            last: this.last(room),
            read: seat.read,
            unread: this.unread(room, seat),
            pin: seat.pin || 0,
            mute: !!seat.mute,
            arch: !!seat.arch
        };
    }

    person(user: User): Person {
        const { id, nick, color, about, bot, seen } = user;
        return { id, nick, color, about, bot, seen, on: bot || user.online.size > 0 };
    }

    /* What changed since |rev|, or the end of the chat when that's too much */
    changes(room: Room, rev: unknown): { msgs: Message[]; reset: boolean } {
        if (isInt(rev, 0, room.rev)) {
            const msgs = [...room.changed.values()].filter((m) => m.rev > rev);
            for (let i = room.messages.length - 1; i >= 0 && msgs.length <= CATCH_UP; i--) {
                if (room.messages[i].rev > rev) {
                    msgs.push(room.messages[i]);
                }
            }
            if (msgs.length <= CATCH_UP) {
                return { msgs: msgs.sort((a, b) => a.seq - b.seq), reset: false };
            }
        }
        return { msgs: this.slice(room, this.last(room) - LAST_PAGE + 1, this.last(room)), reset: true };
    }

    slice(room: Room, from: number, to: number): Message[] {
        const out: Message[] = [];
        for (let seq = Math.max(1, from); seq <= to; seq++) {
            const message = this.message(room, seq);
            if (message) {
                out.push(message);
            }
        }
        return out;
    }

    /* The chat two people already have (or the one somebody has with themself) */
    direct(a: User, b: User): Room | null {
        for (const id of a.chats) {
            const room = this.chats.get(id);
            if (room && room.kind == "direct" && (a === b ? !!room.self : !room.self && room.members.has(b.id))) {
                return room;
            }
        }
        return null;
    }

    /* Whether somebody can open a file: they sent it, or it's in one of their chats */
    canOpen(file: StoredFile, user: User): boolean {
        return file.by == user.id || [...file.chats].some((id) => user.chats.has(id));
    }

    /* }}} */
}

/* One reaction per person: another one takes its place, "" takes it away */
function react(message: Message, user: string, emoji: string): void {
    const all: Record<string, string[]> = {};
    for (const [e, people] of Object.entries(message.re || {})) {
        const others = people.filter((id) => id != user);
        if (others.length) {
            all[e] = others;
        }
    }
    if (emoji) {
        (all[emoji] ||= []).push(user);
    }
    if (Object.keys(all).length) {
        message.re = all;
    } else {
        delete message.re;
    }
}
