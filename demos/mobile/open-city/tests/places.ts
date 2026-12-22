/*
 * Everywhere the game sends the player, or leaves somebody or something: there is room, and nobody parked there.
 */
import type { Game } from "../src/game/game.ts";
import { JOBS } from "../src/game/jobs.ts";
import { STANDS } from "../src/game/stands.ts";
import { near } from "../src/game/story/spots.ts";
import { MISSIONS } from "../src/game/story/story.ts";
import { BIKE, BOAT } from "../src/physics/car-types.ts";
import { floorAt } from "../src/physics/footing.ts";
import { PLAN } from "../src/world/plan.ts";
import type { Report } from "./report.ts";

/* The radius of a person, half the width of a car, of a motorbike, of a boat, of the skids of a helicopter */
const PERSON = 0.34, CAR = 1, RIDER = 0.6, HULL = 1.3, SKIDS = 2;
/* Out of the door and along the wall: who enters, who guards it, who waits next to it */
const ROOM = [[0, 0], [0.6, 0], [0.5, 1.5]] as const;
/* Where scenes put the player without a name: on the Strand */
const STRAND = [[-10.6, 34], [-14.3, 30]] as const;
/* Nobody parks closer than that */
const KEPT = 6;

export function checkPlaces(game: Game, report: Report): void {
    const { city: { places, colliders }, fleet, finds } = game;
    const wrong: string[] = [];
    const free = (name: string, x: number, z: number, radius: number, y = floorAt(colliders, x, z, 0.5)): void => {
        if (colliders.touch(x, z, radius, y)) wrong.push(`${name} at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    };
    const tell = (what: string): void => {
        report(what, !wrong.length, wrong.join("; "));
        wrong.length = 0;
    };

    for (const { name } of places) for (const [out, along] of ROOM) {
        const { x, z } = near(name, out, along);
        free(name, x, z, PERSON);
    }
    for (const { title, start } of MISSIONS) free(title, start.x, start.z, PERSON);
    for (const { x, z } of finds.all) free("A bottle", x, z, PERSON);
    for (const [x, z] of STRAND) free("The Strand", x, z, PERSON);
    tell("whoever is sent somewhere on foot has room there");

    for (const { name, carX, carZ, carYaw } of places) {
        for (const d of [-1.6, 0, 1.6]) free(name, carX + Math.sin(carYaw) * d, carZ + Math.cos(carYaw) * d, CAR);
    }
    for (const { title, craft, start, stops } of JOBS) for (const { x, z } of [start, ...stops]) {
        if (craft === undefined) free(title, x, z, CAR); else free(title, x, z, SKIDS, Math.max(PLAN.SEA, floorAt(colliders, x, z, 0.5)));
    }
    for (const { type, x, z } of STANDS) {
        if (type == BOAT) free("A boat", x, z, HULL, PLAN.SEA); else free(type == BIKE ? "A motorbike" : "A helicopter", x, z, type == BIKE ? RIDER : SKIDS);
    }
    tell("whatever waits, or is driven somewhere, has room there");

    for (const { name, carX, carZ } of places) if (fleet.findParked(carX, carZ, KEPT) >= 0) wrong.push(name);
    for (const { x, z } of STANDS) if (fleet.findParked(x, z, KEPT) >= 0) wrong.push(`the stand at ${x}, ${z}`);
    tell("nobody parks within 6 m of the car of a place, nor of what waits to be taken");
}
