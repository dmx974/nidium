/*
 * What follows from what is done: who hears a shot, who calls, who gets out, what the Coast Watch makes of it.
 */
import { Shape } from "../physics/car-types.ts";
import { Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import type { Actor } from "./actor.ts";
import type { Weapon } from "./combat/weapons.ts";
import type { Game } from "./game.ts";
import type { GameListener } from "./listener.ts";
import { Officer } from "./police/officer.ts";

/* m/s */
const THROWS = 11;

export class Trouble {
    constructor(private readonly game: Game, private readonly listener: GameListener) {}

    /* Something bad was done here. Officers saw it, or somebody has to call them */
    crime(amount: number): void {
        const { player, heat, crowd, story } = this.game;
        if (story.inScene || story.stage.isFight) return;
        if (heat.level > 0 || amount >= 1.5) heat.add(amount, player.x, player.z);
        else crowd.witness(amount, player.x, player.z);
    }

    /* The player is at the door: who sits there is pulled out */
    taken(car: Car): boolean {
        const { driver } = car, { player, traffic, heat, crowd } = this.game;
        this.listener.door();
        traffic.forget(car);
        heat.disguise();
        car.driver = Driver.Nobody;
        car.strobe = 0;
        if (driver == Driver.Citizen) crowd.eject(car.x + Math.cos(car.yaw) * 2.1, car.z - Math.sin(car.yaw) * 2.1, car.yaw + Math.PI / 2, player);
        if (driver == Driver.Citizen || driver == Driver.Officer) this.crime(driver == Driver.Officer ? 2 : 0.7);
        return driver == Driver.Citizen;
    }

    fired(by: Actor, weapon: Weapon): void {
        const { player, crowd, traffic, heat } = this.game;
        this.listener.shot(weapon, this.far(by));
        crowd.scare(by.x, by.z, 48);
        traffic.scare(by.x, by.z, 34, (car) => { crowd.eject(car.x + Math.cos(car.yaw) * 1.9, car.z - Math.sin(car.yaw) * 1.9, car.yaw, null); });
        if (by == player && heat.level < 1 && !this.game.story.stage.isFight) crowd.witness(0.8, player.x, player.z);
    }

    wounded(actor: Actor, out: boolean): void {
        const { crowd, player } = this.game;
        if (actor instanceof Officer) this.crime(out ? 1 : 0.6);
        else if (crowd.isCitizen(actor)) {
            crowd.scare(actor.x, actor.z, 14);
            crowd.provoked(actor, player);
            this.crime(out ? 0.8 : 0.4);
        }
    }

    crashed(car: Car, strength: number, speed: number): void {
        const { camera, crowd, player } = this.game;
        this.listener.impact(strength);
        camera.shake = Math.max(camera.shake, 0.35 + strength);
        crowd.scare(car.x, car.z, 12 + speed);
        if (speed > 17) player.hurt((speed - 17) * 1.4, car.x, car.z);
        /* Nothing holds who rides a motorbike */
        if (speed > THROWS && car == player.car && car.type.shape == Shape.Bike) {
            player.hurt((speed - THROWS) * 1.6 + 4, car.x, car.z);
            player.thrown(player.vitals.out ? 60 : 1.8);
            camera.settle();
        }
    }

    knocked(car: Car): void {
        const { player, camera } = this.game;
        this.listener.impact(0.5);
        camera.shake = 0.8;
        player.hurt(car.speed * 2.2, car.x, car.z);
        player.fallOver(player.vitals.out ? 60 : 1.6, car.vx * 0.5, car.vz * 0.5);
    }

    burst(car: Car): void {
        const { game } = this, { player, camera } = game, d = this.far(car);
        this.listener.blast(d);
        camera.shake = Math.max(camera.shake, 1.6 - d * 0.03);
        game.crowd.scare(car.x, car.z, 70);
        if (car == player.car) { player.hurt(200, car.x, car.z); return; }
        for (const actor of game.everybody()) {
            const away = Math.hypot(actor.x - car.x, actor.z - car.z);
            if (actor.alive && away < 7) actor.hurt(110 * (1 - away / 7), car.x, car.z);
        }
    }

    /* The cars that meet people, and the horn */
    meet(dt: number): void {
        const { player, crowd, scene, controls, camera, fleet } = this.game, hit = crowd.step(dt, scene.time, player.x, player.z, camera, fleet);
        if (hit > 4 && player.car && player.car.speed > 3) {
            this.listener.impact(0.35);
            this.crime(hit > 11 ? 0.9 : 0.5);
            crowd.scare(player.x, player.z, 26);
        }
        if (controls.horn && player.car) crowd.scare(player.x + Math.sin(player.yaw) * 7, player.z + Math.cos(player.yaw) * 7, 7);
    }

    private far(from: { x: number; z: number }): number {
        const { player } = this.game;
        return Math.hypot(from.x - player.x, from.z - player.z);
    }
}
