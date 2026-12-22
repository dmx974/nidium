/*
    One person, connected to one server (or to the one of the demo mode). It owns the client, and keeps the list of the
    chats of the store like the ones of the client: several changes in a row are written once.
*/

import OS from "OS";
import { rowOf } from "./rows.ts";
import { useAppStore, type AppStore, type Mode } from "./store.ts";
import { openStorage } from "./launch.ts";
import { VoicePlayer } from "./audio/player.ts";
import { playSound } from "./audio/sounds.ts";
import { Pictures } from "./media/pictures.ts";
import { Client, type ClientEvents } from "./net/client.ts";
import { Emitter } from "./net/emitter.ts";
import { linkDevice, urlOf, type Invitation } from "./net/linking.ts";
import { startLocalServer, type LocalServer } from "./net/local.ts";
import type { Chat } from "./net/chat.ts";
import type { KeyValue } from "./net/shelf.ts";

/* The ones of the client, whichever client it is, and what the interface needs with them */
export type SessionEvents = ClientEvents & {
    client: [client: Client | null];
    picture: [id: string];
    /* The list of the messages goes to one of them, once its chat is there */
    jump: [chat: string, seq: number];
    /* A reaction was given there */
    burst: [emoji: string, x: number, y: number];
};

const ROWS_MS = 60;

/* What the other devices of the same person call this one */
const DEVICE = { ios: "iPhone", mac: "Mac", windows: "Windows PC", linux: "Linux PC" }[OS.platform];

export class Session extends Emitter<SessionEvents> {
    client: Client | null = null;
    readonly player = new VoicePlayer();
    pictures: Pictures | null = null;
    readonly storage: KeyValue = openStorage();
    private local: LocalServer | null = null;
    private syncing: number | undefined;
    private counting: number | undefined;

    constructor(private readonly store: AppStore) {
        super();
    }

    /* {{{ In and out */

    enter(mode: Exclude<Mode, "none">): void {
        this.leave();
        const { nick, server, color } = this.store;
        const demo = mode == "demo";
        this.local = demo ? startLocalServer() : null;
        const client = new Client({
            url: demo ? "demo" : urlOf(server), nick, color, device: DEVICE,
            store: demo ? undefined : this.storage, connect: this.local?.connect
        });
        this.client = client;
        this.pictures = new Pictures(client.files, (id) => this.emit("picture", id));
        this.store.$patch({ mode, refusal: "" });
        this.listen(client);
        this.emit("client", client);
        this.syncRows();
        client.start();
    }

    /* This device becomes one more of the person who shows the code */
    async link(invitation: Invitation): Promise<void> {
        const { server, nick } = await linkDevice(invitation, DEVICE, this.storage);
        this.store.$patch({ server, nick });
        this.enter("server");
    }

    leave(): void {
        this.player.stop();
        this.client?.stop();
        this.client = null;
        this.local?.stop();
        this.local = null;
        clearInterval(this.counting);
        this.store.$patch({ mode: "none", chats: [], archived: [], chat: null, connection: "off" });
        this.emit("client", null);
    }

    /* }}} */

    private listen(client: Client): void {
        const forward = <Name extends keyof ClientEvents>(name: Name): void => {
            client.on(name, (...args) => {
                if (client === this.client) {
                    this.emit(name, ...args as SessionEvents[Name]);
                }
            });
        };
        const names: (keyof ClientEvents)[] = ["state", "added", "sent", "changed", "reset", "page", "marks", "pins", "typing", "chats",
                                               "left", "person", "file", "relinked", "refused"];
        client.on("sent", (_chat, message, draft) => {
            if (message.media && draft.media) {
                this.pictures?.rename("local:" + draft.cid, message.media.id);
            }
        });
        names.forEach(forward);
        client.on("state", () => this.stateChanged(client));
        client.on("added", (chat, entry) => this.announce(client, chat, entry.from));
        for (const name of ["chats", "typing", "person", "marks", "changed"] as const) {
            client.on(name, () => this.syncSoon());
        }
    }

    private stateChanged(client: Client): void {
        const seconds = (): number => Math.max(0, Math.ceil((client.retryAt - Date.now()) / 1000));
        clearInterval(this.counting);
        this.store.$patch({ connection: client.state, refusal: client.refusal?.text || "", retryIn: seconds() });
        if (client.state == "waiting") {
            this.counting = setInterval(() => { this.store.retryIn = seconds(); }, 1000);
        }
        this.syncSoon();
    }

    private announce(client: Client, chat: Chat, from: string): void {
        if (from == client.me) {
            playSound("sent", this.store.sound);
        } else if (!chat.mute && client.online) {
            playSound("received", this.store.sound);
        }
    }

    private syncSoon(): void {
        this.syncing ??= setTimeout(() => this.syncRows(), ROWS_MS);
    }

    private syncRows(): void {
        clearTimeout(this.syncing);
        this.syncing = undefined;
        const { client } = this;
        if (client) {
            this.store.$patch({
                chats: client.book.sorted(false).map((chat) => rowOf(client, chat)),
                archived: client.book.sorted(true).map((chat) => rowOf(client, chat))
            });
        }
    }
}

let session: Session | null = null;
export const useSession = (): Session => session ||= new Session(useAppStore());
