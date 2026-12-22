/*
 * A small generator of random numbers: the same seed gives the same city.
 */

export class Random {
    private state: number;

    constructor(seed: number) {
        this.state = seed >>> 0 || 1;
    }

    /* 0 to 1 */
    next(): number {
        let t = this.state = (this.state + 0x6D2B79F5) | 0;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    range(lo: number, hi: number): number {
        return lo + (hi - lo) * this.next();
    }

    int(lo: number, hi: number): number {
        return Math.floor(this.range(lo, hi + 1));
    }

    pick<T>(list: readonly T[]): T {
        return list[Math.floor(this.next() * list.length)];
    }

    chance(probability: number): boolean {
        return this.next() < probability;
    }
}
