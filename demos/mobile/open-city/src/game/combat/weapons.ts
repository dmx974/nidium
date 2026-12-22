/*
 * What one can fight with. Data only: src/game/combat/combat.ts uses it, src/game/services.ts sells it.
 */
import { Held } from "../../gpu/person-record.ts";

export enum Weapon { Fists, Bat, Pistol, Smg, Shotgun }

export interface WeaponData {
    readonly name: string;
    /* Of ui-icon */
    readonly icon: string;
    readonly held: Held;
    /* Of one hit, of 100 */
    readonly damage: number;
    /* Meters */
    readonly reach: number;
    /* Seconds between two hits */
    readonly pause: number;
    /* Rounds it takes at once; 0: it needs none */
    readonly clip: number;
    /* Radians around where it's aimed, and how many go at once */
    readonly spread: number;
    readonly pellets: number;
    readonly price: number;
    readonly rounds: number;
    readonly roundsPrice: number;
}

export const WEAPONS: Readonly<Record<Weapon, WeaponData>> = {
    [Weapon.Fists]: { name: "Fists", icon: "ion-android-hand", held: Held.Nothing, damage: 14, reach: 1.7, pause: 0.45, clip: 0, spread: 0, pellets: 1, price: 0, rounds: 0, roundsPrice: 0 },
    [Weapon.Bat]: { name: "Oar", icon: "ion-hammer", held: Held.Bat, damage: 32, reach: 2.1, pause: 0.75, clip: 0, spread: 0, pellets: 1, price: 60, rounds: 0, roundsPrice: 0 },
    [Weapon.Pistol]: { name: "Tern 9", icon: "ion-pinpoint", held: Held.Pistol, damage: 26, reach: 60, pause: 0.26, clip: 12, spread: 0.012, pellets: 1, price: 350, rounds: 36, roundsPrice: 40 },
    [Weapon.Smg]: { name: "Wasp", icon: "ion-flash", held: Held.Smg, damage: 15, reach: 50, pause: 0.085, clip: 30, spread: 0.035, pellets: 1, price: 1400, rounds: 90, roundsPrice: 90 },
    [Weapon.Shotgun]: { name: "Breaker", icon: "ion-flame", held: Held.Shotgun, damage: 13, reach: 24, pause: 0.85, clip: 6, spread: 0.075, pellets: 7, price: 1900, rounds: 18, roundsPrice: 80 }
};

export const ALL_WEAPONS: readonly Weapon[] = [Weapon.Fists, Weapon.Bat, Weapon.Pistol, Weapon.Smg, Weapon.Shotgun];
export const isGun = (weapon: Weapon): boolean => WEAPONS[weapon].clip > 0;
