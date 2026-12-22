/*
 * AERIE : a glass marble above the clouds. The entry script : it tells the session what the window is, and
 * listens to the keys of a desktop. Everything else is in the components and the modules.
 *
 *   --level=N   starts in level N (1 to 12, 13 : the endless way)     --bot   a computed player plays it
 *   --selftest  checks the levels, the physics and the screens, then quits
 */

import { useSession } from "./session.ts";
import { Bot } from "../tests/bot.ts";
import { THEMES } from "./render/themes.ts";

const session = useSession();
const store = session.store;

/* The window, and what the system covers of it */
function readWindow(): void {
    const { top, right, bottom, left } = window.safeAreaInsets;
    store.$patch({ width: window.innerWidth, height: window.innerHeight, insets: { top, right, bottom, left } });
    session.stage.resize(window.innerWidth, window.innerHeight);
}

readWindow();
window.on("resize", readWindow);
window.on("safeareachange", readWindow);

/* Arrows roll, space jumps (or goes on), R restarts, Escape pauses */
window.on("keydown", (e: { keyCode: number }) => {
    const k = e.keyCode, screen = store.screen;
    if (k >= 37 && k <= 40) session.keys.add(k);
    if (screen === "map" && (k === 37 || k === 39)) session.select(store.selected + (k === 39 ? 1 : -1));
    if (k === 32) {
        if (screen === "play") session.jump();
        else if (screen === "title") session.showMap();
        else if (screen === "map" && store.open) session.start(store.selected);
        else if (screen === "pause") session.resume();
        else if (screen === "finish") session.next();
    }
    if (k === 82 && screen === "play") session.restart();
    if (k === 27 || k === 80) {
        if (screen === "pause") session.resume();
        else session.pause();
    }
    session.stage.kick();
});
window.on("keyup", (e: { keyCode: number }) => session.keys.delete(e.keyCode));

/* The controls of the UI kit have the color of the world */
watchEffect(() => {
    UI.setTheme({ primary: THEMES[store.theme].accent, primaryForeground: "#1a1026" });
});

if (process.argv.includes("--bot")) {
    let bot: Bot | null = null;
    session.level.autoplay = (run) => {
        if (bot?.sim !== run.sim) bot = new Bot(run.sim);
        bot.think();
        return { x: bot.tx, z: bot.tz };
    };
}

/* For the console and the tools that drive the application */
(globalThis as unknown as Record<string, unknown>).$aerie = session;

require("BackButton").show();

if (process.argv.includes("--selftest")) import("../tests/selftest.ts").then((test) => test.selftest(session));
