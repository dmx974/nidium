/* The pictures and the voices, read from the server by parts of 64 KB, one file after the other. The last ones stay
   on the disk. */

import type { Request } from "../protocol/types.ts";
import type { Shelf } from "./shelf.ts";
import { DOWNLOAD, unpack } from "../protocol/wire.ts";

const KEPT_FILES = 40;
/* The id of a file this client has and the server doesn't yet */
const LOCAL = "local:";

interface Download {
    id: string;
    offset: number;
    parts: Uint8Array | null;
}

export interface FileEvents {
    request(request: Request): void;
    /* |ratio| of the file is here; 1 when it's whole */
    progress(id: string, ratio: number): void;
}

export class Files {
    private readonly files = new Map<string, ArrayBuffer>();
    private readonly ratios = new Map<string, number>();
    private queue: Download[] = [];
    private current: Download | null = null;
    private online = false;

    constructor(private readonly shelf: Shelf, private readonly events: FileEvents) {}

    /* The bytes when they are here. Otherwise they are asked for, and |progress| tells when they come */
    get(id: string): ArrayBuffer | null {
        const file = this.files.get(id) || this.restore(id);
        if (!file && !this.ratios.has(id) && !id.startsWith(LOCAL)) {
            this.ratios.set(id, 0);
            this.queue.push({ id, offset: 0, parts: null });
            this.next();
        }
        return file;
    }

    ratio(id: string): number {
        return this.files.has(id) ? 1 : this.ratios.get(id) || 0;
    }

    private restore(id: string): ArrayBuffer | null {
        const bytes = this.shelf.readBytes("file:" + id);
        if (bytes) {
            this.files.set(id, bytes);
        }
        return bytes;
    }

    /* {{{ What this client sends */

    /* Keeps the file of a message that waits to leave. Returns its id until the server names it */
    addLocal(cid: string, bytes: ArrayBuffer): string {
        const id = LOCAL + cid;
        this.files.set(id, bytes);
        this.shelf.write("file:" + id, bytes);
        return id;
    }

    rename(from: string, to: string): void {
        const bytes = this.get(from);
        if (bytes) {
            this.keep(to, bytes);
        }
        this.removeLocal(from);
    }

    removeLocal(id: string): void {
        if (id.startsWith(LOCAL)) {
            this.files.delete(id);
            this.shelf.remove("file:" + id);
        }
    }

    /* }}} */
    /* {{{ What it reads */

    setOnline(online: boolean): void {
        this.online = online;
        if (online) {
            this.next();
        } else if (this.current) {
            /* It goes on from where it was */
            this.queue.push(this.current);
            this.current = null;
        }
    }

    receive(data: ArrayBuffer): void {
        const frame = unpack(data);
        const file = this.current;
        if (!file || frame?.type != DOWNLOAD || frame.header.id !== file.id || frame.header.off !== file.offset) {
            return;
        }
        file.parts ||= new Uint8Array(Number(frame.header.total));
        file.parts.set(frame.bytes, file.offset);
        file.offset += frame.bytes.length;

        if (file.offset < file.parts.length) {
            this.ratios.set(file.id, file.offset / file.parts.length);
            this.ask(file);
        } else {
            this.keep(file.id, file.parts.buffer as ArrayBuffer);
            this.current = null;
            this.next();
        }
        this.events.progress(file.id, this.ratio(file.id));
    }

    /* The server doesn't have the current one */
    refused(): void {
        this.current = null;
        this.next();
    }

    private next(): void {
        /* The last one that was asked is the one somebody looks at */
        const file = this.online && !this.current ? this.queue.pop() : undefined;
        if (file) {
            this.current = file;
            this.ask(file);
        }
    }

    private ask(file: Download): void {
        this.events.request({ t: "get", id: file.id, off: file.offset });
    }

    private keep(id: string, bytes: ArrayBuffer): void {
        this.files.set(id, bytes);
        this.shelf.write("file:" + id, bytes);
        const kept = (this.shelf.readJson<string[]>("files") || []).filter((other) => other != id).concat(id);
        for (const old of kept.splice(0, Math.max(0, kept.length - KEPT_FILES))) {
            this.shelf.remove("file:" + old);
        }
        this.shelf.write("files", kept);
    }

    /* Forgets a file, on the disk too: it's asked again the next time */
    forget(id: string): void {
        this.files.delete(id);
        this.ratios.delete(id);
        this.shelf.remove("file:" + id);
    }

    /* }}} */
}
