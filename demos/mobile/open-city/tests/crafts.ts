/*
 * What isn't a car: the motorbike, the boat, the helicopter, and the one of the Coast Watch.
 */
import type { Game } from "../src/game/game.ts";
import { Stance } from "../src/gpu/person-record.ts";
import { BIKE, BOAT, HELI } from "../src/physics/car-types.ts";
import { CarMode, Driver } from "../src/physics/car.ts";
import type { Car } from "../src/physics/car.ts";
import { PLAN } from "../src/world/plan.ts";
import { DT, run } from "./game.ts";
import { seaHeight } from "../src/world/waves.ts";
import type { Report } from "./report.ts";

/* To what is within reach, and in it */
function take(game: Game, x: number, z: number, yaw: number): Car | null {
    const { player } = game;
    game.place(x, z, yaw);
    run(game, 0.3);
    run(game, DT, { enter: true });
    run(game, 7, {}, () => player.drives);
    return player.drives ? player.car : null;
}

/* Already in it, in the open */
function board(game: Game, type: number, x: number, z: number, yaw: number): Car {
    const car = game.fleet.add(type, x, z, yaw, Driver.Player, CarMode.Physical)!;
    game.place(x, z, yaw);
    game.player.sit(car);
    return car;
}

const getOut = (game: Game): boolean => {
    run(game, DT, { enter: true });
    run(game, 4, {}, () => !game.player.car);
    return !game.player.car;
};

export function checkCrafts(game: Game, report: Report): void {
    const { traffic, player } = game, { wanted } = traffic;
    traffic.wanted = 0;
    for (const car of game.fleet.moving) if (car.driver == Driver.Citizen) game.fleet.remove(car);
    checkBike(game, report);
    checkBoat(game, report);
    checkHeli(game, report);
    checkSpotter(game, report);
    player.released();
    game.heat.clear();
    traffic.wanted = wanted;
}

function checkBike(game: Game, report: Report): void {
    const { player } = game, waits = (): Car | undefined => game.fleet.moving.find((car) => car.typeIndex == BIKE && Math.hypot(car.x + 6.9, car.z - 56) < 6);
    game.place(-7.6, 57, Math.PI);
    const pushed = waits();
    if (pushed) pushed.z -= 30;
    game.place(-7.6, 57, Math.PI);
    report("a motorbike that was pushed away is replaced", pushed != null && waits() != null);
    if (pushed) game.fleet.remove(pushed);
    const taken = take(game, -7.6, 57, Math.PI);
    report("a motorbike waits by the curb, and is ridden", taken?.typeIndex == BIKE && player.stance == Stance.SeatBike, taken ? taken.type.name : waits() ? "it's there" : "none is there");
    player.released();
    const bike = board(game, BIKE, -1.9, 420, Math.PI), fast = run(game, 6, { throttle: 1 }, () => bike.speed * 3.6 > 100);
    run(game, 0.5, { throttle: 0.4, steer: -0.5 });
    report("it's quick, and leans into a turn to the left", fast < 4 && bike.yawRate > 0.1 && bike.roll < -0.15, `${fast.toFixed(1)} s, ${bike.roll.toFixed(2)}`);
    Object.assign(bike, { x: 0, z: 118, yaw: Math.PI / 2, vx: 26, vz: 0, yawRate: 0 });
    run(game, 1.5, {}, () => !player.car);
    report("a wall throws who rides it off", player.car == null && player.isDown && player.vitals.health < 100, `${player.vitals.health.toFixed(0)} left`);
    game.fleet.remove(bike);
    player.heal(100); player.vitals.restore();
}

function checkBoat(game: Game, report: Report): void {
    const { player } = game;
    game.place(568, -182, Math.PI / 2);
    game.camera.reset(player, Math.PI / 2);
    run(game, 6, { moveY: 0.8 }, () => player.x > 580);
    report("a pier holds who walks on it", player.y > -0.3 && player.stance == Stance.Stand && player.x > 575, `at ${player.y.toFixed(1)} m`);
    const boat = take(game, 581, -182, 0);
    report("a boat waits at the pier, and is taken", boat?.typeIndex == BOAT, boat ? boat.type.name : "");
    player.released();
    const other = board(game, BOAT, 700, 0, 0);
    run(game, 6, { throttle: 1 });
    const { speed, y } = other;
    report("it planes on the sea", speed > 18 && speed < 28 && Math.abs(y - PLAN.SEA) < 0.6, `${(speed * 3.6).toFixed(0)} km/h`);
    Object.assign(other, { x: 600, z: -300, yaw: -Math.PI / 2, vx: -18, vz: 0, yawRate: 0 });
    run(game, 4, { throttle: 1 });
    report("the shore stops it", other.x > 572 && other.speed < 3, `x ${other.x.toFixed(0)}`);
    Object.assign(other, { x: 700, z: 0, vx: 0, vz: 0 });
    const { scene } = game;
    let low = 9, high = -9, off = 0;
    run(game, 1);
    run(game, 8, {}, () => {
        low = Math.min(low, other.y); high = Math.max(high, other.y);
        off = Math.max(off, Math.abs(other.y - seaHeight(other.x, other.z, scene.time, scene.sky.rain)));
        return false;
    });
    report("the waves carry it", high - low > 0.15 && off < 0.35, `${(high - low).toFixed(2)} m, ${off.toFixed(2)} m off`);
    const out = getOut(game);
    run(game, 1);
    report("one leaves it for the water, and comes back", out && player.stance == Stance.Swim && player.canEnter);
    game.fleet.remove(other);
}

function checkHeli(game: Game, report: Report): void {
    const { player } = game, heli = take(game, 571, 97, Math.PI / 2);
    report("a helicopter waits over the bay", heli?.typeIndex == HELI, heli ? heli.type.name : "");
    if (!heli) return;
    run(game, 8, { throttle: 1 });
    const { y } = heli;
    run(game, 2);
    const kept = Math.abs(heli.y - y) < 6 && heli.speed < 0.5;
    run(game, 5, { pitch: 1 });
    report("it climbs, hovers and goes", y > 30 && kept && heli.speed > 20, `${y.toFixed(0)} m, ${(heli.speed * 3.6).toFixed(0)} km/h`);
    run(game, DT, { enter: true });
    run(game, 1);
    report("nobody gets out up there", player.drives);
    Object.assign(heli, { x: -68, z: 40, vx: 0, vz: 0, yawRate: 0 });
    const down = run(game, 30, { brake: 1 }, () => !player.aloft);
    run(game, 1, { brake: 1 });
    report("it lands softly", down < 20 && heli.health == 1, `${down.toFixed(0)} s`);
    report("and one gets out of it", getOut(game));
    game.fleet.remove(heli);
}

function checkSpotter(game: Game, report: Report): void {
    const { heat, player } = game, { spotter } = heat;
    game.place(-46, 40, Math.PI);
    player.vitals.armor = 100;
    const keep = (): boolean => { player.vitals.restore(); heat.level = 4; heat.lastX = player.x; heat.lastZ = player.z; return spotter.sees; };
    heat.clear();
    keep();
    const seconds = run(game, 45, {}, keep), { car } = spotter;
    report("four stars bring a helicopter, and it sees who is on the beach", spotter.sees && car != null, `${seconds.toFixed(0)} s`);
    let lowest = Infinity;
    for (let k = 0; k < 100; k++) { run(game, 0.1, {}, () => { keep(); return false; }); if (spotter.car) lowest = Math.min(lowest, spotter.car.y); }
    report("it stays over the roofs", lowest > 18 && spotter.car != null && spotter.car.health > 0.9, `${lowest.toFixed(0)} m`);
    heat.clear();
    run(game, 30, {}, () => !spotter.car);
    report("and goes home when it's over", spotter.car == null);
}
