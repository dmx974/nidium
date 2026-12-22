/*
    One client of the hub, whatever connects it: a WebSocket, the application in its demo mode, a bot. It reads what the
    client sends, checks it, and answers what it refuses.
*/

import type { Message, MediaKind, Refusal, ServerEvent } from "../protocol/types.ts";
import type { Hub } from "./hub.ts";
import type { Room, Seat, User } from "./state.ts";
import { LIMITS, UPLOAD, sniff, unpack } from "../protocol/wire.ts";
import { Bucket, Refused, isId, isInt, isRecord, refuse, type Fields } from "./checks.ts";
import { handlers } from "./handlers/index.ts";

export interface SessionOptions {
    send(data: string | ArrayBuffer): void;
    /* Ends the connection */
    close?(): void;
    /* One of ours (a bot): no limit on how fast it goes */
    trusted?: boolean;
}

interface Upload {
    total: number;
    kind: MediaKind;
    size: number;
    parts: Uint8Array[];
}

/* How many requests that aren't ones before the connection is closed */
const STRIKES = 8;

export class Session {
    readonly trusted: boolean;
    user: User | null = null;
    /* Which of the devices of the account it is */
    device = "";
    heard: number;
    private closed = false;
    private strikes = 0;
    private readonly uploads = new Map<string, Upload>();
    private readonly requests = new Bucket(60, 240);
    private readonly bytes = new Bucket(4e6, 16e6);
    readonly posts = new Bucket(12, 60);
    readonly typing = new Bucket(3, 6);
    /* The accounts a connection can make: a nickname each */
    readonly names = new Bucket(0.05, 4);

    constructor(readonly hub: Hub, private readonly options: SessionOptions) {
        this.trusted = !!options.trusted;
        this.heard = hub.now();
    }

    send(event: ServerEvent): void {
        this.raw(JSON.stringify(event));
    }

    raw(data: string | ArrayBuffer): void {
        if (!this.closed) {
            this.options.send(data);
        }
    }

    receive(data: unknown): void {
        if (this.closed) {
            return;
        }
        this.heard = this.hub.now();
        let request: Fields = {};
        try {
            const wait = this.trusted ? 0 : this.requests.take(this.heard);
            if (typeof data == "string") {
                request = parse(data);
                this.limit(wait);
                this.handle(request);
            } else {
                this.limit(wait);
                this.receiveFile(data);
            }
        } catch (e) {
            this.refused(e, request);
        }
    }

    end(): void {
        if (!this.closed) {
            this.close();
            this.options.close?.();
        }
    }

    /* The connection is gone */
    close(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        this.uploads.clear();
        this.hub.sessions.delete(this);

        const user = this.user;
        user?.online.delete(this);
        if (user && !user.online.size && !user.bot) {
            try {
                this.hub.commit({ op: "seen", u: user.id, at: this.hub.now() });
            } catch (e) {
                /* A disk that is full keeps nobody from leaving */
                this.hub.log("seen: " + (e as Error).message);
            }
            this.hub.presence(user);
        }
    }

    /* {{{ What the handlers ask */

    /* Refuses a request that comes too soon: |wait| is what a bucket answered */
    limit(wait: number): void {
        if (wait && !this.trusted) {
            throw new Refused("rate", "too fast", wait);
        }
    }

    get me(): User {
        return this.user || refuse("hello", "say hello first");
    }

    /* A chat this user is in */
    chat(id: unknown): { room: Room; seat: Seat } {
        const room = typeof id == "string" ? this.hub.state.chats.get(id) : undefined;
        const seat = room?.members.get(this.me.id);
        return room && seat ? { room, seat } : refuse("chat", "you aren't in this chat");
    }

    message(room: Room, seq: unknown): Message {
        const message = isInt(seq, 1, 1e9) ? this.hub.state.message(room, seq) : null;
        return message && message.kind != "deleted" ? message : refuse("gone", "this message isn't there anymore");
    }

    /* }}} */

    private handle(request: Fields): void {
        const type = String(request.t);
        const handler = Object.prototype.hasOwnProperty.call(handlers, type) ? handlers[type] : null;
        if (!handler) {
            refuse("bad", "unknown message");
        }
        if (!this.user && type != "hello" && type != "ping" && type != "link") {
            refuse("hello", "say hello first");
        }
        handler(this, request);
    }

    private refused(error: unknown, request: Fields): void {
        let why = error as Refused;
        if (!(error instanceof Refused)) {
            this.hub.log("error: " + error + "\n" + (error as Error).stack);
            why = new Refused("server", "the server failed");
        }

        const answer: Refusal = { t: "err", code: why.code, text: why.message };
        if (why.wait) answer.wait = why.wait;
        if (isId(request.cid)) answer.cid = request.cid;
        if (isInt(request.q, 0, 1e9)) answer.q = request.q;
        if (typeof request.t == "string") answer.of = request.t.slice(0, 16);
        this.send(answer);

        /* What isn't a client of ours doesn't stay */
        if ((why.code == "bad" || why.code == "big") && ++this.strikes >= STRIKES) {
            this.end();
        }
    }

    /* {{{ Files: { up, off, total, kind } and the bytes, one part after the other */

    private receiveFile(data: unknown): void {
        const me = this.me;
        if (!(data instanceof ArrayBuffer) || data.byteLength > LIMITS.chunk + 4096) {
            refuse("big", "this frame is too big");
        }
        const frame = unpack(data);
        const up = frame?.header.up;
        if (!frame || frame.type != UPLOAD || !isId(up)) {
            refuse("bad", "not an upload");
        }
        try {
            this.limit(this.bytes.take(this.hub.now(), frame.bytes.length));
            const file = this.addPart(up, frame.header, frame.bytes);
            if (file.size < file.total) {
                this.send({ t: "up", up, off: file.size });
            } else {
                this.uploads.delete(up);
                this.keepFile(up, file, me);
            }
        } catch (e) {
            if (!(e instanceof Refused)) {
                throw e;
            }
            /* The answer names the file, and the client starts it again or gives it up */
            this.uploads.delete(up);
            this.send({ t: "up", up, code: e.code, text: e.message });
        }
    }

    private addPart(up: string, header: Fields, bytes: Uint8Array): Upload {
        const { off, total, kind } = header;
        if ((kind !== "photo" && kind !== "voice") || !isInt(total, 1, LIMITS[kind])) {
            refuse("big", "this file is too big");
        }
        let file = this.uploads.get(up);
        if (!file) {
            if (this.uploads.size >= 2) {
                refuse("many", "too many files at once");
            }
            file = { total, kind, size: 0, parts: [] };
        }
        if (off !== file.size || total !== file.total || !bytes.length || file.size + bytes.length > total) {
            refuse("order", "the parts of the file don't follow");
        }
        /* A copy: the frame is the one of the socket */
        file.parts.push(bytes.slice());
        file.size += bytes.length;
        this.uploads.set(up, file);
        return file;
    }

    private keepFile(up: string, file: Upload, owner: User): void {
        const { state, store } = this.hub;
        const mime = sniff(file.parts[0]);
        if (!mime || mime.startsWith("audio/") != (file.kind == "voice")) {
            refuse("kind", "this isn't a " + (file.kind == "voice" ? "voice" : "picture"));
        }
        if (state.fileBytes + file.total > LIMITS.media) {
            refuse("full", "the server has no room for this file");
        }
        /* The name of the file is ours: nothing a client says is a path */
        const id = this.hub.random();
        if (!store.putFile(id, file.parts)) {
            refuse("disk", "the server can't write this file");
        }
        state.keepFile({ id, size: file.total, mime }, owner.id);
        this.send({ t: "up", up, off: file.total, id, size: file.total, mime });
    }

    /* }}} */
}

function parse(data: string): Fields {
    if (data.length > LIMITS.frame) {
        refuse("big", "this message is too big");
    }
    let request: unknown;
    try {
        request = JSON.parse(data);
    } catch (e) {
        refuse("bad", "not JSON");
    }
    if (!isRecord(request) || typeof request.t != "string") {
        refuse("bad", "not a message");
    }
    return request;
}
