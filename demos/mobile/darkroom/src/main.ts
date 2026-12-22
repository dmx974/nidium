/* Darkroom starts here: the engine, the size of the window, the way home. */
import { start } from "./editor/controller.ts";
import { useStore } from "./store.ts";
import { selftest } from "../tests/selftest.ts";

const store = useStore();

function measure(): void {
    store.width = window.innerWidth;
    store.height = window.innerHeight;
    const { top, right, bottom, left } = window.safeAreaInsets;
    store.insets = { top, right, bottom, left };
}

window.on("resize", measure);
window.on("safeareachange", measure);
measure();

if (process.argv.includes("--selftest")) {
    selftest();
} else {
    start().catch((error: Error) => {
        console.log("Darkroom: " + error.message + "\n" + error.stack);
        store.say(error.message);
    });
    nextRender(() => {
        const home = require("BackButton").show();
        /* The editor has its own way back, to the library */
        if (home) {
            watchEffect(() => { home.visible = store.screen == "gallery"; });
        }
    });
}
