/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Starts the application: one move of the store per frame */

import { nextTick } from "Reactive";
import { run } from "../../../shared/meter.js";
import { useFieldStore } from "./store.ts";

const store = useFieldStore();

window.addEventListener("ready", () => {
    run((frame) => { store.move(frame); return nextTick(); }, store.setStats, { count: store.count });
});
