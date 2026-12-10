#!/usr/bin/env node
/*
 * Generates src/Embed/resources/earth-land.png, the land texture of <ui-globe>.
 *
 * Source: Natural Earth, 1:50m physical vectors "land" and "lakes" (public domain, https://www.naturalearthdata.com).
 * Get the two geojson files with `node tools/fetch-assets.js helios` (they go to ~/nidium-assets/naturalearth).
 *
 * Output: 2048x1024, equirectangular (longitude -180..180 left to right, latitude 90..-90 top to bottom), one
 * 8 bit channel holding a signed distance to the coast: 128 on the coast, more inland, less at sea, 1 level
 * is 1/2 of a pixel of the texture (the field is clamped at 64 pixels). A shader reads it with a bilinear
 * filter, so smoothstep() around 0.5 gives a clean coast at any zoom, and the same value draws coastlines and glows.
 *
 *   node tools/earth-land.js [assets dir] [output.png]
 */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const zlib = require("zlib");

const dir = process.argv[2] || path.join(os.homedir(), "nidium-assets", "naturalearth");
const out = process.argv[3] || path.join(__dirname, "..", "src", "Embed", "resources", "earth-land.png");
const W = 2048, H = 1024, SS = 4;           // output size, supersampling of the exact distance transform
const HW = W * SS, HH = H * SS;             // work resolution

function polygons(file) {
    const gj = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    const list = [];
    for (const f of gj.features) {
        const g = f.geometry;
        if (g.type == "Polygon") list.push(g.coordinates);
        else if (g.type == "MultiPolygon") for (const p of g.coordinates) list.push(p);
    }
    return list;
}

/* Even-odd scanline fill of the rings of every polygon (holes included), XOR into |mask| */
function fill(mask, polys) {
    for (const poly of polys) {
        const xs = [];
        for (let y = 0; y < HH; y++) xs[y] = [];
        for (const ring of poly) {
            for (let i = 0; i < ring.length - 1; i++) {
                let [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
                x0 = (x0 + 180) / 360 * HW; x1 = (x1 + 180) / 360 * HW;
                y0 = (90 - y0) / 180 * HH; y1 = (90 - y1) / 180 * HH;
                if (y0 == y1) continue;
                if (y0 > y1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
                const ya = Math.max(0, Math.ceil(y0 - 0.5)), yb = Math.min(HH - 1, Math.ceil(y1 - 0.5) - 1);
                for (let y = ya; y <= yb; y++) {
                    xs[y].push(x0 + (x1 - x0) * ((y + 0.5 - y0) / (y1 - y0)));
                }
            }
        }
        for (let y = 0; y < HH; y++) {
            const row = xs[y].sort((a, b) => a - b);
            for (let i = 0; i + 1 < row.length; i += 2) {
                const a = Math.max(0, Math.ceil(row[i] - 0.5)), b = Math.min(HW - 1, Math.ceil(row[i + 1] - 0.5) - 1);
                for (let x = a; x <= b; x++) mask[y * HW + x] ^= 1;
            }
        }
    }
}

/* Squared distance to the nearest "on" cell (Felzenszwalb & Huttenlocher), in place */
function edt(grid, w, h) {
    const INF = 1e30, n = Math.max(w, h);
    const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    function pass(len) {
        let k = 0;
        v[0] = 0; z[0] = -INF; z[1] = INF;
        for (let q = 1; q < len; q++) {
            let p = v[k], s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
            while (s <= z[k]) {
                k--;
                p = v[k];
                s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
            }
            k++; v[k] = q; z[k] = s; z[k + 1] = INF;
        }
        k = 0;
        for (let q = 0; q < len; q++) {
            while (z[k + 1] < q) k++;
            d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
        }
    }
    for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
        pass(h);
        for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
    }
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
        pass(w);
        for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
    }
}

function crc32(buf) {
    let c, crc = 0xffffffff;
    for (let n = 0; n < buf.length; n++) {
        c = (crc ^ buf[n]) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, "ascii");
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
}

function png(gray, w, h) {
    // the "Up" filter: the field changes slowly from one row to the next (it compresses best, 250 kB)
    const raw = Buffer.alloc((w + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (w + 1)] = 2;
        for (let x = 0; x < w; x++) {
            raw[y * (w + 1) + 1 + x] = (gray[y * w + x] - (y ? gray[(y - 1) * w + x] : 0)) & 255;
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 0;               // 8 bits, grayscale
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", ihdr),
        chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
        chunk("IEND", Buffer.alloc(0))
    ]);
}

const mask = new Uint8Array(HW * HH);
fill(mask, polygons("ne_50m_land.geojson"));
if (fs.existsSync(path.join(dir, "ne_50m_lakes.geojson"))) fill(mask, polygons("ne_50m_lakes.geojson"));

// distance to the land (for the sea) and to the sea (for the land), in work pixels
const toLand = new Float64Array(HW * HH), toSea = new Float64Array(HW * HH);
for (let i = 0; i < mask.length; i++) { toLand[i] = mask[i] ? 0 : 1e10; toSea[i] = mask[i] ? 1e10 : 0; }
edt(toLand, HW, HH);
edt(toSea, HW, HH);

const gray = new Uint8Array(W * H);
for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
        const i = (y * SS + SS / 2) * HW + x * SS + SS / 2;
        // signed distance in pixels of the output: > 0 on land, the coast is between two cells
        const sd = mask[i] ? Math.sqrt(toSea[i]) - 0.5 : -(Math.sqrt(toLand[i]) - 0.5);
        const v = 128 + Math.round(sd / SS * 2);
        gray[y * W + x] = Math.max(0, Math.min(255, v));
    }
}

fs.mkdirSync(path.dirname(out), { recursive: true });
const data = png(gray, W, H);
fs.writeFileSync(out, data);
console.log(out + " : " + data.length + " bytes");
