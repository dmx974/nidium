/*
    The demo mode: the server and its bots, in this process. The application can't tell the difference, it speaks the same
    protocol to the same hub (src/hub) without a socket between them. Nothing is kept: it starts anew each time.
*/

import { startBots } from "../bots/index.ts";
import { Hub, type HubStore } from "../hub/hub.ts";
import { paintPostcard } from "../media/painted-postcard.ts";
import type { Connect } from "./transport.ts";

class Memory implements HubStore {
    private readonly files = new Map<string, Uint8Array>();

    append(): boolean {
        return true;
    }

    putFile(id: string, parts: Uint8Array[]): boolean {
        const file = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
        let at = 0;
        for (const part of parts) {
            file.set(part, at);
            at += part.length;
        }
        this.files.set(id, file);
        return true;
    }

    readFile(id: string, offset: number, length: number): ArrayBuffer | null {
        const file = this.files.get(id);
        return file ? file.slice(offset, offset + length).buffer : null;
    }
}

const randomName = (): string => Array.from({ length: 4 }, () => Math.floor(Math.random() * 2 ** 32).toString(16)).join("");

export interface LocalServer {
    connect: Connect;
    stop(): void;
}

export function startLocalServer(): LocalServer {
    const hub = new Hub({ store: new Memory(), random: randomName, log: (text) => console.error("[tern] " + text) });
    const stop = startBots(hub, { paint: paintPostcard, lively: true });

    return {
        stop,
        connect: (_url, events) => {
            /* Never in the call itself, as a socket */
            const later = (fn: () => void): void => void setTimeout(fn, 0);
            const session = hub.connect({
                send: (data) => later(() => events.message(data)),
                close: () => later(events.close),
                trusted: true
            });
            later(events.open);
            return { send: (data) => later(() => session.receive(data)), close: () => session.close() };
        }
    };
}
