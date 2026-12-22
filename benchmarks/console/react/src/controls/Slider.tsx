/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { memo } from "react";

import { sliderLeft } from "../../../shared/console.js";

interface Props { x: number; y: number; value: number; accent: string }

export const Slider = memo(function Slider({ x, y, value, accent }: Props) {
    const left = sliderLeft(value);

    return (
        <div className="groove" style={{ left: x, top: y }}>
            <div className="level" style={{ width: left + 8, backgroundColor: accent }}/>
            <div className="puck" style={{ left }}/>
        </div>
    );
});
