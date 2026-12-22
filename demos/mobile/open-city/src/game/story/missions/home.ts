/*
 * The first part: Noa comes home. It also shows how to walk, drive, drift, fight and paint a car.
 */
import { Act } from "../../../gpu/person-record.ts";
import { Weapon } from "../../combat/weapons.ts";
import { Cast } from "../cast.ts";
import type { Guest } from "../cast.ts";
import type { Mission } from "../mission.ts";
import { at, curb, door, near } from "../spots.ts";
import type { Script, Stage } from "../stage.ts";

const RED = [0.62, 0.10, 0.045], SILVER = [0.42, 0.44, 0.46];

/* The first minute of the game */
function* lowTide(s: Stage): Script {
    const { game, player } = s, { clock, camera } = game;
    clock.setHour(18.75);
    game.place(-10.6, 34, Math.PI + 0.12);
    const last = game.lastCar, car = last && last.typeIndex == 0 && !last.burnt ? last : s.car(0, -5.3, 27.5, Math.PI, RED), teo = s.bring(Cast.Teo, -8.0, 28.6, 0.5);
    teo.pose = Act.Lean;
    yield* s.scene(function* () {
        s.shots.move(6.5, [-150, 26, 250], [40, 14, 60], [-96, 13, 150], [10, 9, 20], 0.72);
        yield s.lasts(2.2);
        yield* s.say(Cast.Noa, "Eleven years. The palms got taller. The rest got a coat of paint.");
        s.shots.move(5, [-13.5, 0.7, 41], [-9.5, 1.5, 32], [-12.6, 1.3, 38.5], [-9, 1.4, 31], 0.62);
        yield s.lasts(1.2);
        yield* s.say(Cast.Teo, "Noa Calder. You still owe me a fan belt.");
        s.shots.over(teo, player);
        yield* s.say(Cast.Noa, "You kept the car running?");
        s.shots.close(teo, player);
        yield* s.say(Cast.Teo, "I kept it angry. Inés wants you at Marea Kitchen. Take the long way, it's sunset.");
    });
    camera.reset(player, Math.PI * 0.86);
    yield* s.take(car, s.how("Walk to the Mistral with the left thumb, then tap the car", "Walk to the Mistral with W A S D, then press E"));
    s.keep(car, "The Mistral");
    teo.goal = { x: -13, z: 20 };
    yield* s.goTo({ name: "The Strand", x: -1, z: -84 }, s.how("Hold Go, and steer with the left thumb", "Hold W, and steer with A and D"), { reach: 26, still: false });
    s.dismiss(teo);
    yield* s.say(Cast.Noa, "Same salt. Same seagulls. Same hole in the road.");
    s.objective = s.how("Turn around: hold the loop while you turn, it slides", "Turn around: hold Space while you turn, it slides");
    s.goal = curb("Marea Kitchen");
    let slid = 0;
    yield (dt) => {
        if (player.car && player.car.slip > 0.45 && player.car.speed > 5) slid += dt;
        s.progress = Math.min(1, slid / 0.8);
        return slid > 0.8 || player.z > 60;
    };
    s.progress = -1;
    if (slid > 0.8) yield* s.say(Cast.Noa, "There you are.");
    yield* s.goTo(curb("Marea Kitchen"), "Drive to Marea Kitchen", { reach: 8 });
    const ines = guestAt(s, Cast.Ines, "Marea Kitchen");
    ines.pose = Act.CrossArms;
    yield* s.goTo(at("Marea Kitchen"), "Get out and talk to Inés", { reach: 3 });
    yield* s.scene(function* () {
        s.shots.both(player, ines);
        yield* s.say(Cast.Ines, "You came by the beach. You always come by the beach.");
        s.shots.over(ines, player);
        yield* s.say(Cast.Noa, "Your letter said it was urgent.");
        s.shots.close(ines, player);
        yield* s.say(Cast.Ines, "A man named Crowe is buying the seafront, one frightened door at a time. Mine is next.");
        yield* s.say(Cast.Ines, "Eat something. Then I need somebody who isn't frightened.");
    });
}

function* houseRules(s: Stage): Script {
    const { player } = s, place = "Rum & Reef", ines = guestAt(s, Cast.Ines, "Marea Kitchen");
    yield* s.scene(function* () {
        s.shots.over(player, ines);
        yield* s.say(Cast.Ines, "Rum & Reef. Three of Crowe's men sit there all day and nobody else dares to.");
        s.shots.close(player, ines);
        yield* s.say(Cast.Noa, "So you want them to stand up.");
        s.shots.close(ines, player);
        yield* s.say(Cast.Ines, "No guns, Noa. It's a bar, not a war.");
    });
    yield* s.goTo(at(place), "Go to Rum & Reef", { reach: 14 });
    const men = [[2.2, -3], [2.6, 0.5], [2.0, 3.4]].map(([out, along]) => { const p = near(place, out, along); return s.foe(p.x, p.z, p.yaw, Weapon.Fists, 3.5); });
    yield* s.goTo(at(place), "Tell them the bar is closing", { reach: 5 });
    yield* s.say(Cast.Noa, "Last round, gentlemen. Somebody else wants the chairs.");
    for (const man of men) man.alert = 0;
    yield* s.defeat(men, s.how("Hold the hand to strike", "Hold F to strike"));
    s.game.combat.arsenal.give(Weapon.Bat, 0);
    yield* s.say(Cast.Noa, "They left an oar behind. Finders, keepers.");
    yield* s.goTo(at("Casa Flora"), "Inés left you a key: go to Casa Flora", { reach: 3 });
    yield* s.scene(function* () {
        const { x, z, yaw } = door("Casa Flora"), out = 7;
        s.shots.move(6, [x - Math.sin(yaw) * out, 1.4, z - 5], [x, 2.2, z], [x - Math.sin(yaw) * out, 2.4, z + 3], [x, 4, z], 0.8);
        yield s.lasts(0.8);
        yield* s.say(Cast.Ines, "(On the phone) Second floor, sea side. The bed is yours for as long as the building stands.");
        yield* s.say(Cast.Noa, "That's what I'm here for.");
    });
}

function* borrowedShine(s: Stage): Script {
    const { player, game } = s, teo = guestAt(s, Cast.Teo, "Salt & Steel");
    yield* s.scene(function* () {
        s.shots.both(player, teo);
        yield* s.say(Cast.Teo, "Meridian Trust keeps a Saeta in front of its door. Two hundred thousand, never past second gear.");
        s.shots.close(player, teo);
        yield* s.say(Cast.Noa, "That's cruelty.");
        s.shots.over(player, teo);
        yield* s.say(Cast.Teo, "Its navigator knows every address Crowe visits. Bring it here in one piece, I'll make it talk.");
    });
    const { carX, carZ, carYaw } = door("Meridian Trust"), car = s.car(7, carX, carZ, carYaw, SILVER);
    s.unless(() => (car.health < 0.45 ? "The Saeta is ruined. Teo won't stop crying." : null));
    s.keep(car, "The Saeta");
    yield* s.take(car, "Take the silver Saeta at Meridian Trust");
    game.heat.add(1, player.x, player.z); game.heat.add(1, player.x, player.z);
    yield* s.say(Cast.Noa, "It has an alarm. Of course it has an alarm.");
    yield* s.loseHeat("Lose the Coast Watch, and don't dent it");
    yield* s.goTo(curb("Salt & Steel"), "Bring the Saeta to Salt & Steel", { reach: 6, driving: true });
    yield* s.meanwhile(() => {
        game.fleet.repaint(car, [0.02, 0.23, 0.22], 2);
        car.repair();
        const p = near("Salt & Steel", 1.6, 0);
        game.place(p.x, p.z, p.yaw + Math.PI);
    });
    yield* s.scene(function* () {
        s.shots.over(player, teo);
        yield* s.say(Cast.Teo, "New paint, new plates, new name. The garage does that for anybody who pays: the Coast Watch looks for a color.");
        yield* s.say(Cast.Teo, "Forty doors on that list. And one address by the harbour that isn't a door at all.");
    });
}

export function guestAt(s: Stage, who: Cast, place: string): Guest {
    const p = near(place, 0.5, 1.5);
    return s.bring(who, p.x, p.z, p.yaw);
}

export const HOME: readonly Mission[] = [
    { id: "low-tide", title: "Low Tide", from: Cast.Teo, brief: "Teo waits on the Strand with your old car. Inés waits for both of you.", start: { name: "The Strand", x: -10.6, z: 32 }, pay: 200, play: lowTide },
    { id: "house-rules", title: "House Rules", from: Cast.Ines, brief: "Three men sit in a bar that isn't theirs. Ask them to leave.", start: at("Marea Kitchen"), pay: 400, gift: "Casa Flora, your home", play: houseRules },
    { id: "borrowed-shine", title: "Borrowed Shine", from: Cast.Teo, brief: "A car that knows every address Crowe visits is parked in front of Meridian Trust.", start: at("Salt & Steel"), pay: 900, play: borrowedShine }
];
