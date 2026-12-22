/* The server is killed while everybody writes, and started again: nothing is lost, nothing comes twice */

import type { Client } from "../../src/net/client.ts";
import { history, ok, open, sleep, until, type Crew } from "./harness.ts";

const EACH = 90;

export async function testRestart(crew: Crew, groupId: string): Promise<void> {
    const everybody = (): Client[] => [crew.ada, crew.ben, crew.cleo];
    const written = new Map<string, string[]>(everybody().map((c) => [c.me, []]));
    let killed = 0;

    for (let i = 0; i < EACH; i++) {
        for (const client of everybody()) {
            const text = `${client.book.me!.nick} ${i} é海😂`;
            written.get(client.me)!.push(text);
            client.post(client.chats.get(groupId)!, { text });
        }
        if (i == 20) {
            killed = Date.now();
            console.log("@kill");
        }
        await sleep(25);
    }
    ok("the clients saw the server go", !crew.ada.online && !crew.ben.online, `Ada has ${crew.ada.outbox.drafts.length} messages waiting`);

    /* One of the applications is closed too, with messages that wait, and opened again */
    const waiting = crew.cleo.outbox.drafts.length;
    crew.cleo.stop();
    crew.cleo = open("Cleo");
    ok("an application that is started again still has what it had to send",
        waiting > 0 && crew.cleo.outbox.drafts.length == waiting, waiting + " messages");

    console.log("@start");
    ok("they come back by themselves", await until(() => everybody().every((c) => c.online), 30000),
        ((Date.now() - killed) / 1000).toFixed(1) + " s after");
    ok("everything leaves", await until(() => everybody().every((c) => !c.outbox.drafts.length), 60000));
    await sleep(500);

    const all = await Promise.all(everybody().map((c) => history(c, c.chats.get(groupId)!)));
    everybody().forEach((client, i) => {
        const texts = all[i].filter((m) => m.kind == "text").map((m) => m.text);
        ok(client.book.me!.nick + ": no message lost, none twice",
            texts.length == EACH * 3 && new Set(texts).size == texts.length, `${texts.length} of ${EACH * 3}`);
    });
    ok("the same order for everyone",
        all.every((list) => list.length == all[0].length && list.every((m, i) => m.cid === all[0][i].cid && m.seq == i + 1)));
    for (const client of everybody()) {
        const texts = all[0].filter((m) => m.from == client.me && m.kind == "text").map((m) => m.text);
        ok(client.book.me!.nick + "'s messages are in the order they were written", texts.join() == written.get(client.me)!.join());
    }
}
