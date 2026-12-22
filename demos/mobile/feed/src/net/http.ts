/*
    Requests. Few at once and one at a time per server, with a time and a size they can't pass, under a
    name that says what asks and nothing of who. Nothing here writes on the console: an address or a
    header is never in a log.
*/

import { flag } from "../util/options.ts";

export const USER_AGENT = "NewsFeedReader/1.0 (feed reader)";

const AT_ONCE = 5, SPACING = 250, TIMEOUT = 15000, LARGEST = 3e6;
/* An answer of this size tells how fast the network is */
const MEASURED = 200000;

export interface FetchOptions {
    headers?: Record<string, string>;
    /* |body| is an ArrayBuffer */
    binary?: boolean;
    max?: number;
    timeout?: number;
    redirects?: number;
    /* Gets the body as it comes, with |binary| */
    onData?(data: ArrayBuffer, head: Head): void;
}

export interface Head {
    status: number;
    headers: Record<string, string>;
}

export interface Answer<Body> extends Head {
    body: Body;
}

export interface Fetch<Body> {
    answer: Promise<Answer<Body>>;
    stop(): void;
}

/* The constructor with its options, which the types of nidium don't have */
interface HttpEvent { statusCode: number; headers?: Record<string, string>; data?: string | ArrayBuffer }
interface HttpOptions {
    method: string;
    headers: Record<string, string>;
    timeout: number;
    maxRedirects: number;
    eval: boolean;
}
const Http = HTTP as unknown as new (url: string, options: HttpOptions, done: (e: HttpEvent) => void) => HTTP;

const ERRORS: Readonly<Record<number, string>> = { 1: "no answer in time", 6: "redirected", 7: "certificate refused" };

/* As if there were no network: --offline, to see what is kept */
let offline = flag("offline");
let rate = 0;

export function setOffline(value: boolean): void {
    offline = value;
}

export function isOffline(): boolean {
    return offline;
}

/* Bytes per second of the last large answers, 0 before */
export function networkRate(): number {
    return rate;
}

function measure(size: number, milliseconds: number): void {
    if (size < MEASURED || milliseconds <= 0) return;
    const now = size / milliseconds * 1000;
    rate = rate ? rate * 0.6 + now * 0.4 : now;
}

/* Asks at once. An error has a message that can be shown */
export function fetchNow<Body extends string | ArrayBuffer>(url: string, options: FetchOptions = {}): Fetch<Body> {
    const max = options.max || LARGEST, started = performance.now();
    let http: HTTP | undefined, fail: (why: string) => void = () => {};

    const answer = new Promise<Answer<Body>>((resolve, reject) => {
        fail = (why) => reject(new Error(why));
        if (offline) return fail("offline");

        http = new Http(url, {
            method: "GET",
            headers: { "User-Agent": USER_AGENT, ...options.headers },
            timeout: options.timeout || TIMEOUT,
            maxRedirects: options.redirects ?? 4,
            eval: !!options.binary
        }, (e) => {
            const body = e.data ?? "", size = typeof body == "string" ? body.length : body.byteLength;
            measure(size, performance.now() - started);
            if (size > max) return fail("answer too large");
            resolve({ status: e.statusCode, headers: e.headers || {}, body: body as Body });
        });
        let head: Head = { status: 0, headers: {} };
        http.on("headers", (e: HttpEvent) => { head = { status: e.statusCode, headers: e.headers || {} }; });
        http.on("progress", (e: { read: number; data?: string | ArrayBuffer }) => {
            if (e.data instanceof ArrayBuffer) options.onData?.(e.data, head);
            if (e.read > max) {
                fail("answer too large");
                http?.stop();
            }
        });
        http.on("error", (e: { code?: number }) => fail(ERRORS[e.code || 0] || "can't be reached"));
    });
    return {
        answer,
        stop() {
            fail("stopped");
            http?.stop();
        }
    };
}

/* {{{ In turn */
interface Waiting { host: string; start(): Promise<unknown> }

const waiting: Waiting[] = [];
/* When each server can be asked again */
const freeAt = new Map<string, number>();
let running = 0, timer = false;

export function fetchInTurn(url: string, options?: FetchOptions): Promise<Answer<string>> {
    return new Promise((resolve, reject) => {
        waiting.push({
            host: new URL(url).host,
            start: () => fetchNow<string>(url, options).answer.then(resolve, reject)
        });
        next();
    });
}

function next(): void {
    const now = performance.now();

    for (let i = 0; i < waiting.length && running < AT_ONCE; i++) {
        const { host, start } = waiting[i];
        if ((freeAt.get(host) || 0) > now) continue;
        waiting.splice(i--, 1);
        running++;
        freeAt.set(host, Infinity);
        start().finally(() => {
            running--;
            freeAt.set(host, performance.now() + SPACING);
            next();
        });
    }
    if (waiting.length && !timer) {
        timer = true;
        setTimeout(() => {
            timer = false;
            next();
        }, SPACING);
    }
}
/* }}} */
