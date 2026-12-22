/* A direct chat, a group, a channel: everything one person does, seen from another */

import { Status, type Chat } from "../../src/net/chat.ts";
import { ok, sleep, until, type Crew } from "./harness.ts";

const FIRE = "🔥";

/* Returns the chat of Ada and Ben, as each of them has it */
export async function testDirect({ ada, ben }: Crew): Promise<{ a: Chat; b: Chat }> {
    const found = await ada.ask({ t: "who", text: "be" });
    ok("people are found by name", found.people.length == 1 && found.people[0].nick == "Ben");

    const made = await ada.ask({ t: "create", kind: "direct", members: [ben.me] });
    await until(() => ada.chats.has(made.chat) && ben.chats.has(made.chat));
    const a = ada.chats.get(made.chat)!, b = ben.chats.get(made.chat)!;
    ok("both sides have the chat", ada.book.title(a) == "Ben" && ben.book.title(b) == "Ada");

    ada.setTyping(a, "text");
    ok("typing is told", await until(() => b.typing.has(ada.me)));
    ada.post(a, { text: "Hello Ben 👋" });
    ok("a message arrives", await until(() => b.messages.get(1)?.text == "Hello Ben 👋") && b.unread == 1);
    ok("who sent it isn't writing anymore", b.typing.size == 0);
    ok("received is told", await until(() => ada.outbox.drafts.length == 0 && a.status(a.messages.get(1)!, ada.me) == Status.Received));
    ben.markRead(b, 1);
    ok("read is told", await until(() => a.status(a.messages.get(1)!, ada.me) == Status.Read) && b.unread == 0);

    ben.post(b, { text: "Hello yourself", reply: b.messages.get(1) });
    await until(() => a.last == 2);
    ok("a reply says to what", a.messages.get(2)?.reply?.seq == 1);
    ben.edit(b, b.messages.get(2)!, "Hello **Ada**");
    ok("an edit arrives", await until(() => a.messages.get(2)?.text == "Hello **Ada**") && !!a.messages.get(2)?.edited);
    ada.react(a, a.messages.get(2)!, FIRE);
    ok("a reaction arrives", await until(() => b.messages.get(2)?.re?.[FIRE]?.length == 1));
    ada.react(a, a.messages.get(2)!, FIRE);
    ok("the same one again takes it away", await until(() => !b.messages.get(2)?.re));

    ada.pin(a, a.messages.get(1)!, true);
    ok("a pinned message is told", await until(() => b.pins[0] == 1));
    ada.remove(a, a.messages.get(1)!);
    ok("a deleted message goes, its pin too", await until(() => b.messages.get(1)?.kind == "deleted" && !b.pins.length));
    ada.edit(a, a.messages.get(2)!, "not mine");
    await sleep(150);
    ok("nobody edits the message of another", b.messages.get(2)?.text == "Hello **Ada**");
    return { a, b };
}

/* Returns the id of a group of the three */
export async function testGroups({ ada, ben, cleo }: Crew, direct: Chat): Promise<string> {
    const group = await ada.ask({ t: "create", kind: "group", title: "Three of us", members: [ben.me, cleo.me] });
    await until(() => [ada, ben, cleo].every((c) => c.chats.has(group.chat)));
    const c = cleo.chats.get(group.chat);
    ok("a group is made with its members", c?.members.size == 3);

    ada.post(ada.chats.get(group.chat)!, { forward: { message: direct.messages.get(3)!, chat: direct.id, from: "Ada" } });
    await until(() => c?.last == 2);
    const photo = c?.messages.get(2);
    ok("a forwarded picture opens for who wasn't in the first chat",
        photo?.fwd?.from == "Ada" && await until(() => cleo.files.get(photo.media!.id)));

    const channel = await ada.ask({ t: "create", kind: "channel", title: "Weather", members: [ben.me] });
    await until(() => ben.chats.has(channel.chat));
    const refused = ben.post(ben.chats.get(channel.chat)!, { text: "me too" });
    ok("only its owner writes in a channel", await until(() => /owner/.test(refused.failed || "")));
    ben.cancelPost(refused);
    const open = await cleo.ask({ t: "who", text: "weath" });
    await cleo.ask({ t: "join", chat: open.chats[0].id });
    ok("an open channel is found and joined", await until(() => cleo.chats.has(channel.chat)));

    const { hits } = await ben.ask({ t: "search", text: "hello" });
    ok("search finds what one can see", hits.length > 0 && hits.every((hit) => ben.chats.has(hit.chat)));
    return group.chat;
}
