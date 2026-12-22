/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The instrument, made and moved by hand. Both versions share this and everything around it; the |host| they
    give is how an element is made and changed:

        make(parent, name, piece)   a new element of this class, lit with |piece| when one is given
        place(element, x, y), left(element, x), top(element, y), size(element, width, height)
        width(element, w), height(element, h), color(element, color), text(element, text), line(element, height)
        picture(parent, name)       a <canvas> of this class
        piece()                     elements that are lit together: their shadows go the same way
        light(piece, direction)     the shadows of all its elements go to (sx, sy)

    Only what changed since the frame before is given to the host.
*/

import { shadowAt } from "../../shared/relief.js";
import { TRACKS } from "../../audio/shared/session.js";
import { ARROWS, DIAL, KEYS_LEFT, KEYS_TOP, LAMP, PICTURE, PLATES, SCREEN, SOFT } from "./layout.js";
import { EFFECTS } from "./effects.js";
import { tenth } from "./state.js";

const LIGHT = 4400;
const BEAD_OFF = "#a9adb4", BEAD_ON = "#2f8dff";

/* |host| with what every part needs on top of it */
export function createParts(host) {
    const lit = [];

    const parts = {
        ...host,
        at(parent, name, x, y, piece) {
            const element = host.make(parent, name, piece);
            host.place(element, x, y);
            return element;
        },
        /* A piece that doesn't move, lit from the lamp seen from (x, y) */
        lit(x, y) {
            const piece = host.piece();
            let sx, sy;
            lit.push((lamp) => {
                const direction = shadowAt(x, y, lamp);
                if (direction.sx === sx && direction.sy === sy) return;
                ({ sx, sy } = direction);
                host.light(piece, direction);
            });
            return piece;
        },
        /* One element that is a piece by itself */
        solid(parent, name, x, y, width, height) {
            const element = parts.at(parent, name, x, y, parts.lit(x + width / 2, y + height / 2));
            host.size(element, width, height);
            return element;
        },
        relight(lamp) {
            for (const light of lit) light(lamp);
        }
    };

    return parts;
}

/* A setter that only calls |set| for another value */
export function changed(set) {
    let shown;
    return (value) => { if (value !== shown) set(shown = value); };
}

/* {{{ The screen. It has its own light: it goes over the one of the lamp */
const QUADRANTS = [["A:  16QAM constellation", 0, 0], ["B:  Spectra of the 256 tracks", 474, 0], ["C:  Levels and errors", 0, 262], ["D:  Eye diagram", 474, 262]];
const NUMBERS = ["EVM", "Mag Err", "Phase Err", "Freq Err", "IQ Offset", "Quad Err"];
const HEXA_LINES = 9;

export function makeScreen(stage, parts) {
    const { make, at, text } = parts;
    const screen = parts.solid(stage, "screen", SCREEN.x, SCREEN.y, SCREEN.width, SCREEN.height);
    const canvas = parts.picture(screen, "picture");

    text(make(screen, "status"), "Run    Ref 0.00 dBFS    Att 10.00 dB    RBW 23.4 Hz    Sweep 6.1 ms");
    const stats = make(screen, "stats");
    for (const [name, x, y] of QUADRANTS) text(at(screen, "quadrant", PICTURE.x + 8 + x, PICTURE.y + 6 + y), name);

    /* The third quadrant is text: errors of the constellation, and the levels of the tracks as they are */
    const numbers = NUMBERS.map((name, row) => {
        const y = PICTURE.y + 286 + row * 14;
        text(at(screen, "number", PICTURE.x + 8, y), name);
        return [130, 240, 360].map((x) => at(screen, "number", PICTURE.x + x, y));
    });
    const lines = Array.from({ length: HEXA_LINES }, (_, row) => at(screen, "hexa", PICTURE.x + 8, PICTURE.y + 376 + row * 12));

    /* The menu, one line in front of each soft key */
    text(make(screen, "menu-title"), "Analyser");
    make(screen, "menu");
    const values = SOFT.names.map((name, index) => {
        const y = SOFT.y - SCREEN.y + index * SOFT.pitch;
        text(at(screen, "menu-name", 962, y + 1), name);
        if (index) at(screen, "menu-line", 966, y - 12);
        return at(screen, "menu-value", 962, y + 19);
    });

    const glare = make(screen, "glare");
    const reflection = make(glare, "reflection");

    return {
        canvas,
        say: (value) => text(stats, value),
        menu: values.map((element) => changed((value) => text(element, value))),
        /* |bins|: the bits of the spectrum of a track */
        update({ frame }, loudness, bins, lamp) {
            parts.place(reflection, tenth(1000 - lamp.x * 0.62), tenth(-560 + lamp.y * 0.16));

            /* Six numbers of a line change at each frame, and one line of the levels */
            const row = numbers[frame % NUMBERS.length];
            const error = 0.6 + 2.4 * loudness[frame * 7 % loudness.length];
            text(row[0], `${(error * 61.8).toFixed(2)} m`);
            text(row[1], `${error.toFixed(4)} %rms`);
            text(row[2], `${(error * 2.7).toFixed(4)} pk`);

            const line = frame % HEXA_LINES;
            let written = String(line * 32).padStart(4, "0") + " ";
            for (let word = 0; word < 6; word++) {
                written += " " + bins[(line * 32 + word) % bins.length].toString(16).padStart(8, "0").toUpperCase();
            }
            text(lines[line], written);
        }
    };
}
/* }}} */

/* {{{ The keys and the big knob */
function makeKeys(stage, parts) {
    const { make, text } = parts;
    const keys = {};

    for (const plate of PLATES) {
        const element = parts.solid(stage, "plate", plate.x, plate.y, plate.width, plate.height);
        const title = make(element, "title");
        parts.width(title, plate.width);
        text(title, plate.title);

        for (const [name, look, column, row] of plate.keys) {
            const [width, height] = plate.key, [across, down] = plate.gap;
            const key = parts.solid(stage, `key-${look}`,
                plate.x + KEYS_LEFT + column * (width + across), plate.y + KEYS_TOP + row * (height + down), width, height);
            parts.line(key, height);
            text(key, name);
            keys[name] = key;
        }
    }

    const { x, y, radius, ring, lights } = DIAL;
    const beads = Array.from({ length: lights }, (_, index) => {
        const angle = (0.8 + 1.4 * index / (lights - 1)) * Math.PI;
        return parts.at(stage, "bead", tenth(x + ring * Math.cos(angle) - 3), tenth(y + ring * Math.sin(angle) - 3));
    });
    const piece = parts.lit(x, y);
    const well = parts.at(stage, "well", x - radius - 12, y - radius - 12, piece);
    make(well, "skirt", piece);
    make(well, "top", piece);
    const dimple = make(well, "dimple", piece);
    ARROWS.forEach((place, index) => {
        const arrow = parts.solid(stage, "arrow", place.x, place.y, 48, 34);
        parts.line(arrow, 34);
        text(arrow, index ? "▲" : "▼");
    });

    let shown = 0;
    return {
        /* The four keys of the effects are lit while their panel is there */
        effects: EFFECTS.map((_, index) => changed((open) => parts.color(keys[["Equalizer", "Flanger", "Compressor", "Reverb"][index]], open ? "#3f7fd6" : "#566273"))),
        turn: changed((dial) => {
            const angle = (0.8 + 1.4 * dial) * Math.PI + dial * Math.PI * 6;
            parts.place(dimple, tenth(78 + 34 * Math.cos(angle) - 15), tenth(78 + 34 * Math.sin(angle) - 15));
            const count = Math.round(dial * lights);
            for (; shown < count; shown++) parts.color(beads[shown], BEAD_ON);
            while (shown > count) parts.color(beads[--shown], BEAD_OFF);
        })
    };
}
/* }}} */

/* {{{ The row of the lamp */
function makeLampRow(stage, parts) {
    const element = parts.solid(stage, "lamprow", LAMP.x, LAMP.y, LAMP.width, LAMP.height);
    const slider = (place, name, before, color) => {
        const label = parts.at(element, "label", place.x - LAMP.x - before, 18);
        parts.width(label, before - 24);
        parts.text(label, name);
        const piece = parts.lit(place.x + place.width / 2, LAMP.y + 26);
        const groove = parts.at(element, "groove", place.x - LAMP.x, 22, piece);
        parts.width(groove, place.width);
        const level = parts.make(groove, "level");
        const puck = parts.make(groove, "puck", piece);
        parts.color(parts.make(puck, "glow"), color);
        parts.color(level, color);

        return changed((value) => {
            const left = tenth(value * place.width);
            parts.left(puck, tenth(left - 17));
            parts.width(level, Math.max(0, left - 4));
        });
    };

    const across = slider(LAMP.across, "Light", 80, "#ffc247");
    const up = slider(LAMP.up, "Height", 88, "#ffc247");
    const warmth = slider(LAMP.warmth, "Warmth", 88, "#ff8f3f");
    const { x, width } = LAMP.auto;
    const auto = parts.solid(stage, "key-blue", x, LAMP.y + 10, width - 12, 32);
    parts.line(auto, 32);
    parts.text(auto, "Auto");

    return { across, up, warmth, auto: changed((on) => parts.color(auto, on ? "#8db9ff" : "#eff0f1")) };
}
/* }}} */

export function makeInstrument(stage, parts) {
    const { make, text } = parts;

    parts.solid(stage, "case", 16, 12, 1888, 1056);
    text(make(stage, "brand"), "nidium");
    text(make(stage, "model"), "NX 256 Studio");
    text(make(stage, "kind"), "Signal Analyser");
    text(make(stage, "range"), `${TRACKS} tracks    20 Hz - 20 kHz`);
    SOFT.names.forEach((_, index) => parts.solid(stage, "soft", SOFT.x, SOFT.y + index * SOFT.pitch, SOFT.width, SOFT.height));
    const keys = makeKeys(stage, parts);
    const row = makeLampRow(stage, parts);

    return (state) => {
        keys.turn(Math.round(state.dial * 1000) / 1000);
        state.panels.forEach((panel, index) => keys.effects[index](state.held.panels ? panel.open : panel.x < 1500 && panel.x > -40));
        row.across(state.across);
        row.up(state.up);
        row.warmth(state.warmth);
        row.auto(state.isAuto());
    };
}

/* What is over all of it */
export function makeLight(stage, parts) {
    const tint = parts.make(stage, "tint");
    parts.make(stage, "grain");
    const light = parts.make(stage, "light");
    const color = changed((value) => parts.color(tint, value));

    return (state, lamp) => {
        parts.place(light, lamp.x - LIGHT / 2, lamp.y - LIGHT / 2);
        /* From the light of the north to the one of a candle */
        const warm = state.warmth * 2 - 1;
        color(warm > 0 ? `rgba(255, 150, 50, ${(warm * 0.1).toFixed(3)})` : `rgba(70, 130, 255, ${(-warm * 0.09).toFixed(3)})`);
    };
}
