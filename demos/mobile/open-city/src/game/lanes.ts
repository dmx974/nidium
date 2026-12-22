/*
 * A car on its lane: it follows the roads without any physics, stops at red lights and behind what is in front of it.
 */
import { clamp } from "../core/math.ts";
import type { Random } from "../core/random.ts";
import type { Car } from "../physics/car.ts";
import { PLAN, Signal, nodeX, nodeZ, signalState } from "../world/plan.ts";
import { DX, DZ, HEADINGS, axisOf, canLeave, lengthOf, opposite, rightX, rightZ } from "../world/roads.ts";
import type { Heading } from "../world/roads.ts";

/* How far it moves to the side for who is in a hurry */
const ASIDE = 1.35;
/* From the middle of a crossing: where a turn starts and ends, and where one waits */
const TURN = PLAN.RW, STOP = PLAN.RW + 5.4;
const QUARTER = Math.PI / 2;

export class LaneDriver {
    /* It left the crossing (i, j) this way, and will leave the next one that way */
    i = 0; j = 0;
    heading: Heading = 0;
    next: Heading = 0;
    /* Meters from the middle of the crossing it left */
    along = 0;
    speed = 0;
    cruise = 11;
    /* What is free in front of it, looked at now and then */
    free = 100;
    /* A siren comes: it goes to the side and waits */
    yields = false;
    /* It waits for others before it enters the crossing */
    holds = false;
    private aside = 0;

    constructor(readonly car: Car) {}

    /* Meters to where it waits; under 0 it's in the crossing */
    get ahead(): number { return lengthOf(this.heading) - STOP - this.along - this.car.type.L / 2; }
    get turnsLeft(): boolean { return this.next == (this.heading + 1) % 4; }

    /* Both go to the same crossing */
    isAt(other: LaneDriver): boolean {
        return this.i + DX[this.heading] == other.i + DX[other.heading] && this.j + DZ[this.heading] == other.j + DZ[other.heading];
    }

    /* Away from here */
    hurry(): void {
        this.cruise = 19;
        if (this.speed > 1) this.speed = Math.max(this.speed, 7);
    }

    start(i: number, j: number, heading: Heading, along: number, random: Random): void {
        this.i = i; this.j = j; this.heading = heading; this.along = along;
        this.cruise = random.range(9, 13.5);
        this.speed = this.cruise * 0.8;
        this.free = 100;
        this.choose(random);
        this.place();
    }

    step(dt: number, time: number, random: Random): void {
        const length = lengthOf(this.heading), left = length - STOP - this.along - this.car.type.L / 2;
        let room = this.free;
        if (left > -1.5) {
            const signal = signalState(this.i + DX[this.heading], this.j + DZ[this.heading], axisOf(this.heading), time);
            if (this.holds || signal == Signal.Red || (signal == Signal.Yellow && left > this.speed * 0.9)) room = Math.min(room, left);
        }
        /* The speed it can still stop from, and slower where it turns */
        let wanted = Math.min(this.cruise, Math.sqrt(Math.max(0, room - 0.6) * 2 * 3.2));
        if (this.next != this.heading && length - this.along < 24) wanted = Math.min(wanted, 5.5);
        if (this.yields) wanted = Math.min(wanted, 2.5);
        this.aside += clamp((this.yields ? ASIDE : 0) - this.aside, -dt, 1.4 * dt);
        const before = this.speed;
        this.speed += clamp(wanted - this.speed, -8 * dt, 2.8 * dt);
        if (this.speed < 0.05 && wanted < 0.3) this.speed = 0;
        const { pedals } = this.car;
        pedals.brake = this.speed < before - 1.2 * dt || this.speed < 0.3 ? 0.5 : 0;
        pedals.throttle = this.speed > before ? 0.4 : 0;
        this.along += this.speed * dt;
        if (this.along >= length + TURN) {
            this.i += DX[this.heading]; this.j += DZ[this.heading];
            this.along = TURN;
            this.heading = this.next;
            this.choose(random);
        }
        this.place();
        this.car.spin += this.speed / this.car.type.R * dt;
        this.car.forwardSpeed = this.speed;
    }

    /* Straight on more often, never back */
    private choose(random: Random): void {
        const i = this.i + DX[this.heading], j = this.j + DZ[this.heading];
        if (canLeave(i, j, this.heading) && random.chance(0.62)) {
            this.next = this.heading;
            return;
        }
        const first = random.int(0, 3);
        for (let k = 0; k < 4; k++) {
            const h = HEADINGS[(first + k) % 4];
            if (h == opposite(this.heading) || (h == this.heading && k < 3) || !canLeave(i, j, h)) continue;
            this.next = h;
            return;
        }
        this.next = canLeave(i, j, this.heading) ? this.heading : opposite(this.heading);
    }

    private place(): void {
        const { car, heading: h, next: n } = this, length = lengthOf(h), lane = PLAN.LANE + this.aside;
        const turned = this.along - (length - TURN);
        if (turned <= 0 || n == h) {
            this.move(nodeX(this.i) + DX[h] * this.along + rightX(h) * lane, nodeZ(this.j) + DZ[h] * this.along + rightZ(h) * lane, h * QUARTER);
            return;
        }
        /* A curve from the lane it comes by to the one it leaves by */
        const cx = nodeX(this.i + DX[h]), cz = nodeZ(this.j + DZ[h]), t = clamp(turned / (2 * TURN), 0, 1);
        const ax = cx - DX[h] * TURN + rightX(h) * lane, az = cz - DZ[h] * TURN + rightZ(h) * lane;
        const bx = cx + DX[n] * TURN + rightX(n) * lane, bz = cz + DZ[n] * TURN + rightZ(n) * lane;
        /* Where the two lanes cross */
        const mx = h % 2 ? bx : ax, mz = h % 2 ? az : bz;
        const u = 1 - t, x = u * u * ax + 2 * u * t * mx + t * t * bx, z = u * u * az + 2 * u * t * mz + t * t * bz;
        const tx = u * (mx - ax) + t * (bx - mx), tz = u * (mz - az) + t * (bz - mz);
        this.move(x, z, Math.atan2(tx, tz));
        car.steer = 0.35 * Math.sign(Math.sin((n - h) * QUARTER)) * Math.sin(t * Math.PI);
    }

    private move(x: number, z: number, yaw: number): void {
        const { car } = this;
        car.x = x; car.z = z; car.yaw = yaw; car.steer *= 0.9;
        car.vx = Math.sin(yaw) * this.speed; car.vz = Math.cos(yaw) * this.speed;
    }
}
