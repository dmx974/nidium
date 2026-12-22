/* A client of the hub that lives in the process of the hub: a bot speaks the protocol of the application */

import type { Activity, MediaKind, Message, Request, ServerEvent } from "../protocol/types.ts";
import type { Hub } from "../hub/hub.ts";
import type { Session } from "../hub/session.ts";
import type { User } from "../hub/state.ts";
import { LIMITS, UPLOAD, pack } from "../protocol/wire.ts";

type Said = Partial<Omit<Extract<Request, { t: "send" }>, "t" | "chat" | "cid">>;

export class Agent {
    private readonly session: Session;
    private readonly uploads = new Map<string, (id: string) => void>();
    private count = 0;

    constructor(private readonly hub: Hub, readonly user: User, private readonly hears: (chat: string, m: Message) => void) {
        this.session = hub.connect({ send: (data) => this.receive(data), trusted: true });
        this.session.user = user;
        user.online.add(this.session);
    }

    send(chat: string, said: Said): void {
        this.request({ t: "send", chat, cid: this.newId(), kind: "text", text: "", ...said });
    }

    react(chat: string, seq: number, e: string): void {
        this.request({ t: "react", chat, seq, e });
    }

    /* Reads what was said, then is seen doing something */
    begin(chat: string, m: Message | null, what: Activity): void {
        if (m) {
            this.request({ t: "mark", chat, read: m.seq, got: m.seq });
        }
        this.request({ t: "typing", chat, what });
    }

    /* Reads, writes for as long as it would take, and sends */
    answer(chat: string, m: Message, text: string, reply?: number): void {
        const reading = 350 + Math.random() * 500;
        const writing = Math.min(2600, 500 + text.length * 22);
        setTimeout(() => this.begin(chat, m, "text"), reading);
        setTimeout(() => this.send(chat, { text, reply }), reading + writing);
    }

    /* Gives a file to the server, and its id once it's there */
    upload(kind: MediaKind, bytes: Uint8Array): Promise<string> {
        const up = this.newId();
        return new Promise((done) => {
            this.uploads.set(up, done);
            for (let off = 0; off < bytes.length; off += LIMITS.chunk) {
                const part = bytes.subarray(off, off + LIMITS.chunk);
                this.session.receive(pack(UPLOAD, { up, off, total: bytes.length, kind }, part));
            }
        });
    }

    private newId(): string {
        return ["b" + this.user.id, this.hub.now().toString(36), (this.count++).toString(36)].join("-");
    }

    private request(request: Request): void {
        this.session.receive(JSON.stringify(request));
    }

    private receive(data: string | ArrayBuffer): void {
        if (typeof data != "string") {
            return;
        }
        const event = JSON.parse(data) as ServerEvent;
        if (event.t == "up" && event.id) {
            this.uploads.get(event.up)?.(event.id);
            this.uploads.delete(event.up);
        } else if (event.t == "msg" && event.m.from != this.user.id) {
            setTimeout(() => this.hears(event.chat, event.m), 0);
        }
    }
}
