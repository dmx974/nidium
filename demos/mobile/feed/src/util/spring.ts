/* A value that goes to its target as a mass on a spring does, whatever the time between two frames */

const STEPS = 4, LONGEST = 0.05;

export class Spring {
    value = 0;
    velocity = 0;
    target = 0;
    private readonly friction: number;

    /* A damping of 1 never goes past the target */
    constructor(private readonly stiffness: number = 260, damping: number = 0.92) {
        this.friction = 2 * Math.sqrt(stiffness) * damping;
    }

    /* Moves by |seconds|: true until it's within |precision| of the target, where it stops */
    step(seconds: number, precision: number): boolean {
        const h = Math.min(seconds, LONGEST) / STEPS;

        for (let i = 0; i < STEPS; i++) {
            this.velocity += (-this.stiffness * (this.value - this.target) - this.friction * this.velocity) * h;
            this.value += this.velocity * h;
        }
        if (Math.abs(this.value - this.target) < precision && Math.abs(this.velocity) < precision * 12) {
            this.set(this.target);
            return false;
        }
        return true;
    }

    set(value: number): void {
        this.value = this.target = value;
        this.velocity = 0;
    }

    get resting(): boolean {
        return this.value === this.target && this.velocity === 0;
    }
}
