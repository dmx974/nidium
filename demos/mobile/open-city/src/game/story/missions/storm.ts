/*
 * The last part: the proof, the storm, and Crowe.
 */
import { Act, Outfit } from "../../../gpu/person-record.ts";
import { Driver } from "../../../physics/car.ts";
import { PLAN, nodeX, nodeZ } from "../../../world/plan.ts";
import { Weather } from "../../clock.ts";
import { Weapon } from "../../combat/weapons.ts";
import { Cast } from "../cast.ts";
import type { Mission } from "../mission.ts";
import { at, curb, door, near } from "../spots.ts";
import { Lost } from "../stage.ts";
import type { Script, Stage } from "../stage.ts";
import { chasers } from "./harbour.ts";
import { guestAt } from "./home.ts";

const BLACK = [0.012, 0.012, 0.014];

function* wingsClipped(s: Stage): Script {
    const { player, game } = s, ines = guestAt(s, Cast.Ines, "Marea Kitchen");
    yield* s.scene(function* () {
        s.shots.over(player, ines);
        yield* s.say(Cast.Ines, "Dalia flew Crowe over the wall every month. She took pictures. He found out this morning.");
        s.shots.close(player, ines);
        yield* s.say(Cast.Noa, "Where is she?");
        s.shots.close(ines, player);
        yield* s.say(Cast.Ines, "At the helipad, with a helicopter that won't start and company on the way.");
    });
    s.seconds = 130;
    yield* s.goTo(curb("Bay helipad"), "Reach the helipad in a car", { reach: 12, driving: true });
    s.seconds = -1;
    const wait = door("Bay helipad"), dalia = s.bring(Cast.Dalia, wait.carX + 5, wait.carZ, -Math.PI / 2);
    yield* s.say(Cast.Dalia, "You're Noa? You're late. I like you already. Drive!");
    const { car } = player;
    if (!car) throw new Lost("Dalia needed a car.");
    dalia.goal = { x: car.x + Math.cos(car.yaw) * 1.6, z: car.z - Math.sin(car.yaw) * 1.6 };
    dalia.pace = 4;
    yield s.lasts(1.1);
    dalia.ride(car, 1);
    s.keep(car, "Your car");
    car.health = Math.max(car.health, 0.85);
    const cars = chasers(s, car, 2);
    s.objective = "Shake off Crowe's men, or wreck them";
    /* They lose heart: what is far enough shrinks as the chase goes on */
    let calm = 0, far = 80;
    yield (dt) => {
        far = Math.max(32, far - dt * 0.4);
        const close = Math.min(...cars.map((other) => (other.burnt > 0 || other.health <= 0 ? 999 : Math.hypot(other.x - car.x, other.z - car.z))));
        calm = close > far ? calm + dt : Math.max(0, calm - dt * 2);
        s.progress = Math.min(1, calm / 4);
        return calm > 4;
    };
    s.progress = -1;
    yield* s.say(Cast.Dalia, "You drive like I land.");
    yield* s.goTo(curb("Casa Flora"), "Hide Dalia at Casa Flora", { reach: 8, driving: true });
    dalia.ride(null);
    const { x, z } = at("Casa Flora");
    dalia.goal = { x, z };
    yield* s.say(Cast.Dalia, "The wall has three cracks a boat could sail through. Crowe knows. Now you do.");
    game.heat.disguise();
}

/* Three pictures of the wall, under the rain */
function* threeCracks(s: Stage): Script {
    const { player, game } = s, dalia = guestAt(s, Cast.Dalia, "Casa Flora");
    yield* s.scene(function* () {
        s.shots.both(player, dalia);
        yield* s.say(Cast.Dalia, "My pictures are three months old. Finch will want them from tonight.");
        s.shots.over(dalia, player);
        yield* s.say(Cast.Noa, "There's a storm coming.");
        s.shots.close(dalia, player);
        yield* s.say(Cast.Dalia, "Exactly. Let her see water come through.");
    });
    game.clock.setWeather(Weather.Rain);
    s.seconds = 210;
    for (const [k, z] of [-262, 18, 330].entries()) {
        const place = { name: `Crack ${k + 1} of 3`, x: PLAN.SHORE + 1.8, z };
        yield* s.goTo(place, `Find crack ${k + 1} of 3 along the sea wall`, { reach: 5 });
        player.play(Act.Film, 2.6);
        yield* s.hold(place, "Hold still for the picture", 2.4, 5);
        game.passed();
    }
    s.seconds = -1;
    yield* s.goTo(at("Coast Watch"), "Bring them to Captain Finch at the Coast Watch", { reach: 4 });
    const finch = guestAt(s, Cast.Finch, "Coast Watch");
    yield* s.scene(function* () {
        s.shots.over(player, finch);
        yield* s.say(Cast.Finch, "I have a drawer with your name on it, Calder. It's a deep drawer.");
        s.shots.close(player, finch);
        yield* s.say(Cast.Noa, "Then you have room for this. Ledger, pictures, tonight's date.");
        s.shots.close(finch, player);
        yield* s.say(Cast.Finch, "...He signed it. He actually signed it. I can hold the evidence. I can't hold him.");
        yield* s.say(Cast.Finch, "He leaves tonight. My patrols will be looking at the storm. For one hour.");
    });
}

function* highWater(s: Stage): Script {
    const { player, game } = s, finch = guestAt(s, Cast.Finch, "Coast Watch"), place = "Meridian Trust";
    game.clock.setWeather(Weather.Rain);
    yield* s.scene(function* () {
        s.shots.over(player, finch);
        yield* s.say(Cast.Finch, "Moss guards the door. Crowe has a car in the back and a boat at the ferry landing.");
        s.shots.close(finch, player);
        yield* s.say(Cast.Finch, "Alive, Calder. I want to read him that ledger out loud.");
    });
    game.combat.arsenal.give(Weapon.Pistol, 60);
    player.vitals.armor = 100;
    s.truce = true;
    yield* s.goTo({ name: place, x: door(place).carX, z: door(place).carZ + 24 }, "Go to Meridian Trust", { reach: 15 });
    const first = ([[3, -7, Weapon.Pistol], [5, 0, Weapon.Smg], [3, 7, Weapon.Pistol], [5, 11, Weapon.Pistol]] as const).map(([out, along, weapon]) => {
        const p = near(place, out, along);
        return s.foe(p.x, p.z, p.yaw, weapon, 24);
    });
    yield* s.defeat(first, "Get past Crowe's men");
    const p = near(place, 0.6, 0), moss = s.foe(p.x, p.z, p.yaw, Weapon.Bat);
    moss.outfit = Outfit.Named; moss.costume = Cast.Moss; moss.health = 230; moss.skill = 1;
    yield* s.say(Cast.Moss, "Nothing personal, Calder. He pays on Fridays.");
    yield* s.defeat([moss], "Put Moss down");
    const crowe = s.car(7, nodeX(4) + 2, door(place).carZ - 62, Math.PI, BLACK, Driver.Rival), pilot = s.drive(crowe, nodeX(4), nodeZ(3), 0);
    yield* s.say(Cast.Noa, "That's his Saeta!");
    yield () => {
        s.objective = "Take a car, Crowe is leaving";
        s.goal = { name: "Crowe", x: crowe.x, z: crowe.z };
        return player.drives;
    };
    const way = [[4, 3], [2, 3], [2, 7], [5, 7], [5, 3], [6, 3], [6, 9]];
    let step = 0, nerve = 0;
    yield (dt) => {
        const [i, j] = way[step % way.length], d = Math.hypot(crowe.x - player.x, crowe.z - player.z);
        if (Math.hypot(crowe.x - nodeX(i), crowe.z - nodeZ(j)) < 20) step++;
        pilot.goalX = nodeX(i); pilot.goalZ = nodeZ(j);
        pilot.pace = Math.max(7, 23 - d * 0.13) * (1 - nerve * 0.3);
        nerve = Math.min(1, Math.max(0, nerve + (d < 28 ? dt / 15 : -dt / 50)));
        s.goal = { name: "Crowe", x: crowe.x, z: crowe.z };
        s.progress = Math.max(nerve, 1 - crowe.health);
        s.objective = "Stay on Crowe until he gives up, or stop his car";
        if (d > 300) throw new Lost("Crowe is gone.");
        return nerve >= 1 || crowe.health < 0.2 || crowe.driver != Driver.Rival;
    };
    crowe.health = Math.max(crowe.health, 0.3);
    if (crowe.driver == Driver.Rival) crowe.driver = Driver.Nobody;
    crowe.release();
    crowe.pedals.brake = 1;
    s.progress = -1; s.objective = ""; s.goal = null;
    yield* s.meanwhile(() => {
        game.clock.setWeather(Weather.Clear, true);
        game.clock.setHour(6.9);
        game.heat.clear();
        game.place(-14.3, 30, -Math.PI / 2);
    });
    yield* theMorningAfter(s);
}

function* theMorningAfter(s: Stage): Script {
    const { player } = s, ines = s.bring(Cast.Ines, -15.2, 31.6, -Math.PI / 2), teo = s.bring(Cast.Teo, -14.6, 28.2, -1.2), dalia = s.bring(Cast.Dalia, -14.4, 33.2, -1.8);
    teo.pose = Act.CrossArms;
    ines.looks = dalia.looks = null;
    yield* s.scene(function* () {
        s.shots.move(9, [-24, 1.5, 24], [-15, 1.4, 30.5], [-22, 1.7, 36], [-15, 1.4, 30.5], 0.7);
        yield* s.say(Cast.Teo, "They started on the wall this morning. Real cement. I checked.");
        yield* s.say(Cast.Dalia, "Finch read him all ninety pages. He asked for a lawyer at page three.");
        s.shots.close(ines, player);
        yield* s.say(Cast.Ines, "And you? The road out is still where you left it.");
        s.shots.close(player, ines);
        yield* s.say(Cast.Noa, "I'll take the long way. It's sunrise.");
        s.shots.move(9, [-26, 2, 30], [-14, 1.6, 30], [-140, 34, 30], [30, 16, 30], 0.75);
        yield s.lasts(7.5);
    });
}

export const STORM: readonly Mission[] = [
    { id: "wings-clipped", title: "Wings Clipped", from: Cast.Ines, brief: "Dalia has pictures Crowe wants back. Get to the helipad first.", start: at("Marea Kitchen"), pay: 1500, play: wingsClipped },
    { id: "three-cracks", title: "Three Cracks", from: Cast.Dalia, brief: "Three pictures of the sea wall, tonight, in the rain.", start: at("Casa Flora"), pay: 1400, play: threeCracks },
    { id: "high-water", title: "High Water", from: Cast.Finch, brief: "Moss at the door, Crowe in a hurry, one hour without patrols.", start: at("Coast Watch"), pay: 5000, gift: "Santa Coralina", play: highWater }
];
