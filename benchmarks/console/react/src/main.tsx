/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { createRoot } from "react-dom/client";

import { begin } from "../../../shared/meter.js";
import { App } from "./App.tsx";
import "../../shared/console.css";
import "../../shared/materials.css";

begin();
createRoot(document.getElementById("app")!).render(<App/>);
