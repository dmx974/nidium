/*
 * The places one goes to: where they are is written here, the builders make what stands there. Who enters stands at
 * (x, z) in front of the door and looks at it (yaw); a car stops at (carX, carZ), along the curb as the traffic goes.
 */
import { PLAN, nodeX, nodeZ } from "./plan.ts";

export enum PlaceKind { Home, Garage, Clothes, Outfitter, Clinic, WatchHouse, Bar, Diner, Dock, Helipad, Office, Warehouse, Gas }

/* The side of its block a front looks to */
export enum Front { West, East }

export interface Place {
    readonly kind: PlaceKind;
    readonly name: string;
    readonly x: number; readonly z: number; readonly yaw: number;
    readonly carX: number; readonly carZ: number; readonly carYaw: number;
    /* The block it's in and the side of it, for the ones that are a lot of a block; -1 for the others */
    readonly i: number; readonly j: number; readonly front: Front;
    /* How wide its lot is */
    readonly wide: number;
}

/* The buildings of the blocks start after the sidewalk; the ones of Ocean Row leave room for a terrace */
const WALL = PLAN.RW + PLAN.WALK, YARD = 5.5;

/* A lot in a row: the block, the avenue its front looks to, and how far it is from the middle of the block */
function lot(kind: PlaceKind, name: string, i: number, j: number, front: Front, along: number, wide: number): Place {
    const z = nodeZ(j) + PLAN.PZ / 2 + along;
    if (front == Front.West) {
        const out = i == 0 ? WALL + YARD : WALL;
        return { kind, name, x: nodeX(i) + out - 1.1, z, yaw: Math.PI / 2, carX: nodeX(i) + PLAN.PARKING, carZ: z, carYaw: Math.PI, i, j, front, wide };
    }
    return { kind, name, x: nodeX(i + 1) - WALL + 1.1, z, yaw: -Math.PI / 2, carX: nodeX(i + 1) - PLAN.PARKING, carZ: z, carYaw: 0, i, j, front, wide };
}

/* What isn't in a row says its places itself */
function spot(kind: PlaceKind, name: string, at: readonly [number, number, number], car: readonly [number, number, number], i = -1, j = -1): Place {
    return { kind, name, x: at[0], z: at[1], yaw: at[2], carX: car[0], carZ: car[1], carYaw: car[2], i, j, front: Front.West, wide: 0 };
}

const EAST = Math.PI / 2, BAY_CURB = nodeX(PLAN.NX) + PLAN.PARKING;
/* The piers of the marina, one each 62 m */
const pier = (name: string, k: number): Place =>
    spot(PlaceKind.Dock, name, [PLAN.X1 + 3, -430 + k * 62, EAST], [BAY_CURB, -430 + k * 62, Math.PI]);
const gas = (name: string, i: number, j: number): Place => {
    const x = nodeX(i) + PLAN.PX / 2, z = nodeZ(j) + PLAN.PZ / 2;
    return spot(PlaceKind.Gas, name, [x + 15.4, z, EAST], [x - 9.2, z, 0], i, j);
};

export const PLACES: readonly Place[] = [
    lot(PlaceKind.Home, "Casa Flora", 0, 6, Front.West, 20, 20),
    lot(PlaceKind.Bar, "Rum & Reef", 0, 5, Front.West, 0, 18),
    lot(PlaceKind.Diner, "Marea Kitchen", 0, 8, Front.West, 0, 18),
    lot(PlaceKind.Clothes, "Tropico", 0, 7, Front.East, 0, 16),
    lot(PlaceKind.Garage, "Salt & Steel", 1, 6, Front.West, 0, 18),
    lot(PlaceKind.Diner, "Cafe Luna", 1, 3, Front.West, 0, 16),
    lot(PlaceKind.Outfitter, "Breakwater Outfitters", 2, 5, Front.West, 0, 16),
    lot(PlaceKind.Clinic, "Coral Clinic", 2, 6, Front.East, 0, 24),
    lot(PlaceKind.WatchHouse, "Coast Watch", 3, 9, Front.West, 0, 26),
    lot(PlaceKind.Diner, "Noodles", 4, 10, Front.West, 0, 15),
    pier("Pier Nine", 4),
    pier("Ferry landing", 12),
    /* A platform over the bay, between two piers */
    spot(PlaceKind.Helipad, "Bay helipad", [572, 97, EAST], [BAY_CURB, 97, Math.PI]),
    spot(PlaceKind.Office, "Meridian Trust", [380.9, 42, EAST], [nodeX(4) + PLAN.PARKING, 42, Math.PI], 4, 6),
    spot(PlaceKind.Warehouse, "Dockside 11", [474.4, 462, EAST], [nodeX(5) + PLAN.PARKING, 462, Math.PI], 5, 11),
    gas("Solana Fuel", 1, 2),
    gas("Bay Fuel", 4, 9)
];

/* The lots a block has to keep on one of its sides, in order */
export function lotsOf(i: number, j: number, front: Front): Place[] {
    return PLACES.filter((p) => p.wide > 0 && p.i == i && p.j == j && p.front == front).sort((a, b) => a.z - b.z);
}

export function placeAt(kind: PlaceKind, i: number, j: number): Place | undefined {
    return PLACES.find((p) => p.kind == kind && p.i == i && p.j == j);
}
