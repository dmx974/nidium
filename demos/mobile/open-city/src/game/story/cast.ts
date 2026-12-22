/*
 * The people of the story: who they are, how they are dressed, and how they stand in a scene. Nobody real.
 */
import { ACT_SECONDS } from "../../animation/acts.ts";
import { Act, Outfit, Stance } from "../../gpu/person-record.ts";
import type { Car } from "../../physics/car.ts";
import type { Colliders } from "../../world/colliders.ts";
import { Actor, PACE } from "../actor.ts";
import { Fighter } from "../combat/fighter.ts";
import type { Arena } from "../combat/fighter.ts";
import { handsIn, seat, stanceIn } from "../seats.ts";

/* Their number is the costume the renderer knows them by; Noa is the player */
export enum Cast { Ines, Teo, Dalia, Crowe, Moss, Finch, Lio, Noa }

export interface Person { readonly name: string; readonly role: string; readonly color: string; readonly body: number }

export const PEOPLE: Readonly<Record<Cast, Person>> = {
    [Cast.Ines]: { name: "Inés Valdor", role: "Runs Marea Kitchen, and most of the Strand", color: "#ffb27a", body: 1 },
    [Cast.Teo]: { name: "Teo Marsh", role: "Salt & Steel. Fixes what you break", color: "#7fd8ff", body: 0 },
    [Cast.Dalia]: { name: "Dalia Reyes", role: "Flies anything, lands most of it", color: "#d7a6ff", body: 1 },
    [Cast.Crowe]: { name: "Bastian Crowe", role: "Meridian Trust. Wants the seafront", color: "#ff7a66", body: 0 },
    [Cast.Moss]: { name: "Moss", role: "Carries Crowe's messages", color: "#ff9d8a", body: 0 },
    [Cast.Finch]: { name: "Captain Finch", role: "Coast Watch. Honest, and tired of it", color: "#8fb4ff", body: 1 },
    [Cast.Lio]: { name: "Lio", role: "Night voice of Undertow, day driver", color: "#7fe3b0", body: 0 },
    [Cast.Noa]: { name: "Noa", role: "", color: "#ffffff", body: 1 }
};

/* Somebody on the side of the player: nobody can hurt it */
export class Guest extends Actor {
    /* Where it goes, or whom it follows */
    goal: { x: number; z: number } | null = null;
    pace: number = PACE.brisk;
    follows: Actor | null = null;
    looks: Actor | null = null;
    /* The car it's in, and its seat there */
    car: Car | null = null;
    seat = 1;
    pose = Act.None;

    constructor(slot: number, readonly who: Cast) {
        super(slot, 700 + who);
        this.outfit = Outfit.Named;
        this.costume = who;
        this.body = PEOPLE[who].body;
        this.lockable = false;
    }

    override hurt(): boolean { return false; }

    ride(car: Car | null, seat = 1): void {
        this.car = car;
        this.seat = seat;
        this.goal = this.follows = null;
        this.still();
        this.stance = car ? stanceIn(car) : Stance.Stand;
        this.hands = car ? handsIn(car, seat) : 0;
    }

    live(dt: number, colliders: Colliders): void {
        this.tick(dt);
        if (this.car) {
            seat(this, this.car, this.seat);
            return;
        }
        const { follows, goal, looks } = this;
        if (follows) {
            const d = Math.hypot(follows.x - this.x, follows.z - this.z);
            this.walkTo(dt, follows.x, follows.z, d > 9 ? PACE.run : d > 2.6 ? Math.max(PACE.brisk, follows.speed) : 0, colliders);
        } else if (goal) {
            if (this.walkTo(dt, goal.x, goal.z, this.pace, colliders) < 0.4) this.goal = null;
        } else {
            this.steer(dt, 0, looks ? Math.atan2(looks.x - this.x, looks.z - this.z) : this.yaw);
            this.land(dt, colliders);
            if (this.talk > 0) this.loop(Act.Talk);
            else if (this.pose != Act.None) this.loop(this.pose);
            else if (this.act == Act.Talk) this.still();
        }
        if (looks) this.lookAt(looks.x, looks.z, dt);
    }

    wave(): void { this.play(Act.Wave, ACT_SECONDS[Act.Wave]); }
}

/* Somebody who works for Crowe */
export class Foe extends Fighter {
    /* It waits where it is until it sees who comes this close */
    alert = 0;

    constructor(slot: number, seed: number) {
        super(slot, seed);
        this.outfit = Outfit.Worker;
        this.costume = seed % 4;
        this.body = 0;
        this.skill = 0.62;
    }

    live(dt: number, target: Actor, arena: Arena): void {
        if (this.alert > 0 && !this.out) {
            const d = Math.hypot(target.x - this.x, target.z - this.z);
            this.tick(dt);
            this.steer(dt, 0, this.yaw);
            if (this.health < 100 || (d < this.alert && arena.range.clear(this.x, this.y + 1.5, this.z, target.x, target.y + 1.4, target.z))) this.alert = 0;
            return;
        }
        this.fight(dt, target, arena);
    }
}
