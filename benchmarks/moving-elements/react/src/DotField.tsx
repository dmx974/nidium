/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import type { Dot } from "../../shared/scene.js";

export function DotField({ dots }: { dots: readonly Dot[] }) {
    return (
        <div className="stage">
            {dots.map((dot) => (
                <div key={dot.id} className={`dot c${dot.color}`} style={{ left: dot.x, top: dot.y }}/>
            ))}
        </div>
    );
}
