/*
 * --selftest: the modules that need no window, then the game played by numbers, faster than it runs, then the
 * application itself with fingers, pages and sizes. Nothing is saved and nothing is heard.
 */
import type { Session } from "../src/session.ts";
import { Phase } from "../src/store.ts";
import { checkAccidents } from "./accidents.ts";
import { checkArrest } from "./arrest.ts";
import { checkGame } from "./game.ts";
import { checkInterface } from "./interface.ts";
import { checkLiving } from "./living.ts";
import { checkModules } from "./modules.ts";
import { checkPlaces } from "./places.ts";
import { failures, report, until, verdict } from "./report.ts";
import { checkStory } from "./story.ts";

export async function selftest(session: Session): Promise<void> {
    const { store } = session;
    session.saves = false;
    session.set({ muted: true });
    try {
        await until(() => store.phase != Phase.Loading, 60000);
        report("the island is made and drawn", store.phase == Phase.Playing, store.phase == Phase.Failed ? store.step : store.resolution);
        if (store.phase == Phase.Playing) {
            checkModules(report);
            checkPlaces(session.game!, report);
            checkGame(session.game!, report);
            checkAccidents(session.game!, report);
            checkLiving(session.game!, report);
            checkStory(session.game!, report);
            await checkInterface(session, report);
            await checkArrest(session, report);
        }
    } catch (error) {
        report("nothing throws", false, (error as Error).stack || String(error));
    }
    console.log(verdict());
    /* The code tells a script what the last line says */
    process.exit(failures() ? 1 : 0);
}
