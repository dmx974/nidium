/*
 * The ways a moment ends: detained, on the ground, asleep. Black, somewhere else, and the light again.
 */
import { clamp } from "../core/math.ts";
import { PLAN } from "../world/plan.ts";
import { PlaceKind } from "../world/places.ts";
import type { Game } from "./game.ts";
import type { GameListener } from "./listener.ts";

const FINE = 0.1, HIGHEST_FINE = 500, BILL = 80;
/* Seconds of black between two places, and of lying there before it */
const LENGTH = 1.6, COLLAPSE = 2.6;
const MORNING = 8;

export class Blackout {
    /* What happens in the black, and the time left of it */
    private away: (() => void) | null = null;
    private left = 0;
    private collapsed = 0;

    constructor(private readonly game: Game, private readonly listener: GameListener) {}

    get active(): boolean { return this.away != null; }

    start(what: () => void): void {
        this.away = what;
        this.left = LENGTH;
    }

    fade(dt: number): void {
        const { scene } = this.game;
        if (!this.away) { scene.fade = Math.min(1, scene.fade + dt * 1.2); return; }
        scene.fade = Math.max(0, scene.fade - dt * 1.4);
        this.left -= dt;
        if (this.left > 0) return;
        const { away } = this;
        this.away = null;
        away();
    }

    detain(): void {
        const { game } = this, fine = Math.min(HIGHEST_FINE, Math.round(game.cash * FINE));
        this.listener.detained(fine);
        game.giveUp("Detained.");
        this.start(() => {
            game.cash -= fine;
            this.wakeAt(PlaceKind.WatchHouse);
        });
    }

    sleep(): void {
        this.start(() => {
            this.game.clock.setHour(MORNING);
            this.wakeAt(PlaceKind.Home);
            this.listener.slept();
        });
    }

    /* A car in deep water is lost, its driver swims; and who has no health left wakes up at the clinic */
    survive(dt: number): void {
        const { game } = this, { player, scene } = game, { car, vitals } = player;
        scene.lens.hurt = clamp(vitals.pain * 0.7 + (vitals.health < 30 ? 0.35 : 0) + (vitals.out ? 0.4 : 0), 0, 1);
        if (car && !player.boards && !car.floats && car.y < PLAN.SEA - 0.75) {
            const { x, z, yaw } = car;
            player.put(x, z, yaw);
            game.camera.settle();
        }
        if (!vitals.out || this.away) { this.collapsed = 0; return; }
        this.collapsed += dt;
        if (this.collapsed < COLLAPSE) return;
        const bill = Math.min(game.cash, BILL);
        this.listener.patchedUp(bill);
        game.giveUp("You woke up at the clinic.");
        this.start(() => {
            game.cash -= bill;
            this.wakeAt(PlaceKind.Clinic);
        });
    }

    private wakeAt(kind: PlaceKind): void {
        const { game } = this;
        game.heat.clear();
        game.player.heal(100);
        game.player.vitals.restore();
        game.comeOut(kind);
    }
}
