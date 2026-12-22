/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    How the cards move: a position in cards (2.5 is between the third and the fourth one), dragged by a
    finger, then brought to a card by a spring that starts with the speed the finger had. Pure numbers:
    who draws gives the time, and reads the position.
*/
const STIFFNESS = 210;
const DAMPING = 26;
/* How far a finger that lets go would have carried the cards, in seconds of its speed */
const THROW = 0.18;
const REST = 0.0008;

export class DeckMotion {
    position: number;
    private target: number;
    private speed = 0;
    private dragged = false;

    constructor(private readonly count: number, start = 0) {
        this.position = this.target = start;
    }

    get moving(): boolean {
        return this.dragged || this.position != this.target;
    }

    /* The card it goes to */
    get goal(): number {
        return this.target;
    }

    goTo(index: number): void {
        this.target = this.clamp(index);
    }

    grab(): void {
        this.dragged = true;
        this.speed = 0;
    }

    /* |cards| since the last call, in |seconds|. Past an end the cards follow a third of the way */
    drag(cards: number, seconds: number): void {
        const outside = this.position < 0 || this.position > this.count - 1;

        this.position += outside ? cards / 3 : cards;
        if (seconds > 0) {
            this.speed += (cards / seconds - this.speed) * 0.5;
        }
    }

    /* One card further at most, whatever the speed. |held|: the finger had stopped */
    release(held = false): number {
        const from = this.target;

        this.dragged = false;
        if (held) {
            this.speed = 0;
        }
        const aimed = Math.round(this.position + this.speed * THROW);
        this.target = this.clamp(Math.max(from - 1, Math.min(from + 1, aimed)));

        return this.target;
    }

    /* |seconds| later. False once it's at rest */
    step(seconds: number): boolean {
        if (this.dragged || this.position == this.target) {
            return this.dragged;
        }
        /* Small steps: the spring stays stable when a frame was late */
        for (let left = Math.min(seconds, 0.1); left > 0; left -= 0.004) {
            const dt = Math.min(left, 0.004);

            this.speed += ((this.target - this.position) * STIFFNESS - this.speed * DAMPING) * dt;
            this.position += this.speed * dt;
        }
        if (Math.abs(this.position - this.target) < REST && Math.abs(this.speed) < REST * 10) {
            this.position = this.target;
            this.speed = 0;
        }

        return this.position != this.target;
    }

    private clamp(index: number): number {
        return Math.max(0, Math.min(this.count - 1, index));
    }
}
