/* The settings, in the units of the develop shader: the layout of its `struct U`, as floats. */
import { HUES, LOOKS } from "../model/catalog.ts";
import { isStraight } from "../model/curve.ts";
import { apply } from "../model/geometry.ts";
import type { Layout } from "../model/geometry.ts";
import type { Settings, Zone } from "../model/settings.ts";

export const UNIFORM_FLOATS = 168;

export interface DevelopOptions {
    /* The mask whose weight goes in the alpha, for the overlay */
    mask?: number;
    look?: number;
    noFrame?: boolean;
}

export function writeUniforms(u: Float32Array, s: Settings, width: number, height: number, sourceLong: number, layout: Layout, options: DevelopOptions = {}): void {
    const long = Math.max(width, height);
    const look = options.look ?? s.look;
    u.fill(0);
    u.set([width, height, width * 1600 / long, height * 1600 / long]);
    u.set([s.exposure, s.contrast / 100, s.highlights / 100, s.shadows / 100], 4);
    u.set([s.whites / 100, s.blacks / 100, s.temp / 100, s.tint / 100], 8);
    u.set([s.vibrance / 100, s.saturation / 100, s.clarity / 100, s.dehaze / 100], 12);
    u.set([s.sharpen / 100, Math.max(1, Math.round(long / 2000)), s.vignette / 100, s.grain / 100], 16);
    u.set([options.noFrame ? 0 : s.border, s.leak, s.leakAmount / 100, look >= 0 ? s.lookStrength / 100 : 0], 20);
    const mixed = s.mix.some((m) => m.h || m.s || m.l);
    u.set([width / height, mixed ? 1 : 0, s.curves.every(isStraight) ? 0 : 1, options.mask ?? -1], 24);
    for (let i = 0; i < HUES.length; i++) u.set([s.mix[i].h / 100, s.mix[i].s / 100, s.mix[i].l / 100, 0], 28 + i * 4);

    (["shadows", "mids", "highs"] as Zone[]).forEach((zone, i) => {
        const g = s.grade[zone];
        const hue = Math.atan2(-g.y, g.x) * 180 / Math.PI;
        u.set([...tint(hue, Math.min(1, Math.hypot(g.x, g.y)) * 0.22), g.l / 100 * 0.18], 60 + i * 4);
    });
    u.set([...tint(s.split.shadowHue, s.split.shadowAmount / 100 * 0.22), -s.split.balance / 100], 72);
    u.set(tint(s.split.highHue, s.split.highAmount / 100 * 0.22), 76);

    if (look >= 0) {
        const l = LOOKS[look];
        u.set([...l.lift, l.sat, ...l.gamma, l.contrast, ...l.gain, l.fade, ...l.shadow, l.mono, ...l.high, 0, ...l.mix, 0], 80);
    }
    writeMasks(u, s, sourceLong, layout);
}

/* Masks are kept in the source picture; the shader wants them in the output */
function writeMasks(u: Float32Array, s: Settings, sourceLong: number, layout: Layout): void {
    s.masks.forEach((m, i) => {
        const o = 104 + i * 16;
        if (m.type == "linear") {
            u.set([...apply(layout.inverse, m.a[0], m.a[1]), ...apply(layout.inverse, m.b[0], m.b[1])], o);
        } else if (m.type == "radial") {
            u.set([...apply(layout.inverse, m.c[0], m.c[1]), m.rx * sourceLong / layout.height, m.ry * sourceLong / layout.height, m.feather], o);
        }
        u.set([m.exposure, m.contrast / 100, m.saturation / 100, m.temp / 100], o + 8);
        u.set([m.type == "linear" ? 1 : m.type == "radial" ? 2 : 3, m.invert ? 1 : 0], o + 12);
    });
}

/* The color of a hue without its luminance, times an amount */
function tint(hue: number, amount: number): [number, number, number] {
    const k = ((hue % 360) + 360) % 360 / 60;
    const c = (n: number) => Math.min(1, Math.max(0, Math.abs(((n + k) % 6) - 3) - 1));
    const rgb = [c(0), c(4), c(2)];
    const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    return [(rgb[0] - y) * amount, (rgb[1] - y) * amount, (rgb[2] - y) * amount];
}
