/* The same seed gives the same numbers */

export interface Random {
    (): number;
    range(lo: number, hi: number): number;
    int(n: number): number;
}

export function random(seed: number): Random {
    let a = seed >>> 0 || 1;
    const next = (() => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }) as Random;
    next.range = (lo: number, hi: number) => lo + (hi - lo) * next();
    next.int = (n: number) => Math.floor(next() * n);
    return next;
}
