/*
 * Somebody who walks by: from the corner of a block to the next one, across the roads when the cars are stopped. What
 * happens around changes its mood: it runs, crouches, films, calls the Coast Watch, or hits back.
 */
import { ACT_SECONDS } from "../../animation/acts.ts";
import type { Random } from "../../core/random.ts";
import { Act, Outfit, Stance } from "../../gpu/person-record.ts";
import { PLAN, Signal, nodeX, nodeZ, signalState } from "../../world/plan.ts";
import { PACE } from "../actor.ts";
import type { Actor } from "../actor.ts";
import { Fighter } from "../combat/fighter.ts";
import type { Arena } from "../combat/fighter.ts";

export enum Mood { Strolls, Idles, Flees, Cowers, Films, Calls, Fights, Lies }

/* From the middle of a road to where one walks */
const WALK = PLAN.RW + 2.5;
export const SIDES = [-1, 1] as const;
/* Seconds of a call before somebody answers */
const CALL = 4.5;
const IDLE_ACTS = [Act.Phone, Act.Talk, Act.Lean, Act.CrossArms, Act.Smoke, Act.None, Act.Dance] as const;

export class Walker extends Fighter {
    mood = Mood.Strolls;
    /* Seconds the mood lasts */
    left = 0;
    pace = 1.35;
    /* What it runs from, or looks at */
    fromX = 0; fromZ = 0;
    waiting = false;
    /* The one it's angry with */
    foe: Actor | null = null;
    /* The corner it goes to: a crossing, and a side of it along x and z */
    private i = 0; private j = 0; private sx = 1; private sz = 1;
    goalX = 0; goalZ = 0;
    private resting = Act.None;

    /* How it's made: some run, some film, some fight. 0 to 1, always the same for somebody */
    get temper(): number { return this.seed * 7.31 % 1; }
    override get hostile(): boolean { return this.mood == Mood.Fights; }
    get calm(): boolean { return this.mood == Mood.Strolls || this.mood == Mood.Idles; }

    wake(x: number, y: number, z: number, random: Random): void {
        this.appear(x, y, z, Math.atan2(this.goalX - x, this.goalZ - z));
        this.mood = Mood.Strolls;
        this.pace = random.range(1.05, PACE.brisk);
        this.waiting = false;
        this.foe = null;
        this.body = random.int(0, 1);
        this.outfit = x < -PLAN.RW - 3 && random.chance(0.6) ? Outfit.Beach : random.pick([Outfit.Casual, Outfit.Casual, Outfit.Casual, Outfit.Business, Outfit.Sport, Outfit.Night, Outfit.Worker]);
        this.costume = random.int(0, 7);
        this.talk = 0;
    }

    /* Stays there, and does something of its own */
    idle(yaw: number, random: Random): void {
        this.mood = Mood.Idles;
        this.yaw = yaw;
        this.resting = random.pick(IDLE_ACTS);
    }

    /* Something happened over there: what it does depends on who it is, and on how close it was */
    alarm(x: number, z: number, d: number, random: Random): void {
        if (this.mood == Mood.Lies || this.mood == Mood.Fights || this.mood == Mood.Calls) return;
        this.fromX = x; this.fromZ = z;
        const { temper } = this, before = this.mood;
        if (before == Mood.Flees || before == Mood.Cowers) { this.left = Math.max(this.left, 3); return; }
        if (d > 13 && temper < 0.22) this.become(Mood.Films, random.range(5, 9));
        else if (d < 8 && temper > 0.8) this.become(Mood.Cowers, random.range(4, 7));
        else this.become(Mood.Flees, random.range(4, 8));
    }

    become(mood: Mood, seconds: number): void {
        this.mood = mood;
        this.left = seconds;
        this.stance = mood == Mood.Cowers ? Stance.Crouch : mood == Mood.Lies ? Stance.Down : Stance.Stand;
        if (mood == Mood.Cowers) this.loop(Act.Cower);
        else if (mood == Mood.Films) this.loop(Act.Film);
        else if (mood == Mood.Calls) this.loop(Act.Phone);
        else if (mood != Mood.Lies) this.still();
    }

    /* Tells the Coast Watch what it saw */
    call(x: number, z: number): void {
        this.fromX = x; this.fromZ = z;
        this.become(Mood.Calls, CALL);
    }

    override hurt(amount: number, fromX: number, fromZ: number): boolean {
        const out = super.hurt(amount, fromX, fromZ);
        this.fromX = fromX; this.fromZ = fromZ;
        if (out) this.become(Mood.Lies, 40);
        else if (this.mood != Mood.Fights) this.become(Mood.Flees, 9);
        return out;
    }

    /* Thrown by a car */
    hitBy(vx: number, vz: number, seconds: number): void {
        this.knock(vx, vz);
        this.mood = Mood.Lies;
        this.left = seconds;
    }

    /* True when its call was answered */
    live(dt: number, time: number, arena: Arena): boolean {
        const { colliders, random } = arena;
        if (this.mood == Mood.Fights && this.foe && !this.foe.out) { this.fight(dt, this.foe, arena); if ((this.left -= dt) < 0) this.become(Mood.Flees, 6); return false; }
        this.tick(dt);
        if (this.mood == Mood.Strolls) { this.stroll(dt, time, arena); return false; }
        if (this.mood == Mood.Idles) {
            if (this.resting != Act.None) this.loop(this.resting);
            this.steer(dt, 0, this.yaw);
            return false;
        }
        this.left -= dt;
        if (this.mood == Mood.Flees) {
            const dx = this.x - this.fromX, dz = this.z - this.fromZ, d = Math.hypot(dx, dz) || 1, toGoal = Math.hypot(this.goalX - this.x, this.goalZ - this.z) || 1;
            this.walkTo(dt, this.x + dx / d * 4 + (this.goalX - this.x) / toGoal * 1.4, this.z + dz / d * 4 + (this.goalZ - this.z) / toGoal * 1.4, PACE.run * (0.9 + this.temper * 0.2), colliders);
        } else {
            this.steer(dt, 0, this.mood == Mood.Lies ? this.yaw : Math.atan2(this.fromX - this.x, this.fromZ - this.z));
            this.land(dt, colliders);
        }
        if (this.left > 0) return false;
        const { mood } = this;
        if (mood == Mood.Lies) {
            this.health = 100;
            this.getUp();
            this.fromX = this.x - Math.sin(this.yaw); this.fromZ = this.z - Math.cos(this.yaw);
            this.mood = Mood.Flees; this.left = 7;
        } else if (mood == Mood.Cowers) this.become(Mood.Flees, 5);
        else {
            this.become(Mood.Strolls, 0);
            this.turnTo(random);
        }
        return mood == Mood.Calls;
    }

    private stroll(dt: number, time: number, arena: Arena): void {
        const d = Math.hypot(this.goalX - this.x, this.goalZ - this.z);
        if (d < 0.6) this.nextCorner(time, arena.random);
        if (this.waiting) this.waiting = !this.mayCross(time);
        this.walkTo(dt, this.goalX, this.goalZ, this.waiting || this.busy ? 0 : this.pace, arena.colliders);
        this.lookAhead(dt);
    }

    aimAt(i: number, j: number, sx: number, sz: number, random: Random): void {
        this.i = i; this.j = j; this.sx = sx; this.sz = sz;
        this.goalX = nodeX(i) + sx * WALK + random.range(-0.7, 0.7);
        this.goalZ = nodeZ(j) + sz * WALK + random.range(-0.7, 0.7);
    }

    /* The corner it was going to, from where it is now */
    private turnTo(random: Random): void {
        const i = Math.min(PLAN.NX, Math.max(0, Math.round(this.x / PLAN.PX))), j = Math.min(PLAN.NZ, Math.max(0, Math.round((this.z - PLAN.Z0) / PLAN.PZ)));
        this.aimAt(i, j, this.x < nodeX(i) ? -1 : 1, this.z < nodeZ(j) ? -1 : 1, random);
    }

    /* Along the block, or across the road */
    private nextCorner(time: number, random: Random): void {
        const { i, j, sx, sz } = this, way = random.next();
        if (way < 0.45 && j + sz >= 0 && j + sz <= PLAN.NZ) this.aimAt(i, j + sz, sx, -sz, random);
        else if (way < 0.7 && i + sx >= 0 && i + sx <= PLAN.NX) this.aimAt(i + sx, j, -sx, sz, random);
        else {
            if (way < 0.85) this.aimAt(i, j, -sx, sz, random);
            else this.aimAt(i, j, sx, -sz, random);
            this.waiting = !this.mayCross(time);
        }
    }

    /* The cars of the road it's about to cross are stopped */
    private mayCross(time: number): boolean {
        const alongX = Math.abs(this.goalX - this.x) > Math.abs(this.goalZ - this.z);
        return signalState(this.i, this.j, alongX ? 0 : 1, time) == Signal.Red;
    }

    /* Hit, it hits back */
    provoke(foe: Actor): void {
        this.foe = foe;
        this.become(Mood.Fights, 25);
        this.play(Act.Point, ACT_SECONDS[Act.Point] * 0.5);
    }
}
