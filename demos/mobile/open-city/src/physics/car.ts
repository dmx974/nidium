/*
 * A car that drives by itself, by an AI or by the player: two axles whose tires give what they can of the force that
 * is asked. The rear lets go under the hand brake, or with too much power: that is a drift.
 *
 * Its front looks to (sin yaw, cos yaw), its left to (cos yaw, -sin yaw); steering is positive to the left.
 */
import { clamp, ease, mix } from "../core/math.ts";
import { CAR_TYPES } from "./car-types.ts";
import { Shape } from "./car-types.ts";
import type { CarType } from "./car-types.ts";

export enum CarMode {
    /* The slot is free */
    None,
    /* On its lane, without any physics */
    Lane,
    /* Moved by its tires */
    Physical
}

export enum Driver { Nobody, Citizen, Player, Officer, Rival }

/* What is asked of a car */
/* pitch: what flies leans forward (1) or back (-1) */
export interface Pedals { steer: number; throttle: number; brake: number; handBrake: boolean; pitch: number }

/* The sides a hit comes from */
export enum Side { Front, Rear, Left, Right }

const GEARS = [0, 9, 17, 26, 37, 50, 70];
const GRAVITY = 9.81;
/* The largest angle of the front wheels, at rest and at full speed */
const LOCK = 0.62, FAST_LOCK = 0.10;

export class Car {
    readonly index: number;
    mode = CarMode.None;
    driver = Driver.Nobody;
    type: CarType = CAR_TYPES[1];
    typeIndex = 1;
    x = 0; y = 0; z = 0; yaw = 0;
    vx = 0; vz = 0; yawRate = 0;
    steer = 0; spin = 0;
    pitch = 0; roll = 0;
    readonly color = [0.5, 0.5, 0.5];
    readonly pedals: Pedals = { steer: 0, throttle: 0, brake: 0, handBrake: false, pitch: 0 };
    /* How far each door is open: front left, front right, rear left, rear right */
    readonly doors = [0, 0, 0, 0];
    /* 0 to 1, for each side */
    readonly damage = [0, 0, 0, 0];
    /* What is left of it: under 0.25 it smokes, at 0 it burns. burnt: 1 once it did */
    health = 1;
    burnt = 0;
    /* Seconds since it caught fire */
    fire = 0;
    /* What the garage made of it: times its power and its grip, and the paint (0 metal, 1 matt, 2 pearl) */
    tuned = 1;
    finish = 0;
    /* What flies: its speed up, the blades (radians), and how much of their speed they have */
    vy = 0;
    rotor = 0;
    spool = 0;
    /* -1 left, 1 right */
    indicator = 0;
    /* What the sound, the smoke and the marks are made from */
    slip = 0;
    forwardSpeed = 0;
    gear = 1;
    rpm = 0;
    lamps = 0;
    strobe = 0;
    dirt = 0;
    /* Seconds since the driver took it, or let it go */
    age = 0;

    constructor(index: number) {
        this.index = index;
    }

    /* On wheels: a car, or a motorbike */
    get rolls(): boolean { return this.type.shape == undefined || this.type.shape == Shape.Bike; }
    get flies(): boolean { return this.type.shape == Shape.Heli; }
    get floats(): boolean { return this.type.shape == Shape.Boat; }

    get speed(): number {
        return Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    }

    set(typeIndex: number, x: number, z: number, yaw: number): void {
        this.typeIndex = typeIndex;
        this.type = CAR_TYPES[typeIndex];
        this.x = x; this.z = z; this.yaw = yaw; this.y = 0;
        this.vx = this.vz = this.yawRate = this.steer = this.pitch = this.roll = this.slip = this.forwardSpeed = this.age = this.vy = this.spool = 0;
        this.strobe = this.burnt = this.finish = this.rotor = this.indicator = this.fire = 0;
        this.health = this.tuned = 1;
        this.doors.fill(0);
        this.damage.fill(0);
        this.gear = 1; this.rpm = 0.2;
        this.release();
    }

    release(): void {
        const p = this.pedals;
        p.steer = p.throttle = p.brake = p.pitch = 0;
        p.handBrake = false;
    }

    /* grip: 1 on a dry road, less on a wet one or on sand */
    step(dt: number, grip: number): void {
        const n = dt > 0.012 ? 2 : 1;
        for (let k = 0; k < n; k++) this.integrate(dt / n, grip);
        this.lean(dt);
        this.shift(dt);
        this.age += dt;
    }

    /* A push on the body at a point (from the middle of the car), as a change of speed */
    push(dvx: number, dvz: number, atX: number, atZ: number): void {
        this.vx += dvx;
        this.vz += dvz;
        this.yawRate = clamp(this.yawRate + (atZ * dvx - atX * dvz) * 0.42, -6, 6);
    }

    /* Dented at a point (from its middle), by a hit of some m/s */
    dent(speed: number, atX: number, atZ: number): void {
        const s = Math.sin(this.yaw), c = Math.cos(this.yaw), along = (atX * s + atZ * c) / this.type.L, across = (atX * c - atZ * s) / this.type.W;
        const side = Math.abs(along) > Math.abs(across) * 0.8 ? (along > 0 ? Side.Front : Side.Rear) : across > 0 ? Side.Left : Side.Right;
        this.damage[side] = Math.min(1, this.damage[side] + speed * 0.022);
        this.wear(Math.max(0, speed - 2) * 0.006);
    }

    wear(amount: number): void {
        this.health = Math.max(0, this.health - amount);
    }

    /* As new */
    repair(): void {
        this.health = 1;
        this.damage.fill(0);
        this.dirt = 0;
    }

    /* How far its front wheels can turn at this speed, in radians */
    get lock(): number { return mix(LOCK, FAST_LOCK, Math.pow(clamp(Math.abs(this.forwardSpeed) / 38, 0, 1), 0.55)); }

    private integrate(dt: number, surface: number): void {
        const { type, pedals } = this, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
        let u = this.vx * s + this.vz * c, v = this.vx * c - this.vz * s, r = this.yawRate;
        this.steer += (pedals.steer * this.lock - this.steer) * ease(pedals.steer == 0 ? 9 : 6.5, dt);

        /* Along: the engine, the brakes (which go backwards once stopped), the air */
        const grip = type.grip * surface * GRAVITY * (0.94 + 0.06 * this.tuned), power = type.power * this.tuned * (this.health < 0.25 ? 0.6 : 1);
        let push = 0;
        if (pedals.throttle > 0) push += pedals.throttle * Math.min(6.8 * power, 128 * power / Math.max(Math.abs(u), 1)) * clamp((type.top * Math.sqrt(this.tuned) - u) / 6, 0, 1);
        if (pedals.brake > 0) push -= u > 0.6 ? pedals.brake * grip * 1.15 : pedals.brake * 5.5 * clamp((u + 11) / 3, 0, 1);
        if (pedals.handBrake) push -= Math.sign(u) * Math.min(5.5, Math.abs(u) / dt);
        push -= u * 0.022 + u * Math.abs(u) * 0.0009;
        if (pedals.throttle == 0 && pedals.brake == 0) push -= clamp(u * 2, -1, 1) * 0.9;
        push = clamp(push, -grip * 1.2, grip * 1.05);

        /* Across: each axle holds up to what is left of its grip */
        const front = type.zf, rear = -type.zr, moving = Math.max(Math.abs(u), 2.2);
        const frontSlip = Math.atan2(v + front * r, moving) - this.steer * Math.sign(u || 1), rearSlip = Math.atan2(v - rear * r, moving);
        const spare = Math.sqrt(Math.max(0.12, 1 - (push / (grip * 1.25)) ** 2));
        const holds = pedals.handBrake ? 0.42 : u > 0 && pedals.throttle > 0.8 && Math.abs(this.steer) > 0.12 ? 0.86 : 1;
        const ff = -tire(frontSlip) * grip * 0.52 * 1.04, fr = -tire(rearSlip) * grip * 0.52 * spare * holds;
        const sideways = ff * Math.cos(this.steer) + fr;
        u += (push + r * v * 0.6) * dt;
        v += (sideways - r * u) * dt;
        r += (front * ff - rear * fr) / (0.30 * type.L * type.L * 0.42) * dt;
        r *= 1 - 0.8 * dt;
        if (type.shape == Shape.Bike) {
            /* Two wheels turn by leaning: as tight as they can at that speed for the whole stick, wider under the hand brake */
            const v1 = Math.max(Math.abs(u), 1), tightest = Math.min(v1 * Math.tan(this.lock) / (front + rear), grip * 0.92 / v1) * (pedals.handBrake ? 1.5 : 1);
            r = mix(this.yawRate, this.steer / this.lock * tightest * Math.sign(u || 1), ease(8, dt));
            v = (v - sideways * dt + (pedals.handBrake ? -r * u * 0.35 * dt : 0)) * Math.exp(-(pedals.handBrake ? 1.5 : 9) * dt);
        }

        /* Slow, it goes where its wheels look */
        const crawl = clamp(1 - Math.abs(u) / 5, 0, 1);
        if (crawl > 0) {
            r = mix(r, u * Math.tan(this.steer) / (front + rear), crawl * ease(18, dt));
            v *= 1 - crawl * ease(14, dt);
            if (Math.abs(u) < 0.08 && pedals.throttle == 0) u = 0;
        }
        this.slip = clamp((Math.abs(rearSlip) - 0.13) * 3.2 * clamp(Math.abs(u) / 6, 0, 1) + (pedals.handBrake ? 0.35 * clamp(Math.abs(u) / 6, 0, 1) : 0)
            + (pedals.brake > 0.9 && u > 9 ? 0.3 : 0) + (pedals.throttle > 0.9 && u < 5 && type.power > 1 ? 0.3 : 0), 0, 1);
        this.vx = s * u + c * v;
        this.vz = c * u - s * v;
        this.yawRate = clamp(r, -5, 5);
        this.yaw += this.yawRate * dt;
        this.x += this.vx * dt;
        this.z += this.vz * dt;
        this.forwardSpeed = u;
        this.spin += (pedals.handBrake ? 0 : u / type.R) * dt;
    }

    /* The body on its springs */
    private lean(dt: number): void {
        const { pedals } = this, u = this.forwardSpeed, k = ease(7, dt);
        const dive = u > 1 ? pedals.brake * 0.035 : 0, squat = pedals.throttle * (u < 25 ? 0.022 : 0.006);
        this.pitch += (dive - squat - this.pitch) * k;
        /* A motorbike leans in, a car is thrown out */
        const roll = this.type.shape == Shape.Bike ? -clamp(Math.atan(this.yawRate * u / GRAVITY), -0.85, 0.85) : clamp(this.yawRate * u * 0.0062, -0.085, 0.085);
        this.roll += (roll - this.roll) * k;
    }

    private shift(dt: number): void {
        const u = Math.abs(this.forwardSpeed);
        let g = this.gear;
        if (g < GEARS.length - 1 && u > GEARS[g] * 1.02) g++;
        else if (g > 1 && u < GEARS[g - 1] * 0.82) g--;
        this.gear = g;
        const low = g == 1 ? 0 : GEARS[g - 1] * 0.45, wanted = clamp(0.16 + 0.80 * (u - low) / (GEARS[g] - low), 0.16, 1);
        const free = this.pedals.throttle * 0.25 * clamp(1 - u / 6, 0, 1);
        this.rpm += (Math.min(1, wanted + free) - this.rpm) * ease(9, dt);
    }
}

/* What a tire gives for an angle: it grows, then lets go a little */
function tire(angle: number): number {
    const a = Math.abs(angle) * 8.5, f = a < 1 ? a * (1.5 - 0.5 * a * a) : Math.max(0.80, 1 - (a - 1) * 0.07);
    return angle < 0 ? -f : f;
}
