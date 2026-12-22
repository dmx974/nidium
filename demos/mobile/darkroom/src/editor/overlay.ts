/*
    What is drawn over the picture: the crop frame, the split handle, the focus and the mask handles. The
    same places answer the fingers, so both come from `handlesOf`.
*/
import { apply } from "../model/geometry.ts";
import type { Settings } from "../model/settings.ts";
import type { Frame } from "./session.ts";

export interface Marks {
    cropping: boolean;
    split: boolean;
    focus: boolean;
    /* The mask whose handles are shown, -1 for none */
    mask: number;
}

export type HandleKind = "corner" | "split" | "focus" | "from" | "to" | "center" | "radius";

export interface Handle {
    readonly kind: HandleKind;
    readonly x: number;
    readonly y: number;
    /* Corner number: 0 top left, then clockwise */
    readonly corner: number;
}

const ACCENT = "#ffb547";

/* The crop rectangle on the stage, while the whole frame is shown */
export function cropBox(s: Settings, f: Frame) {
    const [x, y, w, h] = s.crop.rect;
    return { x: f.rect.x + x * f.rect.w, y: f.rect.y + y * f.rect.h, w: w * f.rect.w, h: h * f.rect.h };
}

export function handlesOf(s: Settings, f: Frame, marks: Marks, stageH: number): Handle[] {
    const at = (kind: HandleKind, x: number, y: number, corner = 0): Handle => ({ kind, x, y, corner });
    /* Output (0..1) to the stage */
    const out = (kind: HandleKind, u: number, v: number) => at(kind, f.rect.x + u * f.rect.w, f.rect.y + v * f.rect.h);
    if (marks.cropping) {
        const c = cropBox(s, f);
        return [at("corner", c.x, c.y, 0), at("corner", c.x + c.w, c.y, 1), at("corner", c.x + c.w, c.y + c.h, 2), at("corner", c.x, c.y + c.h, 3)];
    }
    if (marks.split) return [at("split", f.splitAt, stageH / 2)];
    if (marks.focus) return [out("focus", s.blurX, s.blurY)];
    const mask = s.masks[marks.mask];
    if (!mask || mask.type == "brush") return [];
    const source = (kind: HandleKind, x: number, y: number) => out(kind, ...apply(f.layout.inverse, x, y));
    if (mask.type == "linear") return [source("from", mask.a[0], mask.a[1]), source("to", mask.b[0], mask.b[1])];
    return [source("center", mask.c[0], mask.c[1]), source("radius", mask.c[0] + mask.rx, mask.c[1])];
}

export function drawOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, s: Settings, f: Frame, marks: Marks): void {
    ctx.clearRect(0, 0, w, h);
    if (marks.cropping) return drawCrop(ctx, w, h, cropBox(s, f));
    const handles = handlesOf(s, f, marks, h);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    if (marks.split) {
        ctx.beginPath();
        ctx.moveTo(f.splitAt, Math.max(0, f.rect.y));
        ctx.lineTo(f.splitAt, Math.min(h, f.rect.y + f.rect.h));
        ctx.stroke();
    }
    if (handles.length == 2) {
        ctx.beginPath();
        ctx.moveTo(handles[0].x, handles[0].y);
        ctx.lineTo(handles[1].x, handles[1].y);
        ctx.stroke();
    }
    for (const handle of handles) {
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, handle.kind == "split" ? 15 : 9, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(10,10,12,0.55)";
        ctx.fill();
        ctx.strokeStyle = handle.kind == "split" ? "#ffffff" : ACCENT;
        ctx.lineWidth = 2;
        ctx.stroke();
    }
}

function drawCrop(ctx: CanvasRenderingContext2D, w: number, h: number, c: { x: number; y: number; w: number; h: number }): void {
    ctx.fillStyle = "rgba(8,8,10,0.66)";
    ctx.fillRect(0, 0, w, c.y);
    ctx.fillRect(0, c.y + c.h, w, h - c.y - c.h);
    ctx.fillRect(0, c.y, c.x, c.h);
    ctx.fillRect(c.x + c.w, c.y, w - c.x - c.w, c.h);
    ctx.strokeStyle = "rgba(255,255,255,0.32)";
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let i = 1; i < 3; i++) {
        ctx.moveTo(c.x + c.w * i / 3, c.y);
        ctx.lineTo(c.x + c.w * i / 3, c.y + c.h);
        ctx.moveTo(c.x, c.y + c.h * i / 3);
        ctx.lineTo(c.x + c.w, c.y + c.h * i / 3);
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 1;
    ctx.strokeRect(c.x, c.y, c.w, c.h);
    ctx.lineWidth = 3;
    ctx.beginPath();
    const arm = 20;
    for (const [x, dx] of [[c.x, 1], [c.x + c.w, -1]]) {
        for (const [y, dy] of [[c.y, 1], [c.y + c.h, -1]]) {
            ctx.moveTo(x + dx * arm, y);
            ctx.lineTo(x, y);
            ctx.lineTo(x, y + dy * arm);
        }
    }
    ctx.stroke();
}
