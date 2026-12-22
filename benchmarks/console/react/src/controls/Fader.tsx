/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { memo } from "react";

import { capTop } from "../../../shared/console.js";

export const Fader = memo(function Fader({ value, accent }: { value: number; accent: string }) {
    const top = capTop(value);

    return (
        <>
            <div className="slot"/>
            <div className="fill" style={{ top: 293 + top, height: 182 - top, backgroundColor: accent }}/>
            <div className="cap" style={{ top: 281 + top }}><div className="mark"/></div>
        </>
    );
});
