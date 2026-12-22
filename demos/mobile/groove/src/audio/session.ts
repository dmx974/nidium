/*
    The document: the bank of patterns, the scene and the mixer of the moment, the undo stack, and
    what goes to the engine when something changes. It is plain data (the interface keeps a revision
    number in its store), saved in the private storage of the application.
*/
import { FACTORY } from "../data/songs.ts";
import { copy } from "../data/notation.ts";
import { DRUMS } from "../data/tracks.ts";
import type { Scene, Song } from "../data/types.ts";
import { bridge, send, startGraph } from "./bridge.ts";
import type { EngineSong, Mix, Waves } from "./engine/protocol.ts";
import { drumHit } from "./sounds/drums.ts";
import { texture } from "./sounds/textures.ts";
import { allWaves } from "./sounds/wavetables.ts";

const FILE = "private://groove-bank.json";
const UNDO_LEVELS = 40;

export const session = {
    bank: FACTORY.map((s) => copy(s)) as Song[],
    index: 0,
    scene: 1,
    mute: new Array<boolean>(11).fill(false),
    solo: new Array<boolean>(11).fill(false),
    undo: [] as { index: number; json: string }[],
    booted: false
};

export const song = (): Song => session.bank[session.index];
export const pattern = (): Scene => song().scenes[session.scene];

/* {{{ The sounds, computed once and copied to the audio thread */
let waves: Waves | null = null;
const drumCache = new Map<string, Float32Array>();
const textureCache = new Map<string, Float32Array>();

export function prepareWaves(): Waves {
    return waves || (waves = allWaves());
}

function drumSample(i: number): Float32Array {
    const s = song(), p = s.sound[i];
    const key = [i, p.tune, p.decay, p.tone, s.kit.kick, s.kit.snare, s.kit.perc].join("|");
    let sample = drumCache.get(key);
    if (!sample) {
        sample = drumHit(i, p, s.kit, bridge.graph!.dsp.sampleRate);
        if (drumCache.size > 96) drumCache.delete(drumCache.keys().next().value as string);
        drumCache.set(key, sample);
    }
    return sample;
}

function textureSample(): Float32Array {
    const s = song(), key = s.textureKind + "|" + s.root;
    let sample = textureCache.get(key);
    if (!sample) {
        sample = texture(s.textureKind, bridge.graph!.dsp.sampleRate, s.root);
        textureCache.set(key, sample);
    }
    return sample;
}
/* }}} */

function engineSong(): EngineSong {
    const { bpm, swing, root, scale, prog, duck, sound, scenes } = song();
    return { bpm, swing, root, scale, prog, duck, sound, scenes };
}

export function sendTracks(): void {
    const tracks: Mix[] = song().sound.map((p, t) => ({
        level: p.level, pan: p.pan, dly: p.dly, rev: p.rev, mute: session.mute[t], solo: session.solo[t]
    }));
    send({ t: "tracks", tracks });
}

export function sendTempoEffects(): void {
    const s = song(), beat = 60 / s.bpm;
    bridge.graph?.delay.set({ time: Math.min(1400, Math.round(beat / 4 * s.echo * 1000)) });
    bridge.graph?.reverb.set({ decay: s.reverb });
}

export function sendData(): void {
    send({ t: "data", song: engineSong() });
    sendTracks();
}

/* The whole pattern. While it plays, |wait| leaves the change to the next bar */
export function sendSong(wait = false): void {
    if (!session.booted) return;
    const samples: Float32Array[] = [];
    for (let i = 0; i < DRUMS; i++) samples.push(drumSample(i));
    send({ t: "song", song: engineSong(), samples, texture: textureSample(), scene: session.scene, wait });
    sendTracks();
    sendTempoEffects();
}

export function sendSample(track: number): void {
    if (session.booted) send({ t: "sample", index: track, sample: drumSample(track) });
}

/* The audio graph, started by the first thing that has to sound */
export function boot(): boolean {
    if (session.booted) return true;
    if (!startGraph()) return false;
    session.booted = true;
    send({ t: "waves", waves: prepareWaves() });
    sendSong();
    return true;
}

export function load(index: number, wait: boolean): void {
    session.index = (index + session.bank.length) % session.bank.length;
    sendSong(wait);
}

/* {{{ Undo: copies of the pattern, taken before each gesture */
export function checkpoint(): void {
    session.undo.push({ index: session.index, json: JSON.stringify(song()) });
    if (session.undo.length > UNDO_LEVELS) session.undo.shift();
}

export function undo(): boolean {
    const last = session.undo.pop();
    if (!last) return false;
    session.bank[last.index] = JSON.parse(last.json) as Song;
    session.index = last.index;
    sendSong();
    return true;
}
/* }}} */

/* {{{ Save and load */
export function save(): boolean {
    try {
        const file = new File(FILE);
        file.openSync("w+");
        file.writeSync(JSON.stringify({ version: 1, index: session.index, scene: session.scene, bank: session.bank }));
        file.close();
        return true;
    } catch (e) {
        console.log("[groove] save: " + e);
        return false;
    }
}

export function restore(wait: boolean): boolean {
    try {
        const data = JSON.parse(File.readSync(FILE, { encoding: "utf8" }) as string);
        if (data.version !== 1 || data.bank.length !== session.bank.length) return false;
        session.bank = data.bank as Song[];
        session.index = data.index;
        session.scene = data.scene;
        sendSong(wait);
        return true;
    } catch (e) {
        /* Nothing saved yet, or a file that isn't ours */
        console.log("[groove] load: " + e);
        return false;
    }
}

export function factoryReset(): void {
    checkpoint();
    session.bank[session.index] = copy(FACTORY[session.index]);
    sendSong();
}
/* }}} */
