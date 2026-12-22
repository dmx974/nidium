/* Writing, answering, reacting, changing, erasing */

import { useConversation } from "../../src/conversation.ts";
import { useMessageList } from "../../src/messages.ts";
import { entryKey } from "../../src/rows.ts";
import { isDraft, type Entry } from "../../src/net/chat.ts";
import type { Message } from "../../src/protocol/types.ts";
import { useSession } from "../../src/session.ts";
import { useAppStore } from "../../src/store.ts";
import { check } from "../checks.ts";
import { find, hold, icon, middleOf, swipe, tap, type, until, wait, type Spot } from "../fingers.ts";
import { openChat } from "./chats.ts";

const chat = () => useConversation().chat!;
const mine = (): Entry[] => [...chat().messages.values()].filter((entry) => entry.from == useSession().client!.me);
const lastMine = (): Entry | undefined => mine().pop();

export function bubbleOf(entry: Entry): Spot {
    const list = useMessageList(), box = list.placeOf(list.rowOf(entryKey(entry)))!;
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

export async function send(text: string): Promise<void> {
    await tap(middleOf(find("ui-message-field")!));
    type(text);
    await wait(150);
    await tap(middleOf(icon("arrow-up")));
}

async function sendAndAnswer(): Promise<void> {
    await openChat("Marlow");
    const before = chat().last;
    await send("Un été à la mer 🌊, help");
    check("a message is sent, its text whole", await until(() => lastMine()?.text == "Un été à la mer 🌊, help"), lastMine()?.text);
    check("the bot writes, then answers", await until(() => chat().last >= before + 2, 9000), `${chat().last - before} more`);
    const list = useMessageList();
    await until(() => !list.scroller.moving);
    check("the list follows", list.run.isAtEnd && list.run.rows[list.run.rows.length - 1].index == chat().last);
}

async function reactions(): Promise<void> {
    const store = useAppStore(), target = chat().entry(chat().last)!;
    await hold(bubbleOf(target), 600);
    check("a long press opens the menu", await until(() => store.menu));
    await wait(350);
    await tap(middleOf(document.getElementsByTagName("emoji-key")[3]));
    const reactionsOf = (): number => { const entry = chat().entry(chat().last)!; return isDraft(entry) ? 0 : Object.keys(entry.re || {}).length; };
    check("a reaction is given", await until(() => reactionsOf() > 0));
    check("the menu is gone", await until(() => !store.menu));
}

async function reply(): Promise<void> {
    const store = useAppStore(), list = useMessageList(), target = lastMine()!;
    await until(() => !list.scroller.moving);
    const at = bubbleOf(target);
    await swipe(at, { x: at.x - 130, y: at.y + 4 });
    check("a swipe quotes a message", await until(() => store.quoted?.kind == "reply"));
    await wait(200);
    await send("An answer");
    check("the answer has what it answers to", await until(() => lastMine()?.reply?.seq == (target as Message).seq));
}

async function editAndErase(): Promise<void> {
    const conversation = useConversation();
    await until(() => !isDraft(lastMine()!));
    conversation.quote(lastMine()!, "edit");
    await wait(200);
    type("!");
    await wait(100);
    await tap(middleOf(icon("check")));
    check("a message is changed", await until(() => lastMine()?.text.includes("!") && (lastMine() as Message).edited), lastMine()?.text);
    const { seq } = lastMine() as Message;
    conversation.remove(lastMine()!);
    check("and erased", await until(() => (chat().entry(seq) as Message | undefined)?.kind == "deleted"));
}

export const steps = [sendAndAnswer, reactions, reply, editAndErase];
