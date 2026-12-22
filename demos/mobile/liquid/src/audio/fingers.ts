/*
 * What a finger plays. It sounds at once when it comes down; then, while it goes on, it plays on the beat, and only
 * if it moved. Up is higher, the side is where it's heard, faster is louder.
 */
import type { Touch } from "../input/touches.ts";
import type { Hit } from "./player.ts";
import { NOTES, STEP } from "./tuning.ts";

const FAR = 0.035;                  // of the window: less isn't a move

interface Hand { note: number; x: number; y: number }

const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));

export function noteAt(y: number): number {
    /* The very ends of the window are hard to reach */
    return Math.round(clamp((0.92 - y) / 0.8, 0, 1) * (NOTES - 1));
}

export function hitAt(note: number, x: number, force: number): Hit {
    const side = clamp(x, 0, 1) * 0.7 + 0.15;
    return [note, force * Math.cos(side * Math.PI / 2), force * Math.sin(side * Math.PI / 2)];
}

export class Fingers {
    private readonly hands = new Map<Touch, Hand>();
    private clock = 0;

    constructor(private readonly play: (hit: Hit) => void) {}

    down(touch: Touch): void {
        const note = noteAt(touch.y);
        this.hands.set(touch, { note, x: touch.x, y: touch.y });
        this.play(hitAt(note, touch.x, 0.75));
    }

    follow(dt: number): void {
        this.clock += dt;
        if (this.clock < STEP) {
            return;
        }
        this.clock %= STEP;
        for (const [touch, hand] of this.hands) {
            if (touch.id === null) {
                this.hands.delete(touch);
            } else {
                this.step(touch, hand);
            }
        }
    }

    private step(touch: Touch, hand: Hand): void {
        const moved = Math.hypot(touch.x - hand.x, touch.y - hand.y);
        if (moved < FAR) {
            return;
        }
        /* The same height twice: the neighbour, it's a tune and not an alarm */
        let note = noteAt(touch.y);
        if (note == hand.note) {
            note += touch.x > hand.x ? 1 : -1;
            note = note < 0 ? 1 : note >= NOTES ? NOTES - 2 : note;
        }
        hand.note = note;
        hand.x = touch.x;
        hand.y = touch.y;
        this.play(hitAt(note, touch.x, clamp(0.22 + moved * 1.6, 0.25, 0.7)));
    }
}
