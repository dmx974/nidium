/*
 * The player on its feet: walks, runs, sprints, crouches, jumps, climbs what is in its way, swims, falls.
 */
import { angleTo, clamp, ease, smooth } from "../../core/math.ts";
import { Act, Stance } from "../../gpu/person-record.ts";
import type { Controls } from "../../input/controls.ts";
import type { Sea } from "../../physics/boat.ts";
import { SWIMS, depthAt, floorAt, stayNear } from "../../physics/footing.ts";
import type { Colliders } from "../../world/colliders.ts";
import { PLAN, standHeight } from "../../world/plan.ts";
import { PACE } from "../actor.ts";
import type { Fleet } from "../fleet.ts";
import type { Player } from "./player.ts";

const RADIUS = 0.32, GRAVITY = 14, LEAPS = 4.9;
/* A fall that hurts, in m/s, and what each m/s over it costs */
const HARD = 9.5, COST = 11;
/* What can be climbed: from over a step to the reach of the hands */
const LOW = 0.45, HIGH = 2.3;

interface Climb { time: number; length: number; fromX: number; fromZ: number; from: number; toX: number; toZ: number; to: number }

export class OnFoot {
    crouched = false;
    private climb: Climb | null = null;

    constructor(private readonly me: Player, private readonly colliders: Colliders, private readonly fleet: Fleet, private readonly sea: Sea) {}

    /* The height of its feet */
    get feet(): number { return this.me.y + this.me.air; }
    get climbing(): boolean { return this.climb != null; }

    stop(): void {
        this.climb = null;
        this.crouched = false;
    }

    step(dt: number, controls: Controls, viewYaw: number, aimAt: number | null): void {
        const { me } = this;
        if (this.climb) { this.goOver(this.climb, dt); return; }
        const push = Math.min(1, Math.hypot(controls.moveX, controls.moveY)), heading = push > 0.1 ? viewYaw - Math.atan2(controls.moveX, controls.moveY) : me.yaw;
        if (depthAt(me.x, me.z) > SWIMS && this.feet < this.sea(me.x, me.z) + 0.3) { this.swim(dt, controls, push, heading); return; }
        if (me.stance == Stance.Swim) me.stance = Stance.Stand;
        if (controls.crouch) this.crouched = !this.crouched;
        const grounded = me.air <= 0.02, sprint = controls.run && push > 0.5 && me.vitals.canSprint && aimAt == null;
        if (sprint || controls.jump) this.crouched = false;
        me.vitals.step(dt, sprint);
        if (controls.jump && grounded && !me.busy) this.leap(heading, push);
        if (this.climb) return;
        me.stance = !this.crouched ? Stance.Stand : this.nextToCover(push) ? Stance.Cover : Stance.Crouch;
        /* What happens to its body holds it back */
        const slowed = me.act == Act.Flinch || me.act == Act.GetUp || me.act == Act.Land ? 0.25 : 1;
        let speed = push < 0.1 ? 0 : (sprint ? PACE.sprint : push > 0.86 ? PACE.run : push > 0.6 ? PACE.jog : PACE.walk * clamp(push * 2, 0.6, 1.2)) * slowed;
        if (this.crouched) speed = Math.min(speed, PACE.walk);
        if (aimAt != null) speed = Math.min(speed, PACE.jog);
        /* A pier is dry */
        const deep = Math.min(depthAt(me.x, me.z), PLAN.SEA - this.feet);
        if (deep > 0) speed *= clamp(1 - deep * 0.5, 0.35, 1);
        if (grounded) me.steer(dt, speed, heading, aimAt ?? heading);
        /* In the air it keeps what it had */
        else { me.x += me.vx * dt; me.z += me.vz * dt; }
        this.stayOut();
        this.fall(dt);
        me.wet = clamp(me.wet + (deep > 0.5 ? 1 : -0.02) * dt, 0, 1);
    }

    private swim(dt: number, controls: Controls, push: number, heading: number): void {
        const { me } = this, fast = controls.run && me.vitals.canSprint;
        /* Out of the water, on a pier */
        if (controls.jump) this.goUp(push > 0.1 ? heading : me.yaw);
        if (this.climb) return;
        if (me.stance != Stance.Swim) me.still();
        me.stance = Stance.Swim;
        this.crouched = false;
        me.vitals.step(dt, fast && push > 0.3);
        me.steer(dt, push < 0.1 ? 0 : fast ? 2.3 : 1.35, heading);
        stayNear(me, dt);
        this.stayOut();
        me.air = me.rise = 0;
        me.y += (this.sea(me.x, me.z) - me.y) * ease(8, dt);
        me.wet = 1;
    }

    /* Over what is in front of it, or up in the air */
    private leap(heading: number, push: number): void {
        const { me } = this;
        if (this.goUp(push > 0.1 ? heading : me.yaw)) return;
        me.rise = LEAPS;
        me.air = 0.03;
        me.loop(Act.Jump);
    }

    private goUp(way: number): boolean {
        const { me, colliders } = this, s = Math.sin(way), c = Math.cos(way), feet = this.feet;
        for (let ahead = 0.4; ahead <= 1.3; ahead += 0.15) {
            const x = me.x + s * ahead, z = me.z + c * ahead, top = colliders.top(x, z, feet + HIGH);
            if (top < feet + LOW) continue;
            /* Something thin is gone over, something wide is stood on */
            const overX = me.x + s * (ahead + 0.95), overZ = me.z + c * (ahead + 0.95), thin = colliders.top(overX, overZ, feet + HIGH) < top - 0.3;
            const toX = thin ? overX : x + s * 0.4, toZ = thin ? overZ : z + c * 0.4, to = thin ? floorAt(colliders, overX, overZ, feet) : top;
            if (colliders.touch(toX, toZ, 0.2, to)) return false;
            me.yaw = way;
            this.climb = { time: 0, length: top - feet > 1.3 ? 1.05 : 0.7, fromX: me.x, fromZ: me.z, from: feet, toX, toZ, to };
            me.halt();
            me.play(Act.Climb, this.climb.length, top - feet);
            return true;
        }
        return false;
    }

    /* Up first, then forward: at half of the time its hips are over the edge */
    private goOver(climb: Climb, dt: number): void {
        const { me } = this, t = Math.min(1, (climb.time += dt) / climb.length), top = Math.max(climb.to, climb.from + 0.5);
        const forward = smooth(0.35, 1, t), feet = t < 0.6 ? climb.from + (top - climb.from) * smooth(0, 0.6, t) : top + (climb.to - top) * smooth(0.6, 1, t);
        me.x = climb.fromX + (climb.toX - climb.fromX) * forward; me.z = climb.fromZ + (climb.toZ - climb.fromZ) * forward;
        me.y = floorAt(this.colliders, me.x, me.z, feet);
        me.air = Math.max(0, feet - me.y);
        me.tick(0);
        if (t < 1) return;
        this.climb = null;
        me.rise = 0;
    }

    private fall(dt: number): void {
        const { me, colliders } = this, feet = this.feet, floor = floorAt(colliders, me.x, me.z, feet);
        if (me.rise <= 0 && feet - floor < 0.5 && me.act != Act.Jump) {
            /* On the ground: curbs and slopes are followed */
            me.y += (floor - me.y) * ease(16, dt);
            me.air = me.rise = 0;
            return;
        }
        me.rise -= GRAVITY * dt;
        const next = feet + me.rise * dt;
        me.y = floor;
        me.air = Math.max(0, next - floor);
        if (me.act != Act.Jump) me.loop(Act.Jump);
        if (me.air > 0) return;
        const speed = -me.rise;
        me.rise = 0;
        me.play(Act.Land, speed > 7 ? 0.5 : 0.25);
        if (speed > HARD && depthAt(me.x, me.z) < 0.5) me.hurt((speed - HARD) * COST, 0, 0);
    }

    /* Walls push it out, and so do cars */
    private stayOut(): void {
        const { me, colliders, fleet } = this, feet = this.feet;
        for (let k = 0; k < 2 && colliders.touch(me.x, me.z, RADIUS, feet); k++) {
            const { depth, nx, nz } = colliders.contact;
            me.x += nx * depth; me.z += nz * depth;
            /* It goes along the wall instead of pushing it */
            const into = -(me.vx * nx + me.vz * nz);
            if (into > 0) me.push(nx * into, nz * into);
        }
        if (fleet.touch(me.x, me.z, RADIUS, feet)) { me.x += fleet.contact.x; me.z += fleet.contact.z; }
    }

    /* Crouched against something, and not moving: its back is on it */
    private nextToCover(push: number): boolean {
        const { me, colliders } = this;
        if (push > 0.1 || me.busy || !colliders.touch(me.x, me.z, RADIUS + 0.35, this.feet)) return false;
        const { nx, nz } = colliders.contact;
        me.yaw += angleTo(me.yaw, Math.atan2(nx, nz)) * 0.12;
        return true;
    }
}
