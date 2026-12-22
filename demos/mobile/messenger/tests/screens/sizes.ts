/* A phone that turns, a small one, a large window, the keyboard of the system, dark and light */

import OS from "OS";
import { useMessageList } from "../../src/messages.ts";
import { useAppStore } from "../../src/store.ts";
import { check } from "../checks.ts";
import { find, until, wait } from "../fingers.ts";
import { openChat } from "./chats.ts";

type Insets = [top: number, right: number, bottom: number, left: number];

/* False on a phone: its window is its screen, which has one size */
async function size(width: number, height: number, insets: Insets): Promise<boolean> {
    if (OS.platform == "ios") {
        console.log(`skip ${width}x${height}: the window keeps its size here`);
        return false;
    }
    window._systemEvent("safearea", ...insets);
    window.setSize(width, height);
    await until(() => useAppStore().width == width && useAppStore().height == height);
    await wait(350);
    return true;
}

async function sizes(): Promise<void> {
    const store = useAppStore(), { run } = useMessageList();
    await openChat("Marlow");
    for (const [width, height, insets] of [[874, 402, [0, 62, 21, 62]], [375, 667, [20, 0, 0, 0]], [1280, 820, [0, 0, 0, 0]], [402, 874, [62, 0, 34, 0]]] as [number, number, Insets][]) {
        if (!await size(width, height, insets)) continue;
        const composer = find("chat-composer")!.getDimensions();
        check(`${width}x${height}: ${store.isWide ? "two columns" : "one"}, at the end`,
            store.isWide == width >= 700 && run.isAtEnd && Math.abs(composer.atop + composer.height - height) < 2, `composer down to ${composer.atop + composer.height}`);
    }
}

async function keyboard(): Promise<void> {
    const { run } = useMessageList();
    if (!await size(402, 540, [62, 0, 0, 0])) return;
    const composer = find("chat-composer")!.getDimensions();
    check("over the keyboard, the last message stays seen", run.isAtEnd && Math.abs(composer.atop + composer.height - 540) < 2);
    await size(402, 874, [62, 0, 34, 0]);
}

async function looks(): Promise<void> {
    const store = useAppStore(), before = store.isDark;
    window._systemEvent("colorscheme", before ? 0 : 1);
    check("the theme follows the system", await until(() => store.isDark != before), store.isDark ? "dark" : "light");
}

export const steps = [sizes, keyboard, looks];
