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

if (process.argv.includes("--selftest")) {
    import("../tests/selftest.ts").then(({ selfTest }) => selfTest(store));
}
