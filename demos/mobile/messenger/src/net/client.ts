/*
    The application's side of the protocol, without anything of the screen: it holds the chats, says what this person
    does to the server, and tells who listens what came of it. The tests run it under nidium-server too.
*/

import type {
    Activity, ChatFlags, Media, MediaKind, Message, Person, Question, Quote, Refusal, Request, ServerEvent, Update, Welcome
} from "../protocol/types.ts";
import { VERSION } from "../protocol/wire.ts";
import { Book } from "./book.ts";
import { PAGE, type Chat, isDraft, type Draft, type Entry } from "./chat.ts";
import { Connection, type ConnectionState } from "./connection.ts";
import { Emitter } from "./emitter.ts";
import { ChatEvents } from "./chat-events.ts";
import { Files } from "./files.ts";
import { Outbox, newId } from "./outbox.ts";
import { Questions, type AnswerTo } from "./questions.ts";
import { shelfOf } from "./linking.ts";
import type { KeyValue } from "./shelf.ts";
import { connectSocket, type Connect } from "./transport.ts";

export interface ClientOptions {
    url: string;
    nick: string;
    color?: number;
    /* The name of this device, for the others of the same person */
    device?: string;
    /* Where it's kept; nowhere by default */
    store?: KeyValue;
    connect?: Connect;
}

/* What is written, or a file, or a message of another chat */
export interface NewPost {
    text?: string;
    reply?: Entry;
    file?: { kind: MediaKind; bytes: ArrayBuffer; media: Partial<Media> };
    forward?: { message: Message; chat: string; from: string };
}

export type ClientEvents = {
    state: [state: ConnectionState];
    /* An entry at the end of a chat: somebody else's, or one of ours that waits */
    added: [chat: Chat, entry: Entry];
    /* One of ours got its number */
    sent: [chat: Chat, message: Message, draft: Draft];
    /* An entry isn't what it was; |ratio| of its file left */
    changed: [chat: Chat, entry: Entry, update?: Update | { ratio?: number }];
    /* A chat was read again */
    reset: [chat: Chat];
    /* A part of the history is here */
    page: [chat: Chat];
    marks: [chat: Chat];
    pins: [chat: Chat];
    typing: [chat: Chat];
    /* The list of the chats isn't what it was, or something it shows */
    chats: [];
    left: [chat: Chat];
    person: [person: Person];
    file: [id: string, ratio: number];
    /* A device was linked to this account, or taken away */
    relinked: [device: string, on: boolean];
    /* The server didn't do what was asked */
    refused: [text: string];
};

/* Not at each letter */
const TYPING_MS = 2500;

export class Client extends Emitter<ClientEvents> {
    readonly book: Book;
    readonly files: Files;
    readonly outbox: Outbox;
    /* Why the server refused this account */
    refusal: Refusal | null = null;
    private readonly connection: Connection;
    private readonly questions = new Questions((request) => this.say(request));
    private readonly events: ChatEvents;
    private clockSkew = 0;
    private typingAt = 0;

    constructor(private readonly options: ClientOptions) {
        super();
        const shelf = shelfOf(options.store || new Map(), options.url, options.nick);
        const request = (o: Request): void => this.say(o);

        this.book = new Book(shelf);
        this.files = new Files(shelf, { request, progress: (id, ratio) => this.emit("file", id, ratio) });
        this.outbox = new Outbox(shelf, this.files, {
            request,
            bytes: (data) => this.connection.send(data),
            changed: (draft, ratio) => this.draftChanged(draft, ratio)
        });
        this.connection = new Connection(options.url, options.connect || connectSocket, {
            open: () => this.hello(),
            message: (data) => this.receive(data),
            state: (state) => this.stateChanged(state),
            beat: () => this.say({ t: "ping" })
        });
        this.events = new ChatEvents(this.book, this.outbox, {
            emit: (name, ...args) => this.emit(name, ...args),
            tellMarks: (chat) => this.tellMarks(chat)
        });
        for (const draft of this.outbox.drafts) {
            this.chats.get(draft.chat)?.waiting.push(draft);
        }
    }

    /* {{{ The connection */

    get state(): ConnectionState { return this.connection.state; }
    get online(): boolean { return this.state == "online"; }
    get retryAt(): number { return this.connection.retryAt; }
    get chats(): Map<string, Chat> { return this.book.chats; }
    get me(): string { return this.book.myId; }
    /* The clock of the server */
    now(): number { return Date.now() + this.clockSkew; }

    start(): void { this.connection.open(); }
    retry(): void { this.connection.retry(); }

    stop(): void {
        this.book.save();
        this.connection.stop();
    }

    private say(request: Request): void {
        this.connection.send(JSON.stringify(request));
    }

    private hello(): void {
        const have: Record<string, number> = {};
        for (const chat of this.chats.values()) {
            have[chat.id] = chat.rev;
        }
        const { nick, color = 0, device } = this.options;
        this.say({ t: "hello", v: VERSION, nick, color, device, token: this.book.token || undefined, have });
    }

    private stateChanged(state: ConnectionState): void {
        const online = state == "online";
        this.files.setOnline(online);
        this.outbox.setOnline(online);
        if (!online) {
            this.book.everybodyLeft();
            this.questions.rejectAll("offline");
            for (const chat of this.chats.values()) {
                chat.asked.clear();
                chat.typing.clear();
            }
        }
        this.emit("state", state);
    }

    /* Something that has an answer */
    ask<T extends Question["t"]>(question: Extract<Question, { t: T }>): Promise<AnswerTo<T>> {
        return this.online ? this.questions.ask(question) : Promise.reject(new Error("offline"));
    }

    /* }}} */
    /* {{{ What this person does */

    /* Shown at once, sent when it can be */
    post(chat: Chat, { text = "", reply, file, forward }: NewPost): Draft {
        const draft: Draft = { cid: newId(), chat: chat.id, from: this.me, at: this.now(), kind: "text", text };
        if (reply && !isDraft(reply)) {
            draft.reply = quote(reply);
        }
        if (file) {
            const id = this.files.addLocal(draft.cid, file.bytes);
            draft.kind = file.kind;
            draft.media = { mime: "", size: file.bytes.byteLength, ...file.media, id };
            draft.upload = true;
        }
        if (forward) {
            const { message, chat: from } = forward;
            draft.kind = message.kind as Draft["kind"];
            draft.text = message.text;
            draft.media = message.media && { ...message.media };
            draft.fwd = message.fwd || { from: forward.from };
            draft.source = { chat: from, seq: message.seq };
        }
        this.typingAt = 0;
        chat.waiting.push(draft);
        this.emit("added", chat, draft);
        this.emit("chats");
        this.outbox.add(draft);
        return draft;
    }

    retryPost(draft: Draft): void { this.outbox.retry(draft); }

    cancelPost(draft: Draft): void {
        const chat = this.chats.get(draft.chat);
        this.outbox.take(draft.cid);
        if (chat) {
            chat.waiting = chat.waiting.filter((other) => other !== draft);
            this.emit("reset", chat);
            this.emit("chats");
        }
    }

    edit(chat: Chat, { seq }: Message, text: string): void { this.say({ t: "edit", chat: chat.id, seq, text }); }
    remove(chat: Chat, { seq }: Message): void { this.say({ t: "del", chat: chat.id, seq }); }
    pin(chat: Chat, { seq }: Message, on: boolean): void { this.say({ t: "pin", chat: chat.id, seq, on }); }
    unlink(device: string): void { this.say({ t: "unlink", id: device }); }
    leave(chat: Chat): void { this.say({ t: "leave", chat: chat.id }); }
    invite(chat: Chat, user: string): void { this.say({ t: "invite", chat: chat.id, user }); }
    setProfile(profile: { color?: number; about?: string }): void { this.say({ t: "profile", ...profile }); }

    /* The same reaction again takes it away */
    react(chat: Chat, message: Message, emoji: string): void {
        const had = message.re?.[emoji]?.includes(this.me);
        this.say({ t: "react", chat: chat.id, seq: message.seq, e: had ? "" : emoji });
    }

    setFlags(chat: Chat, flags: { [name in keyof ChatFlags]?: boolean }): void {
        this.say({ t: "flag", chat: chat.id, ...flags });
    }

    setTyping(chat: Chat, what: Activity): void {
        const now = Date.now();
        if (what ? now - this.typingAt > TYPING_MS : this.typingAt) {
            this.typingAt = what ? now : 0;
            this.say({ t: "typing", chat: chat.id, what });
        }
    }

    /* Everything up to |seq| was seen */
    markRead(chat: Chat, seq: number): void {
        if (seq > chat.read) {
            chat.read = seq;
            if (seq >= chat.last) {
                chat.unread = 0;
            }
            this.book.touch(chat);
            this.emit("chats");
            this.tellMarks(chat);
        }
    }

    /* Asks for the page of the history that has message |seq| */
    readPage(chat: Chat, seq: number): void {
        const page = Math.floor((seq - 1) / PAGE);
        if (this.online && !chat.asked.has(page)) {
            chat.asked.add(page);
            const from = page * PAGE + 1;
            this.say({ t: "range", chat: chat.id, from, to: Math.min(chat.last, from + PAGE - 1) });
        }
    }

    /* }}} */
    /* {{{ What the server says */

    private receive(data: string | ArrayBuffer): void {
        if (typeof data != "string") {
            this.files.receive(data);
            return;
        }
        const event = JSON.parse(data) as ServerEvent;
        switch (event.t) {
            case "welcome": return this.welcomed(event);
            case "ready": return this.ready();
            case "err": return this.wasRefused(event);
            case "up": return this.outbox.uploaded(event);
            case "chat": return this.events.news(event);
            case "created": case "found": case "who": case "pair": case "devices": return this.questions.resolve(event);
            case "presence": {
                const person = this.book.people.get(event.user);
                if (person) {
                    Object.assign(person, { on: event.on, seen: event.seen });
                    this.emit("person", person);
                }
                return;
            }
            case "people":
                this.book.meet(event.people);
                event.people.forEach((person) => this.emit("person", person));
                return;
            case "relinked":
                this.emit("relinked", event.device, event.on);
                return;
            case "pong": case "linked": return;
        }
        const chat = this.chats.get(event.chat);
        if (chat) {
            this.events.receive(chat, event);
        }
    }

    private welcomed({ me, token, now, people, chats }: Welcome): void {
        this.refusal = null;
        this.clockSkew = now - Date.now();
        this.book.me = me;
        this.book.token = token;
        this.book.meet(people);
        for (const id of this.chats.keys()) {
            if (!chats.includes(id)) {
                this.book.remove(id);
            }
        }
        this.book.touch();
    }

    private ready(): void {
        this.connection.ready();
        for (const chat of this.chats.values()) {
            this.tellMarks(chat);
        }
        this.emit("chats");
    }

    private draftChanged(draft: Draft, ratio?: number): void {
        const chat = this.chats.get(draft.chat);
        if (chat) {
            this.emit("changed", chat, draft, { ratio });
        }
    }

    /* Tells the server what was received and read, when it doesn't know */
    private tellMarks(chat: Chat): void {
        const mine = chat.members.get(this.me);
        if (mine && this.online && (mine.read < chat.read || mine.got < chat.last)) {
            mine.read = Math.max(mine.read, chat.read);
            mine.got = chat.last;
            this.say({ t: "mark", chat: chat.id, read: chat.read, got: chat.last });
        }
    }

    private wasRefused(refusal: Refusal): void {
        if (this.questions.reject(refusal.q, refusal.text)) {
            return;
        }
        if (refusal.of == "hello") {
            /* Too many new accounts at once: later is fine. Anything else is for the person to change */
            if (refusal.code == "rate") {
                this.connection.lost();
            } else {
                this.refusal = refusal;
                this.connection.stop("refused");
            }
        } else if (refusal.of == "send") {
            this.outbox.refused(refusal.cid, refusal.code, refusal.text, refusal.wait);
        } else if (refusal.of == "get") {
            this.files.refused();
        } else {
            this.emit("refused", refusal.text);
        }
    }

    /* }}} */
}

export function quote({ seq, from, kind, text }: Message): Quote {
    return { seq, from, kind, text: text.slice(0, 90) };
}
