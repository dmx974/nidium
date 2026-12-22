/* What the store has of the chats and of the people: plain rows, made from the book of the client */

import { lastSeen, shortTime } from "./design/times.ts";
import { summary } from "./chat/bubble-layout.ts";
import type { Client } from "./net/client.ts";
import type { Chat, Entry } from "./net/chat.ts";
import type { Activity, Member, Person } from "./protocol/types.ts";
import type { ChatRow, ChatView, MemberRow } from "./store.ts";

const DOING: Record<Exclude<Activity, "">, string> = {
    text: "writing\u2026", voice: "recording\u2026", photo: "sending a picture\u2026"
};
const MEMBERS_SHOWN = 100;

/* Who is doing what in a chat, "" when nobody is */
function activityOf({ book }: Client, chat: Chat): string {
    const [first, second] = [...chat.typing];
    if (!first) {
        return "";
    }
    const doing = DOING[first[1].what || "text"];
    if (chat.kind == "direct") {
        return doing;
    }
    return second ? `${chat.typing.size} are writing\u2026` : `${book.people.get(first[0])?.nick || "Someone"} is ${doing}`;
}

export function rowOf(client: Client, chat: Chat): ChatRow {
    const { book, me } = client, { latest } = chat;
    const other = book.other(chat), activity = activityOf(client, chat), mine = latest?.from == me;
    return {
        id: chat.id, title: book.title(chat), color: book.color(chat), kind: chat.kind,
        online: !!other?.on && !other.bot && other.id != me, isBot: !!other?.bot,
        who: activity || chat.kind != "group" || !latest || latest.kind == "service" ? ""
            : mine ? "You" : book.people.get(latest.from)?.nick || "",
        preview: activity || (latest ? summary(latest) : "No messages yet"),
        typing: !!activity,
        time: latest ? shortTime(latest.at) : "",
        status: latest && mine && latest.kind != "service" && chat.kind != "channel" ? chat.status(latest, me) : null,
        unread: chat.unread, pinned: chat.pin > 0, mute: chat.mute, archived: chat.arch
    };
}

function subtitleOf(client: Client, chat: Chat): string {
    const { book } = client, other = book.other(chat), count = chat.members.size;
    if (!client.online) {
        return "waiting for the server\u2026";
    }
    if (other) {
        return other.id == client.me ? "only you see this"
            : other.bot ? "bot"
            : other.on ? "online"
            : lastSeen(other.seen, client.now());
    }
    if (chat.kind == "channel") {
        return count + (count == 1 ? " subscriber" : " subscribers");
    }
    const online = [...chat.members.keys()].filter((id) => id != client.me && book.people.get(id)?.on).length;
    return `${count} members${online ? `, ${online} online` : ""}`;
}

export function memberRow(person: Person, owner = false): MemberRow {
    const { id, nick, color, about, bot, on } = person;
    return { id, nick, color, about, isBot: bot, online: on, owner };
}

export function viewOf(client: Client, chat: Chat): ChatView {
    const { book } = client, activity = activityOf(client, chat), other = book.other(chat);
    const seq = chat.pins[chat.pins.length - 1], pinned = seq ? chat.messages.get(seq) : undefined;
    const known = ({ u, role }: Member): MemberRow[] => {
        const person = book.people.get(u);
        return person ? [memberRow(person, role == "owner")] : [];
    };
    return {
        id: chat.id, title: book.title(chat), kind: chat.kind, color: book.color(chat),
        about: other ? other.about : chat.about,
        subtitle: activity || subtitleOf(client, chat),
        isActive: !!activity || client.online && !!other?.on && !other.bot && other.id != client.me,
        canWrite: book.canWrite(chat), canInvite: chat.kind == "group" || chat.kind == "channel" && book.isOwner(chat),
        isDirect: chat.kind == "direct", mute: chat.mute,
        pinned: seq ? { seq, text: pinned ? summary(pinned) : "Message " + seq, count: chat.pins.length } : null,
        members: chat.kind == "direct" ? [] : [...chat.members.values()].slice(0, MEMBERS_SHOWN).flatMap(known),
        total: chat.last
    };
}

/* A message is known by its number once the server has it, by the id its author gave it before */
export const entryKey = (entry: Entry): string => "seq" in entry ? "#" + entry.seq : entry.cid;

export function findEntry(chat: Chat, key: string): Entry | undefined {
    return key[0] == "#" ? chat.messages.get(Number(key.slice(1))) : chat.waiting.find((draft) => draft.cid == key);
}
