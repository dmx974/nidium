/*
 * Plays the bank: the loops of the island and of the car, the noises, and the songs of the radio. As the bank it runs
 * on the audio thread, where it's sent as text, and allocates nothing once it plays.
 */
import type { Bank, Sample } from "./bank.ts";
import type { Ambience, Command, Levels } from "./protocol.ts";
import type { Note, Song } from "../score.ts";

/* Six channels: what is heard as it is, what goes to the echo, what goes to the room */
export type Outputs = readonly Float32Array[];

export interface Mixer {
    command(command: Command): void;
    process(out: Outputs, count: number): void;
}

export function islandMixer(rate: number, bank: Bank): Mixer {
    interface Voice { sample: Sample | null; at: number; step: number; left: number; right: number; echo: number; space: number; level: number; rise: number; fall: number; hold: number; radio: boolean }
    interface Loop { sample: Sample; at: number; step: number; toStep: number; gain: number; toGain: number; pan: number; space: number }
    const VOICES = 30, ratio = bank.rate / rate;
    const voices: Voice[] = [], loops: Record<string, Loop> = {};
    for (let k = 0; k < VOICES; k++) voices.push({ sample: null, at: 0, step: 0, left: 0, right: 0, echo: 0, space: 0, level: 0, rise: 0, fall: 0, hold: 0, radio: false });
    for (const name of ["sea", "wind", "idle", "work", "tires", "rain", "horn", "siren"]) loops[name] = { sample: bank.samples[name], at: 0, step: ratio, toStep: ratio, gain: 0, toGain: 0, pan: 0, space: 0 };

    let songs: readonly Song[] = [], song = -1, cursor = 0, clock = 0, radioGain = 0, paused = false, radioOnly = false, time = 0;
    let levels: Levels = { master: 0.7, radio: 0.6, engine: 0.7, world: 0.7 };
    let now: Ambience = { driving: false, revs: 0, load: 0, slip: 0, speed: 0, siren: 0, sea: 0, wind: 0, rain: 0, horn: false, wet: 0, rotor: 0 };

    const play = (name: string, gain: number, step: number, pan: number, seconds: number, release: number, echo: number, space: number, radio: boolean): void => {
        const sample = bank.samples[name];
        if (!sample || !sample.ready) return;
        /* The one that is the quietest makes room */
        let voice = voices[0], least = Infinity;
        for (let k = 0; k < VOICES; k++) {
            const v = voices[k], loud = v.sample ? v.level * (v.left + v.right) : -1;
            if (loud < least) { least = loud; voice = v; }
        }
        voice.sample = sample; voice.at = 0; voice.step = step;
        voice.left = gain * Math.sqrt(0.5 - pan * 0.5); voice.right = gain * Math.sqrt(0.5 + pan * 0.5);
        voice.echo = echo; voice.space = space; voice.radio = radio;
        voice.level = sample.loop < 0 ? 1 : 0; voice.rise = 1 / (0.05 * rate); voice.hold = Math.round(seconds * rate); voice.fall = 1 / (release * rate);
    };

    const playNote = (note: Note, stepSeconds: number): void => {
        const sample = bank.samples[note.sound];
        if (!sample) return;
        const drum = note.midi == 60 && sample.loop < 0, pitch = 440 * Math.pow(2, (note.midi - 69) / 12);
        play(note.sound, note.gain, drum ? ratio : ratio * pitch / sample.pitch, note.pan, drum ? 9 : note.steps * stepSeconds * 0.92, sample.loop < 0 ? 0.09 : 0.35, note.echo, note.space, true);
    };

    /* The notes that start in the next samples; early enough for an ear, a block is 20 ms */
    const sequence = (count: number): void => {
        const current = songs[song];
        if (!current || radioGain < 0.001) return;
        const stepSeconds = 60 / current.bpm / 4, until = clock + count / rate / stepSeconds;
        for (let guard = 0; guard < 200; guard++) {
            const note = current.notes[cursor];
            if (!note) { if (until < current.steps) break; cursor = 0; clock -= current.steps; return; }
            if (note.step + (note.step % 2 ? current.swing : 0) >= until) break;
            playNote(note, stepSeconds);
            cursor++;
        }
        clock = until;
    };

    const mixVoice = (v: Voice, out: Outputs, count: number, gain: number): void => {
        const sample = v.sample!, { data, loop } = sample, end = data.length - 2, { step, rise, fall } = v;
        const left = v.left * gain, right = v.right * gain, { echo, space } = v, L = out[0], R = out[1], EL = out[2], ER = out[3], SL = out[4], SR = out[5];
        let { at, level, hold } = v;
        for (let i = 0; i < count; i++) {
            if (hold > 0) { hold--; if (level < 1) level += rise; }
            else if ((level -= fall) <= 0) { v.sample = null; return; }
            const k = at | 0, a = data[k], y = (a + (data[k + 1] - a) * (at - k)) * level, l = y * left, r = y * right;
            L[i] += l; R[i] += r;
            if (echo > 0) { EL[i] += l * echo; ER[i] += r * echo; }
            if (space > 0) { SL[i] += l * space; SR[i] += r * space; }
            at += step;
            if (at >= end) { if (loop < 0) { v.sample = null; return; } at -= end - loop; }
        }
        v.at = at; v.level = level; v.hold = hold;
    };

    const mixLoop = (v: Loop, out: Outputs, count: number): void => {
        const { data, loop, ready } = v.sample;
        if (!ready || (v.gain < 0.0004 && v.toGain < 0.0004)) { v.gain = v.toGain; v.step = v.toStep; return; }
        const end = data.length - 2, L = out[0], R = out[1], SL = out[4], SR = out[5], dg = (v.toGain - v.gain) / count, ds = (v.toStep - v.step) / count;
        const l = 1 - v.pan, r = 1 + v.pan, { space } = v;
        let { at, gain, step } = v;
        for (let i = 0; i < count; i++) {
            const k = at | 0, a = data[k], y = (a + (data[k + 1] - a) * (at - k)) * gain;
            L[i] += y * l; R[i] += y * r;
            if (space > 0) { SL[i] += y * space; SR[i] += y * space; }
            gain += dg; step += ds; at += step;
            if (at >= end) at -= end - loop;
        }
        v.at = at; v.gain = v.toGain; v.step = v.toStep;
    };

    /* What each loop should be like now; it gets there in one block, the smoothing is on what the game says */
    const heard = { revs: 0.16, load: 0, slip: 0, speed: 0, inside: 0, horn: 0, siren: 0, rotor: 0 };
    const aim = (seconds: number): void => {
        const k = 1 - Math.exp(-seconds * 11), on = paused ? 0 : 1, car = levels.engine * on, world = levels.world * on;
        const near = (from: number, to: number): number => from + (to - from) * k;
        heard.revs = near(heard.revs, now.revs); heard.load = near(heard.load, now.load); heard.slip = near(heard.slip, now.slip); heard.speed = near(heard.speed, now.speed);
        heard.inside = near(heard.inside, now.driving ? 1 : 0); heard.horn = near(heard.horn, now.horn && now.driving ? 1 : 0); heard.siren = near(heard.siren, now.siren); heard.rotor = near(heard.rotor, now.rotor);
        const { revs, load, inside, slip, speed } = heard, turn = ratio * (34 + revs * 128) / 60;
        loops.idle.toStep = turn; loops.work.toStep = turn * 1.002;
        loops.idle.toGain = car * inside * (0.32 + 0.10 * revs) * (1 - load * 0.6);
        loops.work.toGain = car * inside * (0.04 + load * 0.30 + revs * 0.12);
        loops.tires.toStep = ratio * (0.82 + speed * 0.008); loops.tires.toGain = car * slip * slip * 0.34 * (1 - now.wet * 0.75);
        loops.wind.toStep = ratio * (0.8 + speed * 0.012); loops.wind.toGain = world * (0.02 + now.wind * 0.004 + Math.min(1, speed * speed / 1800) * 0.22);
        /* The blades: the wind, eight times a second */
        const blade = Math.max(0, Math.sin(time * 50)) ** 2 * heard.rotor * heard.rotor;
        loops.wind.toGain += world * blade * 0.34; loops.wind.toStep *= 1 - heard.rotor * 0.45;
        loops.sea.toGain = world * now.sea * (1 - inside * 0.5) * 0.32;
        loops.rain.toGain = world * now.rain * 0.26; loops.rain.pan = 0;
        loops.horn.toGain = car * heard.horn * 0.12; loops.horn.space = 0.3;
        loops.siren.toStep = ratio * (1.25 + 0.5 * Math.sin(time * 4.4)); loops.siren.toGain = world * heard.siren * heard.siren * 0.07; loops.siren.space = 0.5; loops.siren.pan = 0.3 * Math.sin(time * 0.7);
    };

    return {
        command(command: Command): void {
            if (command.type == "songs") songs = command.songs;
            else if (command.type == "follow") now = command.now;
            else if (command.type == "levels") levels = command.levels;
            else if (command.type == "pause") { paused = command.paused; radioOnly = command.radio; }
            else if (command.type == "hit") play(command.sound, command.gain * levels.world, ratio * command.rate, 0, 9, 0.1, 0, command.space, false);
            else if (command.song != song) { song = command.song; cursor = 0; clock = 0; for (const v of voices) if (v.radio) v.hold = 0; }
        },
        process(out: Outputs, count: number): void {
            for (const channel of out) channel.fill(0, 0, count);
            /* The rest of the bank, a little at each block */
            bank.work(count * 3);
            const seconds = count / rate, playing = song >= 0 && (paused ? radioOnly : now.driving);
            time += seconds;
            radioGain += ((playing ? levels.radio * 1.25 : 0) - radioGain) * (1 - Math.exp(-seconds * 6));
            aim(seconds);
            sequence(count);
            for (const name in loops) mixLoop(loops[name], out, count);
            for (let k = 0; k < VOICES; k++) if (voices[k].sample) mixVoice(voices[k], out, count, voices[k].radio ? radioGain : 1);
        }
    };
}
