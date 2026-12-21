/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Entry script of the default document (embed://default.nml): what nidium shows when it is
    given no application. A diagnostic dashboard of the runtime, laid out as the applications of
    demos/boilerplate are: this script, a store (store.ts), single file components (components/,
    pages/) and the layout in the NML.

    The files are named by their embed:// URL in the NML, and modules by their path from the root
    of src/Embed ("/default/src/store.ts"): the same names work when src/Embed is a directory
    (desktop) and when it is an image in the executable (iOS, packages).
*/

import type { DiagStore, Insets } from "./store.ts";
import type { Engine } from "./loop.ts";

const { useDiagStore } = require("./store.ts") as typeof import("./store.ts");
const { useEngine } = require("./loop.ts") as typeof import("./loop.ts");

const store: DiagStore = useDiagStore();
const engine: Engine = useEngine();

/* What the window says of itself, and says again when it changes */
function readWindow(): void {
    const insets = (window.safeAreaInsets || {}) as Partial<Insets>;

    store.$patch({
        width: window.innerWidth,
        height: window.innerHeight,
        pixelRatio: window.devicePixelRatio || 1,
        colorScheme: String(window.colorScheme || ""),
        insets: {
            top: insets.top || 0,
            right: insets.right || 0,
            bottom: insets.bottom || 0,
            left: insets.left || 0
        }
    });
    /* The layout follows, and the 3D view gets its size from it a frame or two later */
    engine.invalidate(4);
}

readWindow();

window.on("resize", readWindow);
window.on("safeareachange", readWindow);
window.on("colorschemechange", readWindow);

/*
    Fingers. The first one is the mouse, which is all the controls need. The panel of the controls
    scrolls up and down: a finger only scrolls along that axis, so that one that goes sideways
    on a slider drags it.
*/
const fingers = new Set<number>();

window.on("finger", (e: any) => {
    if (e.phase == "start") {
        e.pan = "y";
        fingers.add(e.id);
    } else if (e.phase == "end" || e.phase == "cancel") {
        fingers.delete(e.id);
    }
    if (store.fingers != fingers.size) {
        store.fingers = fingers.size;
    }
    if (!store.touched) {
        store.touched = true;
    }
});

/* The controls of the UI kit have the color of the scene */
watchEffect(() => {
    UI.setTheme({ primary: store.accentHex, ring: store.accentHex });
});

/* For the console and the tools that drive the application */
(globalThis as any).$diagnostics = { store, engine };
