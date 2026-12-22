/* The people and the chats this client knows, kept on the disk: they are there before the server is */

import type { Person } from "../protocol/types.ts";
import type { Shelf } from "./shelf.ts";
import { Chat, type SavedChat } from "./chat.ts";

interface SavedAccount {
    /* null for a device that was just linked: it only has its secret */
    me: Person | null;
    token: string;
    people: Person[];
    chats: string[];
}

const SAVE_MS = 1200;

export class Book {
    me: Person | null = null;
    /* The secret of the account: whoever has it is this person for the server */
    token = "";
    readonly people = new Map<string, Person>();
    readonly chats = new Map<string, Chat>();
    private readonly changed = new Set<Chat>();
    private saving: number | undefined;

    constructor(private readonly shelf: Shelf) {
        const saved = shelf.readJson<SavedAccount>("me");
        if (!saved) {
            return;
        }
        this.me = saved.me;
        this.token = saved.token;
        this.meet(saved.people);
        this.everybodyLeft();
        for (const id of saved.chats) {
            const chat = shelf.readJson<SavedChat>("chat:" + id);
            if (chat) {
                this.chats.set(id, Chat.restore(chat));
            }
        }
    }

    /* {{{ People */

    get myId(): string {
        return this.me ? this.me.id : "";
    }

    meet(people: Person[]): void {
        for (const person of people) {
            this.people.set(person.id, person);
            if (person.id == this.myId) {
                this.me = person;
            }
        }
    }

    /* Nobody can be seen without the server, but the bots, who never leave */
    everybodyLeft(): void {
        for (const person of this.people.values()) {
            person.on = person.bot;
        }
    }

    /* Who a direct chat is with: oneself, in the notes to oneself */
    other(chat: Chat): Person | null {
        if (chat.kind != "direct") {
            return null;
        }
        const id = [...chat.members.keys()].find((member) => member != this.myId);
        return id ? this.people.get(id) || null : this.me;
    }

    /* }}} */
    /* {{{ Chats */

    title(chat: Chat): string {
        if (chat.kind != "direct") {
            return chat.title;
        }
        const other = this.other(chat);
        return !other ? "Someone" : other.id == this.myId ? "Notes to self" : other.nick;
    }

    color(chat: Chat): number {
        return chat.kind == "direct" ? this.other(chat)?.color || 0 : chat.color;
    }

    isOwner(chat: Chat): boolean {
        return chat.kind == "direct" || chat.owner == this.myId;
    }

    canWrite(chat: Chat): boolean {
        return chat.kind != "channel" || this.isOwner(chat);
    }

    /* The pinned ones, then the ones where something was said last */
    sorted(archived: boolean): Chat[] {
        const when = (chat: Chat): number => chat.latest?.at || 0;
        return [...this.chats.values()]
            .filter((chat) => chat.arch == archived)
            .sort((a, b) => b.pin - a.pin || when(b) - when(a));
    }

    remove(id: string): void {
        this.chats.delete(id);
        this.shelf.remove("chat:" + id);
        this.touch();
    }

    /* }}} */

    /* Saves the account, and |chat|, in a moment */
    touch(chat?: Chat): void {
        if (chat) {
            this.changed.add(chat);
        }
        this.saving ??= setTimeout(() => this.save(), SAVE_MS);
    }

    save(): void {
        clearTimeout(this.saving);
        this.saving = undefined;
        if (!this.me) {
            return;
        }
        const account: SavedAccount = {
            me: this.me, token: this.token, people: [...this.people.values()], chats: [...this.chats.keys()]
        };
        this.shelf.write("me", account);
        for (const chat of this.changed) {
            if (this.chats.has(chat.id)) {
                this.shelf.write("chat:" + chat.id, chat.save());
            }
        }
        this.changed.clear();
    }
}
