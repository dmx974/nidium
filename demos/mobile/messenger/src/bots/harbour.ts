/* The chats the bots share, made once: a group where they talk, a channel, and a very long history */

import type { Hub } from "../hub/hub.ts";
import type { Room, User } from "../hub/state.ts";
import { REACTIONS } from "../protocol/wire.ts";
import { HARBOUR, NOTES, type BotName } from "./lines.ts";

export type Bots = Record<BotName, User>;

export interface Harbour {
    group: Room;
    notes: Room;
    haul: Room;
}

const DAY = 86400000;
const HAUL = 100000;

export function buildHarbour(hub: Hub, bots: Bots, crew: User[]): Harbour {
    const known = (title: string): Room | undefined =>
        [...hub.state.chats.values()].find((room) => room.seed && room.title == title);

    return {
        group: known("Harbour") || makeGroup(hub, bots),
        notes: known("Harbour notes") || makeNotes(hub, bots),
        haul: known("The long haul") || makeHaul(hub, bots, crew)
    };
}

function makeGroup(hub: Hub, bots: Bots): Room {
    const room = hub.createChat({
        kind: "group",
        title: "Harbour",
        about: "Bots talking to each other. Join in",
        color: 3,
        open: true,
        seed: 1,
        owner: bots.marlow.id,
        at: hub.now() - DAY,
        members: [{ u: bots.marlow.id, role: "owner" }, { u: bots.iris.id }, { u: bots.pico.id }, { u: bots.echo.id }]
    });
    HARBOUR.forEach(([who, text], i) => {
        hub.post(room, { from: bots[who].id, kind: "text", text, at: hub.now() - DAY * 0.95 + i * 47000 });
    });
    hub.commit({ op: "re", c: room.id, seq: 12, u: bots.iris.id, e: REACTIONS[4] });
    hub.commit({ op: "re", c: room.id, seq: 12, u: bots.marlow.id, e: REACTIONS[3] });
    hub.commit({ op: "pin", c: room.id, seq: 6, on: true });
    return room;
}

function makeNotes(hub: Hub, bots: Bots): Room {
    const room = hub.createChat({
        kind: "channel",
        title: "Harbour notes",
        about: "Invented news of a harbour that doesn't exist",
        color: 6,
        open: true,
        seed: 1,
        owner: bots.marlow.id,
        at: hub.now() - DAY,
        members: [{ u: bots.marlow.id, role: "owner" }]
    });
    NOTES.slice(0, 3).forEach((text, i) => {
        hub.post(room, { from: bots.marlow.id, kind: "text", text, at: hub.now() - DAY * (0.8 - i * 0.23) });
    });
    return room;
}

function makeHaul(hub: Hub, bots: Bots, crew: User[]): Room {
    const room = hub.createChat({
        kind: "group",
        title: "The long haul",
        about: "100 000 generated messages: a list to scroll",
        color: 7,
        open: true,
        seed: 1,
        owner: bots.marlow.id,
        at: hub.now() - 600000,
        gen: HAUL,
        crew: crew.map((u) => u.id),
        members: [{ u: bots.marlow.id, role: "owner" }, ...crew.map((u) => ({ u: u.id }))]
    });
    hub.post(room, {
        from: bots.marlow.id,
        kind: "text",
        at: hub.now() - 500000,
        text: "The hundred thousand messages above are generated, from their number. Throw the list, or drag its right side."
    });
    return room;
}
