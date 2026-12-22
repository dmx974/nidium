/* A tone curve: monotone cubic interpolation of its points, so it never overshoots. */
import type { Curve } from "./settings.ts";

/* Writes `count` samples of the curve into `out`, every `stride` places from `offset` */
export function sampleCurve(points: Curve, out: Float32Array, offset = 0, stride = 1, count = 256): void {
    const n = points.length, x = points.map((p) => p[0]), y = points.map((p) => p[1]);
    const d: number[] = [], m: number[] = [];
    for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / Math.max(1e-6, x[i + 1] - x[i]));
    m.push(d[0]);
    for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
    m.push(d[n - 2]);
    for (let i = 0; i < n - 1; i++) {
        if (d[i] == 0) { m[i] = m[i + 1] = 0; continue; }
        const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
        if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    let k = 0;
    for (let j = 0; j < count; j++) {
        const v = j / (count - 1);
        let r;
        if (v <= x[0]) r = y[0];
        else if (v >= x[n - 1]) r = y[n - 1];
        else {
            while (v > x[k + 1]) k++;
            const h = x[k + 1] - x[k], t = (v - x[k]) / h, t2 = t * t, t3 = t2 * t;
            r = (2 * t3 - 3 * t2 + 1) * y[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * y[k + 1] + (t3 - t2) * h * m[k + 1];
        }
        out[offset + j * stride] = Math.min(1, Math.max(0, r));
    }
}

export const isStraight = (c: Curve): boolean => c.length == 2 && !c[0][0] && !c[0][1] && c[1][0] == 1 && c[1][1] == 1;
