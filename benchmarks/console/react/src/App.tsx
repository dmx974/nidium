/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import { run, type Stats } from "../../../shared/meter.js";
import { STRIPS } from "../../shared/console.js";
import { Console } from "./Console.tsx";
import { StatusBar } from "./StatusBar.tsx";

export function App() {
    const [frame, setFrame] = useState(0);
    const [stats, setStats] = useState<Stats>({ fps: 0, ms: "0.0" });

    /* flushSync(): the elements are changed in the frame that asked for it, as the other versions do */
    useEffect(() => {
        run((next) => flushSync(() => setFrame(next)), setStats, { count: STRIPS });
    }, []);

    return (
        <>
            <StatusBar stats={stats}/>
            <Console frame={frame}/>
        </>
    );
}
