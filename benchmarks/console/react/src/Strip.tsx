/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import {
    PITCH, ROW, accentOf, buttonPlace, decibels, knobPlace, stripPlace, type Lamp, type StripState
} from "../../shared/console.js";
import { Fader } from "./controls/Fader.tsx";
import { Key } from "./controls/Key.tsx";
import { Knob } from "./controls/Knob.tsx";
import { Meter } from "./controls/Meter.tsx";
import { lightVariables } from "./light.ts";

export function Strip({ state, lamp }: { state: StripState; lamp: Lamp }) {
    const { x, y } = stripPlace(state.id), accent = accentOf(state.id);

    return (
        <div className="strip" style={{ left: x, top: y, ...lightVariables(x + PITCH / 2, y + ROW / 2, lamp) }}>
            <div className="name">{`CH ${state.id + 1}`}</div>
            {state.knobs.map((value, i) => <Knob key={i} {...knobPlace(i)} value={value} accent={accent}/>)}
            {state.buttons.map((on, i) => <Key key={i} {...buttonPlace(i)} on={on} accent={accent}/>)}
            <Fader value={state.fader} accent={accent}/>
            <div className="glass">
                <Meter x={1.5} lit={state.left}/>
                <Meter x={6.5} lit={state.right}/>
            </div>
            <div className="readout">{decibels(state.fader)}</div>
        </div>
    );
}
