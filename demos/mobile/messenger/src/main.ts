/*
    Tern, a messenger. What starts it: the window goes to the store, the route to the conversation, the colors to the UI kit
    and to the bar of the system. The person who was connected the last time is again.
*/

import "./composer/message-field.ts";
import BackButton from "BackButton";
import { allowSounds } from "./audio/sounds.ts";
import { useConversation } from "./conversation.ts";
import { kitTheme } from "./design/palette.ts";
import { launch } from "./launch.ts";
import { followLinks } from "./links.ts";
import { useAppRouter } from "./router.ts";
import { useSession } from "./session.ts";
import { keepSettings } from "./settings.ts";
import { useAppStore } from "./store.ts";

const store = useAppStore(), session = useSession();
store.resize();
keepSettings(store, session.storage);

watchEffect(() => {
    UI.setTheme(kitTheme(store.palette));
    /* The text of the bar of the system is over the page, or over a picture */
    window.statusBarText = store.isDark || store.viewer ? "light" : "dark";
});

window.on("ready", () => {
    const conversation = useConversation(), router = useAppRouter();
    for (const event of ["resize", "safeareachange", "colorschemechange"]) {
        window.on(event, () => store.resize());
    }
    window.on("mousedown", allowSounds);
    watch(() => router.params.value.id || "", (id: string) => conversation.show(id));

    if (launch.nick) {
        store.$patch({ nick: launch.nick, mode: "server" });
    }
    if (launch.server) {
        store.server = launch.server;
    }
    if (store.mode != "none") {
        session.enter(store.mode);
    }

    followLinks(session, store);
    /* The screens over the list have their own way back, at the same place */
    const leave = BackButton.show();
    store.canLeave = !!leave;
    watchEffect(() => {
        const page = router.name.value || "chats";
        if (leave) {
            leave.visible = !store.viewer && (store.mode == "none" || page == "chats" || (store.isWide && page == "chat"));
        }
    });

    if (launch.isTest) {
        setTimeout(() => void import("../tests/selftest.ts").then((test) => test.run()), 600);
    }
});
