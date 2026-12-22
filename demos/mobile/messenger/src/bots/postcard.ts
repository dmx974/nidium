/*
    A picture made without a canvas, for the picture bot of a server: a sea, a sun and some ridges, in 256 colors,
    written as a PNG (its data isn't compressed: there is no deflate in a few lines).
*/

type Color = [number, number, number];

export interface Postcard {
    bytes: Uint8Array;
    w: number;
    h: number;
    thumb: string;
}

/* The top of the sky, its middle, the horizon, the sea */
const SKIES: [Color, Color, Color, Color][] = [
    [[38, 24, 74], [214, 84, 92], [255, 196, 130], [24, 30, 66]],
    [[20, 60, 96], [98, 176, 190], [250, 232, 190], [16, 62, 84]],
    [[52, 30, 60], [170, 60, 110], [252, 160, 110], [40, 22, 52]],
    [[96, 150, 196], [190, 214, 220], [255, 240, 214], [44, 96, 122]]
];
/* The palette has the sky first, then the sea and the ridges, 64 colors each */
const SEA = 128;
const RIDGES = 192;

/* The same picture for the same seed */
export function postcard(seed: number, w = 540, h = 720): Postcard {
    const random = generator(seed);
    const palette = paletteOf(SKIES[seed % SKIES.length]);
    const pixels = paint(random, w, h);
    return { bytes: png(w, h, palette, pixels), w, h, thumb: thumbOf(w, h, palette, pixels) };
}

function generator(seed: number): () => number {
    let s = Math.imul(seed + 1, 2654435761) | 1;
    return () => {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        return (s >>> 0) / 4294967296;
    };
}

function mix(a: Color, b: Color, t: number): Color {
    return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Color;
}

function paletteOf([top, middle, low, sea]: [Color, Color, Color, Color]): Uint8Array {
    const palette = new Uint8Array(768);
    const dark = mix(sea, [0, 0, 0], 0.45);

    for (let i = 0; i < SEA; i++) {
        palette.set(i < 72 ? mix(top, middle, i / 72) : mix(middle, low, (i - 72) / 55), i * 3);
    }
    for (let i = 0; i < 64; i++) {
        palette.set(mix(sea, low, i / 63 * 0.9), (SEA + i) * 3);
        palette.set(mix(dark, middle, i / 90), (RIDGES + i) * 3);
    }
    return palette;
}

/* A number of the palette per pixel, each line after a byte that is 0: what a PNG stores */
function paint(random: () => number, w: number, h: number): Uint8Array {
    /* Worked out for 300 by 400 */
    const across = 300, down = 400, sx = across / w, sy = down / h;
    const horizon = Math.round(down * (0.56 + random() * 0.1));
    const sun = { x: across * (0.25 + random() * 0.5), y: horizon - down * (0.06 + random() * 0.16), r: across * (0.08 + random() * 0.05) };
    const ridges = [0, 1, 2].map((k) => ridge(random, across, horizon - 34 + k * 17, k));
    const out = new Uint8Array((w + 1) * h);

    for (let y = 0; y < h; y++) {
        const row = y * (w + 1) + 1;
        for (let x = 0; x < w; x++) {
            /* A little noise instead of bands */
            const noise = ((x * 7 + y * 13) % 8) / 8 - 0.5;
            const u = x * sx, v = y * sy;
            out[row + x] = v < horizon ? sky(u, v, noise) : sea(u, v, noise);
        }
    }
    return out;

    function sky(x: number, y: number, noise: number): number {
        for (let k = ridges.length - 1; k >= 0; k--) {
            const line = ridges[k], i = Math.floor(x), next = line[Math.min(i + 1, across - 1)];
            const depth = y - (line[i] + (next - line[i]) * (x - i));
            if (depth > 0) {
                return Math.max(RIDGES, 246 - k * 24 + noise * 2 - depth * 0.12);
            }
        }
        const distance = Math.hypot(x - sun.x, y - sun.y);
        const light = distance < sun.r ? SEA : y / horizon * 112 + noise + Math.max(0, 34 - distance * 0.16);
        return Math.max(0, Math.min(SEA - 1, light));
    }

    function sea(x: number, y: number, noise: number): number {
        const depth = (y - horizon) / (down - horizon);
        const path = Math.max(0, 1 - Math.abs(x - sun.x) / (18 + depth * 70));
        const wave = Math.sin(y * (1.6 - depth) + Math.sin(x * 0.05 + y * 0.3) * 2.2);
        const light = (1 - depth) * 18 + wave * 5 + path * (24 + wave * 24) + noise;
        return SEA + Math.max(0, Math.min(63, light));
    }
}

/* The height of a ridge at each x: three waves over each other */
function ridge(random: () => number, w: number, base: number, k: number): Float32Array {
    const line = new Float32Array(w).fill(base);
    for (let i = 0; i < 3; i++) {
        const pace = 0.006 + random() * 0.02 * (k + 1), phase = random() * 6.28, height = 3 + random() * 11;
        for (let x = 0; x < w; x++) {
            line[x] -= Math.sin(x * pace + phase) * height;
        }
    }
    return line;
}

/* 16 colors of the picture, 4 by 4, as hexadecimal */
function thumbOf(w: number, h: number, palette: Uint8Array, pixels: Uint8Array): string {
    let thumb = "";
    for (let i = 0; i < 16; i++) {
        const x = Math.floor((i % 4 + 0.5) * w / 4), y = Math.floor(((i >> 2) + 0.5) * h / 4);
        const at = pixels[y * (w + 1) + 1 + x] * 3;
        thumb += [0, 1, 2].map((k) => palette[at + k].toString(16).padStart(2, "0")).join("");
    }
    return thumb;
}

/* {{{ PNG */

const CRC = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) {
        n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    }
    return n;
});

function png(w: number, h: number, palette: Uint8Array, pixels: Uint8Array): Uint8Array {
    const header = new Uint8Array(13);
    const v = new DataView(header.buffer);
    v.setUint32(0, w);
    v.setUint32(4, h);
    header[8] = 8;
    header[9] = 3;

    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    return join([
        signature, chunk("IHDR", header), chunk("PLTE", palette), chunk("IDAT", stored(pixels)), chunk("IEND", new Uint8Array(0))
    ]);
}

function join(parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    let crc = 0xffffffff;

    v.setUint32(0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    for (let i = 4; i < 8 + data.length; i++) {
        crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
    }
    v.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
    return out;
}

/* The format of zlib, with blocks that aren't compressed */
function stored(raw: Uint8Array): Uint8Array {
    const parts: Uint8Array[] = [new Uint8Array([0x78, 1])];
    let a = 1, b = 0;

    for (let i = 0; i < raw.length; i += 65535) {
        const part = raw.subarray(i, i + 65535), n = part.length;
        const last = i + n >= raw.length ? 1 : 0;
        parts.push(new Uint8Array([last, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255]), part);
    }
    for (let i = 0; i < raw.length; i++) {
        a = (a + raw[i]) % 65521;
        b = (b + a) % 65521;
    }
    parts.push(new Uint8Array([b >> 8, b & 255, a >> 8, a & 255]));
    return join(parts);
}

/* }}} */
