/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Starts the application: the store has the number of the frame, everything follows it */

import { nextTick } from "Reactive";
import { begin, run } from "../../../shared/meter.js";
import { STRIPS } from "../../shared/console.js";
import { useConsole } from "./store.ts";

begin();

const store = useConsole();

window.addEventListener("ready", () => {
    run((frame) => { store.show(frame); return nextTick(); }, store.setStats, { count: STRIPS });
});
