/*
 * Drives a car with its pedals, along the roads, to a place that can move: the patrols, the rivals of a race, who is
 * chased. It isn't clever: it aims at a point ahead on its lane, and backs up when it's stuck.
 */
import { angleTo, clamp } from "../core/math.ts";
import type { Car } from "../physics/car.ts";
import { PLAN, nodeX, nodeZ } from "../world/plan.ts";
import { DX, DZ, HEADINGS, canLeave, headingToward, nearestI, nearestJ, opposite, rightX, rightZ } from "../world/roads.ts";
import type { Heading } from "../world/roads.ts";

/* How much it holds the car back from turning more than it means to */
const STEADY = 0.07;
/* What it takes a turn at, in m/s, and how hard it brakes for it, in m/s2 */
const TURN = 6, BRAKES = 5;
/* What it asks of its tires across, in m/s2 */
const SIDEWAYS = 5;
/* Meters from the middle of its road from which it isn't on it anymore */
const OFF = 8.5;
/* As far from the middle as it can go without touching the parked cars */
const WIDEST = 3.3;

export class Autopilot {
    goalX = 0;
    goalZ = 0;
    /* m/s */
    pace = 22;
    /* Under this distance it goes straight to its goal */
    reach = 26;
    /* From the middle of the road: between those who made way for it */
    lane: number = PLAN.LANE;
    /* Goes round what it was stuck behind, for as many seconds */
    private dodge = 0;
    private side = -1;
    private i = 0; private j = 0;
    private heading: Heading = 0;
    private stuck = 0;
    /* Seconds since it was more than a few meters away: it gets nowhere */
    lost = 0;
    private fromX = 0; private fromZ = 0;
    private back = 0;

    constructor(readonly car: Car) {
        this.locate();
    }

    /* Back on the road, as if nothing had happened: for when nobody looks */
    recover(): void {
        const { car } = this, i = nearestI(car.x), j = nearestJ(car.z), alongZ = Math.abs(car.x - nodeX(i)) < Math.abs(car.z - nodeZ(j));
        car.yaw = alongZ ? (this.goalZ > car.z ? 0 : Math.PI) : (this.goalX > car.x ? Math.PI / 2 : -Math.PI / 2);
        if (alongZ) car.x = nodeX(i) - Math.cos(car.yaw) * PLAN.LANE; else car.z = nodeZ(j) + Math.sin(car.yaw) * PLAN.LANE;
        car.vx = car.vz = car.yawRate = this.lost = this.back = this.stuck = this.dodge = 0;
        this.locate();
    }

    /* Finds the crossing ahead of the car */
    locate(): void {
        const { car } = this, fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
        let best = -Infinity;
        this.i = nearestI(car.x); this.j = nearestJ(car.z);
        for (const h of HEADINGS) {
            const facing = fx * DX[h] + fz * DZ[h];
            if (facing > best) { best = facing; this.heading = h; }
        }
        const ahead = (nodeX(this.i) - car.x) * DX[this.heading] + (nodeZ(this.j) - car.z) * DZ[this.heading];
        if (ahead < 4 && canLeave(this.i, this.j, this.heading)) { this.i += DX[this.heading]; this.j += DZ[this.heading]; }
    }

    /* Backs up, then goes by on one side of what is there, the other side the next time */
    goRound(): void {
        this.stuck = 0;
        this.back = 1.3;
        this.dodge = 5;
        this.side = -this.side;
    }

    get goesRound(): boolean { return this.dodge > 0; }

    step(dt: number): void {
        const { car } = this, { pedals } = car, gx = this.goalX - car.x, gz = this.goalZ - car.z, distance = Math.sqrt(gx * gx + gz * gz);
        const speed = Math.abs(car.forwardSpeed);
        this.dodge -= dt;
        this.lost += dt;
        if (this.pace < 3 || Math.hypot(car.x - this.fromX, car.z - this.fromZ) > 14) { this.lost = 0; this.fromX = car.x; this.fromZ = car.z; }
        if (this.back > 0) {
            this.back -= dt;
            pedals.throttle = 0; pedals.brake = 1; pedals.handBrake = false;
            if (this.back <= 0) this.locate();
            return;
        }
        let aimX = this.goalX, aimZ = this.goalZ, pace = this.pace;
        if (distance > this.reach) {
            const cx = nodeX(this.i), cz = nodeZ(this.j), h = this.heading, left = (cx - car.x) * DX[h] + (cz - car.z) * DZ[h];
            if (left < PLAN.RW * 0.55 + speed * 0.12) this.turnAt();
            const ahead = Math.max(0, left - (7 + speed * 0.55)), lane = clamp(this.lane + (this.dodge > 0 ? this.side * 2.6 : 0), -WIDEST, WIDEST);
            const n = headingToward(this.i, this.j, this.goalX, this.goalZ, h);
            aimX = cx - DX[h] * ahead + rightX(h) * lane; aimZ = cz - DZ[h] * ahead + rightZ(h) * lane;
            if (ahead == 0) {
                /* Into the turn: it looks down the next road already */
                const into = clamp(7 + speed * 0.55 - left, 0, 20);
                aimX = cx + DX[n] * into + rightX(n) * lane; aimZ = cz + DZ[n] * into + rightZ(n) * lane;
            }
            const off = (car.x - cx) * rightX(h) + (car.z - cz) * rightZ(h);
            if (Math.abs(off) > OFF) {
                /* In a yard, or on the beach: straight to the closest road, whichever it is */
                const nx = nodeX(nearestI(car.x)), nz = nodeZ(nearestJ(car.z)), west = Math.abs(car.x - nx) < Math.abs(car.z - nz);
                aimX = west ? nx : car.x + Math.sign(this.goalX - car.x) * 9; aimZ = west ? car.z + Math.sign(this.goalZ - car.z) * 9 : nz;
                pace = Math.min(pace, 8);
                if (Math.min(Math.abs(car.x - nx), Math.abs(car.z - nz)) < 4) this.locate();
            }
            if (n != h) pace = Math.min(pace, Math.sqrt(TURN * TURN + 2 * BRAKES * Math.max(0, left - 10)));
        }
        /* The arc that goes through that point, from where the car really goes: in a slide that isn't where it looks */
        const ox = aimX - car.x, oz = aimZ - car.z, slides = car.forwardSpeed > 4 ? angleTo(car.yaw, Math.atan2(car.vx, car.vz)) : 0, turn = angleTo(car.yaw, Math.atan2(ox, oz));
        const bend = 2 * Math.sin(clamp(turn - slides, -1.4, 1.4)) / Math.max(5, Math.hypot(ox, oz)), wheels = Math.atan(bend * (car.type.zf - car.type.zr)) + slides;
        pedals.steer = clamp((wheels + (bend * speed - car.yawRate) * STEADY) / car.lock, -1, 1);
        pace = Math.min(pace, Math.max(4.5, Math.sqrt(SIDEWAYS / (Math.abs(bend) + 0.001))), Math.abs(turn) > 0.9 ? 6 : Infinity);
        const over = speed - pace;
        pedals.throttle = over < 0 ? clamp(-over * 0.35 + 0.15, 0, 1) : 0;
        pedals.brake = over > 0.7 ? clamp(over * 0.3, 0, 1) : 0;
        pedals.handBrake = Math.abs(turn) > 1.9 && speed > 6;
        this.stuck = speed < 0.9 && pace > 3 ? this.stuck + dt : 0;
        if (this.stuck > 1.1) {
            this.goRound();
            pedals.steer = -Math.sign(turn || 1);
        }
    }

    private turnAt(): void {
        const n = headingToward(this.i, this.j, this.goalX, this.goalZ, this.heading);
        this.heading = canLeave(this.i, this.j, n) ? n : opposite(this.heading);
        this.i += DX[this.heading]; this.j += DZ[this.heading];
    }
}
