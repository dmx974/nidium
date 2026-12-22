/*
    The messenger itself, without a socket nor a disk. server.ts gives it WebSocket clients and files; the demo mode of
    the application runs the same hub in its own process, with a store that forgets.

    What lasts is an operation: a JSON line appended to a log, then applied. A message is acknowledged once its line is
    written, so a server that was killed comes back with everything it had acknowledged.
*/

import type { ServerEvent } from "../protocol/types.ts";
import type { Account, ChatSeed, NewEntry, Operation, Room, User } from "./state.ts";
import type { Message } from "../protocol/types.ts";
import { LIMITS } from "../protocol/wire.ts";
import { refuse } from "./checks.ts";
import { Links } from "./links.ts";
import { Session, type SessionOptions } from "./session.ts";
import { State } from "./state.ts";

export interface HubStore {
    /* false when it can't be written */
    append(line: string): boolean;
    putFile(id: string, parts: Uint8Array[]): boolean;
    readFile(id: string, offset: number, length: number): ArrayBuffer | null;
}

export interface HubOptions {
    store: HubStore;
    /* A string nobody can guess: the name of a file, the secret of an account */
    random(): string;
    now?(): number;
    /* Where another device finds this server (host:port), nowhere when it only listens to its own machine */
    addresses?(): string[];
    log?(text: string): void;
}

/* A client that says nothing for that long is gone: its system didn't tell */
const SILENCE = 70000;

export class Hub {
    readonly state = new State();
    readonly store: HubStore;
    readonly random: () => string;
    readonly now: () => number;
    readonly log: (text: string) => void;
    readonly sessions = new Set<Session>();
    readonly links: Links;
    readonly addresses: () => string[];
    /* A new account: the bots say hello */
    onuser: ((user: User) => void) | null = null;
    private logBytes = 0;

    constructor(options: HubOptions) {
        this.store = options.store;
        this.random = options.random;
        this.now = options.now || Date.now;
        this.log = options.log || (() => {});
        this.addresses = options.addresses || (() => []);
        this.links = new Links(this);
    }

    /* {{{ The log */

    /* Reads what the log had. Returns how many lines couldn't be (the last one, when the server was killed) */
    replay(lines: string[]): number {
        let unreadable = 0;
        for (const line of lines) {
            if (!line) {
                continue;
            }
            this.logBytes += line.length + 1;
            try {
                this.state.apply(JSON.parse(line) as Operation);
            } catch (e) {
                unreadable++;
                this.log("log: " + (e as Error).message);
            }
        }
        return unreadable;
    }

    /* Written, then applied: an operation that can't be written never happened */
    commit(op: Operation): void {
        const line = JSON.stringify(op) + "\n";
        if (this.logBytes + line.length > LIMITS.log) {
            refuse("full", "the history of the server is full");
        }
        if (!this.store.append(line)) {
            refuse("disk", "the server can't write its history");
        }
        this.logBytes += line.length;
        this.state.apply(op);
    }

    /* }}} */
    /* {{{ Telling */

    send(user: User, event: ServerEvent): void {
        for (const session of user.online) {
            session.send(event);
        }
    }

    /* The same text for everyone in the chat, but |except|: a session, or a person on all their devices */
    tell(room: Room, event: ServerEvent, except?: Session | User): void {
        const text = JSON.stringify(event);
        for (const id of room.members.keys()) {
            for (const session of this.state.users.get(id)?.online || []) {
                if (session !== except && session.user !== except) {
                    session.raw(text);
                }
            }
        }
    }

    /* A chat, as each of its members sees it, with the people they may not know */
    introduce(room: Room): void {
        const people = [...room.members.keys()].map((id) => this.state.person(this.state.users.get(id)!));
        for (const seat of room.members.values()) {
            const user = this.state.users.get(seat.u);
            if (user?.online.size) {
                const chat = this.state.info(room, seat);
                this.send(user, { t: "chat", chat, people, ...this.state.changes(room, -1) });
            }
        }
    }

    presence(user: User): void {
        const { on, seen } = this.state.person(user);
        for (const other of this.acquaintances(user)) {
            if (other !== user) {
                this.send(other, { t: "presence", user: user.id, on, seen });
            }
        }
    }

    /* Everybody in the chats of |user|, who is one of them */
    acquaintances(user: User): Set<User> {
        const all = new Set([user]);
        for (const id of user.chats) {
            for (const other of this.state.chats.get(id)!.members.keys()) {
                all.add(this.state.users.get(other)!);
            }
        }
        return all;
    }

    /* }}} */
    /* {{{ What makes accounts, chats and messages */

    createUser(nick: string, about: Partial<Pick<Account, "color" | "about" | "bot" | "device">> = {}): User {
        const id = this.state.newUserId();
        this.commit({
            op: "user",
            u: { id, nick, color: 0, about: "", bot: false, token: this.random(), at: this.now(), ...about }
        });
        return this.state.users.get(id)!;
    }

    createChat(seed: Partial<ChatSeed> & Pick<ChatSeed, "kind" | "title" | "members">): Room {
        const id = this.state.newChatId();
        this.commit({ op: "chat", c: { id, about: "", color: 0, at: this.now(), ...seed } });
        return this.state.chats.get(id)!;
    }

    /* Adds a message, whoever writes it. Its author's session is told another way (|except|) */
    post(room: Room, entry: Omit<NewEntry, "at"> & { at?: number }, except?: Session): Message {
        this.commit({ op: "msg", c: room.id, m: { ...entry, at: entry.at || this.now() } });
        const message = this.state.message(room, this.state.last(room))!;
        this.tell(room, { t: "msg", chat: room.id, m: message }, except);
        return message;
    }

    addMember(room: Room, user: User, quietly = false): void {
        if (room.members.has(user.id)) {
            return;
        }
        this.commit({ op: "join", c: room.id, u: user.id, role: "member" });
        if (!quietly) {
            this.post(room, { from: user.id, kind: "service", text: user.nick + " joined" });
        }
        this.introduce(room);
    }

    /* }}} */

    connect(options: SessionOptions): Session {
        const session = new Session(this, options);
        this.sessions.add(session);
        return session;
    }

    /* Ends the sessions nothing is heard of */
    sweep(silence = SILENCE): void {
        for (const session of [...this.sessions]) {
            if (!session.trusted && this.now() - session.heard > silence) {
                session.end();
            }
        }
    }
}
