/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The pointer: what is under it is known from layout.js, the same way in every version.
    createHands(state, changed) returns { down(x, y), move(x, y), up(), wheel(delta, x, y) }, in the points of the instrument.
*/

import { EFFECTS, positionOf } from "./effects.js";
import { ARROWS, BANK, CHANNEL, DIAL, LAMP, PAD, PANEL, PLATES, KEYS_LEFT, KEYS_TOP } from "./layout.js";
import { clamp } from "./state.js";
import { TRACKS } from "../../audio/shared/session.js";

const inside = (x, y, left, top, width, height) => x >= left && x < left + width && y >= top && y < top + height;

/* The key under (x, y), by its name */
export function keyAt(x, y) {
    for (const plate of PLATES) {
        const [width, height] = plate.key, [across, down] = plate.gap;
        for (const [name, , column, row] of plate.keys) {
            if (inside(x, y, plate.x + KEYS_LEFT + column * (width + across), plate.y + KEYS_TOP + row * (height + down), width, height)) return name;
        }
    }
    return null;
}

export function createHands(state, pressed) {
    const { held } = state;
    /* What the pointer holds: a function given where it goes */
    let hold = null;

    const slider = ({ x, width }, set) => (at) => set(clamp((at - x) / width));

    const lampAcross = slider(LAMP.across, (value) => { held.lamp = true; state.across = value; });
    const lampUp = slider(LAMP.up, (value) => { held.lamp = true; state.up = value; });
    const warmth = slider(LAMP.warmth, (value) => { held.warmth = true; state.warmth = value; });

    function openPanels() {
        if (held.panels) return;
        held.panels = true;
        for (const panel of state.panels) panel.open = panel.x > BANK.x - PANEL.width / 2 && panel.x < BANK.x + BANK.width - PANEL.width / 2;
    }

    function setKnob(index, knob, value) {
        held.knobs[index][knob] = 1;
        state.panels[index].knobs[knob] = clamp(value);
    }

    /* What is at (x, y) of a panel */
    function onPanel(index, x, y) {
        const panel = state.panels[index], { knob, key } = PANEL;
        openPanels();

        if (inside(x, y, PAD.x, PAD.y, PAD.size, PAD.size)) {
            const [across, up] = EFFECTS[index].pad;
            return (atX, atY) => {
                setKnob(index, across, (atX - panel.x - PAD.x) / PAD.size);
                setKnob(index, up, 1 - (atY - panel.y - PAD.y) / PAD.size);
            };
        }

        for (let i = 0; i < EFFECTS[index].knobs.length; i++) {
            const left = knob.x + i % knob.columns * knob.across, top = knob.y + Math.floor(i / knob.columns) * knob.down;
            if (!inside(x, y, left, top, 84, 84)) continue;
            const from = panel.knobs[i];
            let start = null;
            return (atX, atY) => {
                start ??= atY;
                if (atY !== start || held.knobs[index][i]) setKnob(index, i, from + (start - atY) / 160);
            };
        }

        if (inside(x, y, key.x, key.y, 60, 28)) panel.on = !panel.on;
        if (inside(x, y, key.x + key.across, key.y, 60, 28)) EFFECTS[index].knobs.forEach((spec, i) => setKnob(index, i, positionOf(spec)));
        if (inside(x, y, key.x, key.y + key.down, 60, 28)) EFFECTS[index].knobs.forEach((_, i) => setKnob(index, i, Math.random()));
        if (inside(x, y, key.x + key.across, key.y + key.down, 60, 28)) panel.open = false;
        return () => {};
    }

    function under(x, y) {
        for (let index = state.panels.length - 1; index >= 0; index--) {
            const panel = state.panels[index];
            if (inside(x, y, panel.x, panel.y, PANEL.width, PANEL.height)) return onPanel(index, x - panel.x, y - panel.y);
        }

        if (inside(x, y, 0, LAMP.y, 1920, LAMP.height)) {
            if (x >= LAMP.auto.x) { state.release(); return null; }
            for (const [place, set] of [[LAMP.across, lampAcross], [LAMP.up, lampUp], [LAMP.warmth, warmth]]) {
                if (x >= place.x - 20 && x <= place.x + place.width + 20) return set;
            }
            return null;
        }

        if (Math.hypot(x - DIAL.x, y - DIAL.y) < DIAL.radius + 8) {
            const angle = (atX, atY) => Math.atan2(atY - DIAL.y, atX - DIAL.x);
            let last = angle(x, y);
            return (atX, atY) => {
                const now = angle(atX, atY), turned = Math.atan2(Math.sin(now - last), Math.cos(now - last));
                last = now;
                held.dial = true;
                state.dial = clamp(state.dial + turned / (4 * Math.PI));
            };
        }

        const arrow = ARROWS.findIndex((place) => inside(x, y, place.x, place.y, 48, 34));
        if (arrow >= 0) {
            held.dial = true;
            state.dial = clamp(state.dial + (arrow ? 1 : -1) / TRACKS);
            return null;
        }

        const name = keyAt(x, y);
        if (name) {
            const index = ["Equalizer", "Flanger", "Compressor", "Reverb"].indexOf(name);
            if (index >= 0) {
                openPanels();
                state.panels[index].open = !state.panels[index].open;
            }
            pressed(name);
            return null;
        }

        if (inside(x, y, BANK.x + BANK.left, BANK.y + BANK.top, BANK.perRow * BANK.pitch, 2 * BANK.row)) {
            const row = Math.floor((y - BANK.y - BANK.top) / BANK.row);
            const top = BANK.y + BANK.top + row * BANK.row + CHANNEL.faderTop + CHANNEL.cap / 2;
            /* A hand that goes sideways sets the faders it goes over */
            return (atX, atY) => {
                const over = Math.min(BANK.perRow - 1, Math.max(0, Math.floor((atX - BANK.x - BANK.left) / BANK.pitch)));
                const index = row * BANK.perRow + over;
                if (index >= TRACKS || atY < top - 40) return;
                held.faders[index] = 1;
                state.faders[index] = clamp(1 - (atY - top) / (CHANNEL.fader - CHANNEL.cap));
            };
        }

        return null;
    }

    return {
        down(x, y) { hold = under(x, y); if (hold) hold(x, y); },
        move(x, y) { if (hold) hold(x, y); },
        up() { hold = null; },
        wheel(delta, x, y) {
            if (Math.hypot(x - DIAL.x, y - DIAL.y) > DIAL.ring + 10) return;
            held.dial = true;
            state.dial = clamp(state.dial + delta / 30000);
        }
    };
}
