/* What the few canvases of the demo draw with (the step grid, the pads, the chips of the tracks) */
export const INK = "#f1edfa";
export const DIM = "#8f8ba8";
export const FAINT = "#55526a";
export const BRASS = "#e8c77a";

/* #rrggbb and an alpha */
export function alpha(hex: string, a: number): string {
    const n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
}

export function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number,
    color: string, weight = 500, align: CanvasTextAlign = "center"): void {
    ctx.font = weight + " " + size + "px system-ui";
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
}

export function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
    fill: string | CanvasGradient): void {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
    ctx.fill();
}

export function ring(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
    color: string, width = 1): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
    ctx.stroke();
}
