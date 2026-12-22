/* Starts the application: what the window says goes in the store, then the sources are asked */

import { useNewsroom } from "./feed/newsroom.ts";
import { useFeedStore } from "./store.ts";
import { flag } from "./util/options.ts";
import { ACCENT, FONT } from "./util/theme.ts";

const store = useFeedStore();

function followWindow(): void {
    store.$patch({
        width: window.innerWidth,
        height: window.innerHeight,
        insets: { ...window.safeAreaInsets }
    });
}

UI.setTheme({
    primary: ACCENT, primaryForeground: "#1a1206", ring: ACCENT, popover: "#14151b", fontFamily: FONT, fontFamilyStrong: FONT
});
followWindow();
window.on("resize", followWindow);
window.on("safeareachange", followWindow);

window.addEventListener("ready", () => {
    /* The way back to a home screen that ran this demo: nothing without one */
    require("BackButton").show();
    /* The self test starts it with sources of its own (tests/selftest.ts) */
    if (!flag("selftest")) useNewsroom().start();
});
