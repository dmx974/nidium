/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { createApp } from "vue";

import { begin } from "../../../shared/meter.js";
import App from "./App.vue";
import "../../shared/console.css";
import "../../shared/materials.css";

begin();
createApp(App).mount("#app");
