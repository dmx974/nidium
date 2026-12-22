/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* Writes studio.nss and studio.css from styles.js and materials.js. node studio/shared/make-styles.js */

import { writeFileSync } from "node:fs";
import { css, nss } from "./styles.js";

const SAYS = "/* Written by make-styles.js from styles.js and materials.js: don't edit */\n";

writeFileSync(new URL("studio.css", import.meta.url), `${SAYS}${css()}\n`);
writeFileSync(new URL("studio.nss", import.meta.url), `${SAYS}${nss()}\n`);
