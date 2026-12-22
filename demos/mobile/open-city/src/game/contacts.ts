/*
 * The people one can call, once one knows them, and what they do for the player.
 */
import { MISSIONS } from "./story/story.ts";
import { Cast } from "./story/cast.ts";
import type { Game } from "./game.ts";

export interface Contact {
    readonly who: Cast;
    /* The mission after which they are in the phone; empty: from the start */
    readonly after: string;
    readonly offers: string;
    price(game: Game): number;
    /* What they answer, null: they can't now */
    call(game: Game): string | null;
}

const FLIGHT = 150, HINT = 25, LOOK_AWAY = 250;

export const CONTACTS: readonly Contact[] = [
    { who: Cast.Teo, after: "", offers: "Bring my car", price: () => 0, call: (game) => (game.deliver() ? "It's at the curb. I didn't race it. Much." : null) },
    {
        who: Cast.Ines, after: "low-tide", offers: "What now?", price: () => 0,
        call: (game) => {
            const { next } = game.story;
            if (!next || game.story.runs) return null;
            game.waypoint = { ...next.start, name: next.title };
            return `${next.brief} I marked it on your map.`;
        }
    },
    {
        who: Cast.Lio, after: "dead-air", offers: "Any bottle around?", price: () => HINT,
        call: (game) => {
            const { finds, player } = game;
            const left = finds.all.filter((_, k) => !finds.found.has(k)).sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
            if (!left.length) return null;
            game.waypoint = { ...left[0], name: "A bottle, says Lio" };
            return "A listener saw one of those bottles. It's on your map.";
        }
    },
    {
        who: Cast.Dalia, after: "wings-clipped", offers: "Fly me to my waypoint", price: () => FLIGHT,
        call: (game) => {
            const { waypoint, player } = game;
            if (!waypoint || game.story.runs || game.missions.job || game.cab.runs || game.heat.level > 0) return null;
            const { x, z } = waypoint;
            game.leaveFor(() => { game.waypoint = null; game.place(x, z, player.yaw); });
            return "Close your eyes. No, really, close them.";
        }
    },
    {
        who: Cast.Finch, after: "three-cracks", offers: "Look away", price: (game) => LOOK_AWAY * Math.max(1, game.heat.stars),
        call: (game) => {
            if (game.heat.level == 0) return null;
            game.heat.clear();
            return "For the fund of the sea wall. I never saw you.";
        }
    }
];

export const isKnown = (contact: Contact, done: ReadonlySet<string>): boolean => !contact.after || done.has(contact.after) || done.size == MISSIONS.length;
