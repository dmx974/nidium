/*
 * Which of the round buttons are there now: what can be done where the player is.
 */
import type { ButtonName } from "./layout.ts";
import { Shape } from "./physics/car-types.ts";
import { Page } from "./store.ts";
import type { GameStore } from "./store.ts";

export function showsButton(store: GameStore, name: ButtonName): boolean {
    const { driving } = store;
    if (store.page != Page.None) return false;
    if (store.scene || name == "skip") return store.scene && name == "skip";
    if (name == "menu") return true;
    if (name == "use") return store.service != null;
    if (!store.showsPads) return false;
    if (name == "door") return driving || store.canEnter;
    if (name == "drift") return driving && (store.craft == Shape.Car || store.craft == Shape.Bike);
    if (name == "go" || name == "brake" || name == "horn") return driving;
    return !driving && (store.carries || (name != "weapon" && name != "aim"));
}
