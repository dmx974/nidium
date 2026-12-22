/*
    How a message is made: it's measured once (its text is shaped there), and the record says where everything is.
    The list keeps the records, so a message that comes back is only drawn (bubble-paint.ts).
*/

import type { Entry } from "../net/chat.ts";
import type { Person } from "../protocol/types.ts";
import type { Bubble, Palette } from "../design/palette.ts";
import { MARKS_WIDTH } from "../design/art.ts";
import { isOnlyEmojis, label, plainText, richText, widthOf, type RichText, type TextLook } from "../design/text.ts";
import { clock, duration } from "../design/times.ts";

export const PAD = 12;
export const PHOTO_PAD = 3;
export const AVATAR = 15;
export const HOLE_HEIGHT = 54;
const PAD_Y = 7;
const SIDE = 8;
const TEXT_SIZE = 16.5;
const WIDEST = 460;

/* What a message is in its group, and what comes before it */
export interface Place {
    /* The first and the last of the ones somebody wrote in a row */
    first: boolean;
    last: boolean;
    /* The first of its day */
    day: boolean;
    /* The first that isn't read */
    unread: boolean;
}

/* What a chat has that changes how its messages are made */
export interface ChatLook {
    width: number;
    /* What the screen covers on its sides */
    left: number;
    right: number;
    palette: Palette;
    me: string;
    /* The names and the pictures of who writes: in a group */
    named: boolean;
    /* A channel has no side for its owner */
    channel: boolean;
    person(id: string): Person | undefined;
}

export interface Box { x: number; y: number; w: number; h: number }
export interface Chip extends Box { emoji: string; count: string; own: boolean }

/* The places are from the corner of the bubble */
export interface BubbleRecord {
    kind: "bubble";
    entry: Entry;
    place: Place;
    height: number;
    box: Box;
    mine: boolean;
    colors: Bubble;
    author?: Person;
    pictured: boolean;
    time: string;
    /* One to three emojis, alone */
    big?: Paragraph;
    name?: { y: number };
    forward?: { y: number; text: string };
    reply?: { y: number; name: string; text: string; color: number };
    photo?: Box;
    voice?: { y: number };
    text?: RichText & { y: number };
    chips?: Chip[];
}

export interface ServiceRecord { kind: "service"; entry: Entry; place: Place; height: number; text: Paragraph }
/* Not read yet, or deleted */
export interface HoleRecord { kind: "hole"; index: number; height: number }
export interface GoneRecord { kind: "gone"; entry: Entry; height: 0 }
export type MessageRecord = BubbleRecord | ServiceRecord | HoleRecord | GoneRecord;

export const looks = {
    name: (color: string): TextLook => ({ size: 14, weight: 600, color }),
    small: (color: string): TextLook => ({ size: 13, weight: 500, color }),
    replyName: (color: string): TextLook => ({ size: 13.5, weight: 600, color }),
    replyText: (color: string): TextLook => ({ size: 14, color }),
    time: (color: string): TextLook => ({ size: 11.5, color }),
    count: (color: string): TextLook => ({ size: 13, weight: 600, color })
};

/* The height of what is over the bubble: the day, the line of what isn't read */
export const DAY_HEIGHT = 40;
export const UNREAD_HEIGHT = 36;
export const headHeight = (place: Place): number => (place.day ? DAY_HEIGHT : 0) + (place.unread ? UNREAD_HEIGHT : 0);

/* What a message is in one line */
export function summary({ kind, text, media }: Pick<Entry, "kind" | "text"> & { media?: Entry["media"] }): string {
    return text ? plainText(text)
        : kind == "photo" ? "Picture"
        : kind == "voice" ? "Voice message" + (media?.dur ? ", " + duration(media.dur) : "")
        : "";
}

export function layoutMessage(entry: Entry, place: Place, look: ChatLook): BubbleRecord | ServiceRecord {
    const head = headHeight(place);
    if (entry.kind == "service") {
        const text = label(entry.text, looks.small("#ffffff"), look.width - 60);
        return { kind: "service", entry, place, text, height: head + 34 };
    }

    const mine = entry.from == look.me && !look.channel;
    const pictured = look.named && !mine;
    const left = look.left + SIDE + (pictured ? 2 * AVATAR + 8 : 0);
    const widest = Math.min(look.width - left - look.right - SIDE - 42, WIDEST);
    const record: BubbleRecord = {
        kind: "bubble", entry, place, mine, pictured, height: 0,
        box: { x: 0, y: head + (place.first ? 7 : 2), w: 0, h: 0 },
        colors: mine ? look.palette.mine : look.palette.their,
        author: look.person(entry.from),
        time: ("edited" in entry && entry.edited ? "edited " : "") + clock(entry.at)
    };
    new BubbleLayout(record, look, widest).run();

    const { box } = record;
    box.x = mine ? look.width - look.right - SIDE - box.w : left;
    record.height = box.y + box.h + 1;
    return record;
}

/* Puts the parts of a bubble one under the other */
class BubbleLayout {
    private readonly entry: Entry;
    private readonly inner: number;
    private readonly timeWidth: number;
    /* The widest part, and where the next one goes */
    private width = 0;
    private y = PAD_Y;

    constructor(private readonly record: BubbleRecord, private readonly look: ChatLook, private readonly widest: number) {
        this.entry = record.entry;
        this.inner = widest - 2 * PAD;
        this.timeWidth = widthOf(record.time, looks.time("#000000")) + (record.mine ? MARKS_WIDTH + 3 : 0);
    }

    run(): void {
        const { entry, record } = this;
        if (entry.kind == "text" && !entry.reply && !entry.fwd && isOnlyEmojis(entry.text)) {
            this.addBigEmojis();
            return;
        }
        this.addName();
        this.addForward();
        this.addReply();
        if (entry.kind == "photo") {
            this.addPhoto();
        } else if (entry.kind == "voice") {
            this.addVoice();
        }
        if (entry.text) {
            this.addText();
        }
        this.addChips();

        /* A picture alone goes to the edges */
        const bare = record.photo && !entry.text && !record.chips;
        if (!bare) {
            this.widen(this.timeWidth + 4);
        }
        record.box.w = Math.ceil(this.width) + 2 * PAD;
        record.box.h = Math.ceil(this.y + (bare ? 0 : PAD_Y));
    }

    private widen(width: number): void {
        this.width = Math.max(this.width, Math.min(this.inner, width));
    }

    /* The time goes at the end of the last line when there is room, under it otherwise */
    private endLine(lastWidth: number, room: number): void {
        const width = lastWidth + 10 + this.timeWidth;
        if (width <= room) {
            this.widen(width);
        } else {
            this.y += 15;
        }
    }

    private addBigEmojis(): void {
        const { record, entry } = this;
        const big = record.big = richText(entry.text.trim(), 54, record.colors.text, record.colors.accent, this.widest).paragraph;
        record.box.w = Math.max(big.longestLine + 8, this.timeWidth + 16);
        record.box.h = big.height + 24;
    }

    private addName(): void {
        const { author, pictured, place } = this.record;
        if (pictured && place.first && author) {
            this.record.name = { y: this.y };
            this.widen(widthOf(author.nick, looks.name("#000000")) + (author.bot ? 34 : 0));
            this.y += 20;
        }
    }

    private addForward(): void {
        if (this.entry.fwd) {
            const text = "Forwarded from " + this.entry.fwd.from;
            this.record.forward = { y: this.y, text };
            this.widen(widthOf(text, looks.small("#000000")) + 18);
            this.y += 21;
        }
    }

    private addReply(): void {
        const { reply } = this.entry;
        if (reply) {
            const author = this.look.person(reply.from);
            const name = author?.nick || "Someone", text = summary(reply);
            this.y += 2;
            this.record.reply = { y: this.y, name, text, color: author?.color || 0 };
            this.widen(22 + Math.max(widthOf(name, looks.replyName("#000000")), widthOf(text, looks.replyText("#000000"))));
            this.y += 46;
        }
    }

    private addPhoto(): void {
        const { w = 1, h = 1 } = this.entry.media!;
        const alone = this.y == PAD_Y;
        const scale = Math.min(Math.min(this.widest, 300) / w, 340 / h, 3);
        const wide = Math.max(this.entry.text || !alone ? 180 : 140, Math.round(w * scale));
        this.width = Math.max(this.width, wide + 2 * PHOTO_PAD - 2 * PAD);
        const box = { x: PHOTO_PAD, y: alone ? PHOTO_PAD : this.y, w: this.width + 2 * PAD - 2 * PHOTO_PAD, h: Math.max(90, Math.round(h * scale)) };
        this.record.photo = box;
        this.y = box.y + box.h + PHOTO_PAD + (this.entry.text ? 5 : 0);
    }

    private addVoice(): void {
        this.record.voice = { y: this.y + 1 };
        /* A long one is wider */
        this.widen(150 + Math.min(80, (this.entry.media?.dur || 0) * 6));
        this.y += this.entry.text ? 44 : 46;
    }

    private addText(): void {
        const { record } = this;
        const room = record.photo ? this.width : this.inner;
        const text = richText(this.entry.text, TEXT_SIZE, record.colors.text, record.colors.accent, room);
        const { paragraph } = text;
        /* Seven numbers per line: the third one is its left, the fifth one its width */
        const last = (paragraph.lineCount - 1) * 7, lines = paragraph.lines() as number[];
        record.text = { ...text, y: this.y };
        this.widen(paragraph.longestLine);
        this.y += paragraph.height;
        this.endLine(lines[last + 2] + lines[last + 4], room);
    }

    private addChips(): void {
        const reactions = "re" in this.entry && this.entry.re;
        if (!reactions) {
            return;
        }
        const chips: Chip[] = [];
        let x = 0;
        this.y += 4;
        for (const [emoji, users] of Object.entries(reactions)) {
            const count = users.length > 1 ? String(users.length) : "";
            const w = 34 + (count ? widthOf(count, looks.count("#000000")) + 4 : 0);
            if (x && x + w > this.inner) {
                x = 0;
                this.y += 32;
            }
            chips.push({ x: PAD + x, y: this.y, w, h: 28, emoji, count, own: users.includes(this.look.me) });
            x += w + 5;
            this.widen(x - 5);
        }
        this.y += 27;
        this.record.chips = chips;
        this.endLine(x - 5, Math.max(this.width, 90));
    }
}
