/*
 * What the game tells whoever listens: the sound, the interface, the haptics.
 */
import type { Fare } from "./cab.ts";
import type { Weapon } from "./combat/weapons.ts";
import type { Outcome } from "./missions.ts";

/* What began, went on or ended: a mission of the story, or a job */
export interface Task { readonly id: string; readonly title: string; readonly from: string; readonly brief: string; readonly done: string; readonly story: boolean }

export interface GameListener {
    /* Something was hit, 0 to 1 */
    impact(strength: number): void;
    /* Somebody was struck, close enough to hear it */
    punch(strength: number): void;
    door(): void;
    thunder(): void;
    /* A shot, so many meters away */
    shot(weapon: Weapon, distance: number): void;
    empty(): void;
    reload(): void;
    blast(distance: number): void;
    hurt(amount: number): void;
    task(outcome: Outcome, task: Task, paid: number, reason: string): void;
    fare(fare: Fare, paid: number): void;
    found(count: number, all: number): void;
    detained(fine: number): void;
    /* The player woke up at the clinic, or at home */
    patchedUp(bill: number): void;
    slept(): void;
}
