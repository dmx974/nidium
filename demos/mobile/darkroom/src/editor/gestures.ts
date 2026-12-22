/*
    What fingers (or the mouse) do on the picture: one drags a handle, paints or pans; two zoom; a double tap
    zooms; a finger held still shows the picture before the edit. Positions are on the stage, in points.
*/
import { apply } from "../model/geometry.ts";
import type { Point, Rect } from "../model/geometry.ts";
import { copy } from "../model/settings.ts";
import { useStore } from "../store.ts";
import { handlesOf } from "./overlay.ts";
import type { Handle, Marks } from "./overlay.ts";
import type { Frame, Session } from "./session.ts";

type Mode = "idle" | "pan" | "pinch" | "handle" | "crop" | "paint";

const REACH = 28;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export class Gestures {
    private readonly store = useStore();
    private readonly pointers = new Map<number, Point>();
    private mode: Mode = "idle";
    private handle: Handle | null = null;
    private start: Point = [0, 0];
    private startRect: Rect = [0, 0, 1, 1];
    private moved = false;
    private tapAt = 0;
    private hold = 0;
    private velocity: Point = [0, 0];
    private lastMove = 0;
    private glide = 0;

    constructor(private readonly session: Session, private readonly marks: () => Marks, private readonly stage: () => { w: number; h: number }) {}

    get busy(): boolean { return this.pointers.size > 0; }

    down(id: number, x: number, y: number): void {
        cancelAnimationFrame(this.glide);
        clearTimeout(this.hold);
        this.pointers.set(id, [x, y]);
        const frame = this.session.frame;
        if (!frame) return;
        if (this.pointers.size > 1) {
            this.finish();
            this.mode = "pinch";
            this.session.frozen = true;
            return;
        }
        this.start = [x, y];
        this.moved = false;
        this.velocity = [0, 0];
        const marks = this.marks(), settings = this.store.settings;
        const near = handlesOf(settings, frame, marks, this.stage().h)
            .find((h) => Math.abs(h.x - x) < REACH && (h.kind == "split" || Math.abs(h.y - y) < REACH));
        this.startRect = copy(settings.crop.rect);
        if (near) {
            this.handle = near;
            this.mode = "handle";
        } else if (marks.cropping) {
            this.mode = "crop";
        } else if (settings.masks[marks.mask]?.type == "brush") {
            this.mode = "paint";
            this.beginStroke(x, y);
        } else {
            this.mode = "pan";
            this.hold = setTimeout(() => {
                if (this.mode == "pan" && !this.moved) this.store.holding = true;
            }, 320);
        }
    }

    move(id: number, x: number, y: number): void {
        const last = this.pointers.get(id), frame = this.session.frame;
        if (!last || !frame) return;
        if (this.mode == "pinch") return this.pinch(id, x, y);
        this.pointers.set(id, [x, y]);
        const dx = x - last[0], dy = y - last[1];
        if (Math.hypot(x - this.start[0], y - this.start[1]) > 6) this.moved = true;
        const { session } = this;
        if (this.mode == "pan" && this.moved && !this.store.holding) {
            session.view.panX += dx;
            session.view.panY += dy;
            const now = performance.now(), dt = Math.max(8, now - this.lastMove);
            this.velocity = [dx / dt, dy / dt];
            this.lastMove = now;
            session.invalidate();
        } else if (this.mode == "handle") {
            this.dragHandle(x, y, frame);
        } else if (this.mode == "crop" && this.moved) {
            const [rx, ry, rw, rh] = this.startRect;
            const u = clamp(rx + (x - this.start[0]) / frame.rect.w, 0, 1 - rw);
            const v = clamp(ry + (y - this.start[1]) / frame.rect.h, 0, 1 - rh);
            this.store.edit((s) => { s.crop.rect = [u, v, rw, rh]; });
        } else if (this.mode == "paint") {
            this.paint(x, y);
        }
    }

    up(id: number): void {
        if (!this.pointers.delete(id)) return;
        clearTimeout(this.hold);
        if (this.mode == "pinch") {
            if (this.pointers.size) return;
            this.session.frozen = false;
            this.session.change(this.session.settings);
            this.mode = "idle";
            return;
        }
        const tap = this.mode == "pan" && !this.moved && !this.store.holding;
        const fling = this.mode == "pan" && this.moved && performance.now() - this.lastMove < 80;
        this.finish();
        if (tap) this.tap(this.start[0], this.start[1]);
        if (fling) this.coast();
    }

    /* Ends what one finger was doing, with its step of history */
    private finish(): void {
        clearTimeout(this.hold);
        this.store.holding = false;
        if (this.mode == "paint") this.store.commit("Brush");
        else if (this.mode == "crop" && this.moved) this.store.commit("Crop");
        else if (this.mode == "handle") {
            const kind = this.handle?.kind;
            if (kind == "corner") this.store.commit("Crop");
            else if (kind == "focus") this.store.commit("Focus");
            else if (kind != "split") this.store.commit("Mask");
        }
        this.mode = "idle";
    }

    private pinch(id: number, x: number, y: number): void {
        const before = [...this.pointers.values()];
        this.pointers.set(id, [x, y]);
        const after = [...this.pointers.values()];
        if (after.length < 2 || this.marks().cropping) return;
        const middle = (p: Point[]): Point => [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
        const spread = (p: Point[]) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
        const a = middle(before), b = middle(after), { view } = this.session, size = this.stage();
        view.panX += b[0] - a[0];
        view.panY += b[1] - a[1];
        view.zoomAt(spread(after) / Math.max(1, spread(before)), b[0] - size.w / 2, b[1] - size.h / 2);
        this.session.invalidate();
    }

    private tap(x: number, y: number): void {
        const now = performance.now();
        if (now - this.tapAt > 320) {
            this.tapAt = now;
            return;
        }
        this.tapAt = 0;
        const { view } = this.session, size = this.stage();
        if (view.zoom > 1.05) view.reset();
        else view.zoomAt(2.6, x - size.w / 2, y - size.h / 2);
        window.haptic("light");
        this.session.change(this.session.settings);
    }

    /* The pan goes on after the finger left, and slows down */
    private coast(): void {
        let [vx, vy] = this.velocity;
        let last = performance.now();
        const step = () => {
            const now = performance.now(), dt = Math.min(40, now - last);
            last = now;
            this.session.view.panX += vx * dt;
            this.session.view.panY += vy * dt;
            const decay = Math.pow(0.995, dt);
            vx *= decay;
            vy *= decay;
            this.session.invalidate();
            if (Math.hypot(vx, vy) > 0.03) this.glide = requestAnimationFrame(step);
        };
        this.glide = requestAnimationFrame(step);
    }

    private dragHandle(x: number, y: number, frame: Frame): void {
        const handle = this.handle!, store = this.store;
        if (handle.kind == "split") {
            this.session.split = clamp(x / this.stage().w, 0.03, 0.97);
            return this.session.invalidate();
        }
        if (handle.kind == "corner") return this.dragCorner(handle.corner, x, y, frame);
        const u = clamp((x - frame.rect.x) / frame.rect.w, 0, 1), v = clamp((y - frame.rect.y) / frame.rect.h, 0, 1);
        if (handle.kind == "focus") return store.edit((s) => { s.blurX = u; s.blurY = v; });
        const [su, sv] = apply(frame.layout.matrix, u, v);
        const index = this.marks().mask;
        store.edit((s) => {
            const mask = s.masks[index];
            if (handle.kind == "from") mask.a = [su, sv];
            else if (handle.kind == "to") mask.b = [su, sv];
            else if (handle.kind == "center") mask.c = [su, sv];
            else {
                /* The radius handle sets a circle on the picture, whatever its shape */
                const source = this.session.source!;
                mask.rx = Math.max(0.04, Math.hypot(su - mask.c[0], (sv - mask.c[1]) * source.height / source.width));
                mask.ry = mask.rx * source.width / source.height;
            }
        });
    }

    /* The opposite corner stays; a fixed aspect keeps its shape */
    private dragCorner(corner: number, x: number, y: number, frame: Frame): void {
        const [rx, ry, rw, rh] = this.startRect;
        const left = corner == 0 || corner == 3, top = corner < 2;
        const fx = left ? rx + rw : rx, fy = top ? ry + rh : ry;
        const u = clamp((x - frame.rect.x) / frame.rect.w, 0, 1), v = clamp((y - frame.rect.y) / frame.rect.h, 0, 1);
        const locked = this.store.settings.crop.aspect != "free";
        let w = Math.max(0.12, left ? fx - u : u - fx), h = Math.max(0.12, top ? fy - v : v - fy);
        if (locked) {
            const shape = rw / rh;
            w = Math.min(Math.max(w, h * shape), left ? fx : 1 - fx, (top ? fy : 1 - fy) * shape);
            h = w / shape;
        } else {
            w = Math.min(w, left ? fx : 1 - fx);
            h = Math.min(h, top ? fy : 1 - fy);
        }
        this.store.edit((s) => { s.crop.rect = [left ? fx - w : fx, top ? fy - h : fy, w, h]; });
    }

    private sourceAt(x: number, y: number): Point | null {
        const frame = this.session.frame!;
        const u = (x - frame.rect.x) / frame.rect.w, v = (y - frame.rect.y) / frame.rect.h;
        return u < -0.05 || v < -0.05 || u > 1.05 || v > 1.05 ? null : apply(frame.layout.matrix, u, v);
    }

    private beginStroke(x: number, y: number): void {
        const at = this.sourceAt(x, y), index = this.marks().mask;
        this.store.edit((s) => {
            const mask = s.masks[index];
            mask.strokes.push({ p: at ? [...at] : [], size: mask.size / this.session.view.zoom, erase: mask.erase });
        });
    }

    private paint(x: number, y: number): void {
        const at = this.sourceAt(x, y), index = this.marks().mask, source = this.session.source!;
        if (!at) return;
        const long = Math.max(source.width, source.height);
        this.store.edit((s) => {
            const stroke = s.masks[index].strokes.at(-1);
            if (!stroke) return;
            const p = stroke.p;
            if (!p.length) return void p.push(at[0], at[1]);
            const u = p[p.length - 2], v = p[p.length - 1];
            const distance = Math.hypot((at[0] - u) * source.width, (at[1] - v) * source.height) / long;
            const count = Math.floor(distance / (stroke.size * 0.22));
            for (let i = 1; i <= count; i++) p.push(u + (at[0] - u) * i / count, v + (at[1] - v) * i / count);
        });
    }
}
