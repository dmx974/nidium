/*
    The disk of the server: log.jsonl, one JSON operation per line, only appended to, and one file per picture or voice
    in media/. A line is given to the system before the message is acknowledged, so a server that is killed loses
    nothing it confirmed (a machine that loses its power can: the lines aren't forced to the disk).
*/

import type { HubStore } from "../hub/hub.ts";

/* The names of the files are ours, and checked all the same: they come back from the log */
const NAME = /^[0-9a-f]{32}$/;
const encoder = new TextEncoder();

export const newName = (): string => WebSocketServer.randomUUID().replace(/-/g, "");

export class Disk implements HubStore {
    private readonly log: string;
    private readonly media: string;
    /* The last line isn't whole (the server was killed while it wrote): the next one starts on its own */
    private torn = false;

    constructor(directory: string) {
        this.log = directory + "/log.jsonl";
        this.media = directory + "/media/";
        const found = File.statSync(directory + "/media");
        if (!found || !found.isDir) {
            throw new Error(directory + "/media isn't there: make this directory, the history goes next to it");
        }
    }

    readLog(): string[] {
        const found = File.statSync(this.log);
        if (!found || !found.size) {
            return [];
        }
        const text = File.readSync(this.log, { encoding: "utf8" });
        this.torn = !text.endsWith("\n");
        return text.split("\n");
    }

    append(line: string): boolean {
        /* As bytes: writeSync() keeps the low 8 bits of each character of a string */
        const done = this.write(this.log, "a", [encoder.encode((this.torn ? "\n" : "") + line)]);
        this.torn = this.torn && !done;
        return done;
    }

    putFile(id: string, parts: Uint8Array[]): boolean {
        return this.write(this.media + id, "w", parts);
    }

    readFile(id: string, offset: number, length: number): ArrayBuffer | null {
        if (!NAME.test(id)) {
            return null;
        }
        try {
            const file = new File(this.media + id);
            file.openSync("r");
            file.seekSync(offset);
            const bytes = file.readSync(length) as ArrayBuffer;
            file.closeSync();
            return bytes;
        } catch (e) {
            return null;
        }
    }

    /* Removes the files no message has: a client left between the two */
    removeOrphans(isKnown: (id: string) => boolean): void {
        fs.readDir(this.media, (error, found) => {
            for (const { name } of error ? [] : [found].flat()) {
                if (NAME.test(name) && !isKnown(name)) {
                    new File(this.media + name).rm();
                }
            }
        });
    }

    private write(path: string, mode: string, parts: Uint8Array[]): boolean {
        try {
            const file = new File(path);
            file.openSync(mode);
            for (const part of parts) {
                file.writeSync(part.buffer as ArrayBuffer);
            }
            /* Closed each time: what was written leaves the buffers of the process */
            file.closeSync();
            return true;
        } catch (e) {
            console.error("[tern] " + path + ": " + e);
            return false;
        }
    }
}
