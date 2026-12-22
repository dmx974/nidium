/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { Stats } from "../../../shared/meter.js";
import { COUNT } from "../../shared/scene.js";

export function StatusBar({ stats }: { stats: Stats }) {
    return (
        <div className="header">
            <div className="title">{`${COUNT} moving elements`}</div>
            <div className="version">React, DOM + CSS</div>
            <div className="stats">{`${stats.fps} fps, ${stats.ms} ms`}</div>
        </div>
    );
}
