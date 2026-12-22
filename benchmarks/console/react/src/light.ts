/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { CSSProperties } from "react";

import type { Lamp } from "../../shared/console.js";
import { shadowAt } from "../../shared/materials.js";

/* The variables the shadows of materials.css follow, for a piece whose middle is at (x, y) */
export function lightVariables(x: number, y: number, lamp: Lamp): CSSProperties {
    const { sx, sy } = shadowAt(x, y, lamp);
    return { "--sx": sx, "--sy": sy } as CSSProperties;
}
