/* What can be done with a message, for the person who holds it */

import { useConversation } from "./conversation.ts";
import { useSession } from "./session.ts";
import { useAppStore } from "./store.ts";
import { plainText } from "./design/text.ts";
import { isDraft, type Draft, type Entry } from "./net/chat.ts";
import type { Message } from "./protocol/types.ts";

export interface MessageAction {
    label: string;
    icon: string;
    danger?: boolean;
    run(): void;
}

function draftActions(draft: Draft): MessageAction[] {
    const { client } = useSession();
    return [
        ...(draft.failed ? [{ label: "Send again", icon: "rotate-ccw", run: () => client?.retryPost(draft) }] : []),
        { label: "Cancel it", icon: "trash", danger: true, run: () => client?.cancelPost(draft) }
    ];
}

function messageActions(message: Message): MessageAction[] {
    const conversation = useConversation(), store = useAppStore(), client = useSession().client!;
    const chat = conversation.chat!, isMine = message.from == client.me, isOwner = client.book.isOwner(chat);
    const actions: MessageAction[] = [];
    if (client.book.canWrite(chat)) {
        actions.push({ label: "Reply", icon: "reply", run: () => conversation.quote(message, "reply") });
    }
    if (message.text) {
        actions.push({ label: "Copy", icon: "copy", run: () => document.setPasteBuffer(plainText(message.text)) });
    }
    if (isMine && message.text && !message.fwd) {
        actions.push({ label: "Edit", icon: "pencil", run: () => conversation.quote(message, "edit") });
    }
    actions.push({ label: "Forward", icon: "forward", run: () => { store.forwarding = message.seq; } });
    /* As the server has it */
    if (isOwner) {
        const isPinned = chat.pins.includes(message.seq);
        actions.push({ label: isPinned ? "Unpin" : "Pin", icon: isPinned ? "pin-off" : "pin", run: () => conversation.pin(message) });
    }
    if (isMine || isOwner && chat.kind != "direct") {
        actions.push({ label: "Delete for everyone", icon: "trash", danger: true, run: () => conversation.remove(message) });
    }
    return actions;
}

export const actionsOf = (entry: Entry): MessageAction[] => isDraft(entry) ? draftActions(entry) : messageActions(entry);
