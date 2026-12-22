/* The records of the messages of a chat: made when a message is first seen, kept for the last ones seen */

import type { Chat, Entry } from "../net/chat.ts";
import { dayOf } from "../design/times.ts";
import { HOLE_HEIGHT, layoutMessage, type ChatLook, type MessageRecord, type Place } from "./bubble-layout.ts";

const KEPT = 600;
/* Messages that are closer than this are one group */
const GROUP_MS = 600000;
/* How many deleted ones are looked over to find the one before */
const REACH = 12;

const isJoined = (a: Entry | undefined, b: Entry | undefined): boolean =>
    !!a && !!b && a.from == b.from && a.kind != "service" && b.kind != "service" &&
    Math.abs(a.at - b.at) < GROUP_MS && dayOf(a.at) == dayOf(b.at);

const keyOf = (entry: Entry): string => entry.cid || String("seq" in entry && entry.seq);

export class Records {
    /* Where the line of what isn't read is, 0 when there is none */
    unreadAt = 0;
    private readonly records = new Map<string, MessageRecord>();

    constructor(readonly chat: Chat, private look: ChatLook) {}

    setLook(look: ChatLook): void {
        this.look = look;
        this.records.clear();
    }

    at(index: number): MessageRecord {
        const entry = this.chat.entry(index);
        if (!entry) {
            return { kind: "hole", index, height: HOLE_HEIGHT };
        }
        if (entry.kind == "deleted") {
            return { kind: "gone", entry, height: 0 };
        }
        const place = this.placeOf(index, entry), key = keyOf(entry), known = this.records.get(key);
        if (known && known.kind != "hole" && known.kind != "gone" && known.entry === entry && samePlace(known.place, place)) {
            return known;
        }
        const record = layoutMessage(entry, place, this.look);
        this.records.delete(key);
        this.records.set(key, record);
        if (this.records.size > KEPT) {
            this.records.delete(this.records.keys().next().value!);
        }
        return record;
    }

    private placeOf(index: number, entry: Entry): Place {
        const before = this.near(index, -1), after = this.near(index, 1);
        const unread = index == this.unreadAt;
        return {
            first: unread || !isJoined(before, entry),
            last: !isJoined(entry, after),
            day: before ? dayOf(before.at) != dayOf(entry.at) : index == 1,
            unread
        };
    }

    /* The one before or after that is still there */
    private near(index: number, step: 1 | -1): Entry | undefined {
        for (let i = 1; i <= REACH; i++) {
            const entry = this.chat.entry(index + i * step);
            if (entry?.kind != "deleted") {
                return entry;
            }
        }
        return undefined;
    }
}

function samePlace(a: Place, b: Place): boolean {
    return a.first == b.first && a.last == b.last && a.day == b.day && a.unread == b.unread;
}
