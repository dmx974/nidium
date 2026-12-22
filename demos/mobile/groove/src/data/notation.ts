/*
    The notation of the factory patterns, and the scenes made of one bar.

    Drums, one character per step:  X accent  x hit  o ghost  ? one time in two  2 3 4 a roll  . nothing
    Bass, one token per step:       degree  ^ accent  ~ slide into it  :n length in steps
    Chords, one token per step:     degree then t (triad) 7 s (sus) 9 1 (one note), :n length
    Texture:                        semitones :n length
*/
import type { ChordType, Kit, ScaleName, Scene, Song, TextureKind, TrackSound, TrackSteps } from "./types.ts";

export function blank(): TrackSteps {
    const fill = <T>(value: T): T[] => new Array<T>(16).fill(value);
    return { v: fill(0), p: fill(1), r: fill(1), n: fill(0), l: fill(1), s: fill(0), c: fill<ChordType>("t") };
}

export function copy<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function drums(text = ""): TrackSteps {
    const t = blank();
    for (let i = 0; i < 16; i++) {
        const c = text[i] || ".";
        if (c === "X") t.v[i] = 1;
        else if (c === "x") t.v[i] = 0.75;
        else if (c === "o") t.v[i] = 0.42;
        else if (c === "?") { t.v[i] = 0.6; t.p[i] = 0.5; }
        else if (c >= "2" && c <= "4") { t.v[i] = 0.7; t.r[i] = +c; }
    }
    return t;
}

/* Calls |read| for each token that isn't a rest, with its step */
function tokens(text: string, read: (token: string, step: number) => void): void {
    text.trim().split(/\s+/).forEach((token, step) => {
        if (token && token !== "." && step < 16) read(token, step);
    });
}

function bassLine(text = ""): TrackSteps {
    const t = blank();
    tokens(text, (token, i) => {
        const m = /^(-?\d+)(\^?)(~?)(?::(\d+))?$/.exec(token);
        if (!m) return;
        t.n[i] = +m[1]; t.v[i] = m[2] ? 1 : 0.75; t.s[i] = m[3] ? 1 : 0; t.l[i] = +(m[4] || 1);
    });
    return t;
}

function chordLine(text = ""): TrackSteps {
    const t = blank();
    tokens(text, (token, i) => {
        const m = /^(-?\d)([t7s91]?)(\^?)(~?)(?::(\d+))?$/.exec(token);
        if (!m) return;
        t.n[i] = +m[1]; t.c[i] = (m[2] || "t") as ChordType; t.v[i] = m[3] ? 1 : 0.7; t.l[i] = +(m[5] || 1);
    });
    return t;
}

function textureLine(text = ""): TrackSteps {
    const t = blank();
    tokens(text, (token, i) => {
        const [n, l] = token.split(":");
        t.n[i] = +n; t.v[i] = 0.75; t.l[i] = +(l || 1);
    });
    return t;
}

/* Intro, Break and Peak are made from the Groove by rules */
function scenes(groove: TrackSteps[]): Scene[] {
    const intro = copy(groove), brk = copy(groove), peak = copy(groove);
    /* Intro: the hats, the chords, the texture and a heartbeat */
    for (const i of [1, 2, 5, 8]) intro[i] = blank();
    intro[0] = drums("X.......X.......");
    intro[3].v = intro[3].v.map((v, i) => (i % 2 ? 0 : v * 0.7));
    /* Break: no kick nor snare, the bass holds its first note */
    brk[0] = blank(); brk[1] = blank(); brk[5] = blank();
    brk[2] = drums("............x...");
    brk[3].v = brk[3].v.map((v) => v * 0.55);
    const first = brk[8].v.findIndex((v) => v > 0);
    const note = blank();
    if (first >= 0) { note.n[0] = brk[8].n[first]; note.v[0] = 0.6; note.l[0] = 14; }
    brk[8] = note;
    if (!brk[10].v.some((v) => v)) brk[10] = textureLine("12:8 . . . . . . . 7:8");
    /* Peak: busier hats, open hats between the beats, a roll to close the bar, a fill of toms */
    for (let i = 0; i < 16; i++) {
        if (!peak[3].v[i]) { peak[3].v[i] = 0.34; peak[3].p[i] = 0.85; }
        if (i % 4 === 2 && !peak[4].v[i]) peak[4].v[i] = 0.55;
    }
    peak[1].v[15] = 0.6; peak[1].r[15] = 3;
    peak[5].v[13] = 0.55; peak[5].v[14] = 0.65; peak[5].p[13] = 0.7;
    peak[2].v[12] = Math.max(peak[2].v[12], 0.85);
    const names = ["Intro", "Groove", "Break", "Peak"];
    return [intro, groove, brk, peak].map((t, i) => ({ name: names[i], t }));
}

type Partials = Partial<TrackSound>;

export interface SoundOverrides {
    drums?: Record<number, Partials>;
    bass?: Partials;
    synth?: Partials;
    tex?: Partials;
}

const NEUTRAL: TrackSound = {
    level: 0.6, pan: 0, tune: 0, dly: 0, rev: 0, decay: 0.5, tone: 0.5, cut: 0.5, res: 0.1, envmod: 0,
    glide: 0.4, drive: 0, attack: 0.02, sustain: 0.5, release: 0.3, detune: 0.4, octave: 0, wave: "saw"
};

const DRUM_SOUNDS: Partials[] = [
    { level: 0.88, tone: 0.3 }, { level: 0.72, tone: 0.55, rev: 0.12 }, { level: 0.68, rev: 0.22 },
    { level: 0.6, decay: 0.4, pan: 0.2 }, { level: 0.55, decay: 0.45, pan: -0.2 },
    { level: 0.62, tone: 0.3, pan: -0.3, rev: 0.15 }, { level: 0.6, decay: 0.4, tone: 0.4, pan: 0.35, dly: 0.12 },
    { level: 0.55, decay: 0.45, pan: -0.35 }
];

function sounds(o: SoundOverrides): TrackSound[] {
    const make = (...layers: (Partials | undefined)[]): TrackSound => Object.assign({}, NEUTRAL, ...layers);
    return [
        ...DRUM_SOUNDS.map((d, i) => make(d, o.drums?.[i])),
        make({ level: 0.78, wave: "saw", cut: 0.42, res: 0.35, envmod: 0.45, decay: 0.45, drive: 0.25 }, o.bass),
        make({ level: 0.66, wave: "pad", octave: 2, cut: 0.6, attack: 0.05, decay: 0.4, sustain: 0.55, release: 0.35, detune: 0.45, dly: 0.12, rev: 0.3 }, o.synth),
        make({ level: 0.5, cut: 0.75, dly: 0.1, rev: 0.3 }, o.tex)
    ];
}

export interface SongScore {
    name: string;
    style: string;
    bpm: number;
    swing?: number;
    root: number;
    scale: ScaleName;
    prog: number[];
    duck: number;
    hue: number;
    kit: Kit;
    kind: TextureKind;
    echo?: number;
    reverb?: number;
    drums: Partial<Record<"kick" | "snare" | "clap" | "chat" | "ohat" | "tom" | "rim" | "perc", string>>;
    bass: string;
    chords: string;
    texture: string;
    sound?: SoundOverrides;
}

export function song(d: SongScore): Song {
    const names = ["kick", "snare", "clap", "chat", "ohat", "tom", "rim", "perc"] as const;
    const groove = [...names.map((n) => drums(d.drums[n])), bassLine(d.bass), chordLine(d.chords), textureLine(d.texture)];
    return {
        name: d.name, style: d.style, bpm: d.bpm, swing: d.swing || 0, root: d.root, scale: d.scale,
        prog: d.prog, duck: d.duck, kit: d.kit, textureKind: d.kind, echo: d.echo || 3, reverb: d.reverb || 1.8,
        sound: sounds(d.sound || {}), scenes: scenes(groove), hue: d.hue
    };
}
