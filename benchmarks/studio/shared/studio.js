/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The studio: what both versions run. createStudio() makes the instrument with the |host| of the version
    (instrument.js) and moves it at each frame; |engine| is the one of ../../audio, |set| what the panels set
    on its nodes (controls.js of the version).
*/

import { begin, run } from "../../shared/meter.js";
import { BANDS, levelsOf } from "../../audio/shared/bands.js";
import { BINS, TRACKS, trackOf } from "../../audio/shared/session.js";
import { makeBank } from "./bank.js";
import { EFFECTS, valueOf } from "./effects.js";
import { createHands } from "./hands.js";
import { createParts, makeInstrument, makeLight, makeScreen } from "./instrument.js";
import { makePanels } from "./panels.js";
import { PARTICLES } from "./picture.js";
import { KNOBS, createState } from "./state.js";

/* The gain of a track, in dB, at a place of its fader: as it's mixed at three quarters */
const gainAt = (track, fader) => trackOf(track).gain + (fader - 0.75) * 30;

export function createStudio(stage, host) {
    begin();

    const state = createState();
    const parts = createParts(host);
    const instrument = makeInstrument(stage, parts);
    const bank = makeBank(stage, parts);
    const panels = makePanels(stage, parts);
    const light = makeLight(stage, parts);
    const screen = makeScreen(stage, parts);

    /* What is heard, as it's shown: 48 bands of each track, the loudest of each, and how it falls */
    const levels = new Float32Array(TRACKS * BANDS);
    const loudness = new Float32Array(TRACKS);
    const bins = new Float32Array(BINS), read = new Float32Array(BINS), bits = new Uint32Array(read.buffer);
    let loudest = 0;

    function listen(engine) {
        let sum = 0, next = 0;
        for (let track = 0; track < TRACKS; track++) {
            engine.spectrum(track, bins);
            loudness[track] = Math.max(levelsOf(bins, levels, track * BANDS), loudness[track] - 0.02);
            sum += loudness[track];
            if (loudness[track] > loudness[next]) next = track;
            if (track === loudest) read.set(bins);
        }
        loudest = next;
        return sum / TRACKS;
    }

    /* The hands of the show are on one group of tracks at each frame: its faders and its effects */
    function mix({ engine, set }) {
        const { group, first, last } = state.group();
        for (let track = first; track < last; track++) engine.gain(track, state.mutes[track] ? -90 : gainAt(track, state.faders[track]));
        state.panels.forEach(({ knobs, on }, effect) => {
            const { knobs: specs, off } = EFFECTS[effect];
            for (let knob = 0; knob < KNOBS; knob++) set(effect, knob, on ? valueOf(specs[knob], knobs[knob]) : off[knob] ?? specs[knob][4], group);
        });
    }

    function menu() {
        const { menu: values } = screen, track = state.selected();
        values[0]("16QAM");
        values[1](`${track + 1} / ${TRACKS}`);
        values[2](`${(200 + Math.round(state.pans[track] * 40) * 20)} Hz`);
        values[3]("8");
        values[4](state.solos[track] ? "On" : "Off");
        values[5](`${(gainAt(track, state.faders[track])).toFixed(0)} dB`);
        values[6](PARTICLES.toLocaleString("en-US"));
        values[7]("Internal");
    }

    function move(frame) {
        state.update(frame);
        const lamp = state.lamp();
        instrument(state);
        screen.update(state, loudness, bits, lamp);
        menu();
        bank(state, loudness, lamp);
        panels(state, lamp);
        parts.relight(lamp);
        light(state, lamp);
    }

    move(0);

    return {
        canvas: screen.canvas,
        hands: createHands(state, () => {}),
        /* |sound|: { engine, set }, |picture|: the one of picture.js */
        play(sound, picture) {
            const { engine } = sound;
            let first = null, startedAt = 0;

            const since = () => {
                const now = engine.stats(), seconds = (performance.now() - startedAt) / 1000;
                return { load: now.load, gaps: now.gaps - first.gaps, kept: (now.made - first.made) / seconds, threads: now.threads };
            };

            run((frame) => {
                if (!first && engine.stats().made > 0.5) {
                    first = engine.stats();
                    startedAt = performance.now();
                }
                const loud = listen(engine);
                mix(sound);
                move(frame);
                picture.draw(frame, levels, loud);
            }, ({ fps, ms }) => {
                const audio = first ? since() : { load: 0, gaps: 0 };
                screen.say(`${fps} fps    ${ms} ms    audio ${(audio.load * 100).toFixed(0)} %    ${audio.gaps} gaps`);
            }, { count: TRACKS, more: () => ({ audio: since() }), forever: true });
        }
    };
}
