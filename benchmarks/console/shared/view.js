/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The console made and moved by hand: what nml/app.js and html/app.js share, which is everything but how an
    element is made and changed. That is the |host| they give:

        make(parent, name)          a new element of this class, in |parent|
        place(element, x, y), left(element, x), top(element, y), height(element, h), width(element, w)
        color(element, color), text(element, text)
        light(piece, shadows)       the shadows of a strip or a panel, { sx, sy }, for all its pieces

    Only what changed since the frame before is given to the host, as the frameworks do.
*/

import {
    BUTTONS, BUTTON_OFF, KNOBS, LED_OFF, LED_PLACES, LIGHT, PANELS, PANEL_HEIGHT, PANEL_KNOBS, PANEL_SLIDERS,
    PANEL_WIDTH, PITCH, ROW, SEGMENTS, SEGMENT_OFF, STRIPS, accentOf, buttonPlace, capTop, decibels, dimplePlace,
    knobPlace, lampAt, litLeds, panelAccentOf, panelAt, panelKnobPlace, panelSliderPlace, segmentColor, segmentPlace,
    sliderLeft, stripAt, stripPlace
} from "./console.js";
import { shadowAt } from "./materials.js";

export function buildConsole(stage, host) {
    const { make, place } = host;

    function makeAt(parent, name, x, y) {
        const element = make(parent, name);
        place(element, x, y);
        return element;
    }

    /* {{{ Controls: each one keeps what it shows */
    function makeKnob(parent, at, accent) {
        const knob = makeAt(parent, "knob", at.x, at.y);
        const leds = LED_PLACES.map((led) => makeAt(knob, "led", led.x, led.y));
        make(knob, "skirt");
        const body = make(knob, "body");
        const dimple = make(body, "dimple");
        let x = -1, y = -1, lit = 0;

        return (value) => {
            const next = dimplePlace(value), count = litLeds(value);
            if (next.x !== x || next.y !== y) place(dimple, x = next.x, y = next.y);
            for (; lit < count; lit++) host.color(leds[lit], accent);
            while (lit > count) host.color(leds[--lit], LED_OFF);
        };
    }

    function makeButton(parent, at, accent) {
        const button = makeAt(parent, "key", at.x, at.y);
        let on = false;
        host.text(button, at.label);

        return (next) => {
            if (next !== on) host.color(button, (on = next) ? accent : BUTTON_OFF);
        };
    }

    function makeMeter(glass, x) {
        const segments = Array.from({ length: SEGMENTS }, (_, i) => makeAt(glass, "segment", x, segmentPlace(i).y - 3));
        let lit = 0;

        return (count) => {
            for (; lit < count; lit++) host.color(segments[lit], segmentColor(lit));
            while (lit > count) host.color(segments[--lit], SEGMENT_OFF);
        };
    }

    function makeFader(parent, accent) {
        make(parent, "slot");
        const fill = make(parent, "fill");
        const cap = make(parent, "cap");
        let shown = -1;

        host.color(fill, accent);
        make(cap, "mark");

        return (value) => {
            const top = capTop(value);
            if (top === shown) return;
            shown = top;
            host.top(cap, 281 + top);
            host.top(fill, 293 + top);
            host.height(fill, 182 - top);
        };
    }

    function makeSlider(parent, at, accent) {
        const groove = makeAt(parent, "groove", at.x, at.y);
        const level = make(groove, "level");
        const puck = make(groove, "puck");
        let shown = -1;

        host.color(level, accent);

        return (value) => {
            const left = sliderLeft(value);
            if (left === shown) return;
            shown = left;
            host.left(puck, left);
            host.width(level, left + 8);
        };
    }
    /* }}} */

    function makeStrip(id) {
        const at = stripPlace(id), accent = accentOf(id);
        const strip = makeAt(stage, "strip", at.x, at.y);
        host.text(make(strip, "name"), `CH ${id + 1}`);
        const knobs = Array.from({ length: KNOBS }, (_, i) => makeKnob(strip, knobPlace(i), accent));
        const buttons = Array.from({ length: BUTTONS }, (_, i) => makeButton(strip, buttonPlace(i), accent));
        const fader = makeFader(strip, accent);
        const glass = make(strip, "glass");
        const left = makeMeter(glass, 1.5), right = makeMeter(glass, 6.5);
        const readout = make(strip, "readout");
        const state = { knobs: [], buttons: [] };
        let shown = "", sx, sy;

        return (frame, lamp) => {
            stripAt(id, frame, state);
            for (let i = 0; i < KNOBS; i++) knobs[i](state.knobs[i]);
            for (let i = 0; i < BUTTONS; i++) buttons[i](state.buttons[i]);
            fader(state.fader);
            left(state.left);
            right(state.right);
            const text = decibels(state.fader);
            if (text !== shown) host.text(readout, shown = text);

            const shadows = shadowAt(at.x + PITCH / 2, at.y + ROW / 2, lamp);
            if (shadows.sx !== sx || shadows.sy !== sy) {
                host.light(strip, shadows);
                ({ sx, sy } = shadows);
            }
        };
    }

    function makePanel(id) {
        const accent = panelAccentOf(id);
        const panel = make(stage, "panel");
        host.text(make(panel, "panel-title"), `Channel processor ${id + 1}`);
        const knobs = Array.from({ length: PANEL_KNOBS }, (_, i) => makeKnob(panel, panelKnobPlace(i), accent));
        const sliders = Array.from({ length: PANEL_SLIDERS }, (_, i) => makeSlider(panel, panelSliderPlace(i), accent));
        const state = { knobs: [], sliders: [] };
        let sx, sy;

        return (frame, lamp) => {
            panelAt(id, frame, state);
            place(panel, state.x, state.y);
            for (let i = 0; i < PANEL_KNOBS; i++) knobs[i](state.knobs[i]);
            for (let i = 0; i < PANEL_SLIDERS; i++) sliders[i](state.sliders[i]);

            const shadows = shadowAt(state.x + PANEL_WIDTH / 2, state.y + PANEL_HEIGHT / 2, lamp);
            if (shadows.sx !== sx || shadows.sy !== sy) {
                host.light(panel, shadows);
                ({ sx, sy } = shadows);
            }
        };
    }

    const parts = Array.from({ length: STRIPS }, (_, id) => makeStrip(id));
    const grain = make(stage, "grain");
    parts.push(...Array.from({ length: PANELS }, (_, id) => makePanel(id)));
    const light = make(stage, "light");

    function update(frame) {
        const lamp = lampAt(frame);
        for (const part of parts) part(frame, lamp);
        place(light, lamp.x - LIGHT / 2, lamp.y - LIGHT / 2);
    }

    update(0);
    return { update, grain, light };
}
