/* The eleven tracks: eight drum voices, the bass, the chords and the chopped texture */
import type { SoundKey } from "./types.ts";

export const DRUMS = 8;
export const BASS = 8;
export const SYNTH = 9;
export const TEXTURE = 10;
export const TRACK_COUNT = 11;

export interface TrackInfo {
    readonly name: string;
    readonly color: string;
}

export const TRACKS: readonly TrackInfo[] = [
    { name: "Kick", color: "#ff5d5d" }, { name: "Snare", color: "#ff9a4d" }, { name: "Clap", color: "#ffd24d" },
    { name: "Hat", color: "#d6f25a" }, { name: "Open", color: "#72e88a" }, { name: "Tom", color: "#4fe3c1" },
    { name: "Rim", color: "#4fc8ff" }, { name: "Perc", color: "#6b95ff" }, { name: "Bass", color: "#9b7bff" },
    { name: "Chord", color: "#e07bff" }, { name: "Chop", color: "#ff6fb5" }
];

export const SCENE_NAMES: readonly string[] = ["Intro", "Groove", "Break", "Peak"];

export interface KnobSpec {
    readonly key: SoundKey;
    readonly label: string;
    readonly min: number;
    readonly max: number;
}

const knob = (key: SoundKey, label: string, min = 0, max = 1): KnobSpec => ({ key, label, min, max });
const LEVEL = knob("level", "Level"), TUNE = knob("tune", "Tune", -12, 12), PAN = knob("pan", "Pan", -1, 1);
const DECAY = knob("decay", "Decay"), ECHO = knob("dly", "Echo"), SPACE = knob("rev", "Space");
const CUT = knob("cut", "Cutoff"), ATTACK = knob("attack", "Attack"), RELEASE = knob("release", "Release");

const DRUM_KNOBS = [LEVEL, TUNE, DECAY, knob("tone", "Tone"), PAN, ECHO, SPACE];
const BASS_KNOBS = [LEVEL, CUT, knob("res", "Reson."), knob("envmod", "Env"), DECAY, knob("glide", "Glide"), knob("drive", "Drive"), ECHO];
const SYNTH_KNOBS = [LEVEL, CUT, ATTACK, DECAY, knob("sustain", "Sustain"), RELEASE, knob("detune", "Width"), SPACE];
const TEXTURE_KNOBS = [LEVEL, knob("tune", "Pitch", -12, 12), CUT, ATTACK, RELEASE, PAN, ECHO, SPACE];

export function knobsOf(track: number): readonly KnobSpec[] {
    return track < DRUMS ? DRUM_KNOBS : track === BASS ? BASS_KNOBS : track === SYNTH ? SYNTH_KNOBS : TEXTURE_KNOBS;
}
