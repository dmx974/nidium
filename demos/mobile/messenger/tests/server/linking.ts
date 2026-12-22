/* One person on several devices: the code, what both see, the device that is taken away */

import type { Client } from "../../src/net/client.ts";
import { linkDevice, linkOf, readLink, spelled } from "../../src/net/linking.ts";
import { SERVER, ok, openWith, until, type Crew } from "./harness.ts";

const HERE = SERVER.replace(/^ws:\/\/|\/$/g, "");

const reason = async (what: Promise<unknown>): Promise<string> => what.then(() => "", (e: Error) => e.message);

export async function testLinking({ ada, ben }: Crew): Promise<void> {
    const { code, addresses } = await ada.ask({ t: "pair" });
    ok("a device gets a code", /^[A-Z0-9]{8}$/.test(code), spelled(code));
    ok("a server of its own machine has no address for the others", !addresses.length);

    const read = readLink(linkOf({ servers: ["10.0.0.2:9311", HERE], code }));
    ok("the link of the QR code is read back", read?.code == code && read.servers[1] == HERE);
    ok("a link of something else isn't", !readLink("https://example.com/?s=a&c=ABCDEFGH") && !readLink("nidium://tern/link?s=a/b&c=ABCDEFGH"));

    ok("a wrong code is refused", (await reason(linkDevice({ servers: [HERE], code: "AAAAAAAA" }, "X", new Map()))).includes("isn't good"));

    let linked = "";
    const stop = ada.on("relinked", (name, on) => { linked = on ? name : ""; });
    const disk = new Map<string, string | ArrayBuffer>();
    /* The first address has nobody */
    const { nick, server } = await linkDevice({ servers: ["127.0.0.1:9", HERE], code }, "iPhone", disk);
    ok("a good one gives the account, at the address that answers", nick == "Ada" && server == HERE);
    ok("the first device is told", await until(() => linked == "iPhone"));
    ok("a code is good once", (await reason(linkDevice({ servers: [HERE], code }, "X", new Map()))).includes("isn't good"));

    const phone = openWith("Ada", disk);
    ok("the new device is the same person", await until(() => phone.online) && phone.me == ada.me);
    ok("with its chats", phone.chats.size == ada.chats.size, phone.chats.size);
    await sameEverywhere(ada, ben, phone);

    const { devices } = await ada.ask({ t: "devices" });
    ok("both are in the list", devices.length == 2 && devices[0].isThis && devices[1].name == "iPhone" && devices[1].on);
    ada.unlink(devices[1].id);
    ok("a device that is taken away is refused", await until(() => phone.state == "refused"), phone.refusal?.text);
    ok("the first one stays", ada.online && (await ada.ask({ t: "devices" })).devices.length == 1);
    phone.stop();
    stop();
}

/* What one device does is on the other */
async function sameEverywhere(ada: Client, ben: Client, phone: Client): Promise<void> {
    const chat = [...ada.chats.values()].find((c) => c.kind == "direct" && c.members.has(ben.me))!;
    const texts = (client: Client): string[] => [...client.chats.get(chat.id)!.messages.values()].map((m) => m.text);

    phone.post(phone.chats.get(chat.id)!, { text: "from my phone" });
    ok("what the phone writes is on the computer, and at the other person's",
        await until(() => texts(ada).includes("from my phone") && texts(ben).includes("from my phone")));
    ok("once", texts(ada).filter((text) => text == "from my phone").length == 1);

    ben.post(ben.chats.get(chat.id)!, { text: "to all of you" });
    ok("what is received is on both", await until(() => texts(ada).includes("to all of you") && texts(phone).includes("to all of you")));
    ada.markRead(chat, chat.last);
    ok("what is read on one is read on the other", await until(() => phone.chats.get(chat.id)!.unread == 0 && phone.chats.get(chat.id)!.read == chat.last),
        `${phone.chats.get(chat.id)!.unread} unread, ${phone.chats.get(chat.id)!.read} of ${chat.last}`);
}
