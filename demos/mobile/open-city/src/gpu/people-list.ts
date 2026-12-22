/*
 * Who is drawn at a frame, gathered by the mesh they share: a look and how much of its detail is seen.
 */
import { MAX_PEOPLE } from "./limits.ts";

/* Everybody has a head and a body */
export const MOST_DRAWN = MAX_PEOPLE * 2;

export class PeopleList {
    /* The numbers of the people, the ones of a mesh together */
    readonly people = new Uint32Array(MOST_DRAWN);
    count = 0;
    /* What is drawn: a mesh, the first of its people and how many they are */
    readonly keys: Uint16Array;
    readonly firsts = new Uint16Array(MOST_DRAWN);
    readonly counts = new Uint16Array(MOST_DRAWN);
    batches = 0;
    private readonly added = new Uint16Array(MOST_DRAWN * 2);
    private readonly room: Uint16Array;

    constructor(keys: number) { this.keys = new Uint16Array(MOST_DRAWN); this.room = new Uint16Array(keys); }

    clear(): void { this.count = this.batches = 0; }
    add(person: number, key: number): void {
        const at = this.count++ * 2;
        this.added[at] = person; this.added[at + 1] = key;
        this.room[key]++;
    }
    /* Sorted by their keys, in one pass over them */
    gather(): void {
        const { room, added, people } = this;
        for (let key = 0, first = 0; key < room.length; key++) {
            const count = room[key];
            if (!count) continue;
            this.keys[this.batches] = key; this.firsts[this.batches] = first; this.counts[this.batches++] = count;
            room[key] = first;
            first += count;
        }
        for (let i = 0; i < this.count; i++) people[room[added[i * 2 + 1]]++] = added[i * 2];
        for (let b = 0; b < this.batches; b++) room[this.keys[b]] = 0;
    }
}
