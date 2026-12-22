/*
 * From three stars on, the road the player drives on is closed further down: two patrols across it, and who stands
 * behind them.
 */
import { PATROL } from "../../physics/car-types.ts";
import { CarMode, Driver } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import { PLAN, nodeX, nodeZ } from "../../world/plan.ts";
import type { Eye } from "../camera.ts";
import type { Arena } from "../combat/fighter.ts";
import type { Fleet } from "../fleet.ts";
import type { Player } from "../player/player.ts";
import type { Heat } from "./heat.ts";
import type { Officer } from "./officer.ts";

const FROM = 3, AHEAD = 125, AGAIN = 22, LEFT_BEHIND = 170;

export class Blockade {
    readonly cars: Car[] = [];
    private readonly crew: Officer[] = [];
    private wait = 6;

    constructor(private readonly heat: Heat, private readonly fleet: Fleet, private readonly arena: Arena) {}

    dismiss(): void {
        for (const car of this.cars) if (car.driver == Driver.Officer) this.fleet.remove(car);
        for (const officer of this.crew) if (!officer.out) this.heat.patrols.release(officer);
        this.cars.length = this.crew.length = 0;
        this.wait = 6;
    }

    step(dt: number, player: Player, eye: Eye): void {
        if (this.cars.length) {
            for (const officer of this.crew) if (officer.alive && !officer.out) officer.fight(dt, player, this.arena);
            if (this.cars.every((car) => Math.hypot(car.x - player.x, car.z - player.z) > LEFT_BEHIND)) this.dismiss();
            return;
        }
        this.wait -= dt;
        const { car } = player;
        if (this.heat.stars < FROM || !car || car.speed < 9 || this.wait > 0 || !this.heat.seen) return;
        if (this.close(car, eye)) this.wait = AGAIN;
        else this.wait = 1;
    }

    private close(car: Car, eye: Eye): boolean {
        /* Along the road it's on, in the middle of a block */
        const alongZ = Math.abs(car.vz) > Math.abs(car.vx), sign = Math.sign(alongZ ? car.vz : car.vx);
        const i = Math.round(car.x / PLAN.PX), j = Math.round((car.z - PLAN.Z0) / PLAN.PZ);
        if (alongZ ? Math.abs(car.x - nodeX(i)) > PLAN.RW : Math.abs(car.z - nodeZ(j)) > PLAN.RW) return false;
        const x = alongZ ? nodeX(i) : car.x + sign * AHEAD, z = alongZ ? car.z + sign * AHEAD : nodeZ(j);
        if (x < 10 || x > PLAN.NX * PLAN.PX - 10 && !alongZ || Math.abs(z) > 480) return false;
        if (eye.sees(x, z) && Math.hypot(x - car.x, z - car.z) < 90) return false;
        for (const side of [-1, 1]) {
            const px = x + (alongZ ? side * 2.9 : 0), pz = z + (alongZ ? 0 : side * 2.9);
            if (!this.fleet.isFree(px, pz, 4)) continue;
            const patrol = this.fleet.add(PATROL, px, pz, (alongZ ? Math.PI / 2 : 0) + side * 0.35, Driver.Officer, CarMode.Physical);
            if (!patrol) continue;
            patrol.strobe = 1;
            patrol.pedals.handBrake = true;
            this.cars.push(patrol);
            const officer = this.heat.patrols.recruit();
            if (!officer) continue;
            officer.stand(px + (alongZ ? 0 : sign * 2.6), pz + (alongZ ? sign * 2.6 : 0), Math.atan2(car.x - px, car.z - pz), this.heat.stars);
            this.crew.push(officer);
        }
        return this.cars.length > 0;
    }
}
