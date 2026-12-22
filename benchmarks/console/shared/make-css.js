/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Writes materials.css from materials.js: the rules whose shadows follow --sx and --sy. node make-css.js */

import { writeFileSync } from "node:fs";
import { boxShadowRule } from "./materials.js";

const PIECES = { strip: "plate", skirt: "skirt", body: "body", dimple: "dimple", key: "key", slot: "slot", groove: "slot", cap: "cap", puck: "cap", glass: "glass", panel: "panel" };

const rules = Object.entries(PIECES).map(([name, material]) => `.${name} { box-shadow: ${boxShadowRule(material)}; }`);
writeFileSync(new URL("materials.css", import.meta.url),
    `/* Written by make-css.js from materials.js: don't edit */\n${rules.join("\n")}\n`);
