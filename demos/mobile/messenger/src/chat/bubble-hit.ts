/* What is under a finger in a message. |x| and |y| are from the corner of its row */

import { DAY_HEIGHT, type BubbleRecord, type Box, type MessageRecord, PAD } from "./bubble-layout.ts";
import { voiceBars } from "./media-paint.ts";

export type Hit =
    | { part: "avatar" | "bubble" | "reply" | "photo" | "voice" }
    | { part: "wave"; at: number }
    | { part: "chip"; emoji: string }
    | { part: "link"; url: string };

const inBox = ({ x, y, w, h }: Box, px: number, py: number, margin = 0): boolean =>
    px >= x - margin && px < x + w + margin && py >= y - margin && py < y + h + margin;

export function hitMessage(record: MessageRecord | null, x: number, y: number): Hit | null {
    if (record?.kind != "bubble") {
        return null;
    }
    const { box } = record;
    if (record.pictured && record.place.last && x < box.x && y > box.y + box.h - DAY_HEIGHT) {
        return { part: "avatar" };
    }
    return inBox(box, x, y, 4) ? hitBubble(record, x - box.x, y - box.y) : null;
}

function hitBubble(record: BubbleRecord, x: number, y: number): Hit {
    const { reply, photo, voice, text } = record;
    const chip = record.chips?.find((each) => inBox(each, x, y, 3));
    if (chip) {
        return { part: "chip", emoji: chip.emoji };
    }
    if (reply && y >= reply.y && y < reply.y + 44) {
        return { part: "reply" };
    }
    if (photo && inBox(photo, x, y)) {
        return { part: "photo" };
    }
    if (voice && y < voice.y + 46) {
        const bars = voiceBars(record, voice.y);
        return x > bars.x - 4 ? { part: "wave", at: (x - bars.x) / bars.w } : { part: "voice" };
    }
    if (text?.links.length) {
        const at = text.paragraph.offsetAt(x - PAD, y - text.y) as number;
        const link = text.links.find(({ start, end }) => at >= start && at < end);
        if (link) {
            return { part: "link", url: link.url };
        }
    }
    return { part: "bubble" };
}
