/*
 * What changes the world among the gestures: a finger that comes from an edge of the screen holds the wave between
 * two worlds, and a quick flick across sends it.
 */
export interface SwipeListener {
    /** A finger holds the wave. |side|: 1 to the next world, -1 to the one before */
    grab(side: 1 | -1): void;
    /** It moved it that far: 0 to 1 */
    drag(at: number): void;
    release(go: boolean): void;
    flick(side: 1 | -1): void;
}

const EDGE = 22;                    // points
const STOPPED = 80;                 // milliseconds without a move: the finger isn't throwing anything
const FLICK_TIME = 240;             // milliseconds
const FLICK_LENGTH = 0.3;           // of the width

interface Start { readonly x: number; readonly y: number; readonly time: number }

export class Swipe {
    private readonly starts = new Map<number, Start>();
    private holder: number | null = null;
    private side: 1 | -1 = 1;
    private lastX = 0;
    private speed = 0;
    private lastTime = 0;

    constructor(private readonly listener: SwipeListener) {}

    /** True when the finger is for the wave and not for the matter */
    down(id: number, x: number, y: number, width: number): boolean {
        const time = performance.now();
        if (this.holder === null && this.starts.size == 0 && (x < EDGE || x > width - EDGE)) {
            this.holder = id;
            this.side = x < EDGE ? -1 : 1;
            this.lastX = x;
            this.lastTime = time;
            this.speed = 0;
            this.starts.set(id, { x, y, time });
            this.listener.grab(this.side);
            return true;
        }
        this.starts.set(id, { x, y, time });
        return false;
    }

    move(id: number, x: number, width: number): boolean {
        const start = this.starts.get(id);
        if (this.holder !== id || !start) {
            return false;
        }
        const time = performance.now();
        const speed = (x - this.lastX) / Math.max(4, time - this.lastTime);
        this.speed += (speed - this.speed) * 0.4;
        this.lastX = x;
        this.lastTime = time;
        this.listener.drag((start.x - x) * this.side / (width * 0.8));
        return true;
    }

    up(id: number, x: number, y: number, width: number): void {
        const start = this.starts.get(id);
        const alone = this.starts.size == 1;
        this.starts.delete(id);
        if (!start) {
            return;
        }
        const dx = x - start.x, dy = y - start.y;
        if (this.holder === id) {
            this.holder = null;
            const towards = -dx * this.side, stopped = performance.now() - this.lastTime > STOPPED;
            const speed = stopped ? 0 : -this.speed * this.side;       // points per millisecond
            this.listener.release(speed > 0.35 || (towards > width * 0.4 && speed > -0.2));
        } else if (alone && performance.now() - start.time < FLICK_TIME && Math.abs(dx) > width * FLICK_LENGTH && Math.abs(dy) < Math.abs(dx) * 0.35) {
            this.listener.flick(dx < 0 ? 1 : -1);
        }
    }
}
