/*
    What waits to leave. A message is written here first (and on the disk), then given to the server, one at a time and
    in order. It leaves the outbox when the server acknowledges it, whatever happened between the two: a connection that
    is lost makes it leave again with the same id, and the server knows the ones it has.
*/

import type { Refusal, Request, Uploaded } from "../protocol/types.ts";
import type { Draft } from "./chat.ts";
import type { Files } from "./files.ts";
import type { Shelf } from "./shelf.ts";
import { LIMITS, UPLOAD, pack } from "../protocol/wire.ts";

export interface OutboxEvents {
    request(request: Request): void;
    bytes(data: ArrayBuffer): void;
    /* A draft failed, is tried again, or its file moves (|ratio| of it left) */
    changed(draft: Draft, ratio?: number): void;
}

/* What the server says when it's a matter of time */
const LATER = new Set(["rate", "order", "server", "disk"]);
const RETRY_MS = 600;

let counter = 0;
export const newId = (): string =>
    [Date.now(), Math.floor(Math.random() * 2 ** 42), counter++].map((n) => n.toString(36)).join("-");

export class Outbox {
    drafts: Draft[];
    /* The one the server was given, and didn't acknowledge yet */
    private leaving: Draft | null = null;
    private online = false;
    private pause: number | undefined;

    constructor(private readonly shelf: Shelf, private readonly files: Files, private readonly events: OutboxEvents) {
        this.drafts = shelf.readJson<Draft[]>("outbox") || [];
    }

    setOnline(online: boolean): void {
        this.online = online;
        this.leaving = null;
        clearTimeout(this.pause);
        this.pause = undefined;
        this.flush();
    }

    add(draft: Draft): void {
        this.drafts.push(draft);
        this.save();
        this.flush();
    }

    retry(draft: Draft): void {
        delete draft.failed;
        this.save();
        this.events.changed(draft);
        this.flush();
    }

    /* Takes a draft out: the server has it, or its author doesn't want it anymore */
    take(cid: string | undefined): Draft | null {
        const draft = this.drafts.find((other) => other.cid == cid);
        if (!draft) {
            return null;
        }
        this.drafts = this.drafts.filter((other) => other !== draft);
        this.leaving = this.leaving === draft ? null : this.leaving;
        this.files.removeLocal(draft.media?.id || "");
        this.save();
        this.flush();
        return draft;
    }

    /* {{{ Leaving */

    private flush(): void {
        const draft = this.drafts.find((other) => !other.failed);
        if (!draft || this.leaving || !this.online || this.pause) {
            return;
        }
        this.leaving = draft;
        if (draft.upload) {
            this.uploadFrom(draft, 0);
        } else {
            const { chat, cid, kind, text, media, reply, source } = draft;
            this.events.request({ t: "send", chat, cid, kind, text, media, reply: reply?.seq, fwd: source });
        }
    }

    private uploadFrom(draft: Draft, off: number): void {
        const bytes = this.files.get(draft.media!.id);
        if (!bytes) {
            this.fail(draft, "the file isn't there anymore");
            return;
        }
        const total = bytes.byteLength;
        const part = new Uint8Array(bytes, off, Math.min(LIMITS.chunk, total - off));
        this.events.bytes(pack(UPLOAD, { up: draft.cid, off, total, kind: draft.kind }, part));
        this.events.changed(draft, off / total);
    }

    /* The server has a part of the file, or all of it, or doesn't want it */
    uploaded(answer: Uploaded): void {
        const draft = this.drafts.find((other) => other.cid == answer.up);
        if (!draft?.upload || !draft.media) {
            return;
        }
        if (answer.code) {
            this.refused(draft.cid, answer.code, answer.text || "");
        } else if (answer.id) {
            this.files.rename(draft.media.id, answer.id);
            draft.media.id = answer.id;
            draft.upload = false;
            this.leaving = null;
            this.save();
            this.flush();
        } else {
            this.uploadFrom(draft, answer.off || 0);
        }
    }

    refused(cid: string | undefined, code: string, text: string, wait: Refusal["wait"] = RETRY_MS): void {
        const draft = this.drafts.find((other) => other.cid == cid);
        if (draft && LATER.has(code)) {
            this.leaving = null;
            clearTimeout(this.pause);
            this.pause = setTimeout(() => {
                this.pause = undefined;
                this.flush();
            }, wait + 20);
        } else if (draft) {
            this.fail(draft, text);
        }
    }

    private fail(draft: Draft, why: string): void {
        draft.failed = why || "refused";
        this.leaving = null;
        this.save();
        this.events.changed(draft);
        this.flush();
    }

    /* }}} */

    private save(): void {
        this.shelf.write("outbox", this.drafts);
    }
}
