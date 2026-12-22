/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import { run, type Stats } from "../../../shared/meter.js";
import { COUNT, createDots, moveDots, type Dot } from "../../shared/scene.js";
import { DotField } from "./DotField.tsx";
import { StatusBar } from "./StatusBar.tsx";

export function App() {
    const [dots, setDots] = useState<Dot[]>(createDots);
    const [stats, setStats] = useState<Stats>({ fps: 0, ms: "0.0" });

    /* flushSync(): the elements are changed in the frame that asked for it, as the other versions do */
    useEffect(() => {
        run((frame) => flushSync(() => setDots((dots) => moveDots(dots, frame))), setStats, { count: COUNT });
    }, []);

    return (
        <>
            <StatusBar stats={stats}/>
            <DotField dots={dots}/>
        </>
    );
}
