/* The welcome, the list of the chats, and what a finger does there */

import { useAppRouter } from "../../src/router.ts";
import { useAppStore, type ChatRow } from "../../src/store.ts";
import { check } from "../checks.ts";
import { find, middleOf, swipe, tap, type, until, wait, type Spot } from "../fingers.ts";

/* The elements aren't in the order of the list: they move with their chats */
function rowSpot(id: string, x = 200): Spot {
    const row = find("chat-row", (el) => (el as { row?: ChatRow }).row?.id == id)!;
    return { x, y: middleOf(row).y };
}

/* By its name, from the list, as a finger does */
export async function openChat(title: string): Promise<void> {
    const store = useAppStore(), router = useAppRouter();
    if (router.path.value != "/") {
        router.replace("/");
        await wait(500);
    }
    await tap(rowSpot(store.chats.find((chat) => chat.title == title)!.id));
    /* The page slides in: a phone may take longer than the time it's meant to */
    await until(() => store.chat?.title == title && find("tap-icon", (el) => (el as { icon?: string }).icon == "paperclip"));
    await wait(500);
}

async function welcome(): Promise<void> {
    const store = useAppStore();
    check("without a server the welcome is there", store.mode == "none" && find("welcome-page"));
    await tap(middleOf(find("ui-button", (el) => (el as { variant?: string }).variant == "outline")!));
    check("the demo mode opens", await until(() => store.connection == "online" && store.chats.length > 4), `${store.chats.length} chats`);
    await wait(400);
}

async function rowActions(): Promise<void> {
    const store = useAppStore(), { id } = store.chats[store.chats.length - 1];
    await swipe(rowSpot(id, 340), rowSpot(id, 120));
    await wait(400);
    await tap({ x: 402 - 2.5 * 76, y: rowSpot(id).y });
    check("a swipe and a tap pin a chat", await until(() => store.chats[0].id == id && store.chats[0].pinned));
    await wait(300);
    await swipe(rowSpot(id, 340), rowSpot(id, 120));
    await wait(400);
    await tap({ x: 402 - 0.5 * 76, y: rowSpot(id).y });
    check("and archive it", await until(() => store.archived.some((chat) => chat.id == id)));
}

async function backAndForth(): Promise<void> {
    const store = useAppStore(), router = useAppRouter();
    await openChat("Marlow");
    check("a tap opens a chat", store.chat?.title == "Marlow", router.path.value);
    await swipe({ x: 4, y: 400 }, { x: 330, y: 410 });
    check("a finger from the left edge goes back", await until(() => router.path.value == "/"));
    await wait(400);
}

async function search(): Promise<void> {
    await tap({ x: 220, y: 140 });
    type("hundred");
    const found = await until(() => find("search-hits"));
    await wait(500);
    check("the search finds messages", found && document.getElementsByTagName("search-hits")[0].getDimensions().height > 60);
    await tap({ x: 220, y: 140 });
    window.simulateKey("down", 65, { metaKey: true, ctrlKey: true });
    const field = find("ui-input") as NidiumUIComponent & { value: string };
    field.value = "";
    field.fireEvent("input", { value: "" });
    UI.blur();
    await wait(300);
}

export const steps = [welcome, rowActions, backAndForth, search];
