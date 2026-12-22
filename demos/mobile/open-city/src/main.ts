/*
 * Santa Coralina: an island to drive and walk in. The entry script: it tells the session what the window is and listens
 * to the keys. The rest is in the components and the modules.
 *
 *   --hour=0..24   --weather=clear|cloudy|rain   starts then        --selftest   checks the main features, then quits
 *   --free   the city without the first scene of the story
 */
import { onAir } from "./audio/stations.ts";
import { argument, hasFlag, numberArgument } from "./core/args.ts";
import { Weather } from "./game/clock.ts";
import type { ButtonName } from "./layout.ts";
import { useSession } from "./session.ts";
import { Page, Phase } from "./store.ts";

const session = useSession(), { store } = session;
const ESCAPE = 27, ENTER = 13, E = 69, M = 77, R = 82, U = 85, SPACE = 32, C = 67, V = 86, X = 88;

/* The keys that are buttons, on foot */
const PRESSES: Readonly<Record<number, ButtonName>> = { [SPACE]: "jump", [C]: "crouch", [V]: "aim", [X]: "weapon" };

/* The window, and what the system covers of it */
function readWindow(): void {
    const { top, right, bottom, left } = window.safeAreaInsets;
    store.$patch({ width: window.innerWidth, height: window.innerHeight, insets: { top, right, bottom, left } });
    session.resize();
}

session.saves = !hasFlag("selftest");
session.tells = !hasFlag("selftest") && !hasFlag("free");
readWindow();
window.on("resize", readWindow);
window.on("safeareachange", readWindow);

window.on("keydown", (e: { keyCode: number; repeat?: boolean }) => {
    if (store.phase != Phase.Playing) return;
    session.sound.start();
    const k = e.keyCode;
    if (k == ESCAPE || k == M) session.show(store.page == Page.None ? Page.Map : Page.None);
    else if (store.page == Page.None) {
        const button = PRESSES[k];
        if (store.scene) { if (k == SPACE || k == ENTER) session.press("skip"); }
        else if (k == E && !e.repeat) session.press("door");
        else if ((k == U || k == ENTER) && !e.repeat) session.use();
        else if (k == R && !e.repeat) session.tune((store.station + 1) % onAir(store.story).length);
        else if (button && !store.driving && !e.repeat) session.press(button);
        else session.keys.press(k);
    }
});
window.on("keyup", (e: { keyCode: number }) => session.keys.lift(e.keyCode));

UI.setTheme({ primary: "#ff8a5c", primaryForeground: "#1d0f0a", ring: "#ff8a5c" });

/* What the command line asks, once there is a city */
const opened = watch(() => store.phase, (phase: Phase) => {
    if (phase != Phase.Playing) return;
    opened();
    const weather = argument("weather", "");
    session.setHour(numberArgument("hour", store.hour));
    if (weather) session.setWeather(weather == "rain" ? Weather.Rain : weather == "cloudy" ? Weather.Cloudy : Weather.Clear);
});

/* For the console and the tools that drive the application */
Object.assign(globalThis, { $city: session });

window.on("ready", () => {
    const home = require("BackButton").show();
    /* The phone, the shops and the scenes have their own way out */
    if (home) watchEffect(() => { home.visible = store.page == Page.None && !store.scene; });
    if (hasFlag("selftest")) void import("../tests/selftest.ts").then((test) => test.selftest(session));
});
