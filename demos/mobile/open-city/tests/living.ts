/*
 * What one does between two missions: shops, a shift in a cab, letters in bottles, the people of the phone, the way on
 * the map, and what is kept of all of it.
 */
import { onAir } from "../src/audio/stations.ts";
import { CONTACTS, isKnown } from "../src/game/contacts.ts";
import type { Contact } from "../src/game/contacts.ts";
import type { Game } from "../src/game/game.ts";
import type { Progress } from "../src/game/profile.ts";
import { along, findRoute } from "../src/game/route.ts";
import { PAINTS } from "../src/game/services.ts";
import { Cast } from "../src/game/story/cast.ts";
import { CAB } from "../src/physics/car-types.ts";
import { PlaceKind } from "../src/world/places.ts";
import type { Place } from "../src/world/places.ts";
import { onRoad } from "../src/world/plan.ts";
import { DT, drive, place, run } from "./game.ts";
import type { Report } from "./report.ts";

export function checkLiving(game: Game, report: Report): void {
    const { traffic } = game, { wanted } = traffic, before = JSON.parse(JSON.stringify(game.progress())) as Progress;
    traffic.wanted = 0;
    game.heat.clear();
    checkShops(game, report);
    checkCab(game, report);
    checkFinds(game, report);
    checkPhone(game, report);
    checkRoute(report);
    checkKept(game, report);
    forget(game);
    game.restore({ ...before, jobs: [], fares: 0 });
    game.waypoint = null;
    traffic.wanted = wanted;
}

/* As in a new game */
function forget(game: Game): void {
    game.cash = 0;
    game.player.costume = 0;
    game.outfits.clear();
    game.finds.found.clear();
    game.story.done.clear();
    game.combat.arsenal.restore([]);
}

/* To its door, on foot: what the button there would open */
function visit(game: Game, kind: PlaceKind): Place | null {
    const where = game.city.places.find((other) => other.kind == kind)!;
    game.place(where.x, where.z, where.yaw);
    run(game, 0.1);
    return game.services.here;
}

function checkShops(game: Game, report: Report): void {
    const { services, player, combat, heat } = game;
    game.cash = 5000;
    const clothes = visit(game, PlaceKind.Clothes);
    report("clothes are bought once, and worn", clothes != null && services.buy(clothes, "wear:2") != "" && player.costume == 2 && game.cash == 4760 && services.offers(clothes)[2].price == 0);
    const shop = visit(game, PlaceKind.Outfitter);
    if (shop) {
        services.buy(shop, "armor");
        services.buy(shop, services.offers(shop).find((offer) => offer.id.startsWith("weapon:"))!.id);
    }
    report("a vest and a weapon are carried", player.vitals.armor == 100 && combat.arsenal.save().length > 0);
    game.cash = 3;
    report("who has no money gets nothing", shop != null && services.buy(shop, "weapon:2") == "" && game.cash == 3);
    game.cash = 5000;

    const garage = game.city.places.find((other) => other.kind == PlaceKind.Garage)!, car = drive(game, garage.carX, garage.carZ, garage.carYaw);
    car.health = 0.6;
    const here = services.here, repaired = here != null && services.buy(here, "repair") != "" && car.health == 1;
    heat.add(2, player.x, player.z);
    if (here) {
        services.buy(here, "paint:1");
        services.buy(here, "tune");
    }
    report("the garage repairs, tunes and paints", repaired && car.tuned > 1.1 && Math.abs(car.color[1] - PAINTS[1].color[1]) < 0.01);
    report("another color, and nobody looks for it anymore", heat.level == 0);
    player.released();
}

function checkCab(game: Game, report: Report): void {
    const { cab, player } = game, car = drive(game, 90, 60, 0, CAB), before = game.cash, can = cab.canStart(player);
    cab.start(player);
    for (let k = 0; k < 4 && cab.goal; k++) {
        place(car, cab.goal.x, cab.goal.z, 0);
        run(game, 0.3);
    }
    report("a shift in a cab: two guests, two fares", can && cab.streak == 2 && game.cash > before + 80, `$${game.cash - before}`);
    cab.stop();
    player.released();
}

function checkFinds(game: Game, report: Report): void {
    const { finds, player } = game;
    finds.found.clear();
    for (const { x, z } of finds.all) {
        player.put(x, z, 0);
        run(game, DT * 3);
    }
    report("every bottle can be picked up", finds.found.size == finds.all.length, `${finds.found.size} of ${finds.all.length}`);
}

const contact = (who: Cast): Contact => CONTACTS.find((other) => other.who == who)!;

function checkPhone(game: Game, report: Report): void {
    const { story, heat, player } = game;
    story.done.clear();
    report("nobody but Teo is in the phone at first", CONTACTS.filter((other) => isKnown(other, story.done)).length == 1);
    for (const id of ["wings-clipped", "three-cracks", "dead-air"]) story.done.add(id);
    report("who was helped is, and Undertow is on air", isKnown(contact(Cast.Dalia), story.done) && onAir([...story.done]).length == onAir([]).length + 1);
    game.place(-10.6, 60, 0);
    const brought = contact(Cast.Teo).call(game) != null, { lastCar } = game;
    report("Teo brings the car", brought && lastCar != null && Math.hypot(lastCar.x - player.x, lastCar.z - player.z) < 16);
    heat.add(3, player.x, player.z);
    report("Finch looks away", contact(Cast.Finch).call(game) != null && heat.level == 0);
    game.waypoint = { name: "Far", x: 380, z: 200 };
    const flies = contact(Cast.Dalia).call(game) != null;
    run(game, 5, {}, () => !game.leaving);
    report("Dalia flies there", flies && Math.hypot(player.x - 380, player.z - 200) < 4);
}

function checkRoute(report: Report): void {
    const route = findRoute(-10, 40, 470, -300);
    let off = 0, dots = 0, length = 0;
    for (const { x, z } of along(route, 12)) {
        dots++;
        if (!onRoad(x, z)) off++;
    }
    for (let k = 1; k < route.length; k++) length += Math.hypot(route[k].x - route[k - 1].x, route[k].z - route[k - 1].z);
    report("the way on the map follows the roads", off < dots * 0.12 && length < 1.15 * (480 + 340), `${length.toFixed(0)} m, ${off} of ${dots} points off`);
}

/* As the file has it */
function checkKept(game: Game, report: Report): void {
    game.cash = 1234;
    const written = (): string => JSON.stringify({ ...game.progress(), jobs: [], fares: 3 }), kept = written();
    forget(game);
    game.restore(JSON.parse(kept) as Progress);
    run(game, 0.1);
    report("what is saved comes back, at home", written() == kept && game.services.here?.kind == PlaceKind.Home, `${kept.length} characters`);
}
