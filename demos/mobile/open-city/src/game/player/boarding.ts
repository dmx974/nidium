/*
 * Getting in a car, on a motorbike, in a boat, and out of them: to the door, who sits there is pulled out, the door,
 * the seat. The player is at the wheel once it's done.
 */
import { angleTo, clamp, smooth } from "../../core/math.ts";
import { ACT_SECONDS } from "../../animation/acts.ts";
import { Act, Held, Stance } from "../../gpu/person-record.ts";
import { Shape } from "../../physics/car-types.ts";
import type { Car } from "../../physics/car.ts";
import type { Fleet } from "../fleet.ts";
import type { Colliders } from "../../world/colliders.ts";
import { PLAN, standHeight } from "../../world/plan.ts";
import { SWIMS, depthAt, floorAt } from "../../physics/footing.ts";
import { PACE } from "../actor.ts";
import { doorOf, seatOf, spot, stanceIn } from "../seats.ts";
import type { Player } from "./player.ts";

enum Stage { None, Walks, Pulls, Sits, Leaves }

/* Who can't get to the door for that long is in anyway */
const PATIENCE = 2.4;

export class Boarding {
    /* Called when the door is reached; gives whether somebody has to be pulled out */
    taken: (car: Car) => boolean = () => false;
    private stage = Stage.None;
    private time = 0;
    private length = 1;
    /* 1 the left door, -1 the right one */
    private side = 1;
    private fromX = 0; private fromY = 0; private fromZ = 0;

    constructor(private readonly me: Player, private readonly colliders: Colliders, private readonly fleet: Fleet) {}

    get active(): boolean { return this.stage != Stage.None; }

    stop(): void { this.stage = Stage.None; }

    enter(car: Car): void {
        const { me } = this;
        this.go(Stage.Walks, PATIENCE);
        /* What has no roof is entered from where one is */
        this.side = car.type.shape != undefined && (me.x - car.x) * Math.cos(car.yaw) - (me.z - car.z) * Math.sin(car.yaw) < 0 ? -1 : 1;
        me.held = Held.Nothing;
    }

    leave(car: Car): void {
        const { me } = this, act = car.type.shape == Shape.Bike ? Act.Dismount : Act.GetOut;
        this.side = this.isFree(car, 1) || !this.isFree(car, -1) ? 1 : -1;
        this.go(Stage.Leaves, ACT_SECONDS[act]);
        me.halt();
        me.play(act, this.length, this.side);
    }

    /* Neither a wall nor another car at this door */
    private isFree(car: Car, side: number): boolean {
        doorOf(car, side);
        /* A boat is left for a pier or the beach, else for the water */
        if (car.floats) return floorAt(this.colliders, spot.x, spot.z, car.y + 0.8) > PLAN.SEA - 0.5;
        return !this.colliders.touch(spot.x, spot.z, 0.3, this.me.y - 0.6) && !this.fleet.touch(spot.x, spot.z, 0.25, this.me.y - 0.6);
    }

    step(dt: number, car: Car): void {
        this.time += dt;
        const { pedals } = car;
        pedals.throttle = 0;
        pedals.brake = car.forwardSpeed > 0.3 ? 1 : 0;
        pedals.handBrake = car.speed < 1;
        if (this.stage == Stage.Walks) this.walk(dt, car);
        else if (this.stage == Stage.Pulls) { if (this.time > this.length) this.sit(car); }
        else if (this.stage == Stage.Sits) this.sink(car);
        else this.getOut(car);
    }

    private go(stage: Stage, length: number): void {
        this.stage = stage;
        this.length = length;
        this.time = 0;
    }

    private walk(dt: number, car: Car): void {
        const { me } = this;
        doorOf(car, this.side);
        const dx = spot.x - me.x, dz = spot.z - me.z, d = Math.hypot(dx, dz);
        if (d > 0.35 && this.time < this.length) {
            me.steer(dt, d > 1.6 ? PACE.run : PACE.brisk, Math.atan2(dx, dz));
            me.y = Math.max(me.y, standHeight(me.x, me.z));
            return;
        }
        me.x = spot.x; me.z = spot.z;
        me.yaw = car.yaw - this.side * Math.PI / 2;
        me.halt();
        if (!this.taken(car)) { this.sit(car); return; }
        this.go(Stage.Pulls, ACT_SECONDS[Act.PullOut]);
        me.play(Act.PullOut, this.length, this.side);
    }

    private sit(car: Car): void {
        const { me } = this, act = car.type.shape == Shape.Bike ? Act.Mount : Act.GetIn;
        this.go(Stage.Sits, ACT_SECONDS[act]);
        this.fromX = me.x; this.fromY = me.y; this.fromZ = me.z;
        me.play(act, this.length, this.side);
        me.stance = stanceIn(car);
        me.stanceWeight = 0;
    }

    /* From the ground next to the door to the cushion; the door opens, and closes behind */
    private sink(car: Car): void {
        const { me } = this, t = clamp(this.time / this.length, 0, 1), w = smooth(0.3, 0.85, t);
        seatOf(car, 0);
        me.x = this.fromX + (spot.x - this.fromX) * w; me.z = this.fromZ + (spot.z - this.fromZ) * w;
        me.y = this.fromY * (1 - w) + spot.y * w;
        me.yaw += angleTo(me.yaw, car.yaw) * w;
        me.stanceWeight = w;
        this.swingDoor(car, smooth(0, 0.3, t) * (1 - smooth(0.8, 1, t)));
        if (t < 1) return;
        this.stage = Stage.None;
        me.still();
    }

    private getOut(car: Car): void {
        const { me } = this, t = clamp(this.time / this.length, 0, 1), w = smooth(0.15, 0.75, t);
        seatOf(car, 0);
        const { x, y, z } = spot;
        doorOf(car, this.side);
        const floor = Math.max(floorAt(this.colliders, spot.x, spot.z, y + 0.15), depthAt(spot.x, spot.z) > SWIMS ? PLAN.SEA : -Infinity);
        me.x = x + (spot.x - x) * w; me.z = z + (spot.z - z) * w;
        me.y = y * (1 - w) + floor * w;
        me.stanceWeight = 1 - w;
        me.yaw = car.yaw + this.side * w * 0.9;
        this.swingDoor(car, smooth(0, 0.25, t) * (1 - smooth(0.85, 1, t)));
        if (t < 1) return;
        this.stage = Stage.None;
        me.stance = Stance.Stand;
        me.stanceWeight = 1;
        me.still();
        me.halt();
        me.released();
    }

    private swingDoor(car: Car, open: number): void {
        car.doors[this.side > 0 ? 0 : 1] = open;
    }
}
