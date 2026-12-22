/*
    The chat that is open, and what the person does in it. The router says which one it is: whatever opens a chat pushes its
    path, and the way back closes it.
*/

import { chatPath, useAppRouter } from "./router.ts";
import { entryKey, findEntry, viewOf } from "./rows.ts";
import { useSession, type Session } from "./session.ts";
import { useAppStore, type AppStore } from "./store.ts";
import { summary } from "./chat/bubble-layout.ts";
import { playSound } from "./audio/sounds.ts";
import { isDraft, type Chat, type Entry } from "./net/chat.ts";
import type { Recording } from "./audio/recorder.ts";
import type { PictureFile } from "./media/picture-file.ts";
import type { Activity, Message } from "./protocol/types.ts";

const SYNC_MS = 40;

export class Conversation {
    chat: Chat | null = null;
    /* It's the screen that is seen: what comes is read at once */
    isOpen = false;
    private syncing: number | undefined;
    /* The voice that plays as soon as its file is here */
    private awaited: Entry | null = null;

    constructor(private readonly session: Session, private readonly store: AppStore) {
        for (const name of ["chats", "marks", "pins", "typing", "person", "state", "reset", "page"] as const) {
            session.on(name, () => this.syncSoon());
        }
        session.on("left", (chat) => {
            if (chat === this.chat) {
                this.show("");
                useAppRouter().replace("/");
            }
        });
        session.on("file", (id) => this.fileCame(id));
        session.on("client", () => this.show(""));
    }

    /* {{{ Opening */

    /* |id| is "" when no chat is on the screen: the last one stays while it slides away */
    show(id: string): void {
        const chat = this.session.client?.chats.get(id) || null;
        this.isOpen = !!chat;
        if (!this.session.client) {
            this.chat = null;
        }
        if (chat && chat !== this.chat) {
            this.session.client?.setTyping(chat, "");
            this.chat = chat;
            this.store.setQuoted(null);
            /* The messages of a pin are read as the others */
            const pin = chat.pins[chat.pins.length - 1];
            if (pin && !chat.messages.has(pin)) {
                this.session.client?.readPage(chat, pin);
            }
        }
        this.sync();
    }

    /* The direct chat with somebody, made if it isn't there */
    async openDirect(user: string): Promise<void> {
        const answer = await this.client.ask({ t: "create", kind: "direct", members: [user] });
        this.open(answer.chat);
    }

    open(id: string): void {
        const router = useAppRouter();
        /* In the place of the screen it was chosen in: back doesn't lead there */
        if (router.path.value != "/") {
            router.replace(chatPath(id));
        } else {
            router.push(chatPath(id));
        }
    }

    private syncSoon(): void {
        this.syncing ??= setTimeout(() => this.sync(), SYNC_MS);
    }

    private sync(): void {
        clearTimeout(this.syncing);
        this.syncing = undefined;
        const { client } = this.session;
        this.store.chat = client && this.chat ? viewOf(client, this.chat) : null;
    }

    /* }}} */
    /* {{{ Writing */

    private get client(): NonNullable<Session["client"]> {
        const { client } = this.session;
        if (!client) {
            throw new Error("not connected");
        }
        return client;
    }

    /* Answers to what is quoted, or changes it */
    write(text: string): void {
        const { quoted } = this.store, { chat } = this;
        const entry = quoted ? chat?.messages.get(quoted.seq) : undefined;
        this.store.setQuoted(null);
        if (!chat || !text.trim()) {
            return;
        }
        if (quoted?.kind == "edit" && entry) {
            this.client.edit(chat, entry, text.trim());
        } else {
            this.client.post(chat, { text: text.trim(), reply: entry });
        }
    }

    sendPicture({ bytes, w, h, thumb }: PictureFile, text = ""): void {
        if (this.chat) {
            this.client.post(this.chat, { text, file: { kind: "photo", bytes, media: { w, h, thumb } } });
        }
    }

    sendVoice({ file, seconds, wave }: Recording): void {
        if (this.chat) {
            this.client.post(this.chat, { file: { kind: "voice", bytes: file, media: { dur: seconds, wave } } });
        }
    }

    setTyping(what: Activity): void {
        if (this.chat) {
            this.session.client?.setTyping(this.chat, what);
        }
    }

    /* }}} */
    /* {{{ A message */

    find(key: string): Entry | undefined {
        return this.chat ? findEntry(this.chat, key) : undefined;
    }

    quote(entry: Entry, kind: "reply" | "edit"): void {
        if (!isDraft(entry) && this.chat) {
            const author = this.client.book.people.get(entry.from)?.nick || "Someone";
            this.store.setQuoted({
                kind, seq: entry.seq, title: kind == "edit" ? "Edit message" : "Reply to " + author,
                text: kind == "edit" ? entry.text : summary(entry)
            });
        }
    }

    react(message: Message, emoji: string): void {
        if (this.chat) {
            this.client.react(this.chat, message, emoji);
            playSound("react", this.store.sound);
        }
    }

    pin(message: Message): void {
        if (this.chat) {
            this.client.pin(this.chat, message, !this.chat.pins.includes(message.seq));
        }
    }

    remove(entry: Entry): void {
        if (isDraft(entry)) {
            this.client.cancelPost(entry);
        } else if (this.chat) {
            this.client.remove(this.chat, entry);
        }
    }

    forward(message: Message, to: string): void {
        const target = this.client.chats.get(to);
        if (target && this.chat) {
            const from = this.client.book.people.get(message.from)?.nick || "Someone";
            this.client.post(target, { forward: { message, chat: this.chat.id, from } });
            this.open(to);
        }
    }

    playVoice(entry: Entry): void {
        const { media } = entry, file = media && this.client.files.get(media.id);
        this.awaited = file ? null : entry;
        if (file) {
            this.session.player.toggle(entryKey(entry), file, media.dur || 0);
        }
    }

    private fileCame(id: string): void {
        const entry = this.awaited;
        if (entry?.media?.id == id && this.isOpen && this.session.client?.files.ratio(id) == 1) {
            this.playVoice(entry);
        }
    }

    /* }}} */

    /* The list shows everything up to |index| */
    seen(index: number): void {
        if (this.chat && this.isOpen) {
            this.session.client?.markRead(this.chat, Math.min(index, this.chat.last));
        }
    }
}

let conversation: Conversation | null = null;
export const useConversation = (): Conversation => conversation ||= new Conversation(useSession(), useAppStore());
