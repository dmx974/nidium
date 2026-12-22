/*
 * An arrest while the phone is open: it stops the time of it as it stops the rest.
 */
import type { Session } from "../src/session.ts";
import { Page } from "../src/store.ts";
import { until, wait } from "./report.ts";
import type { Report } from "./report.ts";

export async function checkArrest(session: Session, report: Report): Promise<void> {
    const { store } = session, game = session.game!, { heat, player, scene } = game;
    game.place(-10.6, 34, Math.PI);
    heat.add(1, player.x, player.z); heat.add(2, player.x, player.z);
    await wait(300);
    session.show(Page.Map);
    const { time } = scene, { level } = heat;
    await wait(700);
    report("the phone stops a pursuit", scene.time == time && heat.level == level && heat.stars > 0, `${heat.stars} stars`);
    session.show(Page.None);
    report("who stands still is detained", await until(() => game.leaving, 40000));
    await wait(300);
    session.show(Page.Map);
    const { fade } = scene, { cash } = game;
    await wait(2500);
    report("the phone stops an arrest", game.leaving && scene.fade == fade && game.cash == cash, `light ${fade.toFixed(2)}`);
    session.show(Page.None);
    report("and it goes on after", await until(() => !game.leaving && scene.fade == 1, 6000) && heat.stars == 0 && store.page === Page.None && game.cash < cash, `$${cash - game.cash}`);
}
