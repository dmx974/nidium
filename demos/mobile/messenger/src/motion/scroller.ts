/*
    What a finger does to a list: it follows the finger, goes on when it's thrown, resists past its ends and comes back.
    nidium scrolls what has a size by itself. This is for a list that doesn't know how long it is (chat/run.ts).
*/

import { eachFrame } from "./motion.ts";

export interface Scrollable {
    /* Moves the content down by |distance| */
    shift(distance: number): void;
    /* How far it's past an end: positive past the start, negative past the end */
    over(): number;
    rested(): void;
}

/* What is left of the speed after a millisecond, as a list of the system */
const FRICTION = Math.log(0.998) * 1000;
const FASTEST = 7000;
/* Thrown again while it moves, it goes faster and faster */
const FASTEST_AGAIN = 18000;
const AGAIN_MS = 350;
const SLOWEST = 14;

export class Scroller {
    private speed = 0;
    /* The speed it had when a finger stopped it, and when */
    private caught = { speed: 0, at: 0 };
    private held = false;
    private pending = 0;
    private wheeled = false;
    /* What is left of a move that was asked, and how fast it goes */
    private glide: { left: number; rate: number } | null = null;
    private running = false;

    constructor(private readonly target: Scrollable) {}

    get moving(): boolean {
        return this.running;
    }

    /* It goes where it was asked to: no finger moves it */
    get isGliding(): boolean {
        return this.glide !== null;
    }

    /* {{{ What moves it */

    hold(): void {
        this.speed = 0;
        this.glide = null;
        this.held = true;
        this.run();
    }

    /* Applied at the next frame: several moves of a finger are one move of the list */
    drag(distance: number): void {
        this.pending += distance;
    }

    release(speed: number): void {
        this.held = false;
        const { caught } = this, again = performance.now() - caught.at < AGAIN_MS && caught.speed * speed > 0;
        const fastest = again ? FASTEST_AGAIN : FASTEST;
        this.speed = Math.max(-fastest, Math.min(fastest, speed + (again ? caught.speed : 0)));
        this.run();
    }

    wheel(distance: number): void {
        this.speed = 0;
        this.glide = null;
        this.wheeled = true;
        this.pending -= distance;
        this.run();
    }

    /* Moves by |distance| in all, smoothly. What is left of the one before is added */
    by(distance: number, rate = 14): void {
        this.speed = 0;
        this.glide = { left: (this.glide?.left || 0) + distance, rate };
        this.run();
    }

    /* A press on a list that moves stops it. True when it moved fast enough for the press to be only that */
    stop(): boolean {
        const fast = !this.held && (Math.abs(this.speed) > 60 || Math.abs(this.glide?.left || 0) > 40);
        this.caught = { speed: this.speed, at: performance.now() };
        this.speed = 0;
        this.glide = null;
        return fast;
    }

    /* }}} */
    /* {{{ A frame */

    private run(): void {
        if (!this.running) {
            this.running = true;
            eachFrame((seconds) => {
                this.running = this.step(seconds);
                if (!this.running) {
                    this.target.rested();
                }
                return this.running;
            });
        }
    }

    private step(seconds: number): boolean {
        this.applyPending();
        if (this.held) {
            return true;
        }
        if (this.glide) {
            return this.stepGlide(this.glide, seconds) || this.target.over() != 0;
        }
        const over = this.target.over();
        return over ? this.stepBack(over, seconds) : this.stepThrow(seconds);
    }

    private applyPending(): void {
        let distance = this.pending;
        this.pending = 0;
        if (!distance) {
            return;
        }
        const over = this.target.over();
        if (!this.wheeled && over && Math.sign(distance) == Math.sign(over)) {
            /* The further past the end, the harder */
            distance *= 0.5 / (1 + Math.abs(over) / 160);
        }
        this.target.shift(distance);
        if (this.wheeled) {
            this.wheeled = false;
            this.target.shift(-this.target.over());
        }
    }

    private stepGlide(glide: { left: number; rate: number }, seconds: number): boolean {
        const whole = Math.abs(glide.left) < 0.4;
        const distance = whole ? glide.left : glide.left * (1 - Math.exp(-glide.rate * seconds));
        glide.left -= distance;
        this.target.shift(distance);
        this.glide = whole ? null : glide;
        return !whole;
    }

    /* A spring without a bounce brings it back, from the speed it came with */
    private stepBack(over: number, seconds: number): boolean {
        let x = over;
        for (let left = seconds; left > 0; left -= 0.004) {
            const h = Math.min(left, 0.004);
            this.speed += (-210 * x - 29 * this.speed) * h;
            x += this.speed * h;
        }
        if (Math.abs(x) < 0.3 && Math.abs(this.speed) < 12 || Math.sign(x) != Math.sign(over)) {
            x = this.speed = 0;
        }
        this.target.shift(x - over);
        return x != 0;
    }

    private stepThrow(seconds: number): boolean {
        if (!this.speed) {
            return false;
        }
        const next = this.speed * Math.exp(FRICTION * seconds);
        this.target.shift((next - this.speed) / FRICTION);
        this.speed = Math.abs(next) < SLOWEST ? 0 : next;
        return this.speed != 0 || this.target.over() != 0;
    }

    /* }}} */
}
