/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { memo } from "react";

import { BUTTON_OFF } from "../../../shared/console.js";

interface Props { x: number; y: number; label: string; on: boolean; accent: string }

export const Key = memo(function Key({ x, y, label, on, accent }: Props) {
    return <div className="key" style={{ left: x, top: y, backgroundColor: on ? accent : BUTTON_OFF }}>{label}</div>;
});
