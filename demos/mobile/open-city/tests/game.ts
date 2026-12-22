/*
 * The game, played by numbers: its steps are run one after the other, without waiting for the pictures.
 */
import type { Game } from "../src/game/game.ts";
import { JOBS, JobKind } from "../src/game/jobs.ts";
import type { Job } from "../src/game/jobs.ts";
import { Weather } from "../src/game/clock.ts";
import { releaseControls } from "../src/input/controls.ts";
import type { Controls } from "../src/input/controls.ts";
import { BOAT, HELI, Shape } from "../src/physics/car-types.ts";
import { CarMode, Driver } from "../src/physics/car.ts";
import type { Car } from "../src/physics/car.ts";
import { PlaceKind } from "../src/world/places.ts";
import { PLAN } from "../src/world/plan.ts";
import { checkCrafts } from "./crafts.ts";
import { checkFights } from "./fights.ts";
import { checkOnFoot } from "./on-foot.ts";
import type { Report } from "./report.ts";

export const DT = 1 / 60;

/* Runs the game with the same controls for a while; stops early when |until| says so */
export function run(game: Game, seconds: number, hold: Partial<Controls> = {}, until: () => boolean = () => false): number {
    let t = 0;
    for (; t < seconds && !until(); t += DT) {
        releaseControls(game.controls);
        Object.assign(game.controls, hold);
        game.step(DT, 0.46);
    }
    releaseControls(game.controls);
    return t;
}

export function place(car: Car, x: number, z: number, yaw = Math.PI): void {
    car.x = x; car.z = z; car.yaw = yaw; car.vx = car.vz = car.yawRate = 0;
}

/* A car for the player, there, at once */
export function drive(game: Game, x: number, z: number, yaw = Math.PI, type = 0): Car {
    let { car } = game.player;
    if (!car) {
        car = game.fleet.add(type, x, z, yaw, Driver.Player, CarMode.Physical)!;
        game.player.sit(car);
    }
    place(car, x, z, yaw);
    run(game, 0.1);
    return car;
}

export function checkGame(game: Game, report: Report): void {
    checkWalk(game, report);
    checkOnFoot(game, report);
    checkFights(game, report);
    checkDriving(game, report);
    checkCrafts(game, report);
    checkTraffic(game, report);
    checkCrowd(game, report);
    checkShoves(game, report);
    checkHeat(game, report);
    for (const job of JOBS) checkJob(game, job, report);
    checkSky(game, report);
}

function checkWalk(game: Game, report: Report): void {
    const { player } = game, { x, z } = player;
    run(game, 2, { moveY: 0.6 });
    const walked = Math.hypot(player.x - x, player.z - z);
    run(game, 2, { moveY: 1, run: true });
    const ran = Math.hypot(player.x - x, player.z - z) - walked;
    report("one walks, then runs", walked > 2 && walked < 5 && ran > 7, `${walked.toFixed(1)} m, ${ran.toFixed(1)} m`);
    player.put(7.5 + 2, 40, Math.PI / 2);
    game.camera.reset(player, Math.PI / 2);
    run(game, 3, { moveY: 1 });
    report("a hotel stops who walks into it", player.x < 7.5 + 12, `x ${player.x.toFixed(1)}`);
    game.place(-7.6, 27.5, Math.PI);
    run(game, 0.1);
    report("a car within reach can be taken", player.canEnter);
    run(game, DT, { enter: true });
    run(game, 5, {}, () => player.drives);
    report("one gets in", player.car != null && !player.boards, player.car ? player.car.type.name : "");
}

/* The streets are empty for a while: what is checked is the car */
function clearRoads(game: Game): void {
    game.traffic.wanted = 0;
    for (const car of game.fleet.moving) if (car.driver == Driver.Citizen) game.fleet.remove(car);
}

function checkDriving(game: Game, report: Report): void {
    const { wanted } = game.traffic;
    clearRoads(game);
    const car = drive(game, -1.9, 200);
    const seconds = run(game, 8, { throttle: 1 }, () => car.speed * 3.6 > 100);
    report("it reaches 100 km/h", seconds < 7, `${seconds.toFixed(1)} s`);
    const from = car.z;
    run(game, 6, { brake: 1 }, () => car.speed < 0.5);
    report("it stops", car.speed < 0.6 && Math.abs(car.z - from) < 60, `${Math.abs(car.z - from).toFixed(0)} m`);
    drive(game, -1.9, 200);
    run(game, 2.6, { throttle: 1 });
    let slip = 0;
    run(game, 1, { throttle: 0.5, steer: 1, handBrake: true }, () => { slip = Math.max(slip, car.slip); return false; });
    report("the hand brake makes it slide", slip > 0.5, slip.toFixed(2));
    drive(game, 0, 118, Math.PI / 2);
    run(game, 4, { throttle: 1 });
    report("a hotel stops a car", car.x < 7.5 + 12, `x ${car.x.toFixed(1)}`);
    report("a car stays on its wheels", Math.abs(car.roll) < 0.3 && Math.abs(car.pitch) < 0.3 && Math.abs(car.y) < 1);
    run(game, 3, { brake: 1 }, () => car.speed < 0.5);
    run(game, DT, { enter: true });
    run(game, 3, {}, () => game.player.car == null);
    report("one gets out next to it", game.player.car == null && Math.hypot(game.player.x - car.x, game.player.z - car.z) < 3.2);
    game.heat.clear();
    game.traffic.wanted = wanted;
}

function checkTraffic(game: Game, report: Report): void {
    game.place(-10.6, 34, Math.PI);
    const { moving } = game.fleet, citizens = (): Car[] => moving.filter((car) => car.mode == CarMode.Lane && car.driver == Driver.Citizen);
    let driven = 0, out = 0, seen = 0, touching = 0;
    for (let k = 0; k < 30; k++) {
        run(game, 1);
        for (const car of citizens()) {
            seen++;
            driven += car.speed;
            const dx = Math.abs(car.x - Math.round(car.x / PLAN.PX) * PLAN.PX), dz = Math.abs(car.z - PLAN.Z0 - Math.round((car.z - PLAN.Z0) / PLAN.PZ) * PLAN.PZ);
            if (dx > PLAN.RW && dz > PLAN.RW) out++;
            for (const other of citizens()) if (other != car && Math.hypot(other.x - car.x, other.z - car.z) < 2.4) touching++;
        }
    }
    report("there is traffic", seen / 30 > 10 && driven / seen > 2, `${(seen / 30).toFixed(0)} cars, ${(driven / seen * 3.6).toFixed(0)} km/h`);
    report("it stays on the roads", out == 0, `${out} out`);
    report("its cars don't drive through each other", touching < seen * 0.01, `${touching} of ${seen}`);
}

function checkCrowd(game: Game, report: Report): void {
    const { player, crowd } = game, near = crowd.walkers.filter((w) => w.alive && Math.hypot(w.x - player.x, w.z - player.z) < 110);
    report("there are people around", near.length > 5, String(near.length));
    const who = near[0];
    if (!who) return;
    crowd.scare(who.x, who.z, 10);
    run(game, 0.8);
    report("a noise makes them run", who.speed > 3, `${who.speed.toFixed(1)} m/s`);
}

function atPlace(game: Game, kind: PlaceKind): boolean {
    return game.city.places.some((place) => place.kind == kind && Math.hypot(place.x - game.player.x, place.z - game.player.z) < 3);
}

/* A citizen who was hit in front of the player once pushed them 80 m down the street, away from an arrest */
function checkShoves(game: Game, report: Report): void {
    const car = drive(game, -1.9, 200), other = game.fleet.moving.find(({ mode, driver, type }) => mode == CarMode.Lane && driver == Driver.Citizen && !type.shape);
    if (other) { other.mode = CarMode.Physical; place(other, -1.9, 191, 0); }
    run(game, 0.2);
    const { z } = car;
    let pushed = 0;
    run(game, 14, {}, () => { pushed = Math.max(pushed, Math.abs(car.z - z)); return false; });
    report("who was hit drives on, but not through a car that stands", other != null && pushed < 5, `${pushed.toFixed(1)} m`);
    const from = car.z;
    car.vz = 9;
    run(game, 6);
    report("a car that is hit doesn't roll down the street", Math.abs(car.z - from) < 10 && car.speed < 0.1, `${Math.abs(car.z - from).toFixed(1)} m`);
    run(game, 1, { throttle: 1 });
    report("and goes when it's asked to", car.speed > 3, `${(car.speed * 3.6).toFixed(0)} km/h`);
    game.player.released();
}

function checkHeat(game: Game, report: Report): void {
    const { heat, player } = game;
    drive(game, -1.9, 34);
    heat.add(1, player.x, player.z); heat.add(2, player.x, player.z);
    /* They come from 80 to 170 m through the traffic: 6 to 23 s. Then it goes fast, wherever the cars were */
    const came = run(game, 40, {}, () => heat.nearest < 8.2);
    report("the patrols come", heat.nearest < 8.2, `${heat.nearest.toFixed(0)} m, ${came.toFixed(0)} s, ${heat.patrolCount} cars`);
    const held = run(game, 10, {}, () => game.leaving);
    report("who waits for them is detained", game.leaving, `${held.toFixed(1)} s`);
    run(game, 4);
    report("and starts again elsewhere, forgotten", heat.stars == 0 && !game.leaving && atPlace(game, PlaceKind.WatchHouse));
    drive(game, -1.9, 34);
    heat.add(1, player.x, player.z);
    run(game, 3);
    place(player.car!, 368 + 1.9, -330);
    run(game, 40, {}, () => heat.stars == 0);
    report("who hides far away is forgotten", heat.stars == 0 && !game.leaving);
}

/* Taken from stop to stop: what is checked is the job, not the driving */
function checkJob(game: Game, job: Job, report: Report): void {
    const { missions } = game;
    game.heat.clear();
    const { player } = game, type = job.craft == Shape.Boat ? BOAT : job.craft == Shape.Heli ? HELI : 0, far = job.craft ? 60 : 30;
    if (player.car && player.car.typeIndex != type) player.released();
    const car = drive(game, job.start.x, job.start.z + far, Math.PI, type), before = game.cash;
    /* What hovers has to be put down */
    const down: Partial<Controls> = car.flies ? { brake: 1 } : {};
    run(game, 0.2);
    place(car, job.start.x, job.start.z);
    run(game, car.flies ? 2 : 0.3, down);
    const started = missions.job == job;
    for (let k = 0; k < 900 && missions.job == job; k++) {
        const { goal } = missions;
        if (goal && (job.kind == JobKind.Chase || k % (car.flies ? 30 : 6) == 0)) place(car, goal.x + (job.kind == JobKind.Chase ? 9 : 0), goal.z, car.yaw);
        run(game, job.kind == JobKind.Chase ? 0.05 : 0.1, down);
    }
    report(`"${job.title}" starts, ends and pays`, started && missions.job == null && game.cash >= before + job.pay, `$${game.cash - before}`);
    place(car, 200, 30);
    run(game, 0.2);
}

function checkSky(game: Game, report: Report): void {
    const { clock, scene } = game;
    clock.setHour(12.5);
    run(game, 0.2);
    const day = scene.sky.lamps;
    clock.setHour(23);
    run(game, 0.2);
    report("the lamps are lit at night", day < 0.1 && scene.sky.lamps > 0.9);
    clock.setWeather(Weather.Rain, true);
    run(game, 0.5);
    report("the rain wets the streets", scene.sky.rain > 0.5 && scene.sky.wet > 0.5);
    clock.setWeather(Weather.Clear, true);
    clock.setHour(18.6);
    game.heat.clear();
}
