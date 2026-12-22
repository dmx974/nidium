/* Somebody else's name, a chat one isn't in, and rubbish */

import type { Request, ServerEvent } from "../../src/protocol/types.ts";
import { Client } from "../../src/net/client.ts";
import { UPLOAD, VERSION, pack, type UploadHeader } from "../../src/protocol/wire.ts";
import { SERVER, ok, until } from "./harness.ts";

type Reply = Partial<{ t: string; code: string }>;

/* Sends these as they are, and gives what came back in 700 ms */
function raw(frames: (string | ArrayBuffer)[]): Promise<{ replies: Reply[]; closed: boolean }> {
    return new Promise((done) => {
        const socket = new WebSocket(SERVER);
        const replies: Reply[] = [];
        let closed = false;
        socket.onmessage = ({ data }) => {
            if (typeof data == "string") {
                replies.push(JSON.parse(data) as ServerEvent as Reply);
            }
        };
        socket.onclose = () => { closed = true; };
        socket.onopen = () => {
            frames.forEach((frame) => socket.send(frame));
            setTimeout(() => {
                done({ replies, closed });
                if (!closed) {
                    socket.close();
                }
            }, 700);
        };
    });
}

const say = (request: Request | object): string => JSON.stringify(request);
const hello = (nick: unknown, v = VERSION): string => say({ t: "hello", v, nick });
const upload = (header: Partial<UploadHeader>, size: number): ArrayBuffer =>
    pack(UPLOAD, header as UploadHeader, new Uint8Array(size));
const refusals = (replies: Reply[]): Reply[] => replies.filter((o) => o.t == "err" || (o.t == "up" && o.code));

export async function testHostile(chat: string, file: string): Promise<void> {
    const thief = new Client({ url: SERVER, nick: "Ada" });
    thief.start();
    ok("a nickname belongs to who has its secret", await until(() => thief.state == "refused") && thief.refusal?.code == "taken");

    let { replies, closed } = await raw([say({ t: "send", chat: "c1", cid: "x", text: "hi" })]);
    ok("nothing before hello", replies[0]?.code == "hello");

    ({ replies, closed } = await raw([
        "{", "[]", "null", "\"\"", "{\"t\":\"__proto__\"}", "{\"t\":\"constructor\"}", "{\"t\":5}", "x".repeat(30000), "{"
    ]));
    ok("a client that only sends rubbish is closed", closed);

    ({ replies } = await raw([hello("../../etc/passwd"), hello("a"), hello({ a: 1 }), hello("Old", 9)]));
    ok("nicknames are checked", replies.length == 4 && refusals(replies).length == 4);

    ({ replies } = await raw([
        hello("Mallory"),
        say({ t: "range", chat, from: 1, to: 10 }),
        say({ t: "send", chat, cid: "x1", text: "in your chat" }),
        say({ t: "get", id: file, off: 0 }),
        say({ t: "get", id: "../log.jsonl", off: 0 }),
        say({ t: "search", text: "hello", chat }),
        say({ t: "mark", chat, read: 5 }),
        say({ t: "pin", chat, seq: 2, on: true })
    ]));
    ok("a stranger reads and writes nothing in a chat of others", refusals(replies).length == 7);

    ({ replies } = await raw([
        hello("Mallory2"),
        upload({ up: "../../x", off: 0, total: 10, kind: "photo" }, 10),
        upload({ up: "u1", off: 0, total: 1e9, kind: "photo" }, 10),
        upload({ up: "u2", off: 5, total: 50, kind: "photo" }, 10),
        upload({ up: "u3", off: 0, total: 10, kind: "exe" }, 10),
        upload({ up: "u4", off: 0, total: 5, kind: "photo" }, 10),
        new Uint8Array([1, 1, 255, 255, 0]).buffer
    ]));
    ok("bad uploads are refused", refusals(replies).length == 6, refusals(replies).map((o) => o.code).join(" "));

    const flood = Array.from({ length: 600 }, (_, q) => say({ t: "who", text: "a", q }));
    ({ replies } = await raw([hello("Flood"), ...flood]));
    ok("a flood is slowed down", replies.filter((o) => o.code == "rate").length > 200);
}
