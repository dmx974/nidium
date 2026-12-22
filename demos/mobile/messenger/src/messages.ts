/* The list of the messages of the open chat, which its components share, and what a touch on a message does */

import { ListView } from "./chat/list-view.ts";
import type { RowSlot } from "./chat/row-slot.ts";
import { hitMessage, type Hit } from "./chat/bubble-hit.ts";
import { useConversation } from "./conversation.ts";
import { useAppRouter } from "./router.ts";
import { entryKey } from "./rows.ts";
import { useSession } from "./session.ts";
import { useAppStore } from "./store.ts";
import { isDraft, type Entry } from "./net/chat.ts";
import type { Point } from "./motion/gesture.ts";
import type { Message } from "./protocol/types.ts";

const HEART = "❤️";

let list: ListView | null = null;
export const useMessageList = (): ListView => list ||= new ListView(useSession(), useConversation(), useAppStore());

/* What a row has, when it can be answered to */
export function messageOf(row: RowSlot): Message | null {
    const { record } = row;
    return record?.kind == "bubble" && !isDraft(record.entry) ? record.entry : null;
}

function react(message: Message, emoji: string, at: Point): void {
    const session = useSession(), me = session.client?.me || "";
    if (!message.re?.[emoji]?.includes(me)) {
        session.emit("burst", emoji, at.x, at.y);
    }
    useConversation().react(message, emoji);
}

/* |at| is in the window, |x| and |y| in the row */
export function tapRow(row: RowSlot, x: number, y: number, at: Point): void {
    const hit = hitMessage(row.record, x, y);
    if (!hit || row.record?.kind != "bubble") {
        UI.blur();
        return;
    }
    const { entry } = row.record;
    if (isDraft(entry) && entry.failed) {
        openMenu(entry, at);
    } else {
        touch(hit, entry, at);
    }
}

function touch(hit: Hit, entry: Entry, at: Point): void {
    const conversation = useConversation();
    switch (hit.part) {
        case "avatar":
            void conversation.openDirect(entry.from);
            break;
        case "chip":
            if (!isDraft(entry)) {
                react(entry, hit.emoji, at);
            }
            break;
        case "reply":
            if (entry.reply) {
                useMessageList().jump(entry.reply.seq);
            }
            break;
        case "photo":
            UI.blur();
            useAppStore().viewer = entryKey(entry);
            break;
        case "wave":
            if (useSession().player.stateOf(entryKey(entry)).playing) {
                useSession().player.seek(entryKey(entry), hit.at);
                break;
            }
            conversation.playVoice(entry);
            break;
        case "voice":
            conversation.playVoice(entry);
            break;
        case "link":
            document.setPasteBuffer(hit.url);
            UI.toast("The link is copied");
            break;
        case "bubble":
            UI.blur();
    }
}

export function doubleTapRow(row: RowSlot, at: Point): void {
    const message = messageOf(row);
    if (message) {
        react(message, HEART, at);
    }
}

export function openMenu(entry: Entry, { x, y }: Point): void {
    UI.blur();
    window.haptic?.("medium");
    useAppStore().openMenu({ key: entryKey(entry), x, y });
}

export function reactFromMenu(message: Message, emoji: string, at: Point): void {
    react(message, emoji, at);
}
