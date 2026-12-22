/*
 * The player: on foot, on the way to a door, or at the wheel. What it does there is in the files next to this one.
 */
import { clamp, ease } from "../../core/math.ts";
import { ACT_SECONDS } from "../../animation/acts.ts";
import { Act, Outfit, Stance } from "../../gpu/person-record.ts";
import type { Controls } from "../../input/controls.ts";
import { CarMode, Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import type { Sea } from "../../physics/boat.ts";
import { SWIMS, depthAt, floorAt } from "../../physics/footing.ts";
import type { Colliders } from "../../world/colliders.ts";
import { standHeight } from "../../world/plan.ts";
import { Actor, SLOTS } from "../actor.ts";
import type { Fleet } from "../fleet.ts";
import { handsIn, seat, stanceIn } from "../seats.ts";
import { Boarding } from "./boarding.ts";
import { OnFoot } from "./on-foot.ts";
import { Vitals } from "./vitals.ts";

/* To the middle of a car; further for what is longer */
const REACH = 5.2, LONG = 4.9;

export class Player extends Actor {
    readonly vitals = new Vitals();
    readonly foot: OnFoot;
    readonly boarding: Boarding;
    /* The one it drives, or gets in or out of */
    car: Car | null = null;
    /* What it could get in: a car that moves, or the slot of a parked one */
    near: Car | null = null;
    nearParked = -1;
    /* Its car stands, and nobody asks it to go */
    private parked = false;
    /* Called when something hits it */
    stricken: (amount: number) => void = () => {};
    private down = 0;

    constructor(private readonly fleet: Fleet, private readonly colliders: Colliders, private readonly sea: Sea) {
        super(SLOTS.PLAYER, 0);
        this.outfit = Outfit.Lead;
        this.body = 1;
        this.foot = new OnFoot(this, colliders, fleet, sea);
        this.boarding = new Boarding(this, colliders, fleet);
        this.alive = true;
    }

    /* On the way in or out */
    get boards(): boolean { return this.boarding.active; }
    /* At the wheel, the doors closed */
    get drives(): boolean { return this.car != null && !this.boarding.active; }
    get canEnter(): boolean { return !this.car && this.down <= 0 && !this.foot.climbing && (this.near != null || this.nearParked >= 0); }
    /* In something that flies, over the ground */
    get aloft(): boolean { return this.car != null && this.car.flies && this.car.y - floorAt(this.colliders, this.car.x, this.car.z, this.car.y) > 0.6; }
    /* On the ground, until it gets up */
    get isDown(): boolean { return this.down > 0; }

    put(x: number, z: number, yaw: number): void {
        this.released();
        this.boarding.stop();
        this.foot.stop();
        /* Over the water: on a pier, or in it */
        this.appear(x, depthAt(x, z) > SWIMS ? Math.max(this.sea(x, z), this.colliders.top(x, z, 0.5)) : standHeight(x, z), z, yaw);
        this.health = this.vitals.health;
        this.down = 0;
    }

    /* The car stays where it is, with nobody in it */
    released(): void {
        const { car } = this;
        if (!car) return;
        if (car.driver == Driver.Player) car.driver = Driver.Nobody;
        car.release();
        car.pedals.handBrake = true;
        this.car = null;
    }

    /* From a place, for it to stagger the right way */
    override hurt(amount: number, fromX: number, fromZ: number): boolean {
        const { vitals } = this;
        if (vitals.out) return false;
        vitals.hurt(amount);
        this.health = vitals.health;
        this.stricken(amount);
        if (this.car || this.down > 0 || this.foot.climbing || this.air > 0) return vitals.out;
        if (vitals.out) this.fallOver(60);
        else if (amount > 7 && this.act != Act.Flinch) this.play(Act.Flinch, ACT_SECONDS[Act.Flinch], Math.sin(Math.atan2(fromX - this.x, fromZ - this.z) - this.yaw));
        return vitals.out;
    }

    heal(amount: number): void {
        const { vitals } = this;
        this.health = vitals.health = Math.min(100, vitals.health + amount);
    }

    /* Thrown on the ground for a while, by a car or worse */
    fallOver(seconds: number, vx = 0, vz = 0): void {
        if (this.drives) return;
        this.boarding.stop();
        this.car = null;
        this.foot.stop();
        this.down = seconds;
        this.push(vx, vz);
        this.stance = Stance.Down;
        this.stanceWeight = 1;
        this.play(Act.Fall, ACT_SECONDS[Act.Fall], 0, true);
    }

    /* Over the handlebar: it lands further on */
    thrown(seconds: number): void {
        const { car } = this;
        if (!car || this.boards) return;
        const { vx, vz, y } = car;
        this.released();
        this.y = y;
        this.air = 0.7; this.rise = 2.2;
        this.fallOver(seconds, vx * 0.55, vz * 0.55);
    }

    /* Out by the door */
    leave(): void {
        if (this.car && !this.boards) this.boarding.leave(this.car);
    }

    walk(dt: number, controls: Controls, viewYaw: number, aimAt: number | null): void {
        if (this.down > 0) this.lie(dt);
        else {
            this.foot.step(dt, controls, viewYaw, aimAt);
            this.tick(dt);
        }
    }

    private lie(dt: number): void {
        this.down -= dt;
        this.steer(dt, 0, this.yaw);
        this.y += (standHeight(this.x, this.z) - this.y) * ease(12, dt);
        if (this.air > 0) { this.rise -= 14 * dt; this.air = Math.max(0, this.air + this.rise * dt); }
        else this.rise = 0;
        this.tick(dt);
        if (this.down > 0) return;
        this.air = 0;
        this.stance = Stance.Stand;
        this.play(Act.GetUp, ACT_SECONDS[Act.GetUp]);
    }

    /* What is within reach, for the button to say it */
    lookAround(): void {
        this.near = null; this.nearParked = -1;
        if (this.car || this.down > 0) return;
        let least = REACH;
        for (const car of this.fleet.moving) {
            if (car.mode == CarMode.None || car.speed > 7 || car.burnt > 0.5) continue;
            const d = Math.hypot(car.x - this.x, car.z - this.z) - Math.max(0, car.type.L - LONG) / 2;
            if (d < least && Math.abs(car.y - this.y - this.air) < 2) { least = d; this.near = car; }
        }
        const parked = this.y + this.air < 1.5 ? this.fleet.findParked(this.x, this.z, least) : -1;
        if (parked >= 0) { this.near = null; this.nearParked = parked; }
    }

    /* Goes to the door of the car within reach */
    enter(): Car | null {
        const car = this.near || (this.nearParked >= 0 ? this.fleet.wake(this.nearParked, Driver.Nobody) : null);
        if (!car) return null;
        this.foot.stop();
        this.still();
        this.car = car;
        this.near = null; this.nearParked = -1;
        this.boarding.enter(car);
        return car;
    }

    /* At the wheel at once */
    sit(car: Car): void {
        this.boarding.stop();
        this.foot.stop();
        this.still();
        this.halt();
        this.car = car;
        this.near = null; this.nearParked = -1;
        this.hold(car);
        this.follow(car);
        this.fresh = true;
    }

    ride(dt: number, controls: Controls): void {
        const car = this.car!;
        this.vitals.step(dt, false);
        this.tick(dt);
        if (this.boards) {
            this.boarding.step(dt, car);
            if (this.boards || !this.car) return;
            this.hold(car);
        }
        const { pedals } = car;
        pedals.steer = -controls.steer;
        pedals.throttle = controls.throttle; pedals.brake = controls.brake; pedals.pitch = controls.pitch;
        /* A car that stopped stays where it is until it's asked to go: hit, it doesn't roll down the street */
        this.parked = controls.throttle == 0 && controls.brake == 0 && (this.parked || car.speed < 0.5);
        pedals.handBrake = controls.handBrake || (this.parked && car.rolls);
        this.follow(car);
    }

    private hold(car: Car): void {
        car.mode = CarMode.Physical;
        car.driver = Driver.Player;
        car.age = 0;
        car.release();
    }

    /* On its seat, its hands where the wheel is */
    private follow(car: Car): void {
        seat(this, car, 0);
        this.air = this.rise = 0;
        this.stance = stanceIn(car);
        this.hands = handsIn(car, 0);
        this.stanceWeight = 1;
        this.lean = clamp(car.steer * 1.6, -1, 1);
    }
}
