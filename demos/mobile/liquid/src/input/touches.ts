/*
 * The touches the matter feels: four fingers, and two invisible ones that play while nobody does. A touch fades in
 * and out, and follows its finger smoothly: nothing that comes or goes is a shock for the matter.
 */
import { TOUCHES } from "../gpu/common.wgsl.ts";

export interface Touch {
    /** The finger it follows, null when it's free */
    id: number | null;
    /** Now, a frame ago, and where the finger is: 0 to 1 from the top left corner */
    x: number; y: number;
    px: number; py: number;
    tx: number; ty: number;
    /** Widths and heights of the window per second */
    vx: number; vy: number;
    force: number;
    hue: number;
}

/** Where an invisible finger goes: it writes |tx| and |ty|, and returns its force */
export type Path = (index: number, time: number, touch: Touch) => number;

const FINGERS = TOUCHES - 2;
const QUIET = 14;                   // seconds without a finger before it plays by itself

const eased = (dt: number, speed: number): number => 1 - Math.exp(-dt * speed);

export class Touches {
    readonly list: readonly Touch[] = Array.from({ length: TOUCHES }, (_, i) => ({
        id: null, x: 0.5, y: 0.5, px: 0.5, py: 0.5, tx: 0.5, ty: 0.5, vx: 0, vy: 0, force: 0, hue: i / TOUCHES
    }));
    /** 1 while it plays by itself */
    attract = 1;
    private idle = QUIET;
    private next = 0;

    get playing(): boolean {
        return this.list.some((touch) => touch.id !== null);
    }

    /** Someone is there, even if no finger touches the matter: it waits before it plays by itself again */
    wake(): void {
        this.idle = 0;
    }

    /** null when four fingers are down already */
    start(id: number, x: number, y: number): Touch | null {
        this.wake();
        const free = [0, 1, 2, 3].map((i) => this.list[(this.next + i) % FINGERS]).filter((touch) => touch.id === null);
        if (!free.length) {
            return null;
        }
        /* The one that faded the most */
        const touch = free.reduce((best, other) => (other.force < best.force ? other : best));
        this.next = (this.list.indexOf(touch) + 1) % FINGERS;
        touch.id = id;
        touch.force = Math.min(touch.force, 0.2);
        touch.x = touch.px = touch.tx = x;
        touch.y = touch.py = touch.ty = y;
        touch.vx = touch.vy = 0;
        touch.hue = Math.random();
        return touch;
    }

    find(id: number): Touch | undefined {
        return this.list.find((touch) => touch.id === id);
    }

    end(touch: Touch): void {
        this.wake();
        touch.id = null;
    }

    update(dt: number, time: number, path: Path): void {
        this.idle = this.playing ? 0 : this.idle + dt;
        const alone = this.idle >= QUIET;
        this.attract += ((alone ? 1 : 0) - this.attract) * eased(dt, alone ? 0.6 : 4);
        if (this.attract < 0.001) {
            this.attract = 0;
        }
        for (let i = 0; i < TOUCHES; i++) {
            const touch = this.list[i], ghost = i >= FINGERS;
            const goal = ghost ? this.attract * path(i - FINGERS, time, touch) : touch.id === null ? 0 : 1;
            const pace = goal > touch.force ? 14 : ghost ? 3 : 7;
            touch.force += (goal - touch.force) * eased(dt, pace);
            if (touch.force < 0.004) {
                touch.force = 0;
            }
            this.follow(touch, dt, ghost);
        }
    }

    /* Events come at their own pace: the speed would be a staircase if the touch jumped where they are */
    private follow(touch: Touch, dt: number, ghost: boolean): void {
        touch.px = touch.x;
        touch.py = touch.y;
        const near = ghost ? 1 : eased(dt, 38), smooth = eased(dt, 26);
        touch.x += (touch.tx - touch.x) * near;
        touch.y += (touch.ty - touch.y) * near;
        touch.vx += ((touch.x - touch.px) / dt - touch.vx) * smooth;
        touch.vy += ((touch.y - touch.py) / dt - touch.vy) * smooth;
    }

    /** Eight numbers per touch, as |Touch| in gpu/common.wgsl.ts */
    write(into: Float32Array, at: number): void {
        for (const touch of this.list) {
            into[at] = touch.x; into[at + 1] = touch.y; into[at + 2] = touch.px; into[at + 3] = touch.py;
            into[at + 4] = touch.vx; into[at + 5] = touch.vy; into[at + 6] = touch.force; into[at + 7] = touch.hue;
            at += 8;
        }
    }
}
