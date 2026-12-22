/*
 * Where one sits in a vehicle and where one stands to get in it, in the world. Both write the same place, given again
 * at the next call.
 */
import { Stance } from "../gpu/person-record.ts";
import { Shape, hingeOf } from "../physics/car-types.ts";
import type { Car } from "../physics/car.ts";
import type { Actor } from "./actor.ts";

export const spot = { x: 0, y: 0, z: 0 };

/* 0 the driver, 1 next to it, 2 and 3 behind */
export function seatOf(car: Car, n: number): void {
    const { type, yaw } = car, [across, high, along] = type.seats[Math.min(n, type.seats.length - 1)], s = Math.sin(yaw), c = Math.cos(yaw);
    /* It leans with the body, around the same axis as the shader of the cars turns it */
    const pivot = type.shape == Shape.Bike ? 0 : type.shape == Shape.Heli ? 1.4 : 0.45, sr = Math.sin(car.roll), cr = Math.cos(car.roll);
    const aside = across * cr - (high - pivot) * sr;
    spot.x = car.x + s * along + c * aside;
    spot.y = car.y + pivot + (high - pivot) * cr + across * sr - car.pitch * along;
    spot.z = car.z + c * along - s * aside;
}

/* On its seat, leaning with it */
export function seat(who: Actor, car: Car, n: number): void {
    seatOf(car, n);
    who.x = spot.x; who.y = spot.y; who.z = spot.z; who.yaw = car.yaw;
    who.seatRoll = car.roll; who.seatPitch = car.pitch;
}

/* side: 1 the left, -1 the right */
export function doorOf(car: Car, side: number): void {
    const { type, yaw } = car, [wide, along] = type.doorAt, out = side * wide, s = Math.sin(yaw), c = Math.cos(yaw);
    spot.x = car.x + s * along + c * out;
    spot.z = car.z + c * along - s * out;
    spot.y = car.y;
}

/* What one opens the front door by, from outside or from inside, on a door that is open that much (0 to 1): it turns with
   the door as in gpu/shaders/vehicles/body.ts */
export function handleOf(car: Car, side: number, open: number, inside: boolean): void {
    const { type, yaw } = car, hinge = hingeOf(type), out = inside ? -0.10 : 0.07, back = type.zB + (inside ? 0.34 : 0.155) - hinge;
    const turn = open * 1.12, st = Math.sin(turn), ct = Math.cos(turn), s = Math.sin(yaw), c = Math.cos(yaw);
    const across = side * (type.W / 2 - 0.05 + ct * out - st * back), along = hinge + ct * back + st * out;
    spot.x = car.x + s * along + c * across;
    spot.y = car.y + type.belt - (inside ? 0.20 : 0.135);
    spot.z = car.z + c * along - s * across;
}

/* What the hands do on a seat: on the wheel or the grips, on the knees, on the stick of a helicopter */
export function handsIn(car: Car, n: number): number {
    return n > 0 ? 2 : car.type.shape == Shape.Heli ? 3 : 0;
}

export function stanceIn(car: Car): Stance {
    return car.type.shape == Shape.Bike ? Stance.SeatBike : Stance.SeatCar;
}
