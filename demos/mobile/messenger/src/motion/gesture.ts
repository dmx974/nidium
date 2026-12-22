/*
    A press, and what it becomes: a tap, a hold, or a drag along one axis. nidium makes a mouse of the first finger, so
    this is for both.

    The elements that listen are asked from the inner one to the outer one: a message takes a drag to the left, the panel
    around it a drag to the right, the list between them the ones up and down.
*/

export interface Point { x: number; y: number }

export interface Drag {
    /* The distance since the drag started */
    move(dx: number, dy: number, at: Point): void;
    /* The speed when it's released, in points per second */
    end(vx: number, vy: number): void;
}

export interface GestureHandlers {
    /* False: this press is no tap nor hold (it stopped a list that moved). It can still become a drag */
    press?(at: Point): boolean | void;
    tap?(at: Point): void;
    doubleTap?(at: Point): void;
    hold?(at: Point): void;
    /* Takes the drag, or leaves it (null) to what is around */
    drag?(axis: "x" | "y", direction: number, at: Point): Drag | null;
    /* Takes the press at once: a slider */
    grab?(at: Point): Drag | null;
}

const SLOP = 8;
const HOLD_MS = 380;
const DOUBLE_MS = 280;
/* The speed is the one of the last tenth of a second */
const TRAIL_MS = 100;

interface TrailPoint extends Point { time: number }

class Press {
    readonly handlers: GestureHandlers[] = [];
    private readonly trail: TrailPoint[] = [];
    private readonly holding: number;
    private drag: Drag | null = null;
    /* It isn't a tap anymore */
    private over = false;
    /* It only stopped something */
    private quiet = false;
    private from: Point;

    constructor(readonly start: Point) {
        this.from = start;
        this.follow(start);
        this.holding = setTimeout(() => this.hold(), HOLD_MS);
    }

    add(handlers: GestureHandlers): void {
        this.handlers.push(handlers);
        if (this.over) {
            return;
        }
        if (handlers.press?.(this.start) === false) {
            this.quiet = true;
            clearTimeout(this.holding);
        }
        this.drag = handlers.grab?.(this.start) || null;
        if (this.drag) {
            this.finish();
        }
    }

    move(at: Point): void {
        this.follow(at);
        if (this.drag) {
            this.drag.move(at.x - this.from.x, at.y - this.from.y, at);
            return;
        }
        const dx = at.x - this.start.x, dy = at.y - this.start.y;
        if (this.over || Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) {
            return;
        }
        this.finish();
        /* From here, not from where the finger came down: nothing jumps */
        this.from = at;
        const axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        for (const { drag } of this.handlers) {
            this.drag = drag?.(axis, Math.sign(axis == "x" ? dx : dy), this.start) || null;
            if (this.drag) {
                return;
            }
        }
    }

    /* |lost|: the system took the finger (it scrolls something) */
    release(lost: boolean): void {
        if (this.drag) {
            const [vx, vy] = lost ? [0, 0] : this.speed();
            this.drag.end(vx, vy);
        } else if (!this.over && !this.quiet && !lost) {
            this.tap();
        }
        this.finish();
    }

    private tap(): void {
        const now = performance.now();
        const twice = now - lastTap.time < DOUBLE_MS && Math.hypot(lastTap.x - this.start.x, lastTap.y - this.start.y) < 24;
        const double = twice && this.handlers.find((handlers) => handlers.doubleTap);
        lastTap = { ...this.start, time: double ? 0 : now };
        if (double) {
            double.doubleTap!(this.start);
        } else {
            this.handlers.find((handlers) => handlers.tap)?.tap!(this.start);
        }
    }

    private hold(): void {
        const handlers = this.over ? undefined : this.handlers.find((each) => each.hold);
        if (handlers) {
            this.finish();
            handlers.hold!(this.start);
        }
    }

    private finish(): void {
        this.over = true;
        clearTimeout(this.holding);
    }

    private follow({ x, y }: Point): void {
        const time = performance.now(), trail = this.trail;
        trail.push({ x, y, time });
        while (trail.length > 2 && time - trail[0].time > TRAIL_MS) {
            trail.shift();
        }
    }

    private speed(): [number, number] {
        const first = this.trail[0], last = this.trail[this.trail.length - 1];
        const seconds = (last.time - first.time) / 1000;
        /* A finger that stopped before it left throws nothing */
        if (seconds < 0.008 || performance.now() - last.time > 70) {
            return [0, 0];
        }
        return [(last.x - first.x) / seconds, (last.y - first.y) / seconds];
    }
}

let current: Press | null = null;
let lastTap: TrailPoint = { x: 0, y: 0, time: 0 };
let installed = false;

function install(): void {
    installed = true;
    document.canvas.on("mousemove", (e: NidiumMouseEvent) => current?.move({ x: e.x, y: e.y }));
    document.canvas.on("mouseup", (e: NidiumMouseEvent) => {
        const press = current;
        current = null;
        press?.release(e.cancelled === true);
    });
}

/* A control of the UI kit takes its presses itself */
function isControl(target: Canvas, until: NidiumElement): boolean {
    for (let el: Canvas | null = target; el && el !== until; el = el.getParent()) {
        if (el instanceof UI.Component && el.interactive && !el.disabled) {
            return true;
        }
    }
    return false;
}

export function listenGestures(el: NidiumElement, handlers: GestureHandlers): void {
    if (!installed) {
        install();
    }
    let pressed: Press | null = null;
    el.on("mousedown", (e: NidiumMouseEvent) => {
        if (isControl(e.target as Canvas, el)) {
            return;
        }
        if (e.which == 3) {
            if (!handlers.hold || current) {
                return;
            }
            /* The other button is a hold that doesn't wait */
            handlers.hold({ x: e.x, y: e.y });
            current = new Press({ x: e.x, y: e.y });
            current.release(true);
            return;
        }
        if (e.which == 1) {
            /* The same press comes to the elements around, one after the other */
            if (!current || current === pressed) {
                current = new Press({ x: e.x, y: e.y });
            }
            pressed = current;
            current.add(handlers);
        }
    });
}
