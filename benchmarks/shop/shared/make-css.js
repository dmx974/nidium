/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Writes ../html/materials.css from materials.js: the rules whose shadows follow --sx and --sy. node make-css.js */

import { writeFileSync } from "node:fs";
import { boxShadowRule } from "../../shared/relief.js";
import { MATERIALS } from "./materials.js";

const PIECES = { card: "card", picture: "frame", chip: "chip", action: "key", swatch: "bead" };

const rules = Object.entries(PIECES).map(([name, material]) => `.${name} { box-shadow: ${boxShadowRule(MATERIALS[material])}; }`);
writeFileSync(new URL("../html/materials.css", import.meta.url),
    `/* Written by make-css.js from materials.js: don't edit */\n${rules.join("\n")}\n`);
