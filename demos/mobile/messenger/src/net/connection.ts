/* The connection, and its return: it's tried again after half a second, then 1, 2, 4... 20 at most */

import type { Connect, Transport } from "./transport.ts";

/* "off": nobody asked for it. "refused": the server answered, and doesn't want this account */
export type ConnectionState = "off" | "connecting" | "online" | "waiting" | "refused";

export interface ConnectionEvents {
    open(): void;
    message(data: string | ArrayBuffer): void;
    state(state: ConnectionState): void;
    /* Something to say now and then, so that both sides know the other is there */
    beat(): void;
}

const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 20000;
/* A server that never answers is one that isn't there */
const ANSWER_MS = 8000;
const BEAT_MS = 20000;
const SILENCE_MS = 45000;

export class Connection {
    state: ConnectionState = "off";
    /* When it's tried again */
    retryAt = 0;
    private tries = 0;
    private transport: Transport | null = null;
    /* What an older transport still says isn't listened to */
    private turn = 0;
    private timer: number | undefined;
    private beating: number | undefined;
    private heard = 0;

    constructor(private readonly url: string, private readonly connect: Connect, private readonly events: ConnectionEvents) {}

    open(): void {
        clearTimeout(this.timer);
        this.setState("connecting");

        const turn = ++this.turn;
        const current = (fn: () => void) => () => {
            if (turn == this.turn) {
                fn();
            }
        };
        this.timer = setTimeout(current(() => this.lost()), ANSWER_MS);
        try {
            this.transport = this.connect(this.url, {
                open: current(() => this.events.open()),
                message: (data) => {
                    if (turn == this.turn) {
                        this.heard = Date.now();
                        this.events.message(data);
                    }
                },
                close: current(() => this.lost())
            });
        } catch (e) {
            console.error("[tern] " + (e as Error).message);
            this.lost();
        }
    }

    send(data: string | ArrayBuffer): void {
        this.transport?.send(data);
    }

    /* The server knows this client, and told it everything */
    ready(): void {
        clearTimeout(this.timer);
        this.tries = 0;
        this.heard = Date.now();
        this.beating = setInterval(() => {
            if (Date.now() - this.heard > SILENCE_MS) {
                this.lost();
            } else {
                this.events.beat();
            }
        }, BEAT_MS);
        this.setState("online");
    }

    /* Now, not at the end of the delay */
    retry(): void {
        if (this.state == "waiting" || this.state == "refused") {
            this.tries = 0;
            this.open();
        }
    }

    stop(state: "off" | "refused" = "off"): void {
        this.release();
        this.setState(state);
    }

    lost(): void {
        this.release();
        const delay = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.tries++);
        /* Not all the clients at the same time */
        const wait = delay * (0.8 + Math.random() * 0.4);
        this.retryAt = Date.now() + wait;
        this.timer = setTimeout(() => this.open(), wait);
        this.setState("waiting");
    }

    private release(): void {
        this.turn++;
        clearTimeout(this.timer);
        clearInterval(this.beating);
        try {
            this.transport?.close();
        } catch (e) {
            /* It was closed */
        }
        this.transport = null;
    }

    private setState(state: ConnectionState): void {
        this.state = state;
        this.events.state(state);
    }
}
