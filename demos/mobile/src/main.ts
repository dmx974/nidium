/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Starts the home screen: the store follows the window (a phone that turns), the rest follows the store. */
import { useHomeStore } from "./store.ts";

const store = useHomeStore();

window.on("resize", () => store.followWindow());
window.on("safeareachange", () => store.followWindow());
store.followWindow();

/* The QR code of Tern, read by the camera of a phone, opens Tern: it reads the link itself */
function followLink(): void {
    if (window.openedURL.startsWith("nidium://tern/")) {
        document.run("messenger/index.nml");
    }
}

window.on("openurl", followLink);
window.on("ready", followLink);

if (process.argv.includes("--selftest")) {
    import("../tests/selftest.ts").then(({ selfTest }) => selfTest(store));
}
