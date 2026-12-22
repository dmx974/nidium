/*
 * The jobs of the island: who asks, where, and for how much. Data only: src/game/missions.ts plays them.
 */
import { Shape } from "../physics/car-types.ts";
import { PLAN, nodeX, nodeZ } from "../world/plan.ts";

export enum JobKind { Delivery, Race, Chase, Fares }

export interface Place { readonly name: string; readonly x: number; readonly z: number }

export interface Job {
    readonly id: string;
    readonly story: false;
    readonly kind: JobKind;
    readonly title: string;
    readonly from: string;
    readonly brief: string;
    readonly done: string;
    readonly pay: number;
    /* What it's done with, when it isn't something on wheels */
    readonly craft?: Shape;
    /* Where it starts: by the curb that has no parked cars */
    readonly start: Place;
    readonly stops: readonly Place[];
    /* Seconds given for each stop, or for all of it */
    readonly time: number;
}

const CURB = PLAN.RW - 2.2, BAY = nodeX(PLAN.NX) + CURB;
/* On the right lane of an avenue going +z, or of the last street */
const row = (name: string, z: number): Place => ({ name, x: -CURB, z });
const bay = (name: string, z: number): Place => ({ name, x: BAY, z });
const buoy = (x: number, z: number): Place => ({ name: "Buoy", x, z });
/* Between the huts and the water, where nothing stands */
const beach = (name: string, z: number): Place => ({ name, x: -68, z });
const crossing = (i: number, j: number): Place => ({ name: "Checkpoint", x: nodeX(i), z: nodeZ(j) });

export const JOBS: readonly Job[] = [
    {
        story: false, id: "cold-chain", kind: JobKind.Delivery, title: "Cold Chain", from: "Marea Kitchen",
        brief: "Three kitchens, one crate of ice each. It melts, so do they.", done: "Still frozen. You're hired for the summer.", pay: 450,
        start: row("Marea Kitchen", 196), stops: [row("Hotel Marisol", -286), bay("Pier Nine", -190), row("The Reef", 160)], time: 62
    },
    {
        story: false, id: "strand-sprint", kind: JobKind.Race, title: "Strand Sprint", from: "Teo Marsh",
        brief: "Ten corners, two rivals, no rules about paint.", done: "They saw your tail lights and nothing else.", pay: 1200,
        start: row("Lifeguard hut 6", 78),
        stops: [crossing(0, 5), crossing(0, 3), crossing(1, 3), crossing(1, 1), crossing(3, 1), crossing(3, 4), crossing(5, 4), crossing(5, 7), crossing(2, 7), crossing(0, 7)],
        time: 210
    },
    {
        story: false, id: "paper-tide", kind: JobKind.Chase, title: "Paper Tide", from: "Harbor office",
        brief: "A gray Mistral left with our ledger. Stay on its bumper until it gives up.", done: "Every page is there. Some of them even make sense.", pay: 1600,
        start: bay("Harbor office", 60), stops: [], time: 240
    },
    {
        story: false, id: "last-ferry", kind: JobKind.Fares, title: "Last Ferry", from: "Coral Cabs",
        brief: "Two guests, two bags, one boat that won't wait.", done: "Five stars, and a wet handshake.", pay: 380,
        start: row("Lifeguard hut 9", 258), stops: [bay("Ferry landing", 330), row("Hotel Estrella", 20)], time: 58
    },
    {
        story: false, id: "night-noodles", kind: JobKind.Delivery, title: "Night Noodles", from: "Noodles",
        brief: "Four bowls, four doors, no lids.", done: "Not one drop. Are you even human?", pay: 520,
        start: { name: "Noodles", x: nodeX(4) - CURB, z: 392 }, stops: [bay("Boat 12", 200), { name: "Clinic night shift", x: nodeX(3) - CURB, z: 60 }, row("Hotel Lucero", -120), row("Hut 3", 160)], time: 58
    },
    {
        story: false, id: "bay-loop", kind: JobKind.Race, title: "Bay Loop", from: "Lio, Undertow",
        brief: "The long way round the island. The loser buys the records.", done: "I'll play your favourite. All night.", pay: 1700,
        start: { name: "Bay Drive", x: nodeX(PLAN.NX) - CURB, z: -30 },
        stops: [crossing(6, 3), crossing(6, 1), crossing(4, 1), crossing(4, 3), crossing(2, 3), crossing(2, 8), crossing(4, 8), crossing(4, 11), crossing(6, 11), crossing(6, 6)],
        time: 240
    },
    {
        story: false, id: "blue-lap", kind: JobKind.Race, title: "Blue Lap", from: "Pier Nine", craft: Shape.Boat,
        brief: "Ten buoys, one boat, no brakes. Take the Marea at the pier.", done: "The harbour master pretended not to see it.", pay: 1100,
        start: buoy(652, -160),
        stops: [buoy(715, -300), buoy(700, -480), buoy(820, -560), buoy(900, -360), buoy(800, -120), buoy(720, 60), buoy(760, 240), buoy(700, 330), buoy(690, 120), buoy(660, -90)],
        time: 135
    },
    {
        story: false, id: "sky-mail", kind: JobKind.Delivery, title: "Sky Mail", from: "Bay helipad", craft: Shape.Heli,
        brief: "Three parcels, no doors. Land softly, there are eggs in one of them.", done: "All twelve eggs. Nobody has ever done that.", pay: 1500,
        start: beach("Strand landing", -60), stops: [{ name: "Bay helipad", x: 575.5, z: 97 }, beach("North beach", -390), beach("South beach", 330)], time: 60
    }
];
