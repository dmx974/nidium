/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { LIGHT, PANELS, STRIPS, lampAt, panelAt, stripAt } from "../../shared/console.js";
import { Panel } from "./Panel.tsx";
import { Strip } from "./Strip.tsx";

const STRIP_IDS = Array.from({ length: STRIPS }, (_, id) => id);
const PANEL_IDS = Array.from({ length: PANELS }, (_, id) => id);

export function Console({ frame }: { frame: number }) {
    const lamp = lampAt(frame);

    return (
        <div className="stage">
            {STRIP_IDS.map((id) => <Strip key={id} state={stripAt(id, frame)} lamp={lamp}/>)}
            <div className="grain"/>
            {PANEL_IDS.map((id) => <Panel key={id} state={panelAt(id, frame)} lamp={lamp}/>)}
            <div className="light" style={{ left: lamp.x - LIGHT / 2, top: lamp.y - LIGHT / 2 }}/>
        </div>
    );
}
