/* The pictures of the painter of the demo mode: a sea, its sky and what goes over it, drawn on a canvas */

import { bytesOf, sheet, thumbOf } from "./picture-file.ts";
import type { Postcard } from "../bots/postcard.ts";

type Ctx = CanvasRenderingContext2D;

/* The sky from its top to the horizon, the sun, the land and the sea */
interface Mood { sky: [string, string, string, string]; sun: string; land: [string, string, string]; sea: [string, string] }

const MOODS: Mood[] = [
    { sky: ["#1c1446", "#6a2f78", "#e0605c", "#ffc98a"], sun: "#fff0c8", land: ["#7a3f6b", "#4a2a58", "#241a3c"], sea: ["#c8646a", "#1a1838"] },
    { sky: ["#123c66", "#3b86a4", "#9fd0cc", "#fbeed0"], sun: "#fffbe6", land: ["#6fa3a8", "#3f7480", "#1d4152"], sea: ["#8cc4c4", "#0f3a50"] },
    { sky: ["#241336", "#7c2a5e", "#f07a50", "#ffd9a0"], sun: "#fff3d0", land: ["#94466a", "#5c2c56", "#2c1836"], sea: ["#e08a68", "#28142e"] },
    { sky: ["#4a86c4", "#8fbce0", "#d6e6ea", "#fff4dc"], sun: "#ffffff", land: ["#9db9c4", "#6a92a0", "#34606e"], sea: ["#a8ccd6", "#245a72"] },
    { sky: ["#070b22", "#152350", "#2f4a86", "#7c8fc0"], sun: "#f4f1e0", land: ["#2c3f70", "#1c2a52", "#0c1430"], sea: ["#4c669c", "#080e26"] }
];
const W = 600, H = 800;

const between = (low: number, high: number): number => low + Math.random() * (high - low);

function wash(ctx: Ctx, y: number, h: number, colors: string[]): void {
    const gradient = ctx.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, y, W, h);
}

function ridge(ctx: Ctx, base: number, height: number, color: string): void {
    const waves = [1, 2.3, 5.1].map((pace) => ({ pace: pace * between(0.004, 0.008), at: between(0, 6.28), high: height / pace }));
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, base + 2);
    for (let x = 0; x <= W; x += 6) {
        ctx.lineTo(x, base - Math.max(0, waves.reduce((y, { pace, at, high }) => y + (Math.sin(x * pace + at) + 0.55) * high, 0)));
    }
    ctx.lineTo(W, base + 2);
    ctx.closePath();
    ctx.fill();
}

function sun(ctx: Ctx, x: number, y: number, r: number, color: string): void {
    const glow = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 5);
    glow.addColorStop(0, color + "90");
    glow.addColorStop(1, color + "00");
    ctx.fillStyle = glow;
    ctx.fillRect(x - r * 5, y - r * 5, r * 10, r * 10);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}

/* The light of the sun on the water: strokes that get wider and further from each other as they come nearer */
function glitter(ctx: Ctx, x: number, horizon: number, color: string): void {
    ctx.fillStyle = color;
    for (let y = horizon + 3, i = 0; y < H; y += 4 + (y - horizon) * 0.045, i++) {
        const depth = (y - horizon) / (H - horizon), wide = 16 + depth * 90;
        for (let k = 0; k < 3; k++) {
            const w = between(0.25, 1) * wide;
            ctx.globalAlpha = between(0.25, 0.75) * (1 - depth * 0.6);
            ctx.fillRect(x + between(-0.6, 0.6) * wide - w / 2, y, w, 1.6 + depth * 4, 2);
        }
    }
    ctx.globalAlpha = 1;
}

function birds(ctx: Ctx, horizon: number, color: string): void {
    const x = between(120, 420), y = between(120, horizon * 0.5);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (let i = 0; i < 5; i++) {
        const bx = x + between(-90, 90), by = y + between(-50, 50), s = between(8, 17);
        ctx.beginPath();
        ctx.moveTo(bx - s, by - s * 0.45);
        ctx.quadraticCurveTo(bx - s * 0.3, by - s * 0.5, bx, by);
        ctx.quadraticCurveTo(bx + s * 0.3, by - s * 0.5, bx + s, by - s * 0.45);
        ctx.stroke();
    }
}

function boat(ctx: Ctx, x: number, y: number, s: number, hull: string, sail: string): void {
    const shape = (color: string, points: number[]): void => {
        ctx.fillStyle = color;
        ctx.beginPath();
        points.forEach((_, i) => i % 2 || ctx[i ? "lineTo" : "moveTo"](x + points[i] * s, y + points[i + 1] * s));
        ctx.closePath();
        ctx.fill();
    };
    shape(sail, [-1, -4, -1, -48, 24, -4]);
    shape(sail, [-4, -4, -4, -38, -18, -4]);
    shape(hull, [-24, 0, 28, 0, 20, 10, -18, 10]);
}

export function paintPostcard(): Postcard {
    const mood = MOODS[Math.floor(Math.random() * MOODS.length)], [far, middle, near] = mood.land;
    const canvas = sheet(W, H), ctx = canvas.getContext("2d")!;
    const horizon = between(430, 520), x = between(150, 450);

    wash(ctx, 0, horizon, mood.sky);
    sun(ctx, x, horizon - between(60, 190), between(34, 58), mood.sun);
    birds(ctx, horizon, near);
    ridge(ctx, horizon, 58, far);
    ridge(ctx, horizon, 36, middle);
    wash(ctx, horizon, H - horizon, mood.sea);
    glitter(ctx, x, horizon, mood.sun);
    boat(ctx, x + between(-150, 150), horizon + between(50, 150), between(0.9, 1.7), near, "#fff6e8");

    const bytes = new Uint8Array(bytesOf(canvas.toDataURL("image/png")));
    return { bytes, w: W, h: H, thumb: thumbOf(canvas) };
}
