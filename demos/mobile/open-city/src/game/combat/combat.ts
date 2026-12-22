/*
 * The fights of the player, made for a thumb: "aim" locks on who is closest to the middle of the picture, a flick of the
 * camera goes to the next one, "attack" strikes or fires, and aims by itself when nothing is locked.
 */
import { ACT_SECONDS } from "../../animation/acts.ts";
import { angleTo, clamp } from "../../core/math.ts";
import { Act, Stance } from "../../gpu/person-record.ts";
import type { Scene } from "../../gpu/scene.ts";
import type { Controls } from "../../input/controls.ts";
import type { Actor } from "../actor.ts";
import type { ChaseCamera } from "../camera.ts";
import type { Player } from "../player/player.ts";
import { Arsenal } from "./arsenal.ts";
import { Fighter, chestOf } from "./fighter.ts";
import type { Arena } from "./fighter.ts";
import { WEAPONS, isGun } from "./weapons.ts";

export interface CombatListener {
    /* No round is left; it takes another magazine; it hit somebody, who may be out */
    empty(): void;
    reload(): void;
    hit(actor: Actor, out: boolean): void;
}

/* Meters, and radians from the middle of the picture */
const LOCKS = 45, WINDOW = 0.75;
/* A flick of the view, in radians within a moment, goes to the next target */
const FLICK = 0.16;

export class Combat {
    readonly arsenal = new Arsenal();
    /* It aims: the body looks where the camera does */
    aiming = false;
    target: Actor | null = null;
    /* Seconds since the last strike or shot: the weapon stays in hand for a while */
    calm = 100;
    private wait = 0;
    private loading = 0;
    private flick = 0;
    private punch = 0;
    private strikes: Actor | null = null;
    private strikesAt = 0;

    constructor(private readonly scene: Scene, private readonly player: Player, private readonly camera: ChaseCamera, private readonly arena: Arena,
        private readonly actors: () => Iterable<Actor>, private readonly listener: CombatListener) {}

    get armed(): boolean { return isGun(this.arsenal.current); }
    get reloading(): boolean { return this.loading > 0; }
    /* Where the player looks while it aims; null when it goes where it looks */
    get heading(): number | null {
        const { target, player } = this;
        if (!this.aiming && this.calm > 0.5) return null;
        return target ? Math.atan2(target.x - player.x, target.z - player.z) : this.aiming ? this.camera.yaw : null;
    }

    stop(): void {
        this.aiming = false;
        this.target = null;
        this.loading = 0;
        this.strikes = null;
    }

    step(dt: number, controls: Controls): void {
        const { player, arsenal } = this;
        this.wait -= dt;
        this.calm += dt;
        if (player.car || player.isDown || player.foot.climbing || player.stance == Stance.Swim) {
            this.stop();
            player.held = 0;
            return;
        }
        if (controls.nextWeapon) { arsenal.next(); this.loading = 0; this.calm = 0; player.still(); }
        if (controls.aim) this.toggle();
        const data = WEAPONS[arsenal.current];
        player.held = this.aiming || this.calm < 6 ? data.held : 0;
        this.follow(dt, controls);
        this.land();
        if (this.loading > 0) {
            this.loading -= dt;
            if (this.loading <= 0) arsenal.load();
        } else if (controls.attack && this.wait <= 0 && player.act != Act.Flinch && player.air <= 0) this.attack();
        this.pose();
    }

    private toggle(): void {
        this.aiming = !this.aiming;
        this.target = this.aiming ? this.find(LOCKS) : null;
        if (!this.aiming) this.player.still();
    }

    /* The camera stays on who is locked, unless a finger goes to somebody else */
    private follow(dt: number, controls: Controls): void {
        const { target, player } = this;
        if (!target) return;
        if (target.out || !target.alive || Math.hypot(target.x - player.x, target.z - player.z) > LOCKS * 1.2) {
            this.target = this.aiming ? this.find(LOCKS) : null;
            return;
        }
        if (!this.aiming) return;
        this.flick = this.flick * Math.exp(-6 * dt) + controls.lookX;
        controls.lookX = controls.lookY = 0;
        if (Math.abs(this.flick) > FLICK) {
            this.target = this.beside(target, this.flick > 0) ?? target;
            this.flick = 0;
        }
        const dx = target.x - player.x, dz = target.z - player.z, d = Math.hypot(dx, dz);
        this.camera.face(dt, Math.atan2(dx, dz), clamp(Math.atan2(chestOf(target) - player.y - 1.6, Math.max(d, 2)), -0.5, 0.35));
    }

    /* Its arms are up, on what it aims at */
    private pose(): void {
        const { player, target } = this, aims = this.armed && (this.aiming || this.calm < 0.5);
        if (!aims) { if (player.act == Act.Aim) player.still(); return; }
        player.aimPitch = target ? Math.atan2(chestOf(target) - player.y - 1.44, Math.max(1, Math.hypot(target.x - player.x, target.z - player.z))) : this.camera.pitch;
        player.aimYaw = clamp(angleTo(player.yaw, this.heading ?? player.yaw), -1.2, 1.2);
        if (!player.busy) player.loop(Act.Aim);
    }

    private attack(): void {
        const { arsenal, player, listener } = this, data = WEAPONS[arsenal.current];
        this.calm = 0;
        this.wait = data.pause;
        if (!this.target) this.target = this.find(this.armed ? LOCKS * 0.8 : 4);
        if (!this.armed) { this.strike(); return; }
        if (!arsenal.fire()) {
            if (arsenal.pocket > 0) {
                this.loading = ACT_SECONDS[Act.Reload];
                player.play(Act.Reload, this.loading);
                listener.reload();
            } else { this.wait = 0.5; listener.empty(); }
            return;
        }
        this.fire();
    }

    private fire(): void {
        const { player, target, arena, scene } = this, data = WEAPONS[this.arsenal.current], { eye, forward } = scene, { range, random, effects } = arena;
        const heading = this.heading ?? player.yaw, x = player.x + Math.sin(heading) * 0.75 - Math.cos(heading) * 0.16, z = player.z + Math.cos(heading) * 0.75 + Math.sin(heading) * 0.16;
        const low = player.stance == Stance.Crouch || player.stance == Stance.Cover ? 0.5 : 0, y = player.y + 1.46 - low;
        /* Without a lock it goes to what is in the middle of the picture */
        let tx: number, ty: number, tz: number;
        if (target) { tx = target.x; ty = chestOf(target); tz = target.z; }
        else { const seen = range.shoot(eye.x + forward.x * 2.5, eye.y + forward.y * 2.5, eye.z + forward.z * 2.5, forward.x, forward.y, forward.z, 90, player); tx = seen.x; ty = seen.y; tz = seen.z; }
        player.play(Act.Fire, ACT_SECONDS[Act.Fire]);
        this.camera.kick(data.pellets > 1 ? 0.02 : 0.007);
        const steady = low ? 0.55 : player.speed > 2 ? 1.6 : 1, yaw = Math.atan2(tx - x, tz - z), pitch = Math.atan2(ty - y, Math.hypot(tx - x, tz - z));
        for (let k = 0; k < data.pellets; k++) {
            const a = yaw + random.range(-1, 1) * data.spread * steady, b = pitch + random.range(-1, 1) * data.spread * steady, flat = Math.cos(b);
            const shot = range.shoot(x, y, z, Math.sin(a) * flat, Math.sin(b), Math.cos(a) * flat, data.reach, player);
            effects.shot(x, y, z, shot);
            if (shot.actor) this.wound(shot.actor, data.damage);
            else if (shot.car) { shot.car.wear(data.damage * 0.0026); shot.car.dent(data.damage * 0.12, shot.x - shot.car.x, shot.z - shot.car.z); }
        }
        arena.fired(player, this.arsenal.current);
    }

    /* One after the other: left, right, and a kick to finish */
    private strike(): void {
        const { player, target } = this, bat = this.arsenal.current != 0;
        const act = bat ? Act.PunchRight : [Act.PunchLeft, Act.PunchRight, Act.Kick][this.punch++ % 3];
        if (target) player.yaw = Math.atan2(target.x - player.x, target.z - player.z);
        player.play(act, ACT_SECONDS[act]);
        player.push(Math.sin(player.yaw) * 1.4, Math.cos(player.yaw) * 1.4);
        this.wait = Math.max(this.wait, ACT_SECONDS[act] * 0.8);
        this.strikes = target;
        this.strikesAt = 0.4;
    }

    /* The hand gets there in the middle of the act */
    private land(): void {
        const { strikes, player } = this, data = WEAPONS[this.arsenal.current];
        if (!strikes || player.actTime < this.strikesAt) return;
        this.strikes = null;
        if (Math.hypot(strikes.x - player.x, strikes.z - player.z) > data.reach) return;
        this.wound(strikes, player.act == Act.Kick ? data.damage * 1.6 : data.damage);
        this.arena.struck(strikes, clamp(data.damage / 30, 0.4, 1));
        this.camera.kick(0.006);
    }

    private wound(actor: Actor, damage: number): void {
        const { player } = this, out = actor.hurt(damage, player.x, player.z);
        this.listener.hit(actor, out);
        if (out && actor == this.target) this.target = null;
    }

    /* Who is the closest to the middle of the picture; those who fight first */
    private find(reach: number): Actor | null {
        const { player, camera } = this;
        let best: Actor | null = null, least = Infinity;
        for (const actor of this.actors()) {
            if (!this.canLock(actor)) continue;
            const dx = actor.x - player.x, dz = actor.z - player.z, d = Math.hypot(dx, dz), off = Math.abs(angleTo(camera.yaw, Math.atan2(dx, dz)));
            const hostile = actor instanceof Fighter && actor.hostile;
            if (d > reach || (off > WINDOW && d > 3.5)) continue;
            const score = off * 14 + d * 0.5 + (hostile ? 0 : 26);
            if (score < least && this.arena.range.clear(player.x, player.y + 1.5, player.z, actor.x, chestOf(actor), actor.z)) { least = score; best = actor; }
        }
        return best;
    }

    /* The next one on a side */
    private beside(from: Actor, right: boolean): Actor | null {
        const { player } = this, middle = Math.atan2(from.x - player.x, from.z - player.z);
        let best: Actor | null = null, least = 1.3;
        for (const actor of this.actors()) {
            if (actor == from || !this.canLock(actor) || Math.hypot(actor.x - player.x, actor.z - player.z) > LOCKS) continue;
            const turn = angleTo(middle, Math.atan2(actor.x - player.x, actor.z - player.z)) * (right ? -1 : 1);
            if (turn > 0 && turn < least) { least = turn; best = actor; }
        }
        return best;
    }

    private canLock(actor: Actor): boolean {
        return actor.alive && actor.lockable && !actor.out && actor != this.player && actor.stance != Stance.SeatCar && actor.stance != Stance.Down;
    }
}
