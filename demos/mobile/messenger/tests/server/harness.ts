/* What the tests of the server share: checks that are counted, clients that are the one of the application */

import type { Chat } from "../../src/net/chat.ts";
import type { Message } from "../../src/protocol/types.ts";
import { Client } from "../../src/net/client.ts";

const port = Number((process.argv.find((arg) => arg.startsWith("--port=")) || "--port=9411").slice(7));
export const SERVER = `ws://127.0.0.1:${port}/`;

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

let failures = 0;
export const failed = (): number => failures;

export function ok(what: string, good: boolean, detail: string | number = ""): void {
    failures += good ? 0 : 1;
    console.log((good ? "ok   " : "FAIL ") + what + (detail === "" ? "" : `  (${detail})`));
}

/* Whether |fn| says yes before |ms| */
export async function until(fn: () => unknown, ms = 8000): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) {
        if (fn()) {
            return true;
        }
    }
    return false;
}

/* What each person has on their disk: an application that is started again finds it */
const disks = new Map<string, Map<string, string | ArrayBuffer>>();

export function open(nick: string): Client {
    const store = disks.get(nick) || new Map<string, string | ArrayBuffer>();
    disks.set(nick, store);
    return openWith(nick, store);
}

export function openWith(nick: string, store: Map<string, string | ArrayBuffer>): Client {
    const client = new Client({ url: SERVER, nick, store });
    client.start();
    return client;
}

/* The whole chat, read again from the server */
export async function history(client: Client, chat: Chat): Promise<Message[]> {
    chat.forgetMessages();
    for (let seq = 1; seq <= chat.last; seq += 50) {
        client.readPage(chat, seq);
    }
    await until(() => chat.messages.size >= chat.last);
    return [...chat.messages.values()].sort((a, b) => a.seq - b.seq);
}

export interface Crew {
    ada: Client;
    ben: Client;
    cleo: Client;
}
