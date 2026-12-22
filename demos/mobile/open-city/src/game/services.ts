/*
 * What money buys, at the doors of the city: a garage, clothes, weapons, a doctor, something to eat, a bed.
 */
import { CAR_TYPES } from "../physics/car-types.ts";
import type { Car } from "../physics/car.ts";
import { PlaceKind } from "../world/places.ts";
import type { Place } from "../world/places.ts";
import { ALL_WEAPONS, WEAPONS, Weapon, isGun } from "./combat/weapons.ts";
import type { Game } from "./game.ts";

export interface Offer {
    readonly id: string;
    readonly name: string;
    readonly hint: string;
    readonly icon: string;
    readonly price: number;
    /* A paint, or a cloth */
    readonly color?: string;
    readonly able: boolean;
}

/* How it's called when one is in front of it */
export const SERVICE: Partial<Record<PlaceKind, { action: string; icon: string; motto: string }>> = {
    [PlaceKind.Garage]: { action: "Garage", icon: "ion-wrench", motto: "Teo asks no questions. He does answer them." },
    [PlaceKind.Clothes]: { action: "Clothes", icon: "ion-tshirt-outline", motto: "Linen, leather, and one very loud shirt." },
    [PlaceKind.Outfitter]: { action: "Shop", icon: "ion-ios-locked", motto: "For boats, bears and bad evenings." },
    [PlaceKind.Clinic]: { action: "Clinic", icon: "ion-medkit", motto: "They remember your face. And your blood type." },
    [PlaceKind.Bar]: { action: "Drink", icon: "ion-wineglass", motto: "Without alcohol, without Crowe's men." },
    [PlaceKind.Diner]: { action: "Eat", icon: "ion-fork", motto: "Eat something, then save the world." },
    [PlaceKind.Home]: { action: "Home", icon: "ion-home", motto: "Second floor, sea side." },
    [PlaceKind.Gas]: { action: "Service", icon: "ion-wrench", motto: "Water, air, chewing gum." }
};

interface Paint { readonly name: string; readonly color: readonly [number, number, number]; readonly css: string; readonly finish: number }
export const PAINTS: readonly Paint[] = [
    { name: "Coral", color: [0.62, 0.10, 0.045], css: "#d5633f", finish: 0 }, { name: "Lagoon", color: [0.02, 0.23, 0.22], css: "#1f8783", finish: 2 },
    { name: "Midnight", color: [0.012, 0.02, 0.06], css: "#1a2546", finish: 0 }, { name: "Pearl", color: [0.72, 0.70, 0.66], css: "#e4ded4", finish: 2 },
    { name: "Mango", color: [0.75, 0.32, 0.03], css: "#e79a2c", finish: 0 }, { name: "Orchid", color: [0.34, 0.07, 0.34], css: "#9a4a9a", finish: 2 },
    { name: "Slate", color: [0.06, 0.065, 0.07], css: "#45484c", finish: 1 }, { name: "Palm", color: [0.04, 0.20, 0.07], css: "#35794a", finish: 1 }
];

interface Outfit { readonly name: string; readonly price: number; readonly css: string }
export const OUTFITS: readonly Outfit[] = [
    { name: "Linen and jeans", price: 0, css: "#e8dfce" }, { name: "Tank and shorts", price: 60, css: "#c9d3d8" }, { name: "Coral bomber", price: 240, css: "#e0704d" },
    { name: "Grey suit", price: 520, css: "#7c838c" }, { name: "Rider's leather", price: 460, css: "#3a322e" }, { name: "Tracksuit", price: 150, css: "#3f7fc2" },
    { name: "The loud shirt", price: 90, css: "#e7a13a" }, { name: "Night watch", price: 380, css: "#22242a" }
];

const PAINT = 200, REPAIR = 120, TUNE = 900, BEST = 1.35, ARMOR = 250, DOCTOR = 60;

export class Services {
    constructor(private readonly game: Game) {}

    /* What is in front of the player, on foot at the door or in a car at the curb */
    get here(): Place | null {
        const { player, city, heat } = this.game, { car } = player;
        if (player.boards || player.isDown || (heat.level > 0 && heat.seen)) return null;
        for (const place of city.places) {
            if (!SERVICE[place.kind]) continue;
            const cars = place.kind == PlaceKind.Garage || place.kind == PlaceKind.Gas;
            if (car ? cars && car.speed < 4 && Math.hypot(car.x - place.carX, car.z - place.carZ) < 6 : Math.hypot(player.x - place.x, player.z - place.z) < 2.6) return place;
        }
        return null;
    }

    offers(place: Place): Offer[] {
        switch (place.kind) {
            case PlaceKind.Garage: return this.garage();
            case PlaceKind.Clothes: return this.clothes();
            case PlaceKind.Outfitter: return this.outfitter();
            case PlaceKind.Home: return this.home();
            case PlaceKind.Gas: return [this.repair(REPAIR * 1.5), snack("water", "Cold water", "Takes 20 off a bad day", 4)];
            case PlaceKind.Clinic: return [{ id: "doctor", name: "See the doctor", hint: "As good as new", icon: "ion-medkit", price: DOCTOR, able: this.game.player.vitals.health < 100 }];
            case PlaceKind.Bar: return [snack("mango", "Mango soda", "20 health, 2 umbrellas", 9), snack("plate", "Reef plate", "Swimming this morning", 24)];
            case PlaceKind.Diner: return [snack("water", "Coconut water", "20 health", 6), snack("plate", place.name == "Noodles" ? "Night noodles" : "Plate of the day", "All of your health", 18)];
            default: return [];
        }
    }

    /* What is said about it; empty when it can't be */
    buy(place: Place, id: string): string {
        const { game } = this, offer = this.offers(place).find((other) => other.id == id);
        if (!offer || !offer.able || game.cash < offer.price) return "";
        game.cash -= offer.price;
        return this.give(id) || `${offer.name}. Good choice.`;
    }

    private give(id: string): string {
        const { game } = this, { player, combat, heat } = game, { vitals } = player, [what, which] = id.split(":"), k = Number(which), car = this.car;
        switch (what) {
            case "repair": car?.repair(); return "Not a scratch. Try to keep it that way.";
            case "tune": if (car) car.tuned = Math.min(BEST, car.tuned + 0.175); return "It breathes better. So will you.";
            case "paint":
                if (car) game.fleet.repaint(car, PAINTS[k].color, PAINTS[k].finish);
                if (heat.level > 0) { heat.clear(); return `${PAINTS[k].name}. The Coast Watch looks for another color.`; }
                return `${PAINTS[k].name}. It suits you.`;
            case "keep": if (car) game.keep(car); return "It will wait for you here.";
            case "wear": player.costume = k; game.outfits.add(k); return `${OUTFITS[k].name}.`;
            case "weapon": combat.arsenal.give(k as Weapon, WEAPONS[k as Weapon].rounds); combat.arsenal.select(k as Weapon); return `${WEAPONS[k as Weapon].name}. Point it away from yourself.`;
            case "rounds": combat.arsenal.give(k as Weapon, WEAPONS[k as Weapon].rounds); return "";
            case "armor": vitals.armor = 100; return "It takes two thirds of what hits you.";
            case "doctor": case "plate": player.heal(100); return "";
            case "water": case "mango": player.heal(20); return "";
            case "sleep": game.sleep(); return "";
            default: return "";
        }
    }

    private get car(): Car | null { return this.game.player.car ?? this.game.lastCar; }

    private repair(price: number): Offer {
        const { car } = this;
        return { id: "repair", name: "Repair", hint: car ? `${car.type.name}, ${Math.round(car.health * 100)} %` : "Come back with a car", icon: "ion-wrench", price, able: car != null && (car.health < 1 || car.damage.some((d) => d > 0)) };
    }

    private garage(): Offer[] {
        const { car } = this, able = car != null;
        return [
            this.repair(REPAIR),
            { id: "tune", name: "Engine and tires", hint: car ? `Now ${Math.round((car.tuned - 1) * 100)} % over stock` : "Come back with a car", icon: "ion-flash", price: TUNE, able: car != null && car.tuned < BEST - 0.01 },
            ...PAINTS.map((paint, k) => ({ id: "paint:" + k, name: paint.name, hint: ["Metallic", "Matt", "Pearl"][paint.finish], icon: "ion-paintbucket", price: PAINT, color: paint.css, able }))
        ];
    }

    private clothes(): Offer[] {
        const { outfits, player } = this.game;
        return OUTFITS.map((outfit, k) => ({ id: "wear:" + k, name: outfit.name, hint: player.costume == k ? "You wear it" : outfits.has(k) ? "Yours" : "New", icon: "ion-tshirt-outline", price: outfits.has(k) ? 0 : outfit.price, color: outfit.css, able: player.costume != k }));
    }

    private outfitter(): Offer[] {
        const { player, combat } = this.game, list: Offer[] = [{ id: "armor", name: "Vest", hint: `${Math.round(player.vitals.armor)} of 100`, icon: "ion-ios-locked", price: ARMOR, able: player.vitals.armor < 99 }];
        for (const weapon of ALL_WEAPONS) {
            if (weapon == Weapon.Fists) continue;
            const data = WEAPONS[weapon], has = combat.arsenal.has(weapon);
            if (!has) list.push({ id: "weapon:" + weapon, name: data.name, hint: isGun(weapon) ? `${data.rounds} rounds with it` : "Never runs out", icon: data.icon, price: data.price, able: true });
            else if (isGun(weapon)) list.push({ id: "rounds:" + weapon, name: `${data.name}, rounds`, hint: `${data.rounds} of them`, icon: data.icon, price: data.roundsPrice, able: true });
        }
        return list;
    }

    private home(): Offer[] {
        const { outfits, player, lastCar } = this.game, near = lastCar != null && Math.hypot(lastCar.x - player.x, lastCar.z - player.z) < 30;
        return [
            { id: "sleep", name: "Sleep", hint: "Until eight, and everything is saved", icon: "ion-ios-moon", price: 0, able: this.game.heat.level == 0 && !this.game.story.runs },
            { id: "keep", name: "Keep this car", hint: near && lastCar ? CAR_TYPES[lastCar.typeIndex].name : "Park one in front of the house", icon: "ion-model-s", price: 0, able: near },
            ...[...outfits].sort().map((k) => ({ id: "wear:" + k, name: OUTFITS[k].name, hint: player.costume == k ? "You wear it" : "In the wardrobe", icon: "ion-tshirt-outline", price: 0, color: OUTFITS[k].css, able: player.costume != k }))
        ];
    }
}

function snack(id: string, name: string, hint: string, price: number): Offer {
    return { id, name, hint, icon: "ion-coffee", price, able: true };
}
