/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The bank: for each track two knobs, two keys, a fader and a meter */

import { shadowAt } from "../../shared/relief.js";
import { TRACKS } from "../../audio/shared/session.js";
import { changed } from "./instrument.js";
import { BANK, CHANNEL, place } from "./layout.js";
import { tenth } from "./state.js";

const KEY_OFF = "#e6e8ea", MUTED = "#ff6a5a", SOLO = "#ffcf3d";
const TRAVEL = CHANNEL.fader - CHANNEL.cap;
const GROUPS = ["#38a8ff", "#2fd07f", "#ff9d2e", "#b08cff", "#ff5a5f", "#22d3ee", "#ffd23e", "#ff7ac6"];

const levelColor = (level) => level > 0.86 ? "#ff4b3a" : level > 0.66 ? "#ffd23e" : "#35e07a";

function makeChannel(stage, parts, track) {
    const at = place(track), x = BANK.x + at.x, y = BANK.y + at.y;
    const { make, color, height, left, top } = parts;
    const piece = parts.piece();
    const channel = parts.at(stage, "channel", x, y, piece);

    const knob = (y) => {
        const mark = make(parts.at(channel, "ch-knob", 1, y, piece), "ch-mark");
        let shownX, shownY;
        return (value) => {
            const angle = (0.75 + 1.5 * value) * Math.PI;
            const x = tenth(4.8 + 3.8 * Math.cos(angle)), y = tenth(4.8 + 3.8 * Math.sin(angle));
            if (x !== shownX || y !== shownY) parts.place(mark, shownX = x, shownY = y);
        };
    };
    const key = (y, label, lit) => {
        const element = parts.at(channel, "ch-key", 1.5, y, piece);
        parts.text(element, label);
        return changed((on) => color(element, on ? lit : KEY_OFF));
    };

    const send = knob(2), pan = knob(16);
    const mute = key(30, "M", MUTED), solo = key(41, "S", SOLO);
    make(channel, "ch-slot", piece);
    const fill = make(channel, "ch-fill");
    color(fill, GROUPS[(track >> 4) % GROUPS.length]);
    const cap = make(channel, "ch-cap", piece);
    make(cap, "ch-line");
    const level = make(make(channel, "ch-glass"), "ch-level");

    const fader = changed((offset) => {
        top(cap, CHANNEL.faderTop + offset);
        top(fill, CHANNEL.faderTop + offset + CHANNEL.cap);
        height(fill, tenth(TRAVEL - offset));
    });
    const meter = changed((offset) => {
        top(level, offset);
        height(level, CHANNEL.fader - offset);
    });
    const meterColor = changed((value) => color(level, value));
    let sx, sy;

    return (state, loudness, lamp) => {
        send(state.sends[track]);
        pan(state.pans[track]);
        mute(state.mutes[track]);
        solo(state.solos[track]);
        fader(tenth(TRAVEL * (1 - state.faders[track])));

        const shown = loudness[track] * (0.35 + 0.65 * state.faders[track]);
        meter(Math.round(CHANNEL.fader * (1 - shown)));
        meterColor(levelColor(shown));

        const direction = shadowAt(x + BANK.pitch / 2, y + BANK.row / 2, lamp);
        if (direction.sx !== sx || direction.sy !== sy) {
            ({ sx, sy } = direction);
            parts.light(piece, direction);
        }
    };
}

export function makeBank(stage, parts) {
    parts.solid(stage, "bank", BANK.x, BANK.y, BANK.width, BANK.height);
    const channels = Array.from({ length: TRACKS }, (_, track) => makeChannel(stage, parts, track));

    for (let track = 0; track < TRACKS; track += 8) {
        const at = place(track);
        parts.text(parts.at(stage, "group", BANK.x + at.x, BANK.y + at.y + 171), `${track + 1} - ${track + 8}`);
    }

    return (state, loudness, lamp) => { for (const channel of channels) channel(state, loudness, lamp); };
}
