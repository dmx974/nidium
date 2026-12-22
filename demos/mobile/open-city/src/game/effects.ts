/*
 * What cars leave behind them, and the light they give: smoke, sparks, dust, spray, tire marks, headlights and strobes.
 */
import { MARKS, PARTICLES, SPOTS } from "../gpu/limits.ts";
import { MARK_FLOATS, PARTICLE_FLOATS } from "../gpu/scene.ts";
import type { Ring, Scene } from "../gpu/scene.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import { PLAN, standHeight } from "../world/plan.ts";
import type { Fleet } from "./fleet.ts";
import type { Shot } from "./combat/range.ts";

enum Puff { Smoke, Spark, Drops, Dust }

const SPOT_FLOATS = 12;

/* A light: from where, how far, to where, how wide (a cosine), its color */
type Put = (px: number, py: number, pz: number, range: number, dx: number, dy: number, dz: number, cone: number, r: number, g: number, b: number) => void;

/* Where the rear wheels of a car last left a mark */
interface Trail { on: boolean; leftX: number; leftZ: number; rightX: number; rightZ: number }

export class Effects {
    private particle = 0;
    private mark = 0;
    private due = 0;
    private readonly trails = new Map<number, Trail>();
    private readonly near: { car: Car | null; d: number }[] = Array.from({ length: SPOTS }, () => ({ car: null, d: 0 }));

    constructor(private readonly scene: Scene) {}

    sparks(x: number, y: number, z: number, strength: number): void {
        const n = Math.min(16, 3 + Math.floor(strength));
        for (let k = 0; k < n; k++) {
            this.puff(Puff.Spark, x, y, z, spread(5), 1 + Math.random() * 3, spread(5), 0.3 + Math.random() * 0.4, 0.02, 0, 1, 0.55, 0.2, 1, 0.5);
        }
        for (let k = 0; k < 3; k++) this.puff(Puff.Smoke, x, y, z, spread(1), 0.6, spread(1), 1.2, 0.3, 0.9, 0.5, 0.5, 0.5, 0.16, 1);
    }

    /* The flash, the line it draws in the air, and what it does where it lands */
    shot(x: number, y: number, z: number, shot: Shot): void {
        const { distance: d } = shot, dx = (shot.x - x) / (d || 1), dy = (shot.y - y) / (d || 1), dz = (shot.z - z) / (d || 1), fast = 130;
        this.flash.x = x; this.flash.y = y; this.flash.z = z; this.flash.left = 0.05;
        for (let k = 0; k < 4; k++) this.puff(Puff.Spark, x, y, z, dx * 9 + spread(2.5), dy * 9 + spread(2.5), dz * 9 + spread(2.5), 0.05, 0.02, 0, 1, 0.7, 0.3, 1, 0.5);
        if (d > 3) this.puff(Puff.Spark, x + dx, y + dy, z + dz, dx * fast, dy * fast, dz * fast, Math.min(0.4, (d - 1) / fast), 0.02, 0, 1, 0.8, 0.5, 0.8, 0.01);
        this.puff(Puff.Smoke, x, y, z, dx * 1.5, 0.3, dz * 1.5, 0.7, 0.06, 0.5, 0.6, 0.6, 0.6, 0.12, 2);
        if (!shot.hit || shot.actor) return;
        if (shot.car) this.sparks(shot.x, shot.y, shot.z, 2);
        else for (let k = 0; k < 3; k++) this.puff(Puff.Dust, shot.x, shot.y, shot.z, spread(0.8) - dx, 0.8, spread(0.8) - dz, 0.9, 0.08, 0.6, 0.55, 0.52, 0.48, 0.3, 2);
    }

    /* A car goes */
    blast(x: number, y: number, z: number): void {
        this.flash.x = x; this.flash.y = y + 1.5; this.flash.z = z; this.flash.left = 0.35;
        for (let k = 0; k < 26; k++) this.puff(Puff.Spark, x, y + 0.8, z, spread(13), 3 + Math.random() * 9, spread(13), 0.5 + Math.random() * 0.8, 0.02, 0, 1, 0.5, 0.15, 1.4, 0.6);
        for (let k = 0; k < 14; k++) this.puff(Puff.Smoke, x + spread(1), y + 1, z + spread(1), spread(3), 2 + Math.random() * 3, spread(3), 2.6 + Math.random(), 0.9, 3.4, 0.10, 0.09, 0.08, 0.5, 1);
    }

    /* What burns, or is about to */
    burn(car: Car): void {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw), x = car.x + s * car.type.zf * 0.8, z = car.z + c * car.type.zf * 0.8, y = car.y + car.type.belt;
        const dark = car.health <= 0 || car.burnt > 0 ? 0.08 : 0.42;
        this.puff(Puff.Smoke, x, y, z, car.vx * 0.3 + spread(0.4), 1.6, car.vz * 0.3 + spread(0.4), 2, 0.25, 1.5, dark, dark, dark, 0.3, 0.6);
        if (car.health <= 0) for (let k = 0; k < 3; k++) this.puff(Puff.Spark, x + spread(0.5), y, z + spread(0.5), spread(0.8), 2 + Math.random() * 2, spread(0.8), 0.45, 0.02, 0, 1, 0.45, 0.12, 1.2, 0.5);
    }

    private readonly flash = { x: 0, y: 0, z: 0, left: 0 };

    /* A soft lamp next to the camera, for the faces of a scene: 0 is off */
    fill = 0;

    step(dt: number, fleet: Fleet, focusX: number, focusZ: number): void {
        const { scene } = this;
        this.due += dt;
        const puffs = this.due > 0.045;
        if (puffs) this.due = 0;
        for (const car of fleet.moving) {
            if (car.mode != CarMode.Physical) continue;
            this.leaveMarks(car);
            if (puffs && car.flies && car.spool > 0.6) this.blow(car);
            if (puffs && car.speed > 2 && !(car.flies && car.y > PLAN.SEA + 0.3)) this.leavePuffs(car, scene.sky.wet);
            if (puffs && car.health < 0.25) this.burn(car);
        }
        this.flash.left -= dt;
        this.lightSpots(fleet, focusX, focusZ);
    }

    private leavePuffs(car: Car, wet: number): void {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw), sand = car.x < PLAN.SHORE, sea = car.floats || car.y < PLAN.SEA + 0.15;
        for (let side = -1; side <= 1; side += 2) {
            const x = car.x + s * car.type.zr + c * side * car.type.W * 0.42, z = car.z + c * car.type.zr - s * side * car.type.W * 0.42, vx = car.vx * 0.25, vz = car.vz * 0.25;
            if (sea) this.puff(Puff.Drops, x, Math.max(car.y, PLAN.SEA) + 0.2, z, vx + spread(2), 2.4, vz + spread(2), 0.8, 0.3, 1, 0.8, 0.85, 0.9, 0.5, 0.6);
            else if (sand) this.puff(Puff.Dust, x, car.y + 0.2, z, vx, 0.7, vz, 1.5, 0.35, 1.7, 0.60, 0.50, 0.38, 0.22, 1);
            else if (car.slip > 0.25 && wet < 0.4) this.puff(Puff.Smoke, x, 0.2, z, vx + spread(0.6), 0.5, vz + spread(0.6), 1.3, 0.3, 1.6, 0.72, 0.71, 0.70, 0.04 + car.slip * 0.12, 1.2);
            else if (wet > 0.3 && car.speed > 8) this.puff(Puff.Drops, x, 0.2, z, vx, 1.2, vz, 0.6, 0.25, 1.3, 0.6, 0.64, 0.68, wet * 0.2, 1);
        }
    }

    /* What the blades raise, close to the ground */
    private blow(car: Car): void {
        const { x, z } = car, floor = Math.max(standHeight(x, z), PLAN.SEA), high = car.y - floor;
        if (high > 9 || high < -1) return;
        const a = Math.random() * 6.283, s = Math.sin(a), c = Math.cos(a), sea = floor <= PLAN.SEA, strong = 0.24 * (1 - Math.max(0, high) / 9);
        this.puff(sea ? Puff.Drops : Puff.Dust, x + s * 4, floor + 0.2, z + c * 4, s * 9, 0.5, c * 9, 1.1, 0.4, 2, sea ? 0.8 : 0.60, sea ? 0.85 : 0.54, sea ? 0.9 : 0.46, strong, 1.6);
    }

    private leaveMarks(car: Car): void {
        let trail = this.trails.get(car.index);
        if (!trail) this.trails.set(car.index, trail = { on: false, leftX: 0, leftZ: 0, rightX: 0, rightZ: 0 });
        const on = car.slip > 0.22 && car.x > PLAN.SHORE && this.scene.sky.wet < 0.5;
        if (!on) { trail.on = false; return; }
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw), w = car.type.W * 0.42, rx = car.x + s * car.type.zr, rz = car.z + c * car.type.zr;
        const lx = rx + c * w, lz = rz - s * w, ex = rx - c * w, ez = rz + s * w;
        if (trail.on && Math.hypot(lx - trail.leftX, lz - trail.leftZ) < 0.35) return;
        if (trail.on) {
            this.line(trail.leftX, trail.leftZ, lx, lz, car.slip, car.y);
            this.line(trail.rightX, trail.rightZ, ex, ez, car.slip, car.y);
        }
        trail.on = true;
        trail.leftX = lx; trail.leftZ = lz; trail.rightX = ex; trail.rightZ = ez;
    }

    private line(x0: number, z0: number, x1: number, z1: number, dark: number, y: number): void {
        const o = this.mark * MARK_FLOATS, { marks, time } = this.scene, d = marks.data;
        d[o] = x0; d[o + 1] = z0; d[o + 2] = x1; d[o + 3] = z1;
        d[o + 4] = 0.11; d[o + 5] = 0.25 + dark * 0.45; d[o + 6] = time; d[o + 7] = y;
        this.mark = (this.mark + 1) % MARKS;
        marks.count++;
    }

    private puff(kind: Puff, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, growth: number,
        r: number, g: number, b: number, opacity: number, drag: number): void {
        const { particles, time } = this.scene, d = particles.data;
        let o = this.particle * PARTICLE_FLOATS;
        d[o++] = x; d[o++] = y; d[o++] = z; d[o++] = time;
        d[o++] = vx; d[o++] = vy; d[o++] = vz; d[o++] = life;
        d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = opacity;
        d[o++] = size; d[o++] = growth; d[o++] = kind; d[o] = drag;
        this.particle = (this.particle + 1) % PARTICLES;
        particles.count++;
    }

    /* The closest cars light the road; the strobes of the patrols come first */
    private lightSpots(fleet: Fleet, x: number, z: number): void {
        const { scene, near } = this, { spots, sky, time } = scene;
        let n = 0, o = 0;
        const put: Put = (px, py, pz, range, dx, dy, dz, cone, r, g, b) => {
            if (n == SPOTS) return;
            spots[o] = px; spots[o + 1] = py; spots[o + 2] = pz; spots[o + 3] = range;
            spots[o + 4] = dx; spots[o + 5] = dy; spots[o + 6] = dz; spots[o + 7] = cone;
            spots[o + 8] = r; spots[o + 9] = g; spots[o + 10] = b; spots[o + 11] = 0;
            o += SPOT_FLOATS; n++;
        };
        const { flash } = this;
        if (flash.left > 0) put(flash.x, flash.y, flash.z, 18, 0, -1, 0, -1, 90, 62, 30);
        if (this.fill > 0) {
            const { eye, forward } = scene, strong = this.fill * (1.2 + 6 * (1 - sky.lamps));
            put(eye.x, eye.y + 0.35, eye.z, 6, forward.x, forward.y, forward.z, 0.7, strong, strong * 0.86, strong * 0.72);
        }
        for (const slot of near) { slot.car = null; slot.d = 9000; }
        for (const car of fleet.moving) {
            if (car.mode == CarMode.None || car.driver == Driver.Nobody) continue;
            const d = car.driver == Driver.Player ? 0 : (car.x - x) ** 2 + (car.z - z) ** 2;
            let at = near.length;
            while (at > 0 && near[at - 1].d > d) at--;
            if (at == near.length) continue;
            for (let k = near.length - 1; k > at; k--) { near[k].car = near[k - 1].car; near[k].d = near[k - 1].d; }
            near[at].car = car; near[at].d = d;
        }
        for (let k = 0; k < near.length; k++) {
            const { car } = near[k];
            if (!car || !car.strobe || n > 3) continue;
            const blue = Math.floor(time * 5) % 2 == 0, glow = 22 + 90 * sky.lamps;
            put(car.x, car.y + car.type.H + 0.5, car.z, 26, 0, -1, 0, -1, blue ? glow * 0.05 : glow, blue ? glow * 0.2 : glow * 0.35, blue ? glow : glow * 0.02);
        }
        if (sky.lamps > 0.05) {
            for (let k = 0; k < near.length; k++) {
                const { car } = near[k];
                if (!car) continue;
                const s = Math.sin(car.yaw), c = Math.cos(car.yaw), strong = 420 * sky.lamps;
                if (car.flies) { this.search(car, x, z, sky.lamps, put); continue; }
                put(car.x + s * car.type.zf * 1.3, car.y + 0.72, car.z + c * car.type.zf * 1.3, 46, s * 0.994, -0.11, c * 0.994, 0.86, strong, strong * 0.9, strong * 0.74);
            }
        }
        scene.spotCount = n;
    }

    /* A helicopter lights the ground ahead of it; the one of the Coast Watch, who it looks for. As bright from any height */
    private search(car: Car, x: number, z: number, lamps: number, put: Put): void {
        const mine = car.driver == Driver.Player, dx = mine ? Math.sin(car.yaw) * 0.75 : x - car.x, dy = mine ? -0.66 : -car.y, dz = mine ? Math.cos(car.yaw) * 0.75 : z - car.z, d = Math.hypot(dx, dy, dz) || 1;
        const far = mine ? Math.max(car.y, 2) / 0.66 : d, strong = 10 * Math.min(far * far + 2, 3000) * lamps;
        put(car.x, car.y + 0.4, car.z, 110, dx / d, dy / d, dz / d, 0.955, strong * 0.94, strong * 0.97, strong);
    }

    /* Everything that was in the air is gone: the time went back, or the player was moved */
    forget(ring: Ring = this.scene.particles): void {
        ring.data.fill(0);
        ring.count = PARTICLES;
    }
}

const spread = (v: number): number => (Math.random() - 0.5) * 2 * v;
