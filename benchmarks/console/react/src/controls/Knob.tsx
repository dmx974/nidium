/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

import { memo } from "react";

import { LED_OFF, LED_PLACES, dimplePlace, litLeds } from "../../../shared/console.js";

interface Props { x: number; y: number; value: number; accent: string }

/* The lights around a knob: only drawn again when their number changes */
const Leds = memo(function Leds({ lit, accent }: { lit: number; accent: string }) {
    return LED_PLACES.map((led, i) => (
        <div key={i} className="led" style={{ left: led.x, top: led.y, backgroundColor: i < lit ? accent : LED_OFF }}/>
    ));
});

export const Knob = memo(function Knob({ x, y, value, accent }: Props) {
    const dimple = dimplePlace(value);

    return (
        <div className="knob" style={{ left: x, top: y }}>
            <Leds lit={litLeds(value)} accent={accent}/>
            <div className="skirt"/>
            <div className="body"><div className="dimple" style={{ left: dimple.x, top: dimple.y }}/></div>
        </div>
    );
});
