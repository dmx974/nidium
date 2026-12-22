/*
 * Who walks in the city: a fixed number of people who are always around the player, and come and go where nobody looks.
 */
import { ACT_SECONDS } from "../../animation/acts.ts";
import { Act } from "../../gpu/person-record.ts";
import { MAX_PEOPLE } from "../../gpu/limits.ts";
import type { Scene } from "../../gpu/scene.ts";
import { CarMode } from "../../physics/car.ts";
import type { Car } from "../../physics/car.ts";
import { PLAN, standHeight } from "../../world/plan.ts";
import { nearestI, nearestJ } from "../../world/roads.ts";
import { SLOTS, hideSlot } from "../actor.ts";
import type { Actor } from "../actor.ts";
import type { Eye } from "../camera.ts";
import type { Arena } from "../combat/fighter.ts";
import type { Fleet } from "../fleet.ts";
import { Mood, SIDES, Walker } from "./walker.ts";

const FAR = 105, NEAR = 38;

export class Crowd {
    wanted: number = SLOTS.WALKER_COUNT;
    readonly walkers: Walker[] = [];
    /* Somebody called the Coast Watch, and says how bad it was */
    reported: (amount: number, x: number, z: number) => void = () => {};
    private frame = 0;
    private told = 0;

    constructor(private readonly scene: Scene, private readonly arena: Arena) {
        for (let k = 0; k < SLOTS.WALKER_COUNT; k++) this.walkers.push(new Walker(SLOTS.WALKERS + k, 1 + k * 1.37));
        for (let s = 0; s < MAX_PEOPLE; s++) hideSlot(scene.people, s);
        scene.peopleCount = SLOTS.ALL;
    }

    get count(): number { return this.walkers.reduce((n, w) => n + (w.alive ? 1 : 0), 0); }

    fill(x: number, z: number): void {
        for (const w of this.walkers) for (let k = 0; k < 12 && !w.alive; k++) this.place(w, x, z, 8);
    }

    /* Something happened there: everybody around sees it */
    scare(x: number, z: number, radius: number): void {
        for (const w of this.walkers) {
            const d = Math.hypot(w.x - x, w.z - z);
            if (w.alive && d < radius) w.alarm(x, z, d, this.arena.random);
        }
    }

    /* Who saw it calls for help; nobody saw it: it didn't happen */
    witness(amount: number, x: number, z: number): boolean {
        this.told = Math.max(this.told, amount);
        if (this.walkers.some((w) => w.alive && w.mood == Mood.Calls)) return true;
        let best: Walker | null = null, least = 45 * 45;
        for (const w of this.walkers) {
            const d = far(w, x, z);
            if (w.alive && d < least && d > 9 && w.mood != Mood.Lies && w.mood != Mood.Fights && w.temper < 0.75) { least = d; best = w; }
        }
        best?.call(x, z);
        return best != null;
    }

    /* Somebody who was at the wheel, pulled out by its door */
    eject(x: number, z: number, yaw: number, foe: Actor | null): Walker {
        const { random } = this.arena, w = this.walkers.find((other) => !other.alive) || this.walkers.reduce((a, b) => far(b, x, z) > far(a, x, z) ? b : a);
        w.aimAt(nearestI(x), nearestJ(z), random.pick(SIDES), random.pick(SIDES), random);
        w.wake(x, standHeight(x, z), z, random);
        w.yaw = yaw;
        if (foe) {
            if (random.chance(0.25)) w.provoke(foe);
            else { w.fromX = foe.x; w.fromZ = foe.z; w.become(Mood.Flees, 8); }
            w.play(Act.PulledOut, ACT_SECONDS[Act.PulledOut]);
        } else { w.fromX = x - Math.sin(yaw); w.fromZ = z - Math.cos(yaw); w.become(Mood.Flees, 8); }
        return w;
    }

    isCitizen(actor: Actor): boolean { return actor instanceof Walker; }

    /* Hit, some hit back */
    provoked(actor: Actor, foe: Actor): void {
        if (actor instanceof Walker && !actor.out && actor.mood != Mood.Fights && actor.temper > 0.55) actor.provoke(foe);
    }

    /* Gives the speed the hardest one was hit at */
    step(dt: number, time: number, x: number, z: number, eye: Eye, fleet: Fleet): number {
        const { people } = this.scene;
        let hardest = 0;
        this.frame++;
        for (let k = 0; k < this.walkers.length; k++) {
            const w = this.walkers[k];
            if (w.alive && far(w, x, z) > FAR * FAR) { w.alive = false; w.hide(people); }
            if (!w.alive) {
                if (k < this.wanted && (this.frame + k) % 9 == 0) this.place(w, x, z, NEAR, eye);
                continue;
            }
            if ((this.frame + k) % 3 == 0) hardest = Math.max(hardest, this.watchCars(w, fleet));
            if (w.live(dt, time, this.arena)) { this.reported(this.told, w.fromX, w.fromZ); this.told = 0; }
        }
        return hardest;
    }

    write(): void {
        const { people, eye } = this.scene;
        for (const w of this.walkers) {
            if (!w.alive) continue;
            /* Nobody walks through the camera */
            if (far(w, eye.x, eye.z) < 1.4) w.hide(people);
            else w.write(people);
        }
    }

    /* What is coming, and what got there: gives the speed of the car that hit it */
    private watchCars(w: Walker, fleet: Fleet): number {
        if (w.mood == Mood.Lies) return 0;
        const { moving } = fleet;
        let hit = 0;
        for (let k = 0; k < moving.length; k++) {
            const car: Car = moving[k];
            if (car.mode != CarMode.Physical || car.y > w.y + 1.5) continue;
            const dx = w.x - car.x, dz = w.z - car.z, v = car.speed;
            if (dx * dx + dz * dz > 260 || v < 1.5) continue;
            const s = Math.sin(car.yaw), c = Math.cos(car.yaw), along = dx * s + dz * c, across = dx * c - dz * s;
            if (Math.abs(along) < car.type.L / 2 + 0.3 && Math.abs(across) < car.type.W / 2 + 0.3) {
                hit = Math.max(hit, v);
                if (v > 4) w.hitBy(car.vx * 0.55, car.vz * 0.55, 4);
                else w.alarm(car.x, car.z, 1, this.arena.random);
                continue;
            }
            const ahead = (dx * car.vx + dz * car.vz) / v, side = (dx * car.vz - dz * car.vx) / v;
            if (ahead > 0 && ahead < 3 + v * 1.1 && Math.abs(side) < 3) {
                /* Out of its way, to the side it's already on */
                const out = side >= 0 ? 1 : -1;
                if (w.calm) w.become(Mood.Flees, 1.6);
                w.fromX = w.x - out * car.vz / v; w.fromZ = w.z + out * car.vx / v;
            }
        }
        return hit;
    }

    private place(w: Walker, x: number, z: number, least: number, eye?: Eye): void {
        const { random } = this.arena, i = nearestI(x) + random.int(-1, 1), j = nearestJ(z) + random.int(-1, 1);
        if (i < 0 || j < 0 || i > PLAN.NX || j > PLAN.NZ) return;
        const sx = random.pick(SIDES), sz = random.pick(SIDES);
        w.aimAt(i, j, sx, sz, random);
        /* Anywhere along the sidewalk that ends at this corner */
        const back = random.range(0, 60), alongX = random.chance(0.35) && i + sx >= 0 && i + sx <= PLAN.NX;
        let px = w.goalX + (alongX ? sx * back : 0);
        const pz = w.goalZ + (alongX ? 0 : sz * back), d2 = (px - x) ** 2 + (pz - z) ** 2;
        if (d2 < least * least || d2 > FAR * FAR * 0.85 || (eye && d2 < 80 * 80 && eye.sees(px, pz))) return;
        /* By the sea they stop to look at it; elsewhere some have nothing to do */
        const sea = i == 0 && sx < 0 && random.chance(0.35), idles = sea || random.chance(0.12);
        if (sea) px = PLAN.SHORE + random.range(1.2, 2.4);
        if (this.arena.colliders.touch(px, pz, 0.3, PLAN.CURB)) return;
        w.wake(px, standHeight(px, pz), pz, random);
        if (idles) w.idle(sea ? -Math.PI / 2 + random.range(-0.5, 0.5) : random.range(-3, 3), random);
    }
}

function far(p: Actor, x: number, z: number): number {
    return (p.x - x) ** 2 + (p.z - z) ** 2;
}
