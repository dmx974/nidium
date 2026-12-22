/* Where a picture is in the window: it fits, then two fingers or a double tap make it bigger, and one moves it */

import { animate } from "./motion.ts";
import type { Drag } from "./gesture.ts";

const LARGEST = 5;

interface FingerEvent { phase: string; id: number; x: number; y: number }

export class PinchView {
    x = 0;
    y = 0;
    private scale = 1;
    private fitted = { x: 0, y: 0, w: 1, h: 1 };
    private window = { w: 1, h: 1 };
    private readonly fingers = new Map<number, { x: number; y: number }>();
    private pinch: { x: number; y: number; distance: number } | null = null;

    constructor(private readonly changed: () => void) {}

    get width(): number { return this.fitted.w * this.scale; }
    get height(): number { return this.fitted.h * this.scale; }
    get isZoomed(): boolean { return this.scale > 1.01; }
    get isPinched(): boolean { return this.pinch !== null; }

    fit(width: number, height: number, pictureWidth: number, pictureHeight: number): void {
        const scale = Math.min(width / pictureWidth, height / pictureHeight);
        const w = pictureWidth * scale, h = pictureHeight * scale;
        this.window = { w: width, h: height };
        this.fitted = { x: (width - w) / 2, y: (height - h) / 2, w, h };
        this.scale = 1;
        this.place(this.fitted.x, this.fitted.y);
    }

    /* The point of the picture that is at (x, y) stays there */
    zoom(factor: number, x: number, y: number): void {
        const scale = Math.max(1, Math.min(LARGEST, this.scale * factor)), k = scale / this.scale;
        this.scale = scale;
        this.place(x - (x - this.x) * k, y - (y - this.y) * k);
    }

    toggle(x: number, y: number): void {
        const to = this.isZoomed ? 1 : 2.6, from = this.scale;
        animate(240, (k) => this.zoom((from + (to - from) * k) / this.scale, x, y));
    }

    drag(): Drag {
        let lastX = 0, lastY = 0;
        return {
            move: (dx, dy) => {
                if (!this.isPinched) {
                    this.place(this.x + dx - lastX, this.y + dy - lastY);
                }
                lastX = dx;
                lastY = dy;
            },
            end: (vx, vy) => {
                let done = 0;
                animate(420, (k) => {
                    this.place(this.x + vx * 0.14 * (k - done), this.y + vy * 0.14 * (k - done));
                    done = k;
                });
            }
        };
    }

    /* No room is left on a side the picture could fill */
    private place(x: number, y: number): void {
        const inside = (at: number, size: number, room: number): number =>
            size <= room ? (room - size) / 2 : Math.max(room - size, Math.min(0, at));
        this.x = inside(x, this.width, this.window.w);
        this.y = inside(y, this.height, this.window.h);
        this.changed();
    }

    /* {{{ Two fingers. Returns what stops listening */

    listen(): () => void {
        const listener = (e: FingerEvent): void => this.finger(e);
        window.on("finger", listener);
        return () => window.removeEventListener?.("finger", listener);
    }

    private finger({ phase, id, x, y }: FingerEvent): void {
        if (phase == "end" || phase == "cancel") {
            this.fingers.delete(id);
        } else {
            this.fingers.set(id, { x, y });
        }
        const [a, b] = [...this.fingers.values()];
        if (!b) {
            this.pinch = null;
            return;
        }
        const now = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
        if (this.pinch) {
            this.zoom(now.distance / this.pinch.distance, now.x, now.y);
            this.place(this.x + now.x - this.pinch.x, this.y + now.y - this.pinch.y);
        }
        this.pinch = now;
    }

    /* }}} */
}
