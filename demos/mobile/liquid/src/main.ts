/* Starts the application. src/session.ts links the interface (components/, store.ts) to the matter (engine/, worlds/). */
import { options } from "./engine/options.ts";
import { useSession } from "./session.ts";

window.on("ready", () => {
    useSession().start();
    require("BackButton").show();
    if (options.selftest) {
        import("../tests/selftest.ts").then((test) => test.run());
    }
});
