/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-qrcode value="https://..." size="200"></ui-qrcode>
        value : any text, in UTF-8 (2 331 bytes at most) ; size : its side, with the margin
        color, background : dark on light, whatever the theme : many cameras read nothing else

    UI.qrMatrix(text) : { size, get(x, y) }, the modules without the margin (true is dark).

    A QR code of ISO/IEC 18004 : bytes, the error correction of level M (15 % of the code can be
    hidden), the smallest version that holds the text and the mask the standard would choose.
*/
(function() {
    /* Level M, for the versions 1 to 40 : bytes of correction per block, and blocks */
    const CORRECTION = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
                        26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
    const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
                    17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
    const MASKS = [
        (x, y) => (x + y) % 2 == 0,
        (x, y) => y % 2 == 0,
        (x) => x % 3 == 0,
        (x, y) => (x + y) % 3 == 0,
        (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2 == 0,
        (x, y) => x * y % 2 + x * y % 3 == 0,
        (x, y) => (x * y % 2 + x * y % 3) % 2 == 0,
        (x, y) => ((x + y) % 2 + x * y % 3) % 2 == 0
    ];
    /* The margin the standard asks for, in modules */
    const QUIET = 4;

    /* {{{ The bytes */

    /* What a version holds, in bits, once its patterns are drawn */
    function capacity(version) {
        let bits = (16 * version + 128) * version + 64;
        if (version >= 2) {
            const align = (version / 7 | 0) + 2;
            bits -= (25 * align - 10) * align - 55;
            if (version >= 7) {
                bits -= 36;
            }
        }
        return bits;
    }

    const dataBytes = (version) => (capacity(version) >> 3) - CORRECTION[version - 1] * BLOCKS[version - 1];

    /* The product in the field of 256 elements of the standard */
    function multiply(a, b) {
        let z = 0;
        for (let i = 7; i >= 0; i--) {
            z = (z << 1) ^ ((z >> 7) * 0x11d);
            z ^= ((b >> i) & 1) * a;
        }
        return z;
    }

    function divisor(degree) {
        const poly = new Array(degree).fill(0);
        let root = 1;
        poly[degree - 1] = 1;
        for (let i = 0; i < degree; i++, root = multiply(root, 2)) {
            for (let j = 0; j < degree; j++) {
                poly[j] = multiply(poly[j], root) ^ (poly[j + 1] || 0);
            }
        }
        return poly;
    }

    function remainder(data, poly) {
        const rest = new Array(poly.length).fill(0);
        for (const byte of data) {
            const factor = byte ^ rest.shift();
            rest.push(0);
            poly.forEach((c, i) => { rest[i] ^= multiply(c, factor); });
        }
        return rest;
    }

    /* The text, its padding and its correction, in the order they are drawn */
    function codewords(bytes, version) {
        const total = dataBytes(version), data = [], bits = [];
        const put = (value, length) => {
            for (let i = length - 1; i >= 0; i--) {
                bits.push((value >>> i) & 1);
            }
        };
        put(4, 4);
        put(bytes.length, version < 10 ? 8 : 16);
        bytes.forEach((byte) => put(byte, 8));
        put(0, Math.min(4, total * 8 - bits.length));
        put(0, (8 - bits.length % 8) % 8);
        for (let i = 0; i < bits.length; i += 8) {
            data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
        }
        for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) {
            data.push(pad);
        }

        /* The last blocks have a byte more */
        const count = BLOCKS[version - 1], poly = divisor(CORRECTION[version - 1]);
        const short = total / count | 0, longs = total % count, blocks = [], checks = [], out = [];
        for (let i = 0, at = 0; i < count; i++) {
            const length = short + (i >= count - longs ? 1 : 0);
            blocks.push(data.slice(at, at + length));
            checks.push(remainder(blocks[i], poly));
            at += length;
        }
        for (let i = 0; i <= short; i++) {
            for (const block of blocks) {
                i < block.length && out.push(block[i]);
            }
        }
        for (let i = 0; i < poly.length; i++) {
            for (const check of checks) {
                out.push(check[i]);
            }
        }
        return out;
    }

    /* }}} */
    /* {{{ The picture */

    /* Where the centers of the small squares are, on both axes */
    function alignments(version) {
        if (version == 1) {
            return [];
        }
        const count = (version / 7 | 0) + 2, last = version * 4 + 10;
        const step = version == 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
        const at = [6];
        for (let i = count - 2; i >= 0; i--) {
            at.push(last - i * step);
        }
        return at;
    }

    function draw(version, words) {
        const size = version * 4 + 17;
        const dark = new Uint8Array(size * size), taken = new Uint8Array(size * size);
        const set = (x, y, on) => {
            if (x >= 0 && y >= 0 && x < size && y < size) {
                dark[y * size + x] = on ? 1 : 0;
                taken[y * size + x] = 1;
            }
        };
        /* A square of rings around (cx, cy) */
        const square = (cx, cy, reach, isDark) => {
            for (let dy = -reach; dy <= reach; dy++) {
                for (let dx = -reach; dx <= reach; dx++) {
                    set(cx + dx, cy + dy, isDark(Math.max(Math.abs(dx), Math.abs(dy))));
                }
            }
        };

        for (let i = 0; i < size; i++) {
            set(6, i, i % 2 == 0);
            set(i, 6, i % 2 == 0);
        }
        for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
            square(x, y, 4, (d) => d != 2 && d != 4);
        }
        const centers = alignments(version), end = size - 7;
        for (const x of centers) {
            for (const y of centers) {
                if (!(x == 6 && y == 6) && !(x == 6 && y == end) && !(x == end && y == 6)) {
                    square(x, y, 2, (d) => d != 1);
                }
            }
        }
        if (version >= 7) {
            let rest = version;
            for (let i = 0; i < 12; i++) {
                rest = (rest << 1) ^ ((rest >> 11) * 0x1f25);
            }
            const bits = version << 12 | rest;
            for (let i = 0; i < 18; i++) {
                const a = size - 11 + i % 3, b = i / 3 | 0, on = (bits >> i) & 1;
                set(a, b, on);
                set(b, a, on);
            }
        }

        /* The level M is 0 */
        const format = (mask) => {
            let rest = mask;
            for (let i = 0; i < 10; i++) {
                rest = (rest << 1) ^ ((rest >> 9) * 0x537);
            }
            const bits = (mask << 10 | rest) ^ 0x5412, bit = (i) => (bits >> i) & 1;
            for (let i = 0; i <= 5; i++) set(8, i, bit(i));
            set(8, 7, bit(6));
            set(8, 8, bit(7));
            set(7, 8, bit(8));
            for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
            for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
            for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
            set(8, size - 8, 1);
        };
        format(0);

        /* Two columns at a time, from the right, up then down */
        let at = 0;
        for (let right = size - 1; right >= 1; right -= 2) {
            if (right == 6) {
                right = 5;
            }
            for (let i = 0; i < size; i++) {
                const y = (right + 1) & 2 ? i : size - 1 - i;
                for (const x of [right, right - 1]) {
                    if (!taken[y * size + x] && at < words.length * 8) {
                        dark[y * size + x] = (words[at >> 3] >> (7 - (at & 7))) & 1;
                        at++;
                    }
                }
            }
        }

        const apply = (mask) => {
            for (let i = 0; i < dark.length; i++) {
                if (!taken[i] && MASKS[mask](i % size, i / size | 0)) {
                    dark[i] ^= 1;
                }
            }
        };
        let best = 0, least = Infinity;
        for (let mask = 0; mask < 8; mask++) {
            apply(mask);
            format(mask);
            const cost = penalty(dark, size);
            if (cost < least) {
                least = cost;
                best = mask;
            }
            apply(mask);
        }
        apply(best);
        format(best);

        return { size, get: (x, y) => dark[y * size + x] == 1 };
    }

    /* How hard it is to read : long runs, blocks, what looks like a corner, too much of one color */
    function penalty(dark, size) {
        let cost = 0, count = 0;
        for (let axis = 0; axis < 2; axis++) {
            for (let a = 0; a < size; a++) {
                let line = "";
                for (let b = 0; b < size; b++) {
                    line += axis ? dark[b * size + a] : dark[a * size + b];
                }
                for (const run of line.match(/0{5,}|1{5,}/g) || []) {
                    cost += run.length - 2;
                }
                cost += 40 * (line.match(/(?=00001011101|10111010000)/g) || []).length;
            }
        }
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const on = dark[y * size + x];
                count += on;
                if (x + 1 < size && y + 1 < size && on == dark[y * size + x + 1]
                    && on == dark[(y + 1) * size + x] && on == dark[(y + 1) * size + x + 1]) {
                    cost += 3;
                }
            }
        }
        return cost + 10 * Math.floor(Math.abs(count * 20 - size * size * 10) / (size * size));
    }

    /* }}} */

    UI.qrMatrix = function(text) {
        const bytes = new TextEncoder().encode(String(text));
        for (let version = 1; version <= 40; version++) {
            if (4 + (version < 10 ? 8 : 16) + bytes.length * 8 <= dataBytes(version) * 8) {
                return draw(version, codewords(bytes, version));
            }
        }
        throw new RangeError(`A QR code can't hold ${bytes.length} bytes`);
    };

    class QrCode extends UI.Component {
        static get props() {
            return {
                value: { type: String, default: "" },
                size: { type: Number, default: 200, layout: true },
                color: { type: String, default: "#000000" },
                background: { type: String, default: "#ffffff" }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._made = null;
            this.measure();
        }
        measure() {
            this.style.width = this.style.height = this.size;
        }
        matrix() {
            if (!this._made || this._made.value !== this.value) {
                this._made = { value: this.value, matrix: this.value ? UI.qrMatrix(this.value) : null };
            }
            return this._made.matrix;
        }
        paint(ctx, w, h) {
            const matrix = this.matrix(), side = Math.min(w, h), ratio = window.devicePixelRatio;
            ctx.fillStyle = this.background;
            ctx.fillRect(0, 0, w, h, 8);
            if (!matrix) {
                return;
            }
            /* A module is a whole number of pixels, or its edges would be gray */
            const cells = matrix.size + QUIET * 2;
            const cell = Math.max(1, Math.floor(side * ratio / cells)) / ratio;
            const start = Math.round((side - matrix.size * cell) / 2 * ratio) / ratio;
            ctx.fillStyle = this.color;
            for (let y = 0; y < matrix.size; y++) {
                for (let x = 0; x < matrix.size; x++) {
                    /* A row of dark modules is one rectangle */
                    let length = 0;
                    while (x + length < matrix.size && matrix.get(x + length, y)) {
                        length++;
                    }
                    if (length) {
                        ctx.fillRect(start + x * cell, start + y * cell, length * cell, cell);
                        x += length;
                    }
                }
            }
        }
    }
    UI.define("qrcode", QrCode);
})();
