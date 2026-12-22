/* A chat of 100 000 messages: thrown, dragged from end to end, and back */

import { useMessageList } from "../../src/messages.ts";
import { check } from "../checks.ts";
import { icon, middleOf, swipe, tap, until, wait } from "../fingers.ts";
import { openChat } from "./chats.ts";

async function throws(): Promise<void> {
    await openChat("The long haul");
    const list = useMessageList(), { chat, run, scroller } = list;
    check("a hundred thousand messages", chat!.last >= 100000, chat!.last);
    const before = run.rows[0].index, slots = list.slots.length;
    for (let i = 0; i < 4; i++) {
        await swipe({ x: 160, y: 300 }, { x: 165, y: 740 }, 100);
    }
    await until(() => !scroller.moving, 9000);
    check("thrown, the list goes up", run.rows[0].index < before - 40, `${before - run.rows[0].index} messages`);
    check("with the same rows", list.slots.length <= slots + 8, `${list.slots.length} rows`);
}

async function scrubs(): Promise<void> {
    const { run, scroller } = useMessageList(), width = window.innerWidth;
    await swipe({ x: 160, y: 400 }, { x: 160, y: 470 }, 60);
    /* It's moved by a transformation: its place in the layout is the top of the window */
    const [thumb] = document.getElementsByTagName("history-scrubber")[0].getChildren();
    await swipe({ x: width - 14, y: thumb.translateY + thumb.getDimensions().height / 2 }, { x: width - 14, y: 330 }, 260);
    await wait(500);
    const { index } = run.rows[0];
    check("the thumb goes through the whole history", index > 5000 && index < 95000, `message ${index}`);
    await until(() => !scroller.moving);
    const holes = run.rows.filter((row) => row.record?.kind == "hole").length;
    check("and its messages are read", await until(() => !run.rows.some((row) => row.record?.kind == "hole")), `${holes} to wait for`);
}

async function backToEnd(): Promise<void> {
    const { run, scroller } = useMessageList();
    const button = icon("chevron-down");
    check("a button goes back to the end", button);
    if (button) {
        await tap(middleOf(button));
        check("at once", await until(() => run.isAtEnd && !scroller.moving), run.rows[run.rows.length - 1].index);
    }
}

export const steps = [throws, scrubs, backToEnd];
