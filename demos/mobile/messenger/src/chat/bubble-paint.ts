/* Draws a message from its record (bubble-layout.ts) */

import type { Palette } from "../design/palette.ts";
import { MARKS_WIDTH, drawAvatar, drawIcon, drawMarks } from "../design/art.ts";
import { drawLabel, widthOf } from "../design/text.ts";
import { dayName } from "../design/times.ts";
import { isDraft, type Status } from "../net/chat.ts";
import {
    AVATAR, DAY_HEIGHT, HOLE_HEIGHT, PAD, looks, headHeight,
    type BubbleRecord, type Chip, type MessageRecord, type Place, type ServiceRecord
} from "./bubble-layout.ts";
import { paintPhoto, paintVoice, type VoiceState } from "./media-paint.ts";

type Ctx = CanvasRenderingContext2D;

/* What changes without the record: how far it went, its picture, what is played of it */
export interface BubbleState {
    status: Status;
    picture: Image | null;
    /* The part of its file that came or left, null when there is nothing to wait for */
    progress: number | null;
    voice: VoiceState;
}

const ROUND = 18;
/* Where the bubble of the same person is next to it */
const JOINED = 6;

export function paintMessage(ctx: Ctx, record: MessageRecord, state: BubbleState, palette: Palette, width: number, left: number): void {
    switch (record.kind) {
        case "gone": return;
        case "hole": return paintHole(ctx, record.index, palette, width, left);
        case "service":
            paintHead(ctx, record.place, record.entry.at, palette, width);
            return paintService(ctx, record, palette, width);
        case "bubble":
            paintHead(ctx, record.place, record.entry.at, palette, width);
            if (record.pictured && record.place.last && record.author) {
                const { nick, color } = record.author, { y, h } = record.box;
                drawAvatar(ctx, left + 8 + AVATAR, y + h - AVATAR, AVATAR, nick, color);
            }
            ctx.save();
            ctx.translate(record.box.x, record.box.y);
            paintBubble(ctx, record, state, palette);
            ctx.restore();
    }
}

/* {{{ Around the bubbles */

export function paintPill(ctx: Ctx, text: string, x: number, y: number, palette: Palette): void {
    const look = { size: 12.5, weight: 600, color: "#ffffff" }, width = widthOf(text, look) + 20;
    ctx.fillStyle = palette.pill;
    ctx.fillRect(x - width / 2, y - 12, width, 24, 12);
    drawLabel(ctx, text, x, y, look, { align: "center" });
}

function paintHead(ctx: Ctx, place: Place, at: number, palette: Palette, width: number): void {
    if (place.day) {
        paintPill(ctx, dayName(at), width / 2, 22, palette);
    }
    if (place.unread) {
        const y = (place.day ? DAY_HEIGHT : 0) + 16;
        ctx.fillStyle = palette.pill;
        ctx.fillRect(0, y - 13, width, 26);
        drawLabel(ctx, "Unread messages", width / 2, y, { size: 13, weight: 600, color: "#ffffff" }, { align: "center" });
    }
}

function paintService(ctx: Ctx, { text, place }: ServiceRecord, palette: Palette, width: number): void {
    const w = text.longestLine + 24, y = headHeight(place) + 5;
    ctx.fillStyle = palette.pill;
    ctx.fillRect((width - w) / 2, y, w, 24, 12);
    ctx.drawParagraph(text, (width - w) / 2 + 12, y + 12 - text.height / 2);
}

/* A message that isn't read yet: the shape of one */
function paintHole(ctx: Ctx, index: number, palette: Palette, width: number, left: number): void {
    const some = index * 7919 % 100, w = Math.min(120 + some * 1.3, width - 60);
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = palette.their.fill[0];
    ctx.fillRect(left + 8, 3, w, HOLE_HEIGHT - 6, 16);
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = palette.their.meta;
    ctx.fillRect(left + 22, HOLE_HEIGHT / 2 - 4, w - 28 - some * 0.4, 8, 4);
    ctx.restore();
}

/* }}} */
/* {{{ The bubble */

const outlines = new WeakMap<BubbleRecord, Path2D>();

/* Round, less so next to a bubble of the same person, with a tail on the last one */
function outlineOf(record: BubbleRecord): Path2D {
    const known = outlines.get(record);
    if (known) {
        return known;
    }
    const { box: { w, h }, mine, place: { first, last } } = record;
    const path = new Path2D();
    const top = first ? ROUND : JOINED, bottom = last ? 4 : JOINED;
    path.roundRect(0, 0, w, h, mine ? [ROUND, top, bottom, ROUND] : [top, ROUND, ROUND, bottom]);
    if (last) {
        /* Out of the bottom corner of its side, turning the same way as the rest: they would cut each other otherwise */
        if (mine) {
            path.moveTo(w - 9, h - 13);
            path.lineTo(w, h - 13);
            path.quadraticCurveTo(w, h - 5, w + 5.5, h - 0.6);
            path.quadraticCurveTo(w + 1, h, w - 9, h);
        } else {
            path.moveTo(9, h);
            path.quadraticCurveTo(-1, h, -5.5, h - 0.6);
            path.quadraticCurveTo(0, h - 5, 0, h - 13);
            path.lineTo(9, h - 13);
        }
        path.closePath();
    }
    outlines.set(record, path);
    return path;
}

function paintBubble(ctx: Ctx, record: BubbleRecord, state: BubbleState, palette: Palette): void {
    const { box: { w, h }, colors, mine, entry } = record;
    if (record.big) {
        ctx.drawParagraph(record.big, mine ? w - record.big.longestLine - 2 : 2, 0);
        paintTimePill(ctx, record, state, palette, mine ? w : null, h - 1, palette.pill);
        return;
    }

    const outline = outlineOf(record);
    /* A shadow without a blur, a point under: it costs nothing, and is enough over a color */
    ctx.save();
    ctx.translate(0, 1);
    ctx.fillStyle = palette.shadow;
    ctx.fill(outline);
    ctx.restore();
    if (mine) {
        const gradient = ctx.createLinearGradient(0, 0, 0, Math.max(h, 90));
        gradient.addColorStop(0, colors.fill[0]);
        gradient.addColorStop(1, colors.fill[1]);
        ctx.fillStyle = gradient;
    } else {
        ctx.fillStyle = colors.fill[0];
    }
    ctx.fill(outline);

    paintName(ctx, record, palette);
    paintForward(ctx, record);
    paintReply(ctx, record, palette);
    if (record.photo) {
        paintPhoto(ctx, record, record.photo, state.picture, state.progress);
    }
    if (record.voice) {
        paintVoice(ctx, record, record.voice.y, state.voice);
    }
    if (record.text) {
        ctx.drawParagraph(record.text.paragraph, PAD, record.text.y);
    }
    record.chips?.forEach((chip) => paintChip(ctx, chip, record));

    if (record.photo && !entry.text && !record.chips) {
        paintTimePill(ctx, record, state, palette, w - 9, h - 9, "rgba(20, 10, 6, 0.46)");
    } else {
        paintTime(ctx, record, state, w - PAD + 2, h - 12, colors.meta, palette.dark ? "#ffffff" : colors.accent, palette.bad);
    }
}

function paintName(ctx: Ctx, { name, author, box, colors }: BubbleRecord, palette: Palette): void {
    if (name && author) {
        const y = name.y + 8, room = box.w - 2 * PAD - (author.bot ? 34 : 0);
        const w = drawLabel(ctx, author.nick, PAD, y, looks.name(palette.names[author.color & 7]), { width: room });
        if (author.bot) {
            paintBotTag(ctx, PAD + w + 6, y, colors.meta);
        }
    }
}

export function paintBotTag(ctx: Ctx, x: number, y: number, color: string): void {
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = color;
    ctx.fillRect(x, y - 7.5, 26, 15, 4.5);
    ctx.restore();
    drawLabel(ctx, "bot", x + 13, y, { size: 10.5, weight: 600, color }, { align: "center" });
}

function paintForward(ctx: Ctx, { forward, box, colors }: BubbleRecord): void {
    if (forward) {
        const y = forward.y + 9;
        drawIcon(ctx, "forward", PAD + 6, y, 13, colors.accent);
        drawLabel(ctx, forward.text, PAD + 17, y, looks.small(colors.accent), { width: box.w - 2 * PAD - 17 });
    }
}

function paintReply(ctx: Ctx, { reply, box, colors, mine }: BubbleRecord, palette: Palette): void {
    if (reply) {
        const color = mine ? colors.accent : palette.names[reply.color & 7];
        const x = PAD - 4, w = box.w - 2 * PAD + 8;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, reply.y, w, 40, 7);
        ctx.clip();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.13;
        ctx.fillRect(x, reply.y, w, 40);
        ctx.globalAlpha = 1;
        ctx.fillRect(x, reply.y, 3, 40);
        ctx.restore();
        drawLabel(ctx, reply.name, x + 11, reply.y + 12, looks.replyName(color), { width: w - 16 });
        drawLabel(ctx, reply.text, x + 11, reply.y + 28, looks.replyText(colors.text), { width: w - 16 });
    }
}

function paintChip(ctx: Ctx, { x, y, w, h, emoji, count, own }: Chip, { colors }: BubbleRecord): void {
    ctx.save();
    ctx.globalAlpha = own ? 1 : 0.15;
    ctx.fillStyle = colors.accent;
    ctx.fillRect(x, y, w, h, h / 2);
    ctx.restore();
    const ink = own ? colors.onAccent : colors.text;
    drawLabel(ctx, emoji, x + 8, y + h / 2, { size: 15.5, color: ink });
    if (count) {
        drawLabel(ctx, count, x + 31, y + h / 2, looks.count(ink));
    }
}

/* }}} */
/* {{{ The time and the marks */

/* They end at |x| */
function paintTime(ctx: Ctx, { entry, mine, time }: BubbleRecord, { status }: BubbleState, x: number, y: number,
                   mark: string, read: string, failed: string): void {
    if (mine) {
        drawMarks(ctx, status, x, y, { mark, read, failed: isDraft(entry) ? failed : mark });
        x -= MARKS_WIDTH + 3;
    }
    drawLabel(ctx, time, x, y, looks.time(mark), { align: "right" });
}

/* Over a picture, or without a bubble. |right|: where it ends; null: it starts at the left */
function paintTimePill(ctx: Ctx, record: BubbleRecord, state: BubbleState, palette: Palette, right: number | null, bottom: number,
                       color: string): void {
    const w = widthOf(record.time, looks.time("#ffffff")) + (record.mine ? MARKS_WIDTH + 3 : 0) + 14;
    const end = right === null ? w : right;
    ctx.fillStyle = color;
    ctx.fillRect(end - w, bottom - 20, w, 20, 10);
    paintTime(ctx, record, state, end - 7, bottom - 10, "#ffffff", "#ffffff", palette.bad);
}

/* }}} */
