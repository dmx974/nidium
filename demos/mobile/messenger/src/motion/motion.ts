/* What moves: one loop for everything, that stops when nothing moves anymore (an application at rest draws nothing) */

type Step = (seconds: number) => boolean;

const running = new Set<Step>();
let last = 0;
let asked = false;

function ask(): void {
    if (!asked && running.size) {
        asked = true;
        requestAnimationFrame(frame);
    }
}

function frame(now: number): void {
    asked = false;
    /* The first frame after a rest isn't a long one, and neither is the one after a stall */
    const seconds = last ? Math.min(0.05, Math.max(0.001, (now - last) / 1000)) : 1 / 60;
    last = now;
    for (const step of running) {
        if (!step(seconds)) {
            running.delete(step);
        }
    }
    if (!running.size) {
        last = 0;
    }
    ask();
}

/* Calls |step| at each frame until it returns false. Returns what stops it */
export function eachFrame(step: Step): () => void {
    running.add(step);
    ask();
    return () => void running.delete(step);
}

export const isMoving = (): boolean => running.size > 0;

export const ease = {
    linear: (t: number): number => t,
    out: (t: number): number => 1 - (1 - t) ** 3,
    inOut: (t: number): number => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2,
    /* A little past the end, then back */
    back: (t: number): number => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2
};

/* Calls |paint| with 0 to 1 during |ms|, then |done|. Returns what stops it, without |done| */
export function animate(ms: number, paint: (k: number) => void, done?: () => void, curve = ease.out): () => void {
    let time = 0;
    paint(curve(0));
    return eachFrame((seconds) => {
        time += seconds * 1000;
        paint(curve(Math.min(1, time / ms)));
        if (time < ms) {
            return true;
        }
        done?.();
        return false;
    });
}

/* The equations of a spring are solved by steps of this, whatever the refresh rate of the display */
const SPRING_STEP = 0.004;

/*
    A damped spring. It keeps its speed when its goal changes: what a finger threw goes on naturally.
*/
export class Spring {
    speed = 0;
    private goal: number;
    private stopLoop: (() => void) | null = null;
    private done?: () => void;

    constructor(public value: number, private readonly paint: (value: number) => void,
                private readonly stiffness = 380, private readonly damping = 34) {
        this.goal = value;
    }

    /* There at once */
    set(value: number): void {
        this.stop();
        this.value = value;
        this.paint(value);
    }

    stop(): void {
        this.stopLoop?.();
        this.stopLoop = null;
        this.speed = 0;
    }

    to(goal: number, speed = this.speed, done?: () => void): void {
        this.goal = goal;
        this.speed = speed;
        this.done = done;
        this.stopLoop ||= eachFrame((seconds) => this.step(seconds));
    }

    private step(seconds: number): boolean {
        for (let left = seconds; left > 0; left -= SPRING_STEP) {
            const h = Math.min(left, SPRING_STEP);
            this.speed += (-this.stiffness * (this.value - this.goal) - this.damping * this.speed) * h;
            this.value += this.speed * h;
        }
        const arrived = Math.abs(this.value - this.goal) < 0.3 && Math.abs(this.speed) < 6;
        if (arrived) {
            this.value = this.goal;
            this.speed = 0;
            this.stopLoop = null;
        }
        this.paint(this.value);
        if (arrived) {
            this.done?.();
        }
        return !arrived;
    }
}
