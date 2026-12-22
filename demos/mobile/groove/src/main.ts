/*
    Groove, a pocket groovebox. What starts it: the size and the safe area of the window go to the
    store, the tables of the oscillators are computed once the first picture is up, and the button
    that goes back to the home screen is shown when it was run from there.
*/
import { useGroove } from "./store.ts";
import { prepareWaves } from "./audio/session.ts";
import { blockSurfaces } from "./ui/fingers.ts";

PluginUI.theme = "black";

window.on("ready", () => {
    const store = useGroove();
    const follow = () => store.resize(window.innerWidth, window.innerHeight, window.safeAreaInsets);
    window.on("resize", follow);
    window.on("safeareachange", follow);
    follow();
    watch(() => store.library, (open: boolean) => blockSurfaces(open), { immediate: true });
    require("BackButton").show();
    setTimeout(prepareWaves, 400);
    if (process.argv.includes("--selftest")) setTimeout(() => require("../tests/selftest.ts").run(), 800);
});
