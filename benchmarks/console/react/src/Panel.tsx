/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import {
    PANEL_HEIGHT, PANEL_WIDTH, panelAccentOf, panelKnobPlace, panelSliderPlace, type Lamp, type PanelState
} from "../../shared/console.js";
import { Knob } from "./controls/Knob.tsx";
import { Slider } from "./controls/Slider.tsx";
import { lightVariables } from "./light.ts";

export function Panel({ state, lamp }: { state: PanelState; lamp: Lamp }) {
    const { id, x, y } = state, accent = panelAccentOf(id);

    return (
        <div className="panel" style={{ left: x, top: y, ...lightVariables(x + PANEL_WIDTH / 2, y + PANEL_HEIGHT / 2, lamp) }}>
            <div className="panel-title">{`Channel processor ${id + 1}`}</div>
            {state.knobs.map((value, i) => <Knob key={i} {...panelKnobPlace(i)} value={value} accent={accent}/>)}
            {state.sliders.map((value, i) => <Slider key={i} {...panelSliderPlace(i)} value={value} accent={accent}/>)}
        </div>
    );
}
