/*
 * What keeps the player going: health and armor, which take what hits it, and the breath a sprint costs.
 */
import { clamp } from "../../core/math.ts";

/* Health comes back by itself up to there, after some quiet */
const HEALS_TO = 60, QUIET = 6, HEALING = 7;
/* Seconds of sprint, and how fast the breath comes back */
const BREATH = 11, REST = 0.55;

export class Vitals {
    health = 100;
    armor = 0;
    /* 0 to 1 */
    breath = 1;
    /* Seconds since the last hit, and how red the picture is because of it */
    quiet = 100;
    pain = 0;
    private spent = false;

    get out(): boolean { return this.health <= 0; }
    /* It has to catch its breath before the next sprint */
    get canSprint(): boolean { return !this.spent; }

    /* Armor takes two thirds of it, as long as there is some */
    hurt(amount: number): void {
        const kept = Math.min(this.armor, amount * 0.66);
        this.armor -= kept;
        this.health = Math.max(0, this.health - amount + kept);
        this.quiet = 0;
        this.pain = clamp(this.pain + amount / 40, 0, 1);
    }

    restore(): void {
        this.health = 100;
        this.breath = 1;
        this.pain = 0;
        this.quiet = 100;
        this.spent = false;
    }

    step(dt: number, sprinting: boolean): void {
        this.quiet += dt;
        this.pain = Math.max(0, this.pain - dt * 0.7);
        if (this.quiet > QUIET && this.health > 0 && this.health < HEALS_TO) this.health = Math.min(HEALS_TO, this.health + HEALING * dt);
        this.breath = clamp(this.breath + (sprinting ? -1 / BREATH : REST / BREATH * 2) * dt, 0, 1);
        if (this.breath == 0) this.spent = true;
        else if (this.breath > 0.3) this.spent = false;
    }
}
