/* What is drawn by hand: the bird, the picture of a person, the marks of a message, the drawings of the wallpaper */

import { DISCS } from "./palette.ts";
import { drawLabel } from "./text.ts";
import { Status } from "../net/chat.ts";

type Ctx = CanvasRenderingContext2D;

export const drawIcon = (ctx: Ctx, name: string, x: number, y: number, size: number, color: string): boolean =>
    UI.drawIcon(ctx, "lucide:" + name, x, y, size, color);

/* {{{ The tern: two long wings and a forked tail, in a square of 100 */

const BIRD = new Path2D("M4 30 C18 25 33 30 45 44 C50 34 62 18 96 8 C80 22 69 36 63 52 C66 58 72 66 88 82 C76 78 66 74 58 68 " +
    "C56 76 50 88 34 95 C40 86 43 76 43 66 C36 48 24 37 4 30 Z");

export function drawBird(ctx: Ctx, x: number, y: number, size: number, color: string): void {
    ctx.save();
    ctx.translate(x - size / 2, y - size / 2);
    ctx.scale(size / 100, size / 100);
    ctx.fillStyle = color;
    ctx.fill(BIRD);
    ctx.restore();
}

export function drawLogo(ctx: Ctx, x: number, y: number, size: number): void {
    const gradient = ctx.createLinearGradient(x, y, x + size * 0.7, y + size);
    gradient.addColorStop(0, "#ffa26b");
    gradient.addColorStop(0.55, "#e8552d");
    gradient.addColorStop(1, "#a92d50");
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, size, size, size * 0.27);
    drawBird(ctx, x + size * 0.51, y + size * 0.5, size * 0.66, "#ffffff");
}

/* }}} */
/* {{{ The picture of a person or of a chat */

/* The bots and the chats of the server have a drawing */
const EMBLEMS: Record<string, string> = {
    marlow: "anchor", iris: "palette", pico: "music", echo: "repeat-2",
    harbour: "ship", "harbour notes": "megaphone", "the long haul": "waves", "notes to self": "bookmark"
};

function initials(name: string): string {
    const words = name.trim().split(/\s+/);
    const first = [...words[0]][0] || "?";
    return (words.length > 1 ? first + [...words[words.length - 1]][0] : first).toUpperCase();
}

/* |x|, |y|: its center */
export function drawAvatar(ctx: Ctx, x: number, y: number, radius: number, name: string, color: number): void {
    const [top, bottom] = DISCS[color & 7];
    const gradient = ctx.createLinearGradient(0, y - radius, 0, y + radius);
    gradient.addColorStop(0, top);
    gradient.addColorStop(1, bottom);
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius, radius);
    const emblem = EMBLEMS[name.toLowerCase()];
    if (!emblem || !drawIcon(ctx, emblem, x, y, radius * 0.98, "#ffffff")) {
        drawLabel(ctx, initials(name), x, y, { size: radius * 0.82, weight: 600, color: "#ffffff" }, { align: "center" });
    }
}

/* }}} */
/* {{{ The marks of a message: how far it went */

const TICK = new Path2D("M4.5 5.6 L7.3 8.4 L13.4 1.6");
const SECOND_TICK = new Path2D("M0.6 5.6 L3.4 8.4 M5.9 5.7 L9.5 1.6");
export const MARKS_WIDTH = 17;

export interface MarkColors { mark: string; read: string; failed: string }

/* It ends at |x|, and |y| is its middle */
export function drawMarks(ctx: Ctx, status: Status, x: number, y: number, colors: MarkColors): void {
    ctx.save();
    ctx.translate(x - 16, y - 5);
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = status == Status.Failed ? colors.failed : status == Status.Read ? colors.read : colors.mark;
    if (status == Status.Failed || status == Status.Waiting) {
        /* A clock, or an exclamation mark, in a circle */
        ctx.beginPath();
        ctx.arc(9.5, 5, 4.6, 0, 2 * Math.PI);
        ctx.moveTo(9.5, 2.4);
        ctx.lineTo(9.5, 5.2);
        if (status == Status.Failed) {
            ctx.moveTo(9.5, 7.3);
            ctx.lineTo(9.5, 7.4);
        } else {
            ctx.lineTo(11.4, 6.2);
        }
        ctx.stroke();
    } else {
        ctx.stroke(TICK);
        if (status != Status.Sent) {
            ctx.stroke(SECOND_TICK);
        }
    }
    ctx.restore();
}

/* }}} */
/* {{{ The wallpaper: small drawings of the sea, scattered without touching */

const DOODLES = ["anchor", "fish", "waves", "shell", "ship-wheel", "sailboat", "compass", "sun", "cloud", "feather", "life-buoy", "wind",
                 "umbrella", "map", "bird", "moon", "star", "snail", "leaf", "cloud-sun", "binoculars", "tent-tree"];
const DOODLE_STEP = 47;

export function drawDoodles(ctx: Ctx, width: number, height: number, color: string): void {
    /* The same picture each time */
    let seed = 7;
    const random = (): number => (seed = seed * 16807 % 2147483647) / 2147483647;

    for (let row = -1; row * DOODLE_STEP < height + DOODLE_STEP; row++) {
        for (let column = -1; column * DOODLE_STEP < width + DOODLE_STEP; column++) {
            const x = (column + (row & 1) / 2) * DOODLE_STEP + (random() - 0.5) * 13;
            const y = row * DOODLE_STEP + (random() - 0.5) * 13;
            const size = 17 + random() * 12;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate((random() - 0.5) * 1.1);
            const name = DOODLES[Math.floor(random() * DOODLES.length)];
            if (name == "bird") {
                drawBird(ctx, 0, 0, size * 1.15, color);
            } else {
                drawIcon(ctx, name, 0, 0, size, color);
            }
            ctx.restore();
        }
    }
}

/* }}} */
