/*
 * A value that goes to its goal as something heavy does: it doesn't jump, nor go past it. (A critically damped spring,
 * solved exactly: the same at any frame rate.)
 */
export class Spring {
    /* How fast it changes */
    rate = 0;

    constructor(public value = 0) {}

    /* |half|: the seconds it takes to do half of the way */
    follow(goal: number, half: number, dt: number): number {
        const y = 1.3863 / half, away = this.value - goal, push = this.rate + away * y, fade = Math.exp(-y * dt);
        this.value = fade * (away + push * dt) + goal;
        this.rate = fade * (this.rate - push * y * dt);
        return this.value;
    }

    set(value: number): void {
        this.value = value;
        this.rate = 0;
    }
}
