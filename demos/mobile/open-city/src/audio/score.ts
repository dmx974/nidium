/*
 * The three songs of the radio, written for this demo. A song is a loop of bars of sixteen steps; a note is a sound of
 * the bank (src/audio/engine/bank.ts), its place, its height and how long it lasts. The audio thread plays the list.
 */
export interface Note { readonly step: number; readonly sound: string; readonly midi: number; readonly steps: number; readonly gain: number; readonly pan: number; readonly echo: number; readonly space: number }
export interface Song { readonly bpm: number; readonly swing: number; readonly steps: number; readonly notes: readonly Note[] }

/* What the notes of an instrument have in common: its sound, its loudness, its place, what it gives to the echo and the room */
interface Part { sound: string; gain: number; pan?: number; echo?: number; space?: number }
type Phrase = readonly (readonly [bar: number, step: number, midi: number, steps: number])[];

const BARS = 16, STEPS = 16;

class Sheet {
    private readonly notes: Note[] = [];

    add(part: Part, bar: number, step: number, midi: number, steps: number, accent = 1, pan = part.pan ?? 0): void {
        this.notes.push({ step: bar * STEPS + step, sound: part.sound, midi, steps, gain: part.gain * accent, pan, echo: part.echo ?? 0, space: part.space ?? 0 });
    }

    /* A bar of a drum: one character per step, from "." (nothing) and "1" (a ghost) to "9" */
    beat(part: Part, bar: number, pattern: string): void {
        for (let s = 0; s < STEPS; s++) if (pattern[s] != ".") this.add(part, bar, s, 60, 4, Number(pattern[s]) / 9);
    }

    phrase(part: Part, notes: Phrase, from = 0, up = 0): void {
        for (const [bar, step, midi, steps] of notes) this.add(part, from + bar, step, midi + up, steps, 0.85 + 0.15 * Number(step % 4 == 0));
    }

    song(bpm: number, swing: number): Song {
        return { bpm, swing, steps: BARS * STEPS, notes: this.notes.sort((a, b) => a.step - b.step) };
    }
}

/* Slow Tide: a bossa that dances barefoot, in D minor */
function slowTide(): Song {
    const sheet = new Sheet();
    const chords = [[53, 57, 60, 64], [53, 59, 64, 69], [52, 59, 62, 67], [55, 61, 65, 70], [57, 60, 64, 67], [55, 59, 62, 66], [53, 57, 60, 64], [53, 57, 60, 62]];
    const roots = [38, 43, 36, 33, 41, 40, 38, 43];
    const keys = { sound: "keys", gain: 0.115, space: 0.25 }, bass = { sound: "bass", gain: 0.34 }, guitar = { sound: "nylon", gain: 0.26, pan: 0.15, echo: 0.28, space: 0.25 };
    const pad = { sound: "pad", gain: 0.05, space: 0.5 }, flute = { sound: "flute", gain: 0.11, pan: -0.2, echo: 0.3, space: 0.4 };
    const kick = { sound: "kick", gain: 0.42 }, rim = { sound: "rim", gain: 0.17, pan: -0.3, space: 0.2 }, shaker = { sound: "shaker", gain: 0.085, pan: 0.35 }, hat = { sound: "hat", gain: 0.07, pan: 0.2 };
    const verse: Phrase = [
        [0, 2, 69, 2], [0, 4, 72, 2], [0, 6, 76, 5], [0, 12, 74, 3], [1, 0, 71, 5], [1, 6, 74, 2], [1, 8, 76, 6],
        [2, 2, 67, 2], [2, 4, 71, 2], [2, 6, 74, 5], [2, 12, 72, 3], [3, 0, 73, 4], [3, 5, 70, 2], [3, 8, 67, 2], [3, 10, 69, 5]
    ];
    const answer: Phrase = [
        [0, 0, 72, 3], [0, 3, 69, 3], [0, 6, 72, 2], [0, 8, 76, 6], [1, 0, 74, 3], [1, 3, 71, 3], [1, 6, 67, 5], [1, 13, 66, 2],
        [2, 0, 65, 3], [2, 3, 69, 3], [2, 6, 72, 4], [2, 10, 76, 2], [2, 12, 77, 4], [3, 0, 74, 8], [3, 12, 72, 2], [3, 14, 71, 2]
    ];
    for (let bar = 0; bar < BARS; bar++) {
        const chord = chords[bar % 8], root = roots[bar % 8], second = bar >= 8;
        for (const [step, steps, accent] of [[0, 3, 1], [3, 2, 0.7], [6, 4, 0.9], [10, 2, 0.65], [13, 3, 0.75]]) chord.forEach((m, k) => sheet.add(keys, bar, step, m, steps, accent, (k - 1.5) * 0.22));
        for (const [step, up, steps] of [[0, 0, 5], [6, 7, 2], [8, 0, 5], [14, bar % 2 ? 5 : 7, 2]]) sheet.add(bass, bar, step, root + up, steps, step % 8 ? 0.75 : 1);
        sheet.beat(kick, bar, bar % 4 == 3 ? "8...5...8...5.6." : "8...5...8...5...");
        sheet.beat(rim, bar, bar % 2 ? "..8.8..........." : "8..8..8.........");
        sheet.beat(shaker, bar, "8353935383539353");
        sheet.beat(hat, bar, "..7...7...7...7.");
        if (second) for (const m of chord) sheet.add(pad, bar, 0, m + 12, 15, 1, m % 2 ? 0.5 : -0.5);
        /* In the second half the guitar rolls the chords while the flute sings */
        if (second && bar < 12) [0, 2, 3, 5, 7, 8, 10, 12, 14].forEach((step, k) => sheet.add(guitar, bar, step, chord[[0, 2, 1, 3, 2, 0, 2, 3, 1][k]] + 12, 3, 0.55));
    }
    sheet.phrase(guitar, verse); sheet.phrase(guitar, answer, 4);
    sheet.phrase(flute, verse, 8); sheet.phrase(guitar, answer, 12); sheet.phrase(flute, answer, 12, 12);
    return sheet.song(104, 0.14);
}

/* Causeway at Two: wet asphalt, sodium lamps, F sharp minor */
function causeway(): Song {
    const sheet = new Sheet();
    const chords = [[54, 57, 61, 64], [50, 54, 57, 61], [52, 57, 61, 64], [52, 56, 59, 64]], roots = [42, 38, 45, 40];
    const bass = { sound: "synth", gain: 0.24 }, pad = { sound: "pad", gain: 0.075, space: 0.5 }, arp = { sound: "blip", gain: 0.085, echo: 0.45, space: 0.2 };
    const lead = { sound: "lead", gain: 0.10, echo: 0.4, space: 0.4 }, kick = { sound: "kick", gain: 0.50 }, snare = { sound: "snare", gain: 0.26, space: 0.6 };
    const hat = { sound: "hat", gain: 0.075, pan: 0.25 }, tom = { sound: "tom", gain: 0.34, space: 0.4 };
    const song: Phrase = [
        [0, 0, 73, 6], [0, 6, 76, 2], [0, 8, 78, 11], [1, 4, 76, 4], [1, 8, 73, 8], [2, 0, 74, 6], [2, 6, 78, 2], [2, 8, 81, 11], [3, 4, 78, 4], [3, 8, 76, 8],
        [4, 0, 76, 10], [4, 10, 73, 2], [4, 12, 71, 4], [5, 0, 69, 8], [5, 8, 71, 4], [5, 12, 73, 4], [6, 0, 71, 12], [6, 12, 68, 4], [7, 0, 66, 4], [7, 4, 68, 4], [7, 8, 71, 8]
    ];
    for (let bar = 0; bar < BARS; bar++) {
        const turn = Math.floor(bar / 2) % 4, chord = chords[turn], root = roots[turn], fill = bar % 8 == 7;
        for (let s = 0; s < STEPS; s += 2) sheet.add(bass, bar, s, root + (s % 8 == 6 ? 12 : 0), 2, s % 4 ? 0.78 : 1);
        if (bar % 2 == 0) for (const m of chord) sheet.add(pad, bar, 0, m + 12, 31, 1, m % 2 ? 0.55 : -0.55);
        sheet.beat(kick, bar, bar % 2 ? "9.......9.6....." : "9.......9.......");
        sheet.beat(snare, bar, fill ? "....9..........." : "....9.......9...");
        sheet.beat(hat, bar, "7.4.7.4.7.4.7.47");
        if (fill) [67, 64, 60, 55].forEach((m, k) => sheet.add(tom, bar, 12 + k, m, 4, 1, 0.6 - k * 0.4));
        if (bar >= 4) for (let s = 0; s < STEPS; s++) sheet.add(arp, bar, s, chord[[0, 2, 1, 3, 2, 1, 3, 2][s % 8]] + 24, 2, s % 4 ? 0.6 : 1, s % 2 ? 0.4 : -0.4);
    }
    sheet.phrase(lead, song, 8);
    return sheet.song(96, 0);
}

/* Forty Doors: what Undertow plays after the list, a warehouse with the tide under it, E minor */
function fortyDoors(): Song {
    const sheet = new Sheet();
    const chords = [[52, 55, 59, 62], [52, 55, 59, 62], [48, 55, 59, 64], [50, 57, 60, 66]], roots = [40, 40, 36, 38];
    const bass = { sound: "synth", gain: 0.27 }, stab = { sound: "keys", gain: 0.12, echo: 0.55, space: 0.35 }, pad = { sound: "pad", gain: 0.06, space: 0.6 };
    const bell = { sound: "blip", gain: 0.085, echo: 0.5, space: 0.4 }, lead = { sound: "lead", gain: 0.085, echo: 0.45, space: 0.5 };
    const kick = { sound: "kick", gain: 0.55 }, snare = { sound: "snare", gain: 0.20, space: 0.35 }, hat = { sound: "hat", gain: 0.085, pan: 0.2 };
    const shaker = { sound: "shaker", gain: 0.07, pan: -0.35 }, rim = { sound: "rim", gain: 0.12, pan: 0.4, echo: 0.5 }, tom = { sound: "tom", gain: 0.28, space: 0.5 };
    const call: Phrase = [
        [0, 0, 76, 3], [0, 3, 79, 3], [0, 6, 78, 8], [1, 2, 74, 4], [1, 6, 71, 9], [2, 0, 72, 3], [2, 3, 76, 3], [2, 6, 79, 8], [3, 2, 78, 4], [3, 6, 74, 5], [3, 12, 75, 4]
    ];
    for (let bar = 0; bar < BARS; bar++) {
        const turn = Math.floor(bar / 2) % 4, chord = chords[turn], root = roots[turn], rests = bar == 7 || bar == 15;
        for (const [step, up, steps] of [[0, 0, 2], [3, 0, 2], [6, 12, 1], [7, 0, 2], [10, 0, 2], [13, 10, 1], [14, 12, 2]]) sheet.add(bass, bar, step, root + up, steps, step % 4 ? 0.8 : 1);
        for (const step of bar % 2 ? [2, 5, 11] : [2, 10]) chord.forEach((m, k) => sheet.add(stab, bar, step, m + 12, 1, step == 2 ? 1 : 0.7, (k - 1.5) * 0.25));
        if (bar % 2 == 0) for (const m of chord) sheet.add(pad, bar, 0, m + 12, 31, 1, m % 2 ? 0.6 : -0.6);
        sheet.beat(kick, bar, rests ? "9...9..........." : "9...9...9...9...");
        sheet.beat(snare, bar, "....8.......8..3");
        sheet.beat(hat, bar, "..8...8...8...8.");
        sheet.beat(rim, bar, "...6......6..4..");
        if (bar >= 4) sheet.beat(shaker, bar, "6373637363736373");
        if (rests) [60, 57, 52, 48, 45, 40].forEach((m, k) => sheet.add(tom, bar, 8 + k + Number(k > 3), m, 3, 0.8, 0.5 - k * 0.2));
        if (bar >= 8) for (let s = 1; s < STEPS; s += 3) sheet.add(bell, bar, s, chord[(s + bar) % 4] + 24, 2, 0.8, s % 2 ? 0.5 : -0.5);
    }
    sheet.phrase(lead, call, 4); sheet.phrase(lead, call, 12, 12);
    return sheet.song(122, 0.05);
}

export const makeSongs = (): Song[] => [slowTide(), causeway(), fortyDoors()];
