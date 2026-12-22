/*
 * An officer of the Coast Watch. One star: it runs to detain. More: it's armed, and fires from where it can.
 */
import type { Scene } from "../../gpu/scene.ts";
import { Outfit } from "../../gpu/person-record.ts";
import type { Colliders } from "../../world/colliders.ts";
import { standHeight } from "../../world/plan.ts";
import { PACE } from "../actor.ts";
import type { Actor } from "../actor.ts";
import { Fighter } from "../combat/fighter.ts";
import { Weapon } from "../combat/weapons.ts";
import { doorOf, spot } from "../seats.ts";
import type { Car } from "../../physics/car.ts";

export class Officer extends Fighter {
    /* Seconds it lies there before it's gone */
    private lies = 0;

    comeOut(car: Car, side: number, stars: number): void {
        doorOf(car, side);
        this.stand(spot.x, spot.z, car.yaw, stars);
    }

    stand(x: number, z: number, yaw: number, stars: number): void {
        this.appear(x, standHeight(x, z), z, yaw);
        this.outfit = stars > 3 ? Outfit.Tactical : Outfit.Officer;
        this.body = this.slot % 2;
        this.health = stars > 3 ? 130 : 90;
        this.skill = 0.75 + stars * 0.1;
        this.lies = 0;
        this.arm(stars > 4 && this.slot % 3 == 0 ? Weapon.Shotgun : stars > 3 ? Weapon.Smg : stars > 1 ? Weapon.Pistol : Weapon.Fists);
    }

    /* Runs to somebody with its hands empty */
    chase(dt: number, x: number, z: number, colliders: Colliders): number {
        this.tick(dt);
        const d = Math.hypot(x - this.x, z - this.z);
        if (this.busy) { this.steer(dt, 0, this.yaw); return d; }
        return this.walkTo(dt, x, z, d > 1.3 ? PACE.run : 0, colliders);
    }

    /* False once it was on the ground for long enough */
    rests(dt: number, scene: Scene, player: Actor): boolean {
        this.tick(dt);
        this.steer(dt, 0, this.yaw);
        this.lies += dt;
        if (this.lies < 12 || (this.lies < 40 && Math.hypot(this.x - player.x, this.z - player.z) < 50)) return true;
        this.alive = false;
        this.hide(scene.people);
        return false;
    }
}
