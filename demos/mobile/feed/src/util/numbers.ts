/* Numbers, and the short texts they are read as */

export function clamp(value: number, low: number, high: number): number {
    return value < low ? low : value > high ? high : value;
}

export function mix(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

export function easeOut(t: number): number {
    return 1 - Math.pow(1 - t, 4);
}

function short(n: number, unit: number, letter: string): string {
    const value = n / unit;
    return value.toFixed(value >= 10 ? 0 : 1).replace(".0", "") + letter;
}

/* 1234567 is "1.2M" */
export function count(n: number): string {
    return n >= 1e6 ? short(n, 1e6, "M") : n >= 1e3 ? short(n, 1e3, "k") : String(n);
}

/* How long ago: "now", "12 min", "3 h", "5 d"... */
export function age(time: number, now: number = Date.now()): string {
    const minutes = Math.max(0, now - time) / 60000;
    const days = Math.floor(minutes / 1440);

    if (minutes < 1) return "now";
    if (minutes < 60) return Math.floor(minutes) + " min";
    if (days < 1) return Math.floor(minutes / 60) + " h";
    if (days < 14) return days + " d";
    if (days < 60) return Math.floor(days / 7) + " wk";
    if (days < 700) return Math.floor(days / 30) + " mo";
    return Math.floor(days / 365) + " y";
}

/* The same in a sentence: "just now", "12 min ago" */
export function ago(time: number): string {
    const since = age(time);
    return since == "now" ? "just now" : since + " ago";
}

/* Seconds as a player shows them: "1:05", "1:02:09" */
export function clock(seconds: number): string {
    const total = Math.max(0, Math.round(seconds));
    const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
    const two = (n: number): string => String(n).padStart(2, "0");

    return hours ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}
