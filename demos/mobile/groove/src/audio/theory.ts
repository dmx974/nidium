/* Scales and chords: the keyboard is locked to the scale of the pattern */
import type { ChordType, ScaleName } from "../data/types.ts";

export const SCALES: Record<ScaleName, readonly number[]> = {
    minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10], harmonic: [0, 2, 3, 5, 7, 8, 11], penta: [0, 3, 5, 7, 10]
};

export const CHORD_TYPES: readonly { id: ChordType; label: string }[] = [
    { id: "t", label: "Triad" }, { id: "7", label: "7th" }, { id: "s", label: "Sus" },
    { id: "9", label: "9th" }, { id: "1", label: "Note" }
];

export const NOTE_NAMES: readonly string[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/* The note of a degree of a scale, |root| being the MIDI note of degree 0 */
export function noteOf(root: number, scale: ScaleName, degree: number): number {
    const s = SCALES[scale], o = Math.floor(degree / s.length);
    return root + s[degree - o * s.length] + 12 * o;
}

/* The degree of the note of the scale that is the closest to a MIDI note */
export function degreeOf(root: number, scale: ScaleName, note: number): number {
    const s = SCALES[scale], guess = Math.floor((note - root) / 12) * s.length;
    let best = guess, distance = Infinity;
    for (let d = guess - 1; d <= guess + s.length + 1; d++) {
        const away = Math.abs(noteOf(root, scale, d) - note);
        if (away < distance) { best = d; distance = away; }
    }
    return best;
}

export function degreeName(root: number, scale: ScaleName, degree: number): string {
    return NOTE_NAMES[noteOf(root, scale, degree) % 12];
}
