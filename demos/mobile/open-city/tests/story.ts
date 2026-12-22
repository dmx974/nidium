/*
 * The story, told from its first scene to its last, by who is in a hurry.
 */
import type { Game } from "../src/game/game.ts";
import type { Actor } from "../src/game/actor.ts";
import { MISSIONS } from "../src/game/story/story.ts";
import { Bot } from "./bot.ts";
import { run } from "./game.ts";
import type { Report } from "./report.ts";

export function checkStory(game: Game, report: Report): void {
    const { story } = game, bot = new Bot(game, true), before = game.cash, walled: string[] = [];
    let people = 0;
    const done = watchArrivals(game, (who) => {
        people++;
        if (game.city.colliders.touch(who.x, who.z, 0.34, who.y)) walled.push(`${story.mission?.title} at ${who.x.toFixed(1)}, ${who.z.toFixed(1)}`);
    });
    for (const mission of MISSIONS) {
        const { won, seconds, reason, said } = bot.play(mission, 260);
        report(`"${mission.title}" can be played to its end`, won, `${seconds} s, ${said.length} lines${won ? "" : ", " + reason}`);
        if (!won) story.done.add(mission.id);
        run(game, 0.2);
    }
    done();
    report("nobody of the story stands in a wall", people > 20 && walled.length == 0, walled.join("; ") || `${people} people`);
    report("the story pays, and ends", game.cash > before + 8000 && story.next == null, `$${Math.round(game.cash - before)}`);
    story.done.clear();
    story.begin(MISSIONS[1]);
    run(game, 0.5);
    game.giveUp("A test.");
    report("a mission that is given up is lost, and waits", !story.runs && !story.inScene && story.next == MISSIONS[0] && story.stage.guests.length == 0);
}

/* Whoever the missions put somewhere, as they do it; what it gives ends that */
function watchArrivals({ story: { stage } }: Game, seen: (who: Actor) => void): () => void {
    const { bring, foe } = stage;
    stage.bring = (...given) => { const who = bring.apply(stage, given); seen(who); return who; };
    stage.foe = (...given) => { const who = foe.apply(stage, given); seen(who); return who; };
    return () => { stage.bring = bring; stage.foe = foe; };
}
