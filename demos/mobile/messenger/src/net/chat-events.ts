/* What the server says of the chats, applied to the book, and told to who shows them */

import type { ChatNews, Marks, Message, ServerEvent } from "../protocol/types.ts";
import type { Book } from "./book.ts";
import type { ClientEvents } from "./client.ts";
import type { Outbox } from "./outbox.ts";
import { Chat, KEPT, PAGE, type Draft } from "./chat.ts";

export interface ChatEventsHost {
    emit<Name extends keyof ClientEvents>(name: Name, ...args: ClientEvents[Name]): void;
    /* Tells the server what was received and read */
    tellMarks(chat: Chat): void;
}

/* Several messages in a row are acknowledged at once */
const RECEIVED_MS = 250;
/* A little after the time a chat forgets who was writing */
const TYPING_OVER_MS = 5100;

export class ChatEvents {
    private received: number | undefined;

    constructor(private readonly book: Book, private readonly outbox: Outbox, private readonly host: ChatEventsHost) {}

    receive(chat: Chat, event: Extract<ServerEvent, { chat: string }>): void {
        switch (event.t) {
            case "msg":
            case "ack":
                this.messageCame(chat, event.m);
                break;
            case "upd":
                if (chat.messages.has(event.m.seq) || event.m.seq > chat.last - KEPT) {
                    chat.put(event.m);
                }
                chat.rev = Math.max(chat.rev, event.m.rev);
                this.host.emit("changed", chat, event.m, event);
                this.host.emit("chats");
                break;
            case "marks":
                this.marksCame(chat, event);
                break;
            case "range":
                chat.putPage(Math.floor((event.from - 1) / PAGE), event.msgs);
                this.host.emit("page", chat);
                return;
            case "typing":
                chat.setTyping(event.user, event.what, Date.now());
                this.host.emit("typing", chat);
                setTimeout(() => {
                    chat.forgetTyping(Date.now());
                    this.host.emit("typing", chat);
                }, TYPING_OVER_MS);
                return;
            case "pins":
                chat.pins = event.pins;
                this.host.emit("pins", chat);
                break;
            case "flags":
                Object.assign(chat, { pin: event.pin, mute: event.mute, arch: event.arch });
                this.host.emit("chats");
                break;
            case "left":
                this.book.remove(chat.id);
                this.host.emit("left", chat);
                this.host.emit("chats");
                return;
        }
        this.book.touch(chat);
    }

    news({ chat: info, people = [], msgs, reset }: ChatNews): void {
        this.book.meet(people);
        const known = this.book.chats.get(info.id);
        const chat = known || new Chat(info);
        if (known) {
            known.update(info);
        }
        if (reset) {
            chat.forgetMessages();
        }
        for (const message of msgs) {
            chat.messages.set(message.seq, message);
            this.takeDraft(chat, message);
        }
        chat.last = Math.max(chat.last, info.last);
        if (chat.read >= chat.last) {
            chat.unread = 0;
        }
        this.book.chats.set(chat.id, chat);
        this.book.touch(chat);
        this.host.emit("reset", chat);
        this.host.emit("chats");
    }

    /* A new message, or one of ours with its number */
    private messageCame(chat: Chat, message: Message): void {
        const draft = this.takeDraft(chat, message);
        const isNew = chat.put(message);
        const mine = message.from == this.book.myId;
        const author = chat.members.get(message.from);

        chat.typing.delete(message.from);
        if (author) {
            author.read = author.got = Math.max(author.read, message.seq);
        }
        if (mine) {
            chat.read = Math.max(chat.read, message.seq);
            chat.unread = 0;
        } else if (isNew && message.kind != "service") {
            chat.unread++;
        }

        if (draft) {
            this.host.emit("sent", chat, message, draft);
        } else if (isNew) {
            this.host.emit("added", chat, message);
        }
        this.host.emit("chats");
        this.received ??= setTimeout(() => {
            this.received = undefined;
            for (const each of this.book.chats.values()) {
                this.host.tellMarks(each);
            }
        }, RECEIVED_MS);
    }

    /* The message of the server takes the place of the one that waited */
    private takeDraft(chat: Chat, message: Message): Draft | null {
        const draft = message.from == this.book.myId ? this.outbox.take(message.cid) : null;
        if (draft) {
            chat.waiting = chat.waiting.filter((other) => other !== draft);
        }
        return draft;
    }

    private marksCame(chat: Chat, { user, read, got, unread }: Marks): void {
        const member = chat.members.get(user);
        if (!member) {
            return;
        }
        member.read = Math.max(member.read, read);
        member.got = Math.max(member.got, got);
        if (user == this.book.myId) {
            chat.read = Math.max(chat.read, read);
            chat.unread = unread === undefined ? chat.unread : unread;
        } else {
            this.host.emit("marks", chat);
        }
        this.host.emit("chats");
    }
}
