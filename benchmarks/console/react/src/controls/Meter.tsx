/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { memo } from "react";

import { SEGMENTS, SEGMENT_OFF, segmentColor, segmentPlace } from "../../../shared/console.js";

const INDEXES = Array.from({ length: SEGMENTS }, (_, i) => i);

export const Meter = memo(function Meter({ x, lit }: { x: number; lit: number }) {
    return INDEXES.map((i) => (
        <div
            key={i}
            className="segment"
            style={{ left: x, top: segmentPlace(i).y - 3, backgroundColor: i < lit ? segmentColor(i) : SEGMENT_OFF }}/>
    ));
});
