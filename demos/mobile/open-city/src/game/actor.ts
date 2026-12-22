/*
 * Somebody of the scene: where it is, what it does with its body, and the record the renderer draws it from. The
 * player, those who walk by, the officers and the people of the story are all actors.
 */
import { angleTo, clamp, ease } from "../core/math.ts";
import { Spring } from "../core/spring.ts";
import { MAX_PEOPLE, PERSON_FLOATS } from "../gpu/limits.ts";
import { ACT_SECONDS } from "../animation/acts.ts";
import { Act, Held, Outfit, P, Stance } from "../gpu/person-record.ts";
import type { Colliders } from "../world/colliders.ts";
import { floorAt } from "../physics/footing.ts";

/* What people really walk and run at, in m/s */
export const PACE = { walk: 1.4, brisk: 1.8, jog: 3.2, run: 4.8, sprint: 6.4 } as const;
/* Seconds to do half of the way to another speed: a body has a weight */
const STARTS = 0.20, SPRINTS = 0.28, STOPS = 0.15, TURNS = 0.16;
/* Out of sight */
const NOWHERE = -500;
const RADIUS = 0.3;
/* Seconds for a hand to be where it goes */
export const REACHES = 0.22;

export class Actor {
    /* On the ground under its feet; seated: on the cushion */
    x = 0; y = 0; z = 0; yaw = 0;
    stance = Stance.Stand;
    stanceWeight = 1;
    act = Act.None;
    /* 0 to 1 for what is done once, seconds for what goes on */
    actTime = 0;
    held = Held.Nothing;
    outfit = Outfit.Casual;
    costume = 0;
    body = 0;
    aimYaw = 0; aimPitch = 0;
    headYaw = 0; headPitch = 0;
    lean = 0;
    /* Of the feet over y, and their speed up */
    air = 0; rise = 0;
    side = 0;
    /* Its hands while it's seated: handsIn() */
    hands = 0;
    /* How the seat leans */
    seatRoll = 0; seatPitch = 0;
    talk = 0;
    /* What a hand holds, in the world, which one (1 the left), and how much it's there: takes(), letGo() */
    readonly grip = { x: 0, y: 0, z: 0, hand: 1, much: 0, wanted: false };
    wet = 0;
    health = 100;
    alive = false;
    /* It can be aimed at */
    lockable = true;
    private readonly along = new Spring();
    private readonly across = new Spring();
    private readonly turning = new Spring();
    private wantX = 0; private wantZ = 0; private wantYaw = 0;
    private phase = 0;
    private gait = 0;
    private rate = 0;
    private stays = false;

    constructor(readonly slot: number, public seed: number) {}

    get vx(): number { return this.across.value; }
    get vz(): number { return this.along.value; }
    get speed(): number { return Math.hypot(this.across.value, this.along.value); }
    /* It has nothing left: it stays on the ground */
    get out(): boolean { return this.health <= 0; }
    /* It does something that ends by itself */
    get busy(): boolean { return this.act != Act.None && this.rate > 0 && this.actTime < 1; }

    /* Once, then nothing; |stays|: its end is kept (who fell stays on the ground) */
    play(act: Act, seconds: number, side = 0, stays = false): void {
        this.act = act;
        this.actTime = 0;
        this.rate = 1 / seconds;
        this.side = side;
        this.stays = stays;
    }

    /* Until something else is asked */
    loop(act: Act): void {
        if (this.act == act && this.rate == 0) return;
        this.act = act;
        this.actTime = 0;
        this.rate = 0;
    }

    still(): void {
        this.act = Act.None;
        this.actTime = this.rate = 0;
    }

    /* Appears somewhere, on its feet */
    appear(x: number, y: number, z: number, yaw: number): void {
        this.x = x; this.y = y; this.z = z; this.yaw = yaw;
        this.halt();
        this.gait = this.lean = this.air = this.rise = this.talk = 0;
        this.aimYaw = this.aimPitch = this.headYaw = this.headPitch = 0;
        this.stance = Stance.Stand;
        this.stanceWeight = 1;
        this.health = 100;
        this.grip.much = 0;
        this.letGo();
        this.alive = true;
        this.still();
    }

    /* Its speed is gone at once: it sat down, or hit a wall */
    halt(): void {
        this.along.set(0); this.across.set(0); this.turning.set(0);
        this.wantX = this.wantZ = 0;
        this.wantYaw = this.yaw;
    }

    /* It was pushed: m/s */
    push(vx: number, vz: number): void {
        this.across.value += vx;
        this.along.value += vz;
    }

    /* Goes to a heading at a speed, looking where it goes or elsewhere: moves it, with the weight of a body */
    steer(dt: number, speed: number, heading: number, look = heading): void {
        const wantX = Math.sin(heading) * speed, wantZ = Math.cos(heading) * speed, before = this.speed;
        const half = speed < before - 0.3 ? STOPS : speed > PACE.run ? SPRINTS : STARTS;
        this.across.follow(wantX, half, dt);
        this.along.follow(wantZ, half, dt);
        this.x += this.across.value * dt; this.z += this.along.value * dt;
        /* The faster, the wider it turns */
        const left = angleTo(this.yaw, look);
        this.turning.value = -left;
        this.turning.follow(0, TURNS * (1 + before * 0.06), dt);
        const turn = left + this.turning.value;
        this.yaw += turn;
        this.wantX = wantX; this.wantZ = wantZ; this.wantYaw = look;
        this.lean += (clamp(dt > 0 ? turn / dt * before * 0.03 : 0, -1, 1) - this.lean) * ease(6, dt);
        const v = this.speed, gait = v < 0.15 ? 0 : v < 2.2 ? Math.min(1, v / 1.2) : v < PACE.run ? 1 + (v - 2.2) / 2.6 : 2 + Math.min(1, (v - PACE.run) / 1.6);
        this.gait += (gait - this.gait) * ease(9, dt);
        this.phase = (this.phase + v * 1.69 / (0.52 + 0.36 * Math.max(0, this.gait - 1)) * dt) % (Math.PI * 200);
    }

    /* On foot to a place, along the walls that are in the way; gives how far it still is */
    walkTo(dt: number, x: number, z: number, speed: number, colliders: Colliders, look?: number): number {
        const dx = x - this.x, dz = z - this.z, d = Math.hypot(dx, dz), heading = d > 0.05 ? Math.atan2(dx, dz) : this.yaw;
        this.steer(dt, speed, heading, look ?? heading);
        if (colliders.touch(this.x, this.z, RADIUS, this.y)) {
            const { depth, nx, nz } = colliders.contact, side = nz * dx - nx * dz > 0 ? 1 : -1;
            this.x += nx * depth + side * nz * dt * speed; this.z += nz * depth - side * nx * dt * speed;
        }
        this.land(dt, colliders);
        return d;
    }

    /* Its feet follow the ground */
    land(dt: number, colliders: Colliders): void {
        this.y += (floorAt(colliders, this.x, this.z, this.y) - this.y) * ease(14, dt);
    }

    /* Something hits it, from a place; true when that puts it out */
    hurt(amount: number, fromX: number, fromZ: number): boolean {
        if (this.out) return false;
        this.health = Math.max(0, this.health - amount);
        const away = Math.atan2(this.x - fromX, this.z - fromZ);
        if (this.out) this.knock(Math.sin(away) * 1.6, Math.cos(away) * 1.6);
        else if (this.act != Act.Flinch && this.stance != Stance.Down) this.play(Act.Flinch, ACT_SECONDS[Act.Flinch], Math.sin(away + Math.PI - this.yaw));
        return this.out;
    }

    /* Thrown on the ground, where it stays until somebody says otherwise */
    knock(vx: number, vz: number): void {
        this.push(vx, vz);
        this.stance = Stance.Down;
        this.stanceWeight = 1;
        this.play(Act.Fall, ACT_SECONDS[Act.Fall], 0, true);
    }

    getUp(): void {
        this.stance = Stance.Stand;
        this.play(Act.GetUp, ACT_SECONDS[Act.GetUp]);
    }

    /* Looks at something, as far as a neck turns */
    lookAt(x: number, z: number, dt: number): void {
        const turn = angleTo(this.yaw, Math.atan2(x - this.x, z - this.z));
        this.headYaw += ((Math.abs(turn) < 1.9 ? clamp(turn, -1.1, 1.1) : 0) - this.headYaw) * ease(6, dt);
    }

    lookAhead(dt: number): void {
        this.headYaw *= 1 - ease(5, dt);
        this.headPitch *= 1 - ease(5, dt);
    }

    /* A hand goes to a place, the closest one, and stays with it as long as it's called */
    takes({ x, y, z }: { readonly x: number; readonly y: number; readonly z: number }): void {
        const { grip } = this;
        if (grip.much == 0) grip.hand = (x - this.x) * Math.cos(this.yaw) - (z - this.z) * Math.sin(this.yaw) < 0 ? -1 : 1;
        grip.x = x; grip.y = y; grip.z = z;
        grip.wanted = true;
    }

    letGo(): void { this.grip.wanted = false; }

    tick(dt: number): void {
        const { grip } = this;
        if (grip.wanted || grip.much > 0) grip.much = clamp(grip.much + (grip.wanted ? dt : -dt) / REACHES, 0, 1);
        if (this.act == Act.None) return;
        if (this.rate == 0) { this.actTime += dt; return; }
        this.actTime = Math.min(1, this.actTime + dt * this.rate);
        if (this.actTime == 1 && !this.stays) this.still();
    }

    hide(people: Float32Array): void {
        hideSlot(people, this.slot);
    }

    write(people: Float32Array): void {
        const o = this.slot * PERSON_FLOATS, { grip } = this;
        people[o + P.X] = this.x; people[o + P.Y] = this.y; people[o + P.Z] = this.z; people[o + P.Yaw] = this.yaw;
        people[o + P.Phase] = this.phase; people[o + P.Gait] = this.gait;
        people[o + P.Act] = this.act; people[o + P.Seed] = this.seed; people[o + P.Weight] = this.act == Act.None ? 0 : 1; people[o + P.Time] = this.actTime;
        people[o + P.Stance] = this.stance; people[o + P.StanceWeight] = this.stanceWeight;
        people[o + P.Body] = this.body; people[o + P.Outfit] = this.outfit; people[o + P.Costume] = this.costume; people[o + P.Held] = this.held;
        people[o + P.AimYaw] = this.aimYaw; people[o + P.AimPitch] = this.aimPitch;
        people[o + P.HeadYaw] = this.headYaw; people[o + P.HeadPitch] = this.headPitch;
        people[o + P.Lean] = this.lean;
        /* Somebody seated can't jump: these two are then how the seat leans */
        const seated = (this.stance == Stance.SeatCar || this.stance == Stance.SeatBike) && this.stanceWeight > 0.5;
        people[o + P.Air] = seated ? this.seatPitch : this.air; people[o + P.Rise] = seated ? this.seatRoll : this.rise;
        people[o + P.ActSide] = this.act == Act.None ? this.hands : this.side; people[o + P.Talk] = this.talk; people[o + P.Wet] = this.wet;
        people[o + P.WantX] = this.wantX; people[o + P.WantZ] = this.wantZ; people[o + P.WantYaw] = this.wantYaw;
        people[o + P.VelX] = this.across.value; people[o + P.VelZ] = this.along.value; people[o + P.Turn] = this.turning.rate;
        people[o + P.GripX] = grip.x; people[o + P.GripY] = grip.y; people[o + P.GripZ] = grip.z; people[o + P.Grip] = grip.much * grip.hand;
    }
}

export function hideSlot(people: Float32Array, slot: number): void {
    people[slot * PERSON_FLOATS + P.Y] = NOWHERE;
}

/* Who has which records: the player first, then a part for each kind of people */
export const SLOTS = {
    PLAYER: 0,
    /* The officers of the Coast Watch, and those who fight for somebody else */
    OFFICERS: 1, OFFICER_COUNT: 8,
    /* The people of the story */
    CAST: 9, CAST_COUNT: 13,
    /* Who sits in the cars that are close */
    DRIVERS: 22, DRIVER_COUNT: 14,
    /* Who walks by */
    WALKERS: 36, WALKER_COUNT: 28,
    ALL: 64
} as const;

if (SLOTS.ALL > MAX_PEOPLE) throw new Error("More people than records");
