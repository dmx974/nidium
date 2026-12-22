/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Starts the application, and its measure when it's asked for (--measure=<ms>) */

import AssetNotice from "AssetNotice";

import { begin, run } from "../../../shared/meter.js";
import { measure } from "../../shared/measure.js";
import { GREEN } from "../../shared/theme.js";
import { measured } from "./lists.ts";
import { useShop } from "./store.ts";

/* The products are drawn by an installer, once */
AssetNotice.check({ name: "The shop", files: ["../pictures/jpg/959.jpg"], folder: process.cwd().replace(/\/shop\/nidium\/?$/, ""), detail: "The products have no picture without them." });
begin();
UI.setTheme({ ...UI.themes.light, primary: GREEN, ring: GREEN });

const store = useShop();

window.on("resize", store.resize);
window.on("ready", () => measured.then((lists) => measure(run, lists, store.setStats, store.setLight)));
