/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { memo } from "react";

import type { Stats } from "../../../shared/meter.js";
import { PANELS, STRIPS } from "../../shared/console.js";

const TITLE = PANELS ? `${PANELS} panels sliding over ${STRIPS} strips` : `${STRIPS} channel strips`;

export const StatusBar = memo(function StatusBar({ stats }: { stats: Stats }) {
    return (
        <div className="header">
            <div className="title">{TITLE}</div>
            <div className="version">React, DOM + CSS</div>
            <div className="stats">{`${stats.fps} fps, ${stats.ms} ms`}</div>
        </div>
    );
});
