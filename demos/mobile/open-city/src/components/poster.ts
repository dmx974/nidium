/*
 * The poster of Santa Coralina, painted with the 2D context: a sun cut in stripes, the sea, and palms before it.
 */
import { Random } from "../core/random.ts";
import { TAU, mix } from "../core/math.ts";

const SKY = [[0, "#24184a"], [0.38, "#8a2f6b"], [0.66, "#f0624d"], [0.86, "#ffa75c"], [1, "#ffd98f"]] as const;
const SEA = [[0, "#f59a5e"], [0.12, "#b34c64"], [0.5, "#4a2560"], [1, "#160f2e"]] as const;
const DARK = "#170d26";

type Ctx = CanvasRenderingContext2D;

export function paintPoster(ctx: Ctx, w: number, h: number, progress: number, step: string, failed: boolean): void {
    const horizon = h * (w > h ? 0.68 : 0.62), unit = Math.min(w, h);
    ctx.fillStyle = blend(ctx, 0, horizon, SKY);
    ctx.fillRect(0, 0, w, horizon);
    /* On a wide picture it's lower, under the name */
    if (w > h) paintSun(ctx, w / 2, horizon - unit * mix(0.09, -0.02, progress), unit * 0.23, horizon);
    else paintSun(ctx, w / 2, horizon - unit * mix(0.30, 0.10, progress), unit * 0.29, horizon);
    paintTowers(ctx, w, horizon, unit);
    ctx.fillStyle = blend(ctx, horizon, h, SEA);
    ctx.fillRect(0, horizon, w, h - horizon);
    paintGlitter(ctx, w, h, horizon, unit, progress);
    ctx.fillStyle = DARK;
    ctx.beginPath();
    ctx.moveTo(0, h); ctx.lineTo(0, h * 0.90); ctx.quadraticCurveTo(w * 0.35, h * 0.86, w, h * 0.95); ctx.lineTo(w, h);
    ctx.fill();
    paintPalm(ctx, w * 0.13, h * 0.93, horizon - unit * (w > h ? 0.22 : 0.36), unit * (w > h ? 0.30 : 0.36), 0.10);
    paintPalm(ctx, w * 0.90, h * 0.96, horizon - unit * 0.12, unit * 0.27, -0.14);
    paintTitle(ctx, w, h, unit, horizon, step, failed);
}

function blend(ctx: Ctx, from: number, to: number, stops: readonly (readonly [number, string])[]): CanvasGradient {
    const g = ctx.createLinearGradient(0, from, 0, to);
    for (const [at, color] of stops) g.addColorStop(at, color);
    return g;
}

function paintSun(ctx: Ctx, x: number, y: number, r: number, horizon: number): void {
    const g = ctx.createLinearGradient(0, y - r, 0, y + r);
    g.addColorStop(0, "#fff0b8"); g.addColorStop(0.55, "#ffb45c"); g.addColorStop(1, "#ff5d6c");
    ctx.fillStyle = g;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, x * 2, horizon); ctx.clip();
    /* Bands, thinner and further apart toward the sea */
    for (let k = 0, top = y - r; k < 9 && top < y + r; k++) {
        const thick = k == 0 ? r * 1.05 : r * 0.17 * (1 - k * 0.085), gap = r * (0.018 + k * 0.008);
        ctx.save();
        ctx.beginPath(); ctx.rect(x - r, top, 2 * r, thick); ctx.clip();
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU, false); ctx.fill();
        ctx.restore();
        top += thick + gap;
    }
    ctx.restore();
}

function paintTowers(ctx: Ctx, w: number, horizon: number, unit: number): void {
    const random = new Random(11);
    ctx.fillStyle = "rgba(94, 30, 84, 0.55)";
    for (let x = -10; x < w; x += unit * random.range(0.03, 0.07)) ctx.fillRect(x, horizon - unit * random.range(0.02, 0.13), unit * random.range(0.025, 0.05), unit * 0.13);
}

function paintGlitter(ctx: Ctx, w: number, h: number, horizon: number, unit: number, progress: number): void {
    const random = new Random(5), rows = 26;
    for (let k = 0; k < rows; k++) {
        const t = k / rows, y = horizon + (h - horizon) * (0.02 + t * 0.86), wide = unit * mix(0.27, 0.07, t) * random.range(0.5, 1.2);
        /* The reflection is lit as far as the work is done */
        ctx.fillStyle = t < progress ? `rgba(255, 214, 140, ${mix(0.95, 0.35, t)})` : "rgba(255, 190, 150, 0.10)";
        ctx.fillRect(w / 2 - wide / 2 + random.range(-0.03, 0.03) * unit, y, wide, 1.5 + t * 3);
    }
}

function paintPalm(ctx: Ctx, x: number, foot: number, top: number, size: number, lean: number): void {
    const tx = x + (foot - top) * lean;
    ctx.fillStyle = ctx.strokeStyle = DARK;
    ctx.beginPath();
    ctx.moveTo(x - size * 0.055, foot); ctx.quadraticCurveTo(x, (foot + top) / 2, tx - size * 0.02, top);
    ctx.lineTo(tx + size * 0.02, top); ctx.quadraticCurveTo(x + size * 0.07, (foot + top) / 2, x + size * 0.055, foot);
    ctx.fill();
    for (let k = 0; k < 10; k++) {
        /* A frond: its stem falls, its leaves hang from it */
        const a = -Math.PI / 2 + (k - 4.5) * 0.56, length = size * (0.86 + (k % 3) * 0.12);
        ctx.lineWidth = Math.max(1, size * 0.011);
        for (let s = 1; s <= 22; s++) {
            const t = s / 22, px = tx + Math.cos(a) * length * t, py = top + Math.sin(a) * length * t * 0.75 + length * 0.62 * t * t, hang = size * 0.22 * Math.sin(t * Math.PI * 0.92 + 0.2);
            ctx.beginPath();
            ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * hang * 0.55, py + hang);
            ctx.stroke();
        }
    }
}

function paintTitle(ctx: Ctx, w: number, h: number, unit: number, horizon: number, step: string, failed: boolean): void {
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fontFamily = "Avenir Next"; ctx.fontWeight = 800;
    const size = Math.min(w * 0.115, unit * 0.15), y = Math.max(horizon - unit * 0.86, size * 2);
    ctx.fillStyle = "#fff3da";
    ctx.fontSize = size * 0.5; ctx.fillText("SANTA", w / 2, y - size * 0.82);
    ctx.fontSize = size; ctx.fillText("CORALINA", w / 2, y);
    if (!failed) return;
    ctx.fontWeight = 500; ctx.fontSize = 13;
    ctx.fillStyle = "#ffb0a0";
    ctx.fillText("This device can't draw the island: " + step, w / 2, h * 0.965 - 6);
}

/* How far the loading is: a track, the colors of the sun as far as it is, and a glint that goes along what is done */
export function paintBar(ctx: Ctx, w: number, h: number, done: number, seconds: number): void {
    const thick = 10, y = (h - thick) / 2, long = Math.max(thick, w * done), sun = ctx.createLinearGradient(0, 0, w, 0);
    ctx.fillStyle = "rgba(255, 243, 218, 0.20)";
    ctx.beginPath(); ctx.roundRect(0, y, w, thick, thick / 2); ctx.fill();
    sun.addColorStop(0, "#ff5d6c"); sun.addColorStop(0.6, "#ffa75c"); sun.addColorStop(1, "#fff0b8");
    ctx.fillStyle = sun;
    ctx.beginPath(); ctx.roundRect(0, y, long, thick, thick / 2); ctx.fill();
    const at = (seconds * 0.7 % 1.4 - 0.2) * w, glint = ctx.createLinearGradient(at - 50, 0, at + 50, 0);
    glint.addColorStop(0, "rgba(255, 255, 255, 0)"); glint.addColorStop(0.5, "rgba(255, 255, 255, 0.55)"); glint.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glint;
    const from = Math.max(thick / 2, at - 50), to = Math.min(long - thick / 2, at + 50);
    if (to > from) ctx.fillRect(from, y, to - from, thick);
}
