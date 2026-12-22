/*
 * A helicopter that holds itself: without a finger on it, it hovers. It leans to go somewhere, and lands softly on
 * whatever is flat under it.
 */
import { clamp, ease, smooth } from "../core/math.ts";
import type { Car } from "./car.ts";
import { Driver } from "./car.ts";

/* Radians per second of the blades */
const TURNS = 34;
const CLIMBS = 9, SINKS = 7, CEILING = 150;
/* Close to the ground it comes down slower: meters, m/s */
const SOFT = 5, TOUCHES = 2.2;
/* Backwards, m/s */
const BACK = 13;

/* |floor|: what is under it. Gives the speed it came down on it at */
export function fly(car: Car, dt: number, floor: number): number {
    const { pedals, type } = car, runs = car.driver != Driver.Nobody && car.health > 0;
    car.spool = clamp(car.spool + (runs ? dt / 1.9 : -dt / 5), 0, 1);
    car.rotor = (car.rotor + car.spool * TURNS * dt) % (Math.PI * 2);
    const lift = runs ? smooth(0.65, 1, car.spool) : 0, high = car.y - floor;

    let climb = lift > 0 ? pedals.throttle * CLIMBS * clamp((CEILING - car.y) / 8, 0, 1) - pedals.brake * SINKS : -14;
    if (lift > 0 && climb < 0) climb = Math.max(climb, -TOUCHES - Math.max(0, high) / SOFT * 3);
    if (lift < 1 && climb > 0) climb *= lift;
    car.vy += (climb - car.vy) * ease(lift > 0 ? 2.2 : 0.7, dt);
    car.y += car.vy * dt;
    let landed = 0;
    const stands = car.y <= floor + 0.02 && car.vy <= 0.01;
    if (car.y < floor) { landed = -car.vy; car.y = floor; car.vy = 0; }

    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    let u = car.vx * s + car.vz * c, v = car.vx * c - car.vz * s, leans = 0;
    car.steer = pedals.steer * 0.3;
    if (stands) {
        const holds = Math.exp(-3.5 * dt);
        u *= holds; v *= holds;
        car.yawRate *= Math.exp(-8 * dt);
    } else {
        const wanted = pedals.pitch * (pedals.pitch > 0 ? type.top * 0.8 : BACK);
        leans = clamp((wanted - u) * 0.75, -9, 7.5) * lift;
        u += (leans - (1 - lift) * u * 0.15) * dt;
        v *= Math.exp(-1.1 * dt);
        car.yawRate += (pedals.steer * (1.5 - 0.75 * clamp(Math.abs(u) / 40, 0, 1)) * lift - car.yawRate) * ease(3, dt);
        v -= car.yawRate * u * dt * 0.35;
        car.yaw += car.yawRate * dt;
    }
    car.vx = s * u + c * v; car.vz = c * u - s * v;
    car.x += car.vx * dt; car.z += car.vz * dt;
    car.forwardSpeed = u;
    car.pitch += ((stands ? 0 : clamp(leans * 0.030 + u * 0.0030, -0.30, 0.32)) - car.pitch) * ease(3.2, dt);
    car.roll += ((stands ? 0 : clamp(-car.yawRate * (3 + u) * 0.02, -0.5, 0.5)) - car.roll) * ease(3, dt);
    car.rpm = car.spool; car.slip = 0; car.gear = 1;
    car.age += dt;
    return landed;
}
