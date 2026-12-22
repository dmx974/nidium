/*
    What a finger (or the mouse) does on the feed: a drag along one axis, a tap, a double tap, a long
    press. It only reads places and times; what they do is up to who listens.
*/

export type Axis = "x" | "y";

export interface GestureListener {
    /* A finger came down: what moves stops under it */
    onPress(): void;
    /* |distance| from where the drag started, along its axis */
    onDrag(axis: Axis, distance: number): void;
    /* |velocity| in points per second */
    onRelease(axis: Axis, distance: number, velocity: number): void;
    onTap(x: number, y: number): void;
    onDoubleTap(x: number, y: number): void;
}

/* Points before a move is a drag, milliseconds between two taps, and the time a speed is measured on */
const SLOP = 9, DOUBLE_TAP = 280, NEAR = 40, SPEED_TIME = 90;

interface Sample { at: number; x: number; y: number }

export class Gestures {
    axis: Axis | null = null;
    down = false;
    private start: Sample = { at: 0, x: 0, y: 0 };
    private samples: Sample[] = [];
    private lastTap: Sample | null = null;
    private waiting = 0;

    constructor(private readonly listener: GestureListener) {}

    press(x: number, y: number): void {
        this.down = true;
        this.axis = null;
        this.start = { at: performance.now(), x, y };
        this.samples = [this.start];
        this.listener.onPress();
    }

    move(x: number, y: number): void {
        if (!this.down) return;

        const dx = x - this.start.x, dy = y - this.start.y, now = performance.now();
        this.samples.push({ at: now, x, y });
        while (this.samples.length > 2 && now - this.samples[0].at > SPEED_TIME) this.samples.shift();
        if (!this.axis) {
            if (Math.hypot(dx, dy) < SLOP) return;
            this.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
            /* The page starts from where the finger is, not from where it was */
            this.start = { at: now, x, y };
        }
        this.listener.onDrag(this.axis, this.distance(x, y));
    }

    release(x: number, y: number): void {
        if (!this.down) return;
        this.down = false;
        if (this.axis) this.listener.onRelease(this.axis, this.distance(x, y), this.speed());
    }

    /* The system took the finger */
    cancel(): void {
        if (this.down && this.axis) this.listener.onRelease(this.axis, 0, 0);
        this.down = false;
    }

    /* A click that isn't the end of a drag: a tap, unless another one follows */
    click(x: number, y: number): void {
        if (this.axis) return;
        const now = performance.now(), last = this.lastTap;

        clearTimeout(this.waiting);
        if (last && now - last.at < DOUBLE_TAP && Math.hypot(x - last.x, y - last.y) < NEAR) {
            /* A third tap is another double one */
            this.lastTap = { at: now, x, y };
            return this.listener.onDoubleTap(x, y);
        }
        this.lastTap = { at: now, x, y };
        this.waiting = setTimeout(() => this.listener.onTap(x, y), DOUBLE_TAP);
    }

    private distance(x: number, y: number): number {
        return this.axis == "x" ? x - this.start.x : y - this.start.y;
    }

    private speed(): number {
        const first = this.samples[0], last = this.samples[this.samples.length - 1];
        const time = last.at - first.at;
        /* Held still before it left */
        if (time <= 0 || performance.now() - last.at > SPEED_TIME) return 0;
        return (this.axis == "x" ? last.x - first.x : last.y - first.y) / time * 1000;
    }
}
