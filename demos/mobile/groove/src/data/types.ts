/* The shape of a pattern: one bar of 16 steps per track, four scenes, and the sound of each track */

export type ScaleName = "minor" | "major" | "dorian" | "phrygian" | "harmonic" | "penta";
export type ChordType = "t" | "7" | "s" | "9" | "1";
export type WaveName = "saw" | "square" | "sine" | "pad" | "keys" | "choir" | "organ";
export type TextureKind = "vinyl" | "rain" | "choir" | "riser" | "ping" | "stab";
export type KickKind = "punch" | "808" | "deep" | "soft";
export type SnareKind = "crisp" | "soft" | "gated";
export type PercKind = "shaker" | "cowbell";

export interface Kit {
    kick: KickKind;
    snare: SnareKind;
    perc: PercKind;
}

/* A track of a scene, one value per step */
export interface TrackSteps {
    v: number[];     /* velocity, 0 is silence */
    p: number[];     /* probability */
    r: number[];     /* roll: hits in the step */
    n: number[];     /* note: a degree of the scale (semitones for the texture) */
    l: number[];     /* length in steps */
    s: number[];     /* slide */
    c: ChordType[];
}

export interface Scene {
    name: string;
    t: TrackSteps[];
}

export interface TrackSound {
    level: number;
    pan: number;
    tune: number;
    dly: number;
    rev: number;
    decay: number;
    tone: number;
    cut: number;
    res: number;
    envmod: number;
    glide: number;
    drive: number;
    attack: number;
    sustain: number;
    release: number;
    detune: number;
    octave: number;
    wave: WaveName;
}

export type SoundKey = Exclude<keyof TrackSound, "wave">;

export interface Song {
    name: string;
    style: string;
    bpm: number;
    swing: number;
    root: number;
    scale: ScaleName;
    prog: number[];
    duck: number;
    kit: Kit;
    textureKind: TextureKind;
    echo: number;
    reverb: number;
    sound: TrackSound[];
    scenes: Scene[];
    hue: number;
}
