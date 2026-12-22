/* The pictures and the voices in the bubbles */

import type { BubbleRecord, Box } from "./bubble-layout.ts";
import { drawLabel } from "../design/text.ts";
import { duration } from "../design/times.ts";
import { PAD } from "./bubble-layout.ts";

type Ctx = CanvasRenderingContext2D;

export interface VoiceState {
    playing: boolean;
    /* Where it is, from 0 to 1 */
    at: number;
}

/* {{{ Pictures */

/* The four rows of the small picture that came with the message, until the picture is here */
function paintThumb(ctx: Ctx, thumb: string | undefined, { x, y, w, h }: Box): void {
    const gradient = ctx.createLinearGradient(0, y, 0, y + h);
    for (let row = 0; row < 4; row++) {
        const color = [0, 0, 0];
        for (let i = 0; i < 12; i++) {
            const at = row * 24 + i * 2;
            color[i % 3] += parseInt(thumb?.slice(at, at + 2) || "80", 16) / 4;
        }
        gradient.addColorStop((row + 0.5) / 4, `rgb(${color.map(Math.round).join(",")})`);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, w, h);
}

export function paintPhoto(ctx: Ctx, record: BubbleRecord, box: Box, picture: Image | null, progress: number | null): void {
    const { x, y, w, h } = box, { entry, mine, place } = record;
    const alone = !entry.text && !record.chips;
    /* The corners are the ones of the bubble where it touches them */
    const outer = y > PAD ? 6 : 15, joined = y > PAD ? 6 : place.first ? 15 : 4;
    const low = alone ? 15 : 6, tail = alone ? 3 : 6;
    ctx.save();
    const shape = new Path2D();
    shape.roundRect(x, y, w, h, mine ? [outer, joined, tail, low] : [joined, outer, low, tail]);
    ctx.clip(shape);
    if (picture) {
        /* The middle of it, when it hasn't the shape of its box */
        const scale = Math.max(w / picture.width, h / picture.height);
        const sw = w / scale, sh = h / scale;
        ctx.drawImage(picture, (picture.width - sw) / 2, (picture.height - sh) / 2, sw, sh, x, y, w, h);
    } else {
        paintThumb(ctx, entry.media?.thumb, box);
    }
    ctx.restore();
    if (progress !== null) {
        paintProgress(ctx, x + w / 2, y + h / 2, progress);
    }
}

function paintProgress(ctx: Ctx, x: number, y: number, part: number): void {
    ctx.fillStyle = "rgba(20, 10, 6, 0.45)";
    ctx.fillRect(x - 24, y - 24, 48, 48, 24);
    ctx.save();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(x, y, 18, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(0.06, part));
    ctx.stroke();
    ctx.restore();
}

/* }}} */
/* {{{ Voices */

const BAR = 4.6;

/* Where the bars are: a finger moves the time there */
export const voiceBars = ({ box }: BubbleRecord, y: number): Box => ({ x: PAD + 48, y, w: box.w - 2 * PAD - 50, h: 28 });

export function paintVoice(ctx: Ctx, record: BubbleRecord, y: number, { playing, at }: VoiceState): void {
    const { colors: { accent, onAccent, meta }, entry } = record;
    const seconds = entry.media?.dur || 0;
    ctx.fillStyle = accent;
    ctx.fillRect(PAD, y + 1, 38, 38, 19);
    paintPlay(ctx, PAD + 19, y + 20, playing, onAccent);

    const bars = voiceBars(record, y);
    paintWave(ctx, entry.media?.wave || "", bars, at, accent);
    drawLabel(ctx, duration(at > 0 ? at * seconds : seconds), bars.x, y + 35, { size: 12, weight: 500, color: meta });
}

/* The loudness of a voice: a digit in base 32 per part. What was heard is darker */
export function paintWave(ctx: Ctx, wave: string, { x, y, w, h }: Box, at: number, color: string): void {
    const count = Math.floor(w / BAR);
    ctx.save();
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
        const loud = (parseInt(wave[Math.floor(i * wave.length / count)], 32) || 0) / 31;
        const height = 3 + loud * (h - 7);
        ctx.globalAlpha = i / count < at ? 1 : 0.36;
        ctx.fillRect(x + i * BAR, y + (h - height) / 2, 2.8, height, 1.4);
    }
    ctx.restore();
}

function paintPlay(ctx: Ctx, x: number, y: number, playing: boolean, color: string): void {
    ctx.fillStyle = color;
    if (playing) {
        ctx.fillRect(x - 6, y - 7, 4, 14, 1.5);
        ctx.fillRect(x + 2, y - 7, 4, 14, 1.5);
        return;
    }
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x - 4.5, y - 8);
    ctx.lineTo(x + 8.5, y);
    ctx.lineTo(x - 4.5, y + 8);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
}

/* }}} */
