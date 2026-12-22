/*
 * All the cars: the ones that move (a fixed number of slots), and the ones parked along the streets, which are only
 * numbers until something touches them.
 */
import type { Random } from "../core/random.ts";
import { CAR_FLOATS, MAX_CARS, MOVING_CARS } from "../gpu/limits.ts";
import type { Scene } from "../gpu/scene.ts";
import { V } from "../gpu/vehicle-record.ts";
import { CAB, CAR_TYPES, CIVIL_MIX, MEDIC, PATROL } from "../physics/car-types.ts";
import { Car, CarMode, Driver } from "../physics/car.ts";
import { PLACES } from "../world/places.ts";
import { PLAN, standHeight } from "../world/plan.ts";
import type { ParkingSpot } from "../world/site.ts";
import { STANDS } from "./stands.ts";

/* Paints, as the light sees them: most cars are white, gray, black; some aren't */
const PAINTS: readonly (readonly [number, number, number])[] = [
    [0.72, 0.72, 0.70], [0.72, 0.72, 0.70], [0.40, 0.41, 0.42], [0.16, 0.17, 0.18], [0.025, 0.026, 0.03], [0.025, 0.026, 0.03], [0.42, 0.03, 0.025],
    [0.03, 0.09, 0.26], [0.05, 0.20, 0.22], [0.55, 0.30, 0.05], [0.50, 0.46, 0.36], [0.28, 0.45, 0.42], [0.66, 0.42, 0.36], [0.10, 0.16, 0.10]
];
const CAB_PAINT = [0.75, 0.42, 0.02], PATROL_PAINT = [0.74, 0.75, 0.76];
const CELL = 16, X0 = -40, Z0 = -540, ACROSS = 42, DOWN = 68;
/* In the color of a car that isn't there */
const HIDDEN = -1;

/* Nobody parks where the player stops for a door, where the story leaves a car, nor on what waits to be taken */
const KEPT = 6.5;
const isKept = ({ x, z }: ParkingSpot): boolean =>
    PLACES.some((place) => Math.hypot(place.carX - x, place.carZ - z) < KEPT) || STANDS.some((stand) => Math.hypot(stand.x - x, stand.z - z) < KEPT);

export class Fleet {
    readonly moving: readonly Car[] = Array.from({ length: MOVING_CARS }, (_, i) => new Car(i));
    parkedCount = 0;
    private readonly cells: number[][] = Array.from({ length: ACROSS * DOWN }, () => []);

    constructor(private readonly scene: Scene, private readonly random: Random, spots: readonly ParkingSpot[]) {
        const { cars } = scene;
        for (let i = 0; i < MAX_CARS; i++) cars[i * CAR_FLOATS + V.Type] = HIDDEN;
        for (const spot of spots) {
            if (isKept(spot)) continue;
            if (this.parkedCount == MAX_CARS - MOVING_CARS) break;
            const slot = MOVING_CARS + this.parkedCount++, o = slot * CAR_FLOATS, type = random.pick(CIVIL_MIX), paint = this.paintOf(type);
            cars[o] = spot.x + random.range(-0.12, 0.12);
            cars[o + 1] = standHeight(spot.x, spot.z);
            cars[o + 2] = spot.z + random.range(-0.3, 0.3);
            cars[o + 3] = spot.yaw + random.range(-0.02, 0.02);
            cars.copyWithin(o + 8, o, o + 4);
            cars.set(paint, o + 12);
            cars[o + V.Type] = type;
            cars[o + V.Dirt] = random.range(0, 0.5);
            /* By where it is, a little off its spot: wake() looks for it there */
            this.cells[cellOf(cars[o], cars[o + 2])].push(slot);
        }
        scene.carCount = MOVING_CARS + this.parkedCount;
        scene.parkedChanged = true;
    }

    paintOf(type: number): readonly number[] {
        return type == CAB ? CAB_PAINT : type == PATROL || type == MEDIC ? PATROL_PAINT : this.random.pick(PAINTS);
    }

    /* A free slot, for a car that will move; null when they are all taken */
    add(type: number, x: number, z: number, yaw: number, driver: Driver, mode: CarMode, paint = this.paintOf(type)): Car | null {
        for (const car of this.moving) {
            if (car.mode != CarMode.None) continue;
            car.set(type, x, z, yaw);
            car.mode = mode;
            car.driver = driver;
            car.dirt = 0.2;
            car.color[0] = paint[0]; car.color[1] = paint[1]; car.color[2] = paint[2];
            this.fresh[car.index] = 1;
            return car;
        }
        return null;
    }
    repaint(car: Car, color: readonly number[], finish: number): void {
        car.color[0] = color[0]; car.color[1] = color[1]; car.color[2] = color[2];
        car.finish = finish;
    }

    /* The ones that weren't there at the frame before: they come from nowhere */
    private readonly fresh = new Uint8Array(MOVING_CARS);

    remove(car: Car): void {
        car.mode = CarMode.None;
        car.driver = Driver.Nobody;
        this.scene.cars[car.index * CAR_FLOATS + V.Type] = HIDDEN;
    }

    /* The closest parked car whose middle is within reach; -1 without */
    findParked(x: number, z: number, reach: number): number {
        const { cars } = this.scene;
        let best = -1, least = reach * reach;
        for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
                const list = this.cells[cellOf(x + dx * CELL, z + dz * CELL)];
                for (let k = 0; k < list.length; k++) {
                    const o = list[k] * CAR_FLOATS, ox = cars[o] - x, oz = cars[o + 2] - z, d = ox * ox + oz * oz;
                    if (d < least) { least = d; best = list[k]; }
                }
            }
        }
        return best;
    }

    parkedX(slot: number): number { return this.scene.cars[slot * CAR_FLOATS]; }
    parkedZ(slot: number): number { return this.scene.cars[slot * CAR_FLOATS + V.Z]; }
    parkedYaw(slot: number): number { return this.scene.cars[slot * CAR_FLOATS + V.Yaw]; }
    parkedType(slot: number): number { return this.scene.cars[slot * CAR_FLOATS + V.Type]; }

    /* No moving car around a place */
    isFree(x: number, z: number, around: number): boolean {
        return !this.moving.some((car) => car.mode != CarMode.None && Math.hypot(car.x - x, car.z - z) < around);
    }

    /* Somebody (a circle, on its feet) is in a car: how to get out of it is in |contact| */
    touch(x: number, z: number, radius: number, feet: number): boolean {
        const { cars } = this.scene;
        for (const car of this.moving) {
            if (car.mode != CarMode.None && Math.abs(car.x - x) < 6 && Math.abs(car.z - z) < 6 && feet < car.y + car.type.H - 0.1 && car.y < feet + 1.7 && this.apart(x - car.x, z - car.z, car.yaw, car.type.L / 2 + radius, car.type.W / 2 + radius)) return true;
        }
        const slot = this.findParked(x, z, 3.6);
        if (slot < 0) return false;
        const o = slot * CAR_FLOATS, type = CAR_TYPES[cars[o + V.Type]];
        if (feet > cars[o + 1] + type.H - 0.1) return false;
        return this.apart(x - cars[o], z - cars[o + V.Z], cars[o + V.Yaw], type.L / 2 + radius, type.W / 2 + radius);
    }
    readonly contact = { x: 0, z: 0 };

    private apart(dx: number, dz: number, yaw: number, halfLength: number, halfWidth: number): boolean {
        const s = Math.sin(yaw), c = Math.cos(yaw), along = dx * s + dz * c, across = dx * c - dz * s, l = halfLength - Math.abs(along), w = halfWidth - Math.abs(across);
        if (l <= 0 || w <= 0) return false;
        const { contact } = this;
        if (w < l) { const out = across < 0 ? -w : w; contact.x = c * out; contact.z = -s * out; }
        else { const out = along < 0 ? -l : l; contact.x = s * out; contact.z = c * out; }
        return true;
    }

    /* A parked car becomes one that moves: somebody took it, or hit it */
    wake(slot: number, driver: Driver): Car | null {
        const { cars } = this.scene, o = slot * CAR_FLOATS, x = cars[o], z = cars[o + 2];
        /* Already taken */
        if (cars[o + V.Type] < 0) return null;
        const car = this.add(cars[o + V.Type], x, z, cars[o + 3], driver, CarMode.Physical, [cars[o + V.Red], cars[o + V.Green], cars[o + V.Blue]]);
        if (!car) return null;
        car.dirt = cars[o + V.Dirt];
        const list = this.cells[cellOf(x, z)], at = list.indexOf(slot);
        if (at >= 0) list.splice(at, 1);
        cars[o + V.Type] = HIDDEN;
        this.scene.parkedChanged = true;
        return car;
    }

    /* Gives the renderer the cars as they are now, and as they were */
    write(night: number): void {
        const { cars } = this.scene;
        let last = 0;
        for (const car of this.moving) {
            if (car.mode == CarMode.None) continue;
            last = car.index + 1;
            const o = car.index * CAR_FLOATS, fresh = this.fresh[car.index];
            if (!fresh) cars.copyWithin(o + 8, o, o + 4);
            cars[o] = car.x; cars[o + 1] = car.y; cars[o + 2] = car.z; cars[o + 3] = car.yaw;
            if (fresh) { cars.copyWithin(o + 8, o, o + 4); this.fresh[car.index] = 0; }
            cars[o + V.Pitch] = car.pitch; cars[o + V.Roll] = car.roll; cars[o + V.Steer] = car.steer; cars[o + V.Spin] = car.spin % 6.283185;
            cars[o + V.Red] = car.color[0]; cars[o + V.Green] = car.color[1]; cars[o + V.Blue] = car.color[2]; cars[o + V.Type] = car.typeIndex;
            const on = car.driver == Driver.Nobody ? 0 : Math.max(night, 0.35);
            car.lamps = on;
            cars[o + V.Lamps] = on;
            cars[o + V.Brake] = car.pedals.brake > 0.1 && car.driver != Driver.Nobody ? 1 : 0;
            cars[o + V.Strobe] = car.strobe;
            cars[o + V.Dirt] = car.dirt;
            for (let k = 0; k < 4; k++) { cars[o + V.DoorFrontLeft + k] = car.doors[k]; cars[o + V.DamageFront + k] = car.damage[k]; }
            cars[o + V.Indicator] = car.indicator; cars[o + V.Rotor] = car.rotor; cars[o + V.Finish] = car.finish; cars[o + V.Burnt] = car.burnt;
        }
        this.scene.movingCars = Math.max(last, this.written);
        this.written = last;
    }
    private written = 0;
}

function cellOf(x: number, z: number): number {
    const i = Math.min(ACROSS - 1, Math.max(0, Math.floor((x - X0) / CELL))), j = Math.min(DOWN - 1, Math.max(0, Math.floor((z - Z0) / CELL)));
    return j * ACROSS + i;
}

/* How well the tires hold where a car is */
export function gripAt(x: number, wet: number): number {
    return x < PLAN.SHORE ? 0.58 : 1 - 0.28 * wet;
}
