/*
 * The second part: the radio, the ledger and the harbour.
 */
import { Driver } from "../../../physics/car.ts";
import type { Car } from "../../../physics/car.ts";
import { nodeX, nodeZ } from "../../../world/plan.ts";
import { Weapon } from "../../combat/weapons.ts";
import { Cast } from "../cast.ts";
import type { Mission } from "../mission.ts";
import { at, curb, door, near } from "../spots.ts";
import { Lost } from "../stage.ts";
import type { Script, Stage } from "../stage.ts";
import { guestAt } from "./home.ts";

const GREEN = [0.03, 0.30, 0.16], GRAPHITE = [0.06, 0.065, 0.07];

const toGate = (from: { x: number; z: number }, i: number, j: number): number => Math.hypot(from.x - nodeX(i), from.z - nodeZ(j));

/* From a crossing to the next one, against Lio */
function* deadAir(s: Stage): Script {
    const { player, game } = s, lio = guestAt(s, Cast.Lio, "Cafe Luna");
    yield* s.scene(function* () {
        s.shots.both(player, lio);
        yield* s.say(Cast.Lio, "You're the one who moved the furniture at Rum & Reef. I talk about you between songs.");
        s.shots.over(lio, player);
        yield* s.say(Cast.Noa, "Talk about Crowe. Forty doors, I have the list.");
        s.shots.close(lio, player);
        yield* s.say(Cast.Lio, "On air? He owns the mast. Beat me to the ferry and I'll own the nerve.");
    });
    yield* s.goTo(curb("Cafe Luna"), "Come to the start in a car", { reach: 8, driving: true });
    const gates = [[1, 2], [3, 2], [3, 5], [5, 5], [5, 8], [6, 8], [6, 10]], start = door("Cafe Luna");
    const car = s.car(8, start.carX - 6, start.carZ - 7, Math.PI, GREEN, Driver.Rival), pilot = s.drive(car, 0, 0, 0);
    lio.ride(car, 0);
    pilot.reach = 20;
    for (const count of ["3", "2", "1"]) { s.objective = "Ready: " + count; yield s.lasts(0.8); }
    let next = 0, his = 0;
    s.seconds = 170;
    yield () => {
        const [i, j] = gates[next], [hi, hj] = gates[Math.min(his, gates.length - 1)];
        if (toGate(car, hi, hj) < 15) his++;
        pilot.goalX = nodeX(hi); pilot.goalZ = nodeZ(hj);
        pilot.pace = Math.min(25, Math.max(4, 11 + (next - his) * 4.5));
        s.goal = { name: "Checkpoint", x: nodeX(i), z: nodeZ(j) };
        s.objective = `Checkpoint ${next + 1} of ${gates.length}, ${next > his || (next == his && toGate(player, i, j) < toGate(car, i, j)) ? "you lead" : "Lio leads"}`;
        s.progress = next / gates.length;
        if (his >= gates.length) throw new Lost("Lio was there first. He'll never stop mentioning it.");
        if (toGate(player, i, j) < 13) { next++; game.passed(); }
        return next >= gates.length;
    };
    s.seconds = s.progress = -1;
    s.objective = ""; s.goal = null;
    yield* s.say(Cast.Lio, "Fine! Undertow goes live at midnight. Every name, every address.");
    yield* s.say(Cast.Noa, "Play something loud after it.");
}

/* Not too close, not too far */
function* carbonCopy(s: Stage): Script {
    const { player } = s, ines = guestAt(s, Cast.Ines, "Marea Kitchen");
    yield* s.scene(function* () {
        s.shots.over(player, ines);
        yield* s.say(Cast.Ines, "Crowe's bookkeeper drives to the harbour every evening. Same car, same hour, different road.");
        s.shots.close(ines, player);
        yield* s.say(Cast.Ines, "Follow her. Close enough to see, far enough to be nobody.");
    });
    yield* s.goTo({ name: "Meridian Trust", x: nodeX(4) - 5.3, z: 20 }, "Wait near Meridian Trust, in a car", { reach: 16, driving: true });
    const { carX, carZ } = door("Meridian Trust"), car = s.car(1, carX - 3, carZ - 34, Math.PI, GRAPHITE, Driver.Rival);
    const pilot = s.drive(car, nodeX(4), nodeZ(3), 12), way = [[4, 3], [2, 3], [2, 8], [4, 8], [4, 11], [5, 11]];
    let step = 0, seen = 0, far = 0;
    s.keep(car, "The bookkeeper's car");
    yield (dt) => {
        const [i, j] = way[step], d = Math.hypot(car.x - player.x, car.z - player.z);
        pilot.goalX = nodeX(i); pilot.goalZ = nodeZ(j);
        /* She has time: whoever lags behind can catch up */
        pilot.pace = d > 75 ? 6 : 11;
        if (toGate(car, i, j) < 18 && ++step >= way.length) return true;
        seen = Math.min(1, Math.max(0, seen + (d < 17 ? dt / 3.5 : -dt / 6)));
        far = d > 160 ? far + dt : 0;
        s.goal = { name: "The bookkeeper", x: car.x, z: car.z };
        s.progress = seen;
        s.objective = d < 17 ? "Too close: she looks in her mirror" : d > 110 ? "Too far: don't lose her" : "Follow the dark Corsa Nova";
        if (seen >= 1) throw new Lost("She saw you.");
        if (far > 5) throw new Lost("You lost her.");
        return false;
    };
    s.progress = -1;
    yield* s.goTo({ name: "Dockside 11", x: door("Dockside 11").carX, z: door("Dockside 11").carZ + 14 }, "See where she stops", { reach: 24, still: false });
    yield* s.say(Cast.Noa, "Dockside 11. Inés, she carries paper in. Boxes of it.");
    yield* s.say(Cast.Ines, "(On the phone) Nobody hides good news in a warehouse.");
}

function* docksideEleven(s: Stage): Script {
    const { player, game } = s, teo = guestAt(s, Cast.Teo, "Salt & Steel"), place = "Dockside 11";
    yield* s.scene(function* () {
        s.shots.over(player, teo);
        yield* s.say(Cast.Teo, "Five men, one door, one ledger. I don't like the arithmetic.");
        s.shots.close(teo, player);
        yield* s.say(Cast.Teo, "Take this. It was my mother's. Stay low, stay behind something.");
    });
    game.combat.arsenal.give(Weapon.Pistol, 60);
    game.combat.arsenal.select(Weapon.Pistol);
    player.vitals.armor = Math.max(player.vitals.armor, 60);
    yield* s.goTo({ name: place, x: door(place).carX, z: door(place).carZ - 26 }, "Drive to Dockside 11", { reach: 15 });
    const men = ([[4, -9, Weapon.Pistol], [2, -4, Weapon.Bat], [3, 3, Weapon.Pistol], [2, 8, Weapon.Pistol], [6, 11, Weapon.Smg]] as const).map(([out, along, weapon]) => {
        const p = near(place, out, along);
        return s.foe(p.x, p.z, p.yaw, weapon, 19);
    });
    yield* s.defeat(men, s.how("Clear the door. The target locks on, a flick of the view goes to the next one", "Clear the door. V locks on, a flick of the view goes to the next one"));
    yield* s.hold(at(place), "Take the ledger", 2.5, 3);
    yield* s.say(Cast.Noa, "Got it. The sea wall, the repairs, all of it... never paid, never made.");
    game.heat.add(1, player.x, player.z); game.heat.add(2, player.x, player.z);
    yield* s.loseHeat("Somebody called the Coast Watch: disappear");
    yield* s.goTo(at("Marea Kitchen"), "Bring the ledger to Inés", { reach: 4 });
    const ines = guestAt(s, Cast.Ines, "Marea Kitchen");
    yield* s.scene(function* () {
        s.shots.both(player, ines);
        yield* s.say(Cast.Noa, "He was paid to mend the sea wall. He let it rot. One storm, and the Strand is worth nothing.");
        s.shots.close(ines, player);
        yield* s.say(Cast.Ines, "And he buys it for nothing. Who do we show this to?");
        s.shots.close(player, ines);
        yield* s.say(Cast.Noa, "Somebody who hates paperwork less than she hates him.");
    });
}

export function chasers(s: Stage, car: Car, count: number): Car[] {
    const list: Car[] = [];
    for (let k = 0; k < count; k++) {
        const back = 30 + k * 11, chaser = s.car(2, car.x - Math.sin(car.yaw) * back, car.z - Math.cos(car.yaw) * back, car.yaw, GRAPHITE, Driver.Rival);
        s.drive(chaser, 0, 0, 21, s.player).reach = 30;
        list.push(chaser);
    }
    return list;
}

export const HARBOUR: readonly Mission[] = [
    { id: "dead-air", title: "Dead Air", from: Cast.Lio, brief: "The voice of Undertow will read the list on air, if you beat him to the ferry.", start: at("Cafe Luna"), pay: 1100, gift: "Undertow, on your radio", play: deadAir },
    { id: "carbon-copy", title: "Carbon Copy", from: Cast.Ines, brief: "Follow Crowe's bookkeeper without being seen.", start: at("Marea Kitchen"), pay: 900, play: carbonCopy },
    { id: "dockside-eleven", title: "Dockside 11", from: Cast.Teo, brief: "Five men, one door, one ledger.", start: at("Salt & Steel"), pay: 1800, gift: "A Tern 9", play: docksideEleven }
];
