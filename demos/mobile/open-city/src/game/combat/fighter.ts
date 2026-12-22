/*
 * Somebody who fights: goes to who it wants, keeps the distance its weapon asks for, looks for a clear line, strikes
 * or fires. Officers, the people of the antagonist and those who lose their temper are all of them.
 */
import { ACT_SECONDS } from "../../animation/acts.ts";
import { clamp } from "../../core/math.ts";
import type { Random } from "../../core/random.ts";
import { Act, Stance } from "../../gpu/person-record.ts";
import type { Colliders } from "../../world/colliders.ts";
import { Actor, PACE } from "../actor.ts";
import type { Effects } from "../effects.ts";
import type { Range } from "./range.ts";
import { WEAPONS, Weapon, isGun } from "./weapons.ts";

/* What a fight needs of the world */
export interface Arena {
    readonly colliders: Colliders;
    readonly range: Range;
    readonly effects: Effects;
    readonly random: Random;
    /* A shot was fired somewhere: who shot, and with what */
    fired(by: Actor, weapon: Weapon): void;
    struck(on: Actor, strength: number): void;
}

const CHEST = 1.32, SOFT_CHEST = 0.8;

export const chestOf = (actor: Actor): number => actor.y + actor.air + (actor.stance == Stance.Crouch || actor.stance == Stance.Cover ? SOFT_CHEST : actor.stance == Stance.SeatCar || actor.stance == Stance.SeatBike ? 0.5 : CHEST);

export class Fighter extends Actor {
    weapon = Weapon.Fists;
    /* How well it aims, and how much it hurts: 1 is an officer */
    skill = 1;
    sees = false;
    /* It's after the player: aiming finds it first */
    get hostile(): boolean { return true; }
    private wait = 1;
    private burst = 0;
    private look = 0;
    private round = 1;
    private hits = false;
    /* Where it saw who it wants */
    private seenX = 0; private seenZ = 0;

    arm(weapon: Weapon): void {
        this.weapon = weapon;
        this.held = WEAPONS[weapon].held;
        this.wait = 0.8;
        this.burst = 0;
    }

    fight(dt: number, target: Actor, arena: Arena): void {
        this.tick(dt);
        if (this.out || this.stance == Stance.Down) { this.steer(dt, 0, this.yaw); return; }
        const dx = target.x - this.x, dz = target.z - this.z, d = Math.hypot(dx, dz), facing = Math.atan2(dx, dz);
        this.wait -= dt;
        this.look -= dt;
        if (this.look <= 0) {
            this.look = 0.3;
            this.sees = d < 70 && arena.range.clear(this.x, this.y + 1.45, this.z, target.x, chestOf(target), target.z);
            if (this.sees) { this.seenX = target.x; this.seenZ = target.z; }
            if (arena.random.chance(0.12)) this.round = -this.round;
        }
        if (isGun(this.weapon)) this.shootAt(dt, target, d, facing, arena);
        else this.strikeAt(dt, target, d, facing, arena);
    }

    private shootAt(dt: number, target: Actor, d: number, facing: number, arena: Arena): void {
        const data = WEAPONS[this.weapon], near = this.weapon == Weapon.Shotgun ? 6 : 11, { colliders } = arena;
        if (!this.sees) {
            this.still();
            this.walkTo(dt, this.seenX || target.x, this.seenZ || target.z, PACE.run, colliders);
            return;
        }
        /* Closer, further, or around it */
        const away = d > near * 1.7 ? 0 : d < near * 0.6 ? Math.PI : Math.PI / 2 * this.round, way = facing + away;
        this.walkTo(dt, this.x + Math.sin(way) * 4, this.z + Math.cos(way) * 4, away == 0 ? PACE.jog : PACE.walk, colliders, facing);
        if (this.busy && this.act == Act.Flinch) return;
        const rise = chestOf(target) - this.y - 1.44;
        this.aimYaw = 0;
        this.aimPitch = Math.atan2(rise, Math.max(1, d));
        if (this.act != Act.Fire || !this.busy) this.loop(Act.Aim);
        if (this.wait > 0 || d > data.reach) return;
        this.fire(target, d, facing, arena);
        if (this.burst <= 0) this.burst = this.weapon == Weapon.Smg ? 6 : 3;
        this.wait = --this.burst > 0 ? Math.max(data.pause, 0.13) : arena.random.range(1.0, 2.1) / this.skill;
    }

    private fire(target: Actor, d: number, facing: number, arena: Arena): void {
        const { random, range, effects } = arena, data = WEAPONS[this.weapon], moves = target.speed * 0.006, miss = (0.028 + moves) / this.skill;
        const x = this.x + Math.sin(facing) * 0.75 - Math.cos(facing) * 0.16, y = this.y + 1.46, z = this.z + Math.cos(facing) * 0.75 + Math.sin(facing) * 0.16;
        const yaw = Math.atan2(target.x - x, target.z - z) + random.range(-miss, miss), pitch = Math.atan2(chestOf(target) - y, d) + random.range(-miss, miss) * 0.7, flat = Math.cos(pitch);
        const shot = range.shoot(x, y, z, Math.sin(yaw) * flat, Math.sin(pitch), Math.cos(yaw) * flat, data.reach, this);
        this.play(Act.Fire, ACT_SECONDS[Act.Fire]);
        effects.shot(x, y, z, shot);
        arena.fired(this, this.weapon);
        if (shot.actor) {
            /* Who isn't who it wants is only grazed */
            shot.actor.hurt(shot.actor == target ? data.damage * 0.26 * this.skill : 6, this.x, this.z);
            arena.struck(shot.actor, 0.4);
        } else if (shot.car) shot.car.wear(0.02);
    }

    private strikeAt(dt: number, target: Actor, d: number, facing: number, arena: Arena): void {
        const data = WEAPONS[this.weapon], close = data.reach * 0.62;
        this.walkTo(dt, target.x, target.z, d > 6 ? PACE.run : d > close ? PACE.jog : 0, arena.colliders, facing);
        if (this.hits && this.actTime > 0.42) {
            this.hits = false;
            if (d < data.reach) {
                target.hurt(data.damage * 0.5 * this.skill, this.x, this.z);
                arena.struck(target, clamp(data.damage / 30, 0.3, 1));
            }
        }
        if (this.busy || this.wait > 0 || d > data.reach * 0.8) return;
        const act = arena.random.pick([Act.PunchLeft, Act.PunchRight, Act.PunchRight, Act.Kick]);
        this.play(act, ACT_SECONDS[act]);
        this.hits = true;
        this.wait = arena.random.range(0.7, 1.4) / this.skill;
    }
}
