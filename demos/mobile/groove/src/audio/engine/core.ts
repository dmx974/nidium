/*
    The sequencer, on the audio thread. Time is counted in frames: a step, a roll, a swung note fall on
    their sample, whatever the screen does. Envelopes are computed every 64 samples and ramped in
    between, which leaves very little to do per sample: the engine of JS of a phone has no JIT.

    Like the rest of engine/ it is sent to the audio thread as text (see source.ts), so it uses nothing
    outside itself: the parts and the scales are given to it.
*/
import type { ScaleName, TrackSteps } from "../../data/types.ts";
import type { createBass } from "./bass.ts";
import type { createBus } from "./bus.ts";
import type { createChopper } from "./chopper.ts";
import type { createDrums } from "./drums.ts";
import type { createPoly } from "./poly.ts";
import type { Command, EngineEvent, EngineSong, RecordedStep, SongMessage, Waves } from "./protocol.ts";
import type { createStutter } from "./stutter.ts";

export interface Parts {
    createBus: typeof createBus;
    createDrums: typeof createDrums;
    createBass: typeof createBass;
    createPoly: typeof createPoly;
    createChopper: typeof createChopper;
    createStutter: typeof createStutter;
    scales: Record<ScaleName, readonly number[]>;
}

interface Event {
    time: number; t: number; k: number; v: number; shift: number; scene: number; len: number;
}

export function createEngine(sr: number, emit: (e: EngineEvent) => void, parts: Parts) {
    const DRUMS = 8, BASS = 8, SYNTH = 9, TEX = 10, TRACKS = 11;
    const CHORDS: Record<string, number[]> = { t: [0, 2, 4], 7: [0, 2, 4, 6], s: [0, 3, 4], 9: [0, 2, 4, 8], 1: [0] };
    const bus = parts.createBus(sr, TRACKS);
    const drums = parts.createDrums(bus), bass = parts.createBass(bus);
    const poly = parts.createPoly(bus), chopper = parts.createChopper(bus);
    const stutter = parts.createStutter(sr);

    let song: EngineSong | null = null, pending: SongMessage | null = null;
    let waves = {} as Waves;
    let scene = 0, queued = -1;
    let playing = false, clock = 0, step = -1, bar = 0, stepLen = sr / 8, nextTime = 0;
    let events: Event[] = [];
    let arrange: number[] | null = null;
    let recording = false, latency = 0;
    let meterFrames = 0;
    const skip = new Int32Array(TRACKS).fill(-1);
    const master: [number, number] = [0, 0];
    const held = new Map<number, { track: number; vel: number; rate: number; at: number }>();
    let random = 0x1234567;
    const rand = (): number => {
        random ^= random << 13; random ^= random >>> 17; random ^= random << 5;
        return (random >>> 0) / 4294967296;
    };

    function midiOf(degree: number, octave: number): number {
        const s = parts.scales[song!.scale] || parts.scales.minor, o = Math.floor(degree / s.length);
        return song!.root + s[degree - o * s.length] + 12 * (o + octave);
    }

    const bassOn = (degree: number, vel: number, frames: number, slide: boolean, id: number): void => {
        const s = song!.sound[BASS];
        bass.start(midiOf(degree, s.octave) + Math.round(s.tune), vel, frames, slide, id);
    };

    function chordOn(degree: number, type: string, vel: number, frames: number, id: number): void {
        const s = song!.sound[SYNTH];
        for (const offset of CHORDS[type] || CHORDS.t) poly.start(midiOf(degree + offset, s.octave), vel, frames, id, s, waves);
    }

    function release(id: number): void {
        bass.release(id);
        poly.release(id);
        chopper.release(id);
    }

    /* {{{ Sequencer */
    function load(m: SongMessage): void {
        song = m.song;
        if (m.samples) drums.samples.splice(0, drums.samples.length, ...m.samples);
        if (m.texture) chopper.setBuffer(m.texture);
        if (m.scene !== undefined) scene = m.scene;
        apply();
    }

    function apply(): void {
        stepLen = sr * 60 / song!.bpm / 4;
        bus.setDuck(song!.duck);
    }

    function applyPending(): void {
        if (pending) { const p = pending; pending = null; load(p); }
        if (queued >= 0) { scene = queued; queued = -1; }
    }

    /* The step |k| of the bar that starts now: what plays, from |time| */
    function fire(k: number, time: number): void {
        const s = song!;
        const shift = s.prog[bar % s.prog.length];
        for (let t = 0; t < TRACKS; t++) {
            if (skip[t] === k) { skip[t] = -1; continue; }
            const tr: TrackSteps = s.scenes[scene].t[t], vel = tr.v[k];
            if (!vel || (tr.p[k] < 1 && rand() > tr.p[k])) continue;
            const roll = tr.r[k] || 1;
            for (let j = 0; j < roll; j++) {
                const v = vel * (j === 0 ? 1 : 0.7 + 0.25 * j / roll);
                events.push({ time: time + j * stepLen / roll, t, k, v, shift, scene, len: Math.max(1, tr.l[k]) * stepLen / roll });
            }
        }
        events.sort((a, b) => a.time - b.time);
    }

    function play(e: Event): void {
        const tr = song!.scenes[e.scene].t[e.t];
        if (e.t < DRUMS) drums.trigger(e.t, e.v);
        else if (e.t === BASS) bassOn(tr.n[e.k] + e.shift, e.v, e.len * 0.9, !!tr.s[e.k], 0);
        else if (e.t === SYNTH) chordOn(tr.n[e.k] + e.shift, tr.c[e.k], e.v, e.len * 0.92, 0);
        else chopper.start(tr.n[e.k], e.v, e.len * 0.95, e.k, 0, song!.sound[TEX]);
    }

    function halt(): void {
        playing = false; events = []; queued = -1; arrange = null;
        if (pending) { load(pending); pending = null; }
        bass.stop(); poly.stop(); chopper.stop();
    }

    function advanceStep(): void {
        step++;
        if (step === 16) { step = 0; bar++; }
        if (step === 0) {
            applyPending();
            /* An arrangement (the export): a scene for each bar, then the end */
            if (arrange) {
                if (bar >= arrange.length) { halt(); emit({ t: "end" }); return; }
                scene = arrange[bar];
            }
        }
        const grid = nextTime;
        const swung = grid + (step & 1 ? song!.swing * stepLen * 0.66 : 0);
        fire(step, swung);
        emit({ t: "step", step, bar, scene, queued, frame: swung - clock, time: swung });
        nextTime = grid + stepLen;
    }
    /* }}} */

    /* A live hit, written where it was heard: the closest step, latency taken back */
    function record(track: number, data: RecordedStep["data"]): void {
        if (!recording || !playing) return;
        const pos = step + 1 - (nextTime - (clock - latency)) / stepLen;
        const k = ((Math.round(pos) % 16) + 16) % 16;
        const tr = song!.scenes[scene].t[track] as unknown as Record<string, unknown[]>;
        for (const key in data) tr[key][k] = data[key as keyof typeof data];
        /* It was just heard: the sequencer doesn't play it again when its time comes in a moment */
        if ((k - step + 16) % 16 === 1 && pos > step) skip[track] = k;
        emit({ t: "rec", track, step: k, scene, data });
    }

    function segment(from: number, to: number): void {
        if (to <= from || !song) return;
        bus.renderDuck(from, to, stepLen);
        drums.render(from, to);
        bass.render(from, to, song.sound[BASS], waves[song.sound[BASS].wave] || waves.saw);
        poly.render(from, to, song.sound[SYNTH]);
        chopper.render(from, to, song.sound[TEX]);
    }

    function process(n: number) {
        const out = bus.out;
        for (const channel of [out.dl, out.dr, out.el, out.er, out.rl, out.rr]) channel.fill(0, 0, n);
        let pos = 0;
        while (pos < n) {
            let next = n;
            if (playing) {
                while (playing && nextTime - clock <= pos) advanceStep();
                while (events.length && events[0].time - clock <= pos + 0.5) play(events.shift()!);
                if (events.length) next = Math.min(next, Math.ceil(events[0].time - clock));
                next = Math.min(next, Math.ceil(nextTime - clock));
            }
            /* A pad that is held in roll mode plays again and again, on the frames */
            for (const h of held.values()) {
                while (h.at - clock <= pos + 0.5) { drums.trigger(h.track, h.vel); h.at += stepLen / h.rate; }
                next = Math.min(next, Math.ceil(h.at - clock));
            }
            next = Math.max(pos + 1, Math.min(n, next));
            segment(pos, next);
            pos = next;
        }
        stutter.process(out.dl, out.dr, n);
        for (let i = 0; i < n; i += 4) {
            master[0] = Math.max(master[0], Math.abs(out.dl[i]));
            master[1] = Math.max(master[1], Math.abs(out.dr[i]));
        }
        clock += n;
        meterFrames += n;
        if (meterFrames >= sr / 24) {
            meterFrames = 0;
            emit({ t: "meter", peaks: Array.from(bus.peaks), master: [master[0], master[1]], playing });
            bus.peaks.fill(0); master[0] = master[1] = 0;
        }
        return out;
    }

    function noteOn(c: Extract<Command, { t: "noteOn" }>): void {
        if (!song) return;
        const shift = song.prog[bar % song.prog.length];
        if (c.track === BASS) {
            bassOn(c.degree, c.vel, sr * 30, !!c.slide, c.id);
            record(BASS, { n: c.degree - shift, v: c.vel, p: 1, r: 1, l: 2, s: c.slide ? 1 : 0 });
        } else if (c.track === SYNTH) {
            chordOn(c.degree, c.chord || "t", c.vel, sr * 30, c.id);
            record(SYNTH, { n: c.degree - shift, c: c.chord || "t", v: c.vel, p: 1, r: 1, l: 4 });
        } else {
            chopper.start(c.degree, c.vel, sr * 30, 0, c.id, song.sound[TEX]);
        }
    }

    function cmd(c: Command): void {
        switch (c.t) {
            case "waves": waves = c.waves; break;
            /* While it plays, the change waits for the next bar */
            case "song":
                if (playing && c.wait) pending = c; else { pending = null; load(c); }
                break;
            case "data":
                if (pending) pending.song = c.song;
                else if (song) { song = c.song; apply(); }
                break;
            case "sample":
                if (pending && pending.samples) pending.samples[c.index] = c.sample; else drums.samples[c.index] = c.sample;
                break;
            case "tracks": c.tracks.forEach((m, t) => Object.assign(bus.mix[t], m)); break;
            case "scene":
                if (playing) queued = c.scene === scene ? -1 : c.scene; else { scene = c.scene; queued = -1; }
                break;
            case "play":
                if (!song) break;
                playing = true; step = -1; bar = 0; events = []; skip.fill(-1);
                arrange = c.arrange || null;
                nextTime = clock + (c.delay || 0);
                break;
            case "stop": halt(); break;
            case "record": recording = c.on; latency = c.latency * sr; break;
            case "hit":
                if (song && c.track < DRUMS) { drums.trigger(c.track, c.vel); record(c.track, { v: c.vel, p: 1, r: c.roll || 1 }); }
                break;
            case "roll":
                if (!song) break;
                if (c.on) {
                    drums.trigger(c.track, c.vel);
                    record(c.track, { v: c.vel, p: 1, r: Math.min(4, c.rate) });
                    held.set(c.id, { track: c.track, vel: c.vel * 0.85, rate: c.rate, at: clock + stepLen / c.rate });
                } else held.delete(c.id);
                break;
            case "noteOn": noteOn(c); break;
            case "noteOff": release(c.id); break;
            case "fx": bus.send.echo = c.echo; bus.send.space = c.space; break;
            case "stutter": stutter.set(c.on, stepLen); break;
        }
    }

    return { cmd, process, get playing() { return playing; }, get clock() { return clock; }, get stepLength() { return stepLen; } };
}
