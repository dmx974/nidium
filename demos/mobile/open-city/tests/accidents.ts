/*
 * What seldom happens to the others: a rival who drowns, or burns, in a race and in a chase.
 */
import type { Game } from "../src/game/game.ts";
import { JOBS, JobKind } from "../src/game/jobs.ts";
import { CarMode, Driver } from "../src/physics/car.ts";
import type { Car } from "../src/physics/car.ts";
import { drive, place, run } from "./game.ts";
import type { Report } from "./report.ts";

/* Far enough out for an engine to be under water */
const AT_SEA = -110;

const rivals = (game: Game): Car[] => game.fleet.moving.filter((car) => car.mode == CarMode.Physical && car.driver == Driver.Rival);

export function checkAccidents(game: Game, report: Report): void {
    const { traffic, missions } = game, { wanted } = traffic;
    traffic.wanted = 0;
    game.heat.clear();
    /* Out of whatever the job before was done with */
    game.player.released();
    for (const [what, happens] of [["drowns", drown], ["burns", burn]] as const) {
        const race = begin(game, JobKind.Race), others = rivals(game);
        for (const car of others) happens(car);
        run(game, 1);
        report(`a race goes on when a rival ${what}`, race && others.length == 2 && missions.job != null && others.every((car) => car.driver == Driver.Nobody));
        const cash = finish(game);
        report("and it can be won", missions.job == null && cash > 0, `$${cash}`);

        const chase = begin(game, JobKind.Chase), [car] = rivals(game);
        place(game.player.car!, -14, 60);
        place(car, -24, 60);
        happens(car);
        run(game, 1);
        report(`a chase ends when who is chased ${what}`, chase && missions.job == null && car.driver == Driver.Nobody && missions.reason.startsWith("The ledger"), missions.reason);
        run(game, 4);
        report("and the car stays where it is", car.speed < 0.5, `${car.speed.toFixed(1)} m/s`);
    }
    game.player.released();
    traffic.wanted = wanted;
}

function begin(game: Game, kind: JobKind): boolean {
    const job = JOBS.find((other) => other.kind == kind && !other.craft)!, car = drive(game, job.start.x, job.start.z + 30);
    run(game, 0.2);
    place(car, job.start.x, job.start.z);
    run(game, 0.3);
    return game.missions.job == job;
}

/* From checkpoint to checkpoint; gives what it paid */
function finish(game: Game): number {
    const { missions, player } = game, before = game.cash;
    for (let k = 0; k < 200 && missions.job; k++) {
        const { goal } = missions;
        if (goal && player.car) place(player.car, goal.x, goal.z, player.car.yaw);
        run(game, 0.1);
    }
    return game.cash - before;
}

function drown(car: Car): void {
    place(car, AT_SEA, 60, car.yaw);
    car.y = -3;
}

function burn(car: Car): void {
    car.wear(1);
    car.fire = 100;
}
