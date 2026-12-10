#!/usr/bin/env node
/*
 * The replayer of the tracker, checked by numbers, offline (node, no window, no sound):
 *
 *   tables   the 16 period tables of ProTracker against the curve they follow
 *   pitch    modules written here with a sine sample: the frequency that is rendered against the formula of each
 *            format (the clock of the Amiga, the linear and Amiga periods of FT2, the C2SPD of Scream Tracker)
 *   timing   modules written here with speed, tempo, pattern delay, loop, break and jump: the frame of each row
 *            against the list written by hand
 *   clock    the downloaded modules: every row lasts a whole number of ticks, and the rendering doesn't depend
 *            on the size of the blocks (the same samples with blocks of 64, 512 and 4096 frames)
 *   null     no interpolation at the rate of the sample gives the sample itself; the channels rendered one by
 *            one add up to the mix; a ping-pong loop is the sample forward then backward
 *   quality  the signal to noise ratio of each interpolator on a sine, across the loop
 *   wire     the song as the window sends it to the audio thread (player.js: read on the main thread, its
 *            samples sent in parts, nothing built on the other side) plays the same samples as the file read
 *            in place; a loop that is edited arrives as the main thread built it
 *
 *   node demos/audio/tracker/tools/check.js [tables pitch timing clock null quality wire] [--mods dir]
 *
 * Exits with 1 when a check fails.
 */
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const engine = require("./engine.js");

let failures = 0, checks = 0;
function check(ok, what) {
    checks++;
    if (!ok) { failures++; console.log("  FAIL  " + what); }
    return ok;
}
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));

/* {{{ Modules written here */

// cells: [pattern, row, channel, period, sample, effect, parameter]
function makeMOD(o) {
    const channels = o.channels || 4, patterns = o.patterns || 1;
    const sizes = o.samples.map((s) => s.data.length);
    const b = Buffer.alloc(1084 + patterns * 64 * channels * 4 + sizes.reduce((a, n) => a + n, 0));
    b.write("check", 0, "latin1");
    o.samples.forEach((s, i) => {
        const h = 20 + i * 30;
        b.writeUInt16BE(s.data.length >> 1, h + 22);
        b[h + 24] = (s.finetune || 0) & 15;
        b[h + 25] = s.volume === undefined ? 64 : s.volume;
        b.writeUInt16BE((s.loopStart || 0) >> 1, h + 26);
        b.writeUInt16BE(s.loopLength ? s.loopLength >> 1 : 1, h + 28);
    });
    b[950] = o.orders.length;
    b[951] = 127;
    o.orders.forEach((p, i) => { b[952 + i] = p; });
    b.write(channels === 4 ? "M.K." : channels + "CHN", 1080, "latin1");
    for (const [p, row, ch, period, sample, fx, param] of o.cells) {
        const at = 1084 + ((p * 64 + row) * channels + ch) * 4;
        b[at] = (sample & 0xF0) | (period >> 8);
        b[at + 1] = period & 0xFF;
        b[at + 2] = ((sample & 15) << 4) | (fx || 0);
        b[at + 3] = param || 0;
    }
    let at = 1084 + patterns * 64 * channels * 4;
    for (const s of o.samples) { Buffer.from(s.data.buffer, s.data.byteOffset, s.data.length).copy(b, at); at += s.data.length; }
    return new Uint8Array(b);
}

// cells: [pattern, row, channel, note, instrument, volume, effect, parameter]. One sample per instrument.
function makeXM(o) {
    const channels = o.channels || 2, parts = [];
    const head = Buffer.alloc(336);
    head.write("Extended Module: check", 0, "latin1");
    head[37] = 0x1A;
    head.write("check.js", 38, "latin1");
    head.writeUInt16LE(0x0104, 58);
    head.writeUInt32LE(276, 60);
    head.writeUInt16LE(o.orders.length, 64);
    head.writeUInt16LE(channels, 68);
    head.writeUInt16LE(o.rows.length, 70);
    head.writeUInt16LE(o.instruments.length, 72);
    head.writeUInt16LE(o.amiga ? 0 : 1, 74);
    head.writeUInt16LE(o.speed || 6, 76);
    head.writeUInt16LE(o.bpm || 125, 78);
    o.orders.forEach((p, i) => { head[80 + i] = p; });
    parts.push(head);
    o.rows.forEach((rows, p) => {
        const h = Buffer.alloc(9), d = Buffer.alloc(rows * channels * 5);
        h.writeUInt32LE(9, 0);
        h.writeUInt16LE(rows, 5);
        h.writeUInt16LE(d.length, 7);
        for (const [pp, row, ch, note, ins, vol, fx, param] of o.cells) {
            if (pp !== p) continue;
            const at = (row * channels + ch) * 5;
            d[at] = note; d[at + 1] = ins; d[at + 2] = vol || 0; d[at + 3] = fx || 0; d[at + 4] = param || 0;
        }
        parts.push(h, d);
    });
    for (const ins of o.instruments) {
        const h = Buffer.alloc(263), sh = Buffer.alloc(40), wide = ins.data instanceof Int16Array;
        h.writeUInt32LE(263, 0);
        h.writeUInt16LE(1, 27);
        h.writeUInt32LE(40, 29);
        if (ins.envelope) {
            ins.envelope.points.forEach(([x, y], i) => { h.writeUInt16LE(x, 129 + i * 4); h.writeUInt16LE(y, 131 + i * 4); });
            h[225] = ins.envelope.points.length;
            h[227] = ins.envelope.sustain || 0;
            h[233] = 1 | (ins.envelope.sustain !== undefined ? 2 : 0);
        }
        h.writeUInt16LE(ins.fadeout || 0, 239);
        const n = ins.data.length * (wide ? 2 : 1);
        sh.writeUInt32LE(n, 0);
        sh.writeUInt32LE((ins.loopStart || 0) * (wide ? 2 : 1), 4);
        sh.writeUInt32LE((ins.loopLength || 0) * (wide ? 2 : 1), 8);
        sh[12] = ins.volume === undefined ? 64 : ins.volume;
        sh[13] = (ins.finetune || 0) & 0xFF;
        sh[14] = (ins.loopType || 0) | (wide ? 16 : 0);
        sh[15] = ins.pan === undefined ? 128 : ins.pan;
        sh[16] = (ins.relNote || 0) & 0xFF;
        const d = Buffer.alloc(n);
        let last = 0;
        for (let i = 0; i < ins.data.length; i++) {
            const v = ins.data[i];
            if (wide) d.writeInt16LE(((v - last) << 16) >> 16, i * 2); else d.writeInt8(((v - last) << 24) >> 24, i);
            last = v;
        }
        parts.push(h, sh, d);
    }
    return new Uint8Array(Buffer.concat(parts));
}

// cells: [pattern, row, channel, note (octave * 16 + semitone, 254 cut), sample, volume (255 none), effect, parameter]
function makeS3M(o) {
    const channels = o.channels || 2, patterns = o.patterns || 1;
    const packed = [];
    for (let p = 0; p < patterns; p++) {
        const bytes = [];
        for (let row = 0; row < 64; row++) {
            for (const [pp, r, ch, note, ins, vol, fx, param] of o.cells) {
                if (pp !== p || r !== row) continue;
                bytes.push(ch | 32 | (vol !== 255 && vol !== undefined ? 64 : 0) | (fx ? 128 : 0), note === undefined ? 255 : note, ins || 0);
                if (vol !== 255 && vol !== undefined) bytes.push(vol);
                if (fx) bytes.push(fx, param || 0);
            }
            bytes.push(0);
        }
        packed.push(Buffer.from([(bytes.length + 2) & 255, (bytes.length + 2) >> 8, ...bytes]));
    }
    const align = (n) => (n + 15) & ~15;
    let at = align(0x60 + o.orders.length + o.samples.length * 2 + patterns * 2);
    const insAt = [], patAt = [], dataAt = [];
    for (let i = 0; i < o.samples.length; i++) { insAt.push(at); at += 0x50; }
    for (const p of packed) { patAt.push(at); at = align(at + p.length); }
    for (const s of o.samples) { dataAt.push(at); at = align(at + s.data.length); }
    const b = Buffer.alloc(at);
    b.write("check", 0, "latin1");
    b[0x1C] = 0x1A; b[0x1D] = 16;
    b.writeUInt16LE(o.orders.length, 0x20);
    b.writeUInt16LE(o.samples.length, 0x22);
    b.writeUInt16LE(patterns, 0x24);
    b.writeUInt16LE(0x1320, 0x28);
    b.writeUInt16LE(2, 0x2A);
    b.write("SCRM", 0x2C, "latin1");
    b[0x30] = 64; b[0x31] = o.speed || 6; b[0x32] = o.bpm || 125; b[0x33] = 48;
    for (let i = 0; i < 32; i++) b[0x40 + i] = i < channels ? i : 255;
    o.orders.forEach((p, i) => { b[0x60 + i] = p; });
    let q = 0x60 + o.orders.length;
    for (const a of insAt) { b.writeUInt16LE(a >> 4, q); q += 2; }
    for (const a of patAt) { b.writeUInt16LE(a >> 4, q); q += 2; }
    o.samples.forEach((s, i) => {
        const h = insAt[i];
        b[h] = 1;
        b[h + 0x0D] = (dataAt[i] >> 4) >> 16;
        b.writeUInt16LE((dataAt[i] >> 4) & 0xFFFF, h + 0x0E);
        b.writeUInt32LE(s.data.length, h + 0x10);
        b.writeUInt32LE(s.loopStart || 0, h + 0x14);
        b.writeUInt32LE((s.loopStart || 0) + (s.loopLength || 0), h + 0x18);
        b[h + 0x1C] = s.volume === undefined ? 64 : s.volume;
        b[h + 0x1F] = s.loopLength ? 1 : 0;
        b.writeUInt32LE(s.c2spd || 8363, h + 0x20);
        b.write("SCRS", h + 0x4C, "latin1");
        for (let k = 0; k < s.data.length; k++) b[dataAt[i] + k] = s.data[k] + 128;     // unsigned
    });
    packed.forEach((p, i) => p.copy(b, patAt[i]));
    return new Uint8Array(b);
}

const sine8 = (n, cycles) => Int8Array.from({ length: n }, (_, i) => Math.round(127 * Math.sin(2 * Math.PI * cycles * i / n)));
const sine16 = (n, cycles) => Int16Array.from({ length: n }, (_, i) => Math.round(32000 * Math.sin(2 * Math.PI * cycles * i / n)));

/* }}} */

/* {{{ Tools */

function player(bytes, rate, setup) {
    const core = engine.create(rate || 44100);
    core.load(bytes);
    core.clip = false;
    core.ramp = false;
    core.loop = false;
    if (setup) setup(core);
    return core;
}

function renderCore(core, frames, block) {
    block = block || 512;
    const L = new Float32Array(frames), R = new Float32Array(frames), l = new Float32Array(block), r = new Float32Array(block);
    core.logRows = [];
    core.play(0, 0);
    for (let at = 0; at < frames; at += block) {
        const n = Math.min(block, frames - at);
        core.process(l, r, n);
        L.set(l.subarray(0, n), at);
        R.set(r.subarray(0, n), at);
    }
    return { L, R, rows: core.logRows };
}

// The frequency of a tone near f, from the turn of its phase between two windows
function measure(x, rate, f, from, to) {
    const W = Math.min(8192, Math.floor((to - from) / 4));
    const phase = (start) => {
        let re = 0, im = 0;
        for (let i = 0; i < W; i++) {
            const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / W), a = 2 * Math.PI * f * (start + i) / rate;
            re += x[start + i] * w * Math.cos(a);
            im -= x[start + i] * w * Math.sin(a);
        }
        return Math.atan2(im, re);
    };
    let d = phase(to - W) - phase(from);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return f + d / (2 * Math.PI * (to - W - from) / rate);
}

function difference(a, b, n) {
    let max = 0, ref = 0;
    for (let i = 0; i < n; i++) {
        const d = Math.abs(a[i] - b[i]);
        if (d > max) max = d;
        if (Math.abs(a[i]) > ref) ref = Math.abs(a[i]);
    }
    return { max, ref, db: db(max / Math.max(ref, 1e-12)) };
}

/* }}} */

/* {{{ tables */

function tables() {
    console.log("tables: the periods of ProTracker");
    const core = engine.create(44100), PT = core.MOD.PT;
    let worst = 0;
    for (let ft = 0; ft < 16; ft++) {
        const tune = ft < 8 ? ft : ft - 16;
        for (let k = 0; k < 36; k++) {
            const ideal = 856 * Math.pow(2, -k / 12 - tune / 96);
            // cents between the table and the curve
            const cents = Math.abs(1200 * Math.log2(PT[ft * 36 + k] / ideal));
            if (cents > worst) worst = cents;
            check(Math.abs(PT[ft * 36 + k] - ideal) <= 1.6, `finetune ${tune} note ${k}: ${PT[ft * 36 + k]}, the curve gives ${ideal.toFixed(2)}`);
            if (k) check(PT[ft * 36 + k] <= PT[ft * 36 + k - 1], `finetune ${tune}: the periods go down at note ${k}`);
        }
    }
    console.log(`  576 periods within 1.6 of the curve (the rounding of ProTracker), ${worst.toFixed(1)} cents at most at the top`);
}

/* }}} */

/* {{{ pitch */

function pitch() {
    console.log("pitch: the frequency rendered against the formula of the format");
    const rate = 48000, seconds = 3, frames = rate * seconds;
    let worst = 0;
    const run = (label, bytes, expected, setup, from) => {
        const core = player(bytes, rate, (c) => { c.interpolation = 3; if (setup) setup(c); });
        const { L, R } = renderCore(core, frames);
        const x = new Float32Array(frames);
        for (let i = 0; i < frames; i++) x[i] = L[i] + R[i];
        const got = measure(x, rate, expected, from || rate / 2, frames - rate / 4);
        const cents = 1200 * Math.log2(got / expected);
        if (Math.abs(cents) > worst) worst = Math.abs(cents);
        check(Math.abs(got - expected) < 0.005, `${label}: ${got.toFixed(4)} Hz, expected ${expected.toFixed(4)} Hz (${cents.toFixed(3)} cents)`);
    };

    // MOD: one cycle in 32 bytes, looped. Paula plays clock / period bytes per second.
    const PAL = 7093789.2 / 2, NTSC = 7159090.5 / 2;
    const modNote = (period, finetune, pal) => {
        const bytes = makeMOD({ samples: [{ data: sine8(32, 1), loopStart: 0, loopLength: 32, finetune }], orders: [0, 0, 0, 0], cells: [[0, 0, 0, period, 1, 0xF, 0x20]] });
        return [bytes, (c) => { c.pal = pal; }];
    };
    // [period in the pattern, finetune, the period ProTracker uses]
    for (const [period, ft, real] of [[856, 0, 856], [428, 0, 428], [254, 0, 254], [113, 0, 113], [428, 7, 407], [428, 8, 453], [428, 15, 431], [214, 3, 209]]) {
        const [bytes, setup] = modNote(period, ft, true);
        run(`MOD period ${period} finetune ${ft < 8 ? ft : ft - 16} (PAL)`, bytes, PAL / real / 32, setup);
    }
    { const [bytes, setup] = modNote(428, 0, false); run("MOD period 428 (NTSC)", bytes, NTSC / 428 / 32, setup); }

    // XM: 64 samples per cycle. Linear: period = 7680 - key * 64 - finetune / 2, Hz = 8363 * 2^((4608 - period) / 768)
    for (const [note, finetune, relNote] of [[49, 0, 0], [61, 0, 0], [37, 0, 0], [49, 64, 0], [49, -128, 0], [49, 0, 7], [58, 33, -12]]) {
        const bytes = makeXM({ rows: [64], orders: [0, 0, 0], instruments: [{ data: sine16(64, 1), loopStart: 0, loopLength: 64, loopType: 1, finetune, relNote }], cells: [[0, 0, 0, note, 1, 0, 0xF, 0x20]] });
        const period = 7680 - (note - 1 + relNote) * 64 - Math.trunc(finetune / 2);
        run(`XM linear note ${note} finetune ${finetune} relative ${relNote}`, bytes, 8363 * Math.pow(2, (4608 - period) / 768) / 64);
    }
    for (const [note, finetune] of [[49, 0], [56, 0], [37, 0], [49, 127]]) {
        const bytes = makeXM({ amiga: true, rows: [64], orders: [0, 0, 0], instruments: [{ data: sine16(64, 1), loopStart: 0, loopLength: 64, loopType: 1, finetune }], cells: [[0, 0, 0, note, 1, 0, 0xF, 0x20]] });
        run(`XM Amiga note ${note} finetune ${finetune}`, bytes, 8363 * Math.pow(2, (note - 49) / 12 + finetune / 1536) / 64);
    }
    // XM porta up 1xx in linear mode: 4 units of period per tick, 5 ticks per row of 6
    {
        const cells = [[0, 0, 0, 49, 1, 0, 0xF, 0x06]];
        for (let r = 1; r <= 8; r++) cells.push([0, r, 0, 0, 0, 0, 1, 0x10]);
        const bytes = makeXM({ rows: [64], orders: [0, 0, 0, 0, 0, 0, 0, 0], instruments: [{ data: sine16(64, 1), loopStart: 0, loopLength: 64, loopType: 1 }], cells });
        const period = 4608 - 8 * 5 * 16 * 4;
        // the slide ends after 1.1 s
        run("XM 110 for 8 rows (2560 units of period up)", bytes, 8363 * Math.pow(2, (4608 - period) / 768) / 64, null, rate * 1.5);
    }

    // S3M: period = 8363 * (table * 16 >> octave) / C2SPD, Hz = 14317056 / period
    const table = [1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 907];
    for (const [note, c2spd] of [[0x40, 8363], [0x49, 8363], [0x30, 8363], [0x40, 22050], [0x57, 11025], [0x40, 44100]]) {
        const data = sine8(64, 1);
        const bytes = makeS3M({ samples: [{ data, loopStart: 0, loopLength: 64, c2spd }], orders: [0, 0, 0], cells: [[0, 0, 0, note, 1, 255, 20, 0x21]] });
        const period = Math.floor(8363 * ((table[note & 15] * 16) >> (note >> 4)) / c2spd);
        run(`S3M note ${note.toString(16)} C2SPD ${c2spd}`, bytes, 14317056 / period / 64);
    }
    console.log(`  ${27} notes, the worst is ${worst.toFixed(4)} cents from its formula`);
}

/* }}} */

/* {{{ timing */

function timing() {
    console.log("timing: the frame of each row against the list written by hand");
    const rate = 44100;
    // ticks at 125 bpm last 882 frames, at 150 bpm 735 : whole numbers, so the list below is exact
    const expect = (label, bytes, list) => {
        const core = player(bytes, rate);
        const scan = core.scan(60);
        let ok = true;
        for (let i = 0; i < list.length; i++) {
            const e = scan.rows[i], [pos, row, frame] = list[i];
            if (!e || e.pos !== pos || e.row !== row || e.frame !== frame) {
                ok = false;
                check(false, `${label}: event ${i} is ${e ? `position ${e.pos} row ${e.row} at ${e.frame}` : "missing"}, expected position ${pos} row ${row} at ${frame}`);
                break;
            }
        }
        if (ok) check(true, label);
        console.log(`  ${label}: ${ok ? list.length + " rows on their frame" : "FAILED"}`);
        // the same rows when the song is really rendered, in blocks that don't divide the ticks
        const played = renderCore(player(bytes, rate), list[list.length - 1][2] + 1000, 333).rows;
        check(list.every(([pos, row, frame], i) => played[i] && played[i].frame === frame && played[i].row === row), `${label}: the same frames when rendered in blocks of 333`);
    };

    // What the three modules do, row by row: [position, row, ticks, frames per tick]
    const story = (rows) => {
        const out = [];
        let frame = 0;
        for (const [pos, row, ticks, len] of rows) { out.push([pos, row, frame]); frame += ticks * len; }
        return out;
    };
    const A = 882, B = 735;
    const rows = story([
        [0, 0, 3, A],           // speed 3 from this row
        [0, 1, 3, A],
        [0, 2, 3, B],           // 150 bpm from the first tick of this row
        [0, 3, 9, B],           // delayed by 2 rows: played 3 times
        [0, 4, 3, B], [0, 5, 3, B], [0, 6, 3, B],       // a loop of 3 rows, twice more
        [0, 4, 3, B], [0, 5, 3, B], [0, 6, 3, B],
        [0, 4, 3, B], [0, 5, 3, B], [0, 6, 3, B],
        [0, 7, 3, B],           // breaks to row 10 of the next position
        [1, 10, 3, B],
        [1, 11, 3, B],          // jumps to position 3
        [3, 0, 5, B],           // speed 5
        [3, 1, 5, B]
    ]);

    const s8 = { data: sine8(32, 1), loopStart: 0, loopLength: 32 };
    expect("MOD F03 F96 EE2 E60/E62 D10 B03 F05", makeMOD({
        samples: [s8], orders: [0, 0, 0, 1], patterns: 2,
        cells: [[0, 0, 0, 428, 1, 0xF, 3], [0, 2, 1, 0, 0, 0xF, 0x96], [0, 3, 2, 0, 0, 0xE, 0xE2], [0, 4, 3, 0, 0, 0xE, 0x60], [0, 6, 3, 0, 0, 0xE, 0x62],
            [0, 7, 0, 0, 0, 0xD, 0x10], [0, 11, 1, 0, 0, 0xB, 3], [1, 0, 0, 0, 0, 0xF, 5]]
    }), rows);

    const i16 = { data: sine16(64, 1), loopStart: 0, loopLength: 64, loopType: 1 };
    expect("XM F03 F96 EE2 E60/E62 D10 B03 F05", makeXM({
        channels: 4, rows: [64, 64], orders: [0, 0, 0, 1], instruments: [i16],
        cells: [[0, 0, 0, 49, 1, 0, 0xF, 3], [0, 2, 1, 0, 0, 0, 0xF, 0x96], [0, 3, 2, 0, 0, 0, 0xE, 0xE2], [0, 4, 3, 0, 0, 0, 0xE, 0x60], [0, 6, 3, 0, 0, 0, 0xE, 0x62],
            [0, 7, 0, 0, 0, 0, 0xD, 0x10], [0, 11, 1, 0, 0, 0, 0xB, 3], [1, 0, 0, 0, 0, 0, 0xF, 5]]
    }), rows);

    expect("S3M A03 T96 SE2 SB0/SB2 C10 B03 A05", makeS3M({
        channels: 4, samples: [s8], orders: [0, 0, 0, 1], patterns: 2,
        cells: [[0, 0, 0, 0x40, 1, 255, 1, 3], [0, 2, 1, 255, 0, 255, 20, 0x96], [0, 3, 2, 255, 0, 255, 19, 0xE2], [0, 4, 0, 255, 0, 255, 19, 0xB0], [0, 6, 3, 255, 0, 255, 19, 0xB2],
            [0, 7, 0, 255, 0, 255, 3, 0x10], [0, 11, 1, 255, 0, 255, 2, 3], [1, 0, 0, 255, 0, 255, 1, 5]]
    }), rows);

    // FT2: the row a loop goes back to is where the next pattern starts (the E60 slip of FT2, that modules rely on)
    expect("XM: the pattern after an E6x loop starts at the row of the loop", makeXM({
        channels: 2, rows: [8, 8], orders: [0, 1], instruments: [i16],
        cells: [[0, 0, 0, 49, 1, 0, 0xF, 2], [0, 4, 0, 0, 0, 0, 0xE, 0x60], [0, 5, 0, 0, 0, 0, 0xE, 0x61]]
    }), story([[0, 0, 2, A], [0, 1, 2, A], [0, 2, 2, A], [0, 3, 2, A], [0, 4, 2, A], [0, 5, 2, A], [0, 4, 2, A], [0, 5, 2, A], [0, 6, 2, A], [0, 7, 2, A], [1, 4, 2, A], [1, 5, 2, A]]));

    // A tempo whose ticks aren't a whole number of frames: the error never grows (130 bpm: 848.0769 frames)
    {
        const core = player(makeMOD({ samples: [s8], orders: [0, 0, 0, 0, 0, 0, 0, 0], cells: [[0, 0, 0, 428, 1, 0xF, 0x82]] }), rate);
        const scan = core.scan(600);
        let worst = 0;
        scan.rows.forEach((e, i) => { worst = Math.max(worst, Math.abs(e.frame - i * 6 * rate * 2.5 / 130)); });
        check(worst < 1 && scan.rows.length === 512, `130 bpm: ${scan.rows.length} rows, ${worst.toFixed(3)} frames from the exact time at worst`);
        console.log(`  130 bpm (848.077 frames per tick): ${scan.rows.length} rows, never more than ${worst.toFixed(3)} frame from the exact time`);
    }
}

/* }}} */

/* {{{ clock */

function modules(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => /\.(mod|xm|s3m)$/i.test(f)).sort().map((f) => path.join(dir, f));
}

function clock(dir) {
    const files = modules(dir);
    console.log(`clock: ${files.length} modules of ${dir}`);
    if (!files.length) { console.log("  none: run node tools/fetch-assets.js mods"); return; }
    const rate = 44100;
    let rowsSeen = 0, total = 0;
    for (const f of files) {
        const name = path.basename(f), bytes = new Uint8Array(fs.readFileSync(f));
        const scan = player(bytes, rate).scan();
        rowsSeen += scan.rows.length;
        total += scan.seconds;
        // every row lasts a whole number of ticks of its tempo, a multiple of its speed
        let bad = 0, exact = 0;
        for (let i = 0; i < scan.rows.length; i++) {
            const e = scan.rows[i], next = i + 1 < scan.rows.length ? scan.rows[i + 1].frame : scan.frames;
            const ticks = (next - e.frame) / (rate * 2.5 / e.bpm);
            // (a song that ends with F00 stops at the first tick of its last row)
            if (Math.abs(ticks - Math.round(ticks)) > 0.002 * Math.max(1, ticks) || (Math.round(ticks) < 1 && i + 1 < scan.rows.length)) bad++;
            exact += Math.round(ticks) * rate * 2.5 / e.bpm;
            if (Math.abs(next - exact) > 1) bad++;
        }
        check(!bad, `${name}: ${bad} rows that aren't a whole number of ticks, or away from the exact time`);
        check(scan.seconds > 20 && scan.seconds < 1200, `${name}: lasts ${scan.seconds.toFixed(1)} s`);
    }
    console.log(`  ${rowsSeen} rows, ${(total / 60).toFixed(1)} minutes of music: each row is a whole number of ticks, each within 1 frame of the exact time`);

    // The same samples whatever the blocks: 20 s of three modules, from 10 s before the end of their first minute
    for (const name of ["enigma.mod", "2nd_pm.s3m", "dead_lock.xm", "ode_to_protracker.mod"]) {
        const f = path.join(dir, name);
        if (!fs.existsSync(f)) continue;
        const bytes = new Uint8Array(fs.readFileSync(f)), frames = rate * 30;
        const setup = (c) => { c.interpolation = 2; c.ramp = true; };
        const a = renderCore(player(bytes, rate, setup), frames, 512);
        let worst = -Infinity;
        for (const block of [64, 333, 4096]) {
            const b = renderCore(player(bytes, rate, setup), frames, block);
            const d = Math.max(difference(a.L, b.L, frames).max, difference(a.R, b.R, frames).max);
            if (d > 0) worst = Math.max(worst, db(d));
            check(d === 0, `${name}: blocks of ${block} frames differ from blocks of 512 by ${db(d).toFixed(1)} dBFS`);
        }
        console.log(`  ${name}: 30 s rendered in blocks of 64, 333, 512 and 4096 frames: ${worst === -Infinity ? "the same samples, bit for bit" : "differ by " + worst.toFixed(1) + " dBFS"}`);
    }
}

/* }}} */

/* {{{ null */

function nulls(dir) {
    console.log("null: what must cancel");
    // 1. No interpolation, at the rate of the sample: the sample itself
    {
        const data = Int16Array.from({ length: 4000 }, (_, i) => Math.round(30000 * Math.sin(i * 0.37) * Math.sin(i * 0.011)));
        const bytes = makeXM({ rows: [64], orders: [0], instruments: [{ data, pan: 128 }], cells: [[0, 0, 0, 49, 1, 0, 0xF, 0x20]] });
        for (const mode of [0, 1, 2, 3]) {
            const core = player(bytes, 8363, (c) => { c.interpolation = mode; });
            const { L } = renderCore(core, 4000);
            // centre: sqrt(1/2) on each side, and the mix gain of 4 channels or less
            const g = Math.SQRT1_2 * 0.5, ref = new Float32Array(4000);
            for (let i = 0; i < 4000; i++) ref[i] = data[i] / 32768 * g;
            const d = difference(ref, L, 4000);
            check(d.db < (mode === 3 ? -60 : -140), `XM at 8363 Hz, ${["none", "linear", "cubic", "sinc"][mode]}: ${d.db.toFixed(1)} dB from the sample`);
            console.log(`  a sample played at its own rate, ${["no interpolation", "linear", "cubic", "sinc"][mode]}: ${d.max === 0 ? "the sample, bit for bit" : d.db.toFixed(1) + " dB from it"}`);
        }
    }
    // 2. A ping-pong loop: forward, then backward, then forward
    {
        const data = Int16Array.from({ length: 100 }, (_, i) => i * 300);
        const bytes = makeXM({ rows: [64], orders: [0], instruments: [{ data, loopStart: 20, loopLength: 80, loopType: 2 }], cells: [[0, 0, 0, 49, 1, 0, 0xF, 0x20]] });
        const { L } = renderCore(player(bytes, 8363, (c) => { c.interpolation = 0; }), 500);
        const g = Math.SQRT1_2 * 0.5;
        let bad = 0;
        for (let i = 0; i < 500; i++) {
            let k = i;
            if (i >= 100) { const j = (i - 100) % 160; k = j < 80 ? 99 - j : 20 + j - 80; }
            if (Math.abs(L[i] - Math.fround(data[k] / 32768 * g)) > 1e-7) bad++;
        }
        check(!bad, `ping-pong loop: ${bad} samples of 500 aren't where FT2 puts them`);
        console.log(`  a ping-pong loop of 80 samples: 500 samples ${bad ? "WRONG" : "in the order of FT2 (the ends played twice)"}`);
    }
    // 3. The channels one by one add up to the mix
    for (const name of ["enigma.mod", "2nd_pm.s3m", "dead_lock.xm"]) {
        const f = path.join(dir, name);
        if (!fs.existsSync(f)) continue;
        const bytes = new Uint8Array(fs.readFileSync(f)), rate = 44100, frames = rate * 20;
        const setup = (c) => { c.interpolation = 1; c.ramp = true; };
        const mix = renderCore(player(bytes, rate, setup), frames);
        const channels = player(bytes, rate).song.channels;
        const sumL = new Float64Array(frames), sumR = new Float64Array(frames);
        for (let ch = 0; ch < channels; ch++) {
            const solo = renderCore(player(bytes, rate, (c) => { setup(c); c.voices.forEach((v, i) => { v.mute = i !== ch; }); }), frames);
            for (let i = 0; i < frames; i++) { sumL[i] += solo.L[i]; sumR[i] += solo.R[i]; }
        }
        const d = Math.max(difference(mix.L, sumL, frames).max, difference(mix.R, sumR, frames).max);
        let peak = 0;
        for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(mix.L[i]), Math.abs(mix.R[i]));
        check(db(d / peak) < -110, `${name}: the sum of its ${channels} channels is ${db(d / peak).toFixed(1)} dB from the mix`);
        console.log(`  ${name}: 20 s, the ${channels} channels rendered one by one null against the mix at ${db(d / peak).toFixed(1)} dB (float rounding)`);
    }
}

/* }}} */

/* {{{ quality */

function quality() {
    console.log("quality: a sine through each interpolator, signal to noise");
    const rate = 48000, frames = rate * 2;
    // 64 samples per cycle in a loop of 256 (4 cycles), and 8 samples per cycle (a high note for its sample rate)
    for (const [perCycle, label] of [[64, "64 samples per cycle"], [8, "8 samples per cycle"]]) {
        const n = 256, data = sine16(n, n / perCycle);
        const line = [];
        for (const mode of [0, 1, 2, 3]) {
            // note 52 (D#4) with finetune: a ratio that isn't simple
            const bytes = makeXM({ rows: [64], orders: [0, 0, 0, 0], instruments: [{ data, loopStart: 0, loopLength: n, loopType: 1, finetune: 37 }], cells: [[0, 0, 0, 52, 1, 0, 0xF, 0x20]] });
            const period = 7680 - 51 * 64 - 18, hz = 8363 * Math.pow(2, (4608 - period) / 768);
            const { L } = renderCore(player(bytes, rate, (c) => { c.interpolation = mode; }), frames);
            // the sine it should be: its amplitude and phase are fitted, what is left is the error
            const f = hz / perCycle, from = 1000, to = frames - 1000;
            let ss = 0, sc = 0, cc = 0, xs = 0, xc = 0;
            for (let i = from; i < to; i++) {
                const a = 2 * Math.PI * f * i / rate, s = Math.sin(a), c = Math.cos(a);
                ss += s * s; sc += s * c; cc += c * c; xs += L[i] * s; xc += L[i] * c;
            }
            const det = ss * cc - sc * sc, A = (xs * cc - xc * sc) / det, B = (xc * ss - xs * sc) / det;
            let signal = 0, noise = 0;
            for (let i = from; i < to; i++) {
                const a = 2 * Math.PI * f * i / rate, y = A * Math.sin(a) + B * Math.cos(a);
                signal += y * y;
                noise += (L[i] - y) * (L[i] - y);
            }
            const snr = 10 * Math.log10(signal / Math.max(noise, 1e-30));
            line.push(`${["none", "linear", "cubic", "sinc"][mode]} ${snr.toFixed(1)} dB`);
            const floor = perCycle === 64 ? [25, 55, 80, 85][mode] : [8, 20, 35, 60][mode];
            check(snr > floor, `${label}, ${["none", "linear", "cubic", "sinc"][mode]}: ${snr.toFixed(1)} dB, at least ${floor} expected`);
        }
        console.log(`  ${label} (${(48000 / perCycle * 0.6).toFixed(0)} Hz region): ${line.join(", ")}`);
    }
}

/* }}} */

/* {{{ wire */

async function wire(dir) {
    console.log("wire: the song sent to the audio thread by player.js");
    const TrackerCore = require("../engine/core.js");
    globalThis.TrackerCore = TrackerCore;
    for (const n of ["mod", "xm", "s3m"]) globalThis["Tracker" + n.toUpperCase()] = require("../engine/" + n + ".js");
    require("../player.js");
    const TrackerAudio = globalThis.TrackerAudio, rate = 48000;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const files = ["enigma.mod", "2nd_pm.s3m", "dead_lock.xm"].map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f));
    const songs = [["copper dreams (chip.js)", require("../chip.js")()]].concat(files.map((f) => [path.basename(f), new Uint8Array(fs.readFileSync(f))]));
    for (const [name, bytes] of songs) {
        // the window's side, without a device, and the audio thread's side: its setter, which gets the engine
        // as text and each message as a structured clone, as in nidium
        const main = new TrackerAudio(rate, 256), thread = { replies: [], send(m) { this.replies.push(m); } };
        let messages = 0, parts = 0, largest = 0, floats = 0;
        TrackerAudio.audioSetter.call(thread, "boot", { core: TrackerCore.toString(), formats: ["MOD", "XM", "S3M"].map((n) => globalThis["Tracker" + n].toString()), sampleRate: rate });
        main.node = { set(key, q) {
            messages++;
            let size = 0;
            for (const c of q) if (c.op === "part") { parts++; size += c.data.length; floats += c.data.length; }
            largest = Math.max(largest, size);
            TrackerAudio.audioSetter.call(thread, key, structuredClone(q));
        } };
        const song = main.load(bytes, name);
        // asked at once, as the window does: it must wait behind the song
        main.play(0, 0, "song");
        while (main.busy || !thread.replies.some((m) => m.loaded === main.serial)) await sleep(2);
        await sleep(2);
        const there = thread.core;
        check(there.song && there.song !== song && there.playing, `${name}: the audio thread has its own song, and plays it as asked before it arrived`);
        check(there.song.samples.every((x, i) => !x || (!x.pcm && x.data instanceof Float32Array && x.data.length === song.samples[i].data.length)), `${name}: every sample arrived whole, and only the array that is played`);
        check(largest <= 65536, `${name}: no message carries more than 65 536 samples (${largest})`);

        const ref = engine.create(rate);
        ref.load(bytes);
        for (const n in main.options) ref[n] = main.options[n];
        const frames = rate * 20, a = renderCore(ref, frames, 256), b = renderCore(there, frames, 256);
        const dl = difference(a.L, b.L, frames), dr = difference(a.R, b.R, frames);
        check(dl.max === 0 && dr.max === 0 && dl.ref > 0.01, `${name}: 20 s played from the song that was sent, against the file read in place: ${dl.max === 0 && dr.max === 0 ? "the same samples" : dl.db.toFixed(1) + " dB apart"}`);

        // a loop that is edited: the array is made again here and sent
        const id = song.samples.findIndex((x) => x && x.length > 600);
        if (id > 0) {
            const before = there.song.samples[id].data;
            main.sample(id, { loopType: 2, loopStart: 100, loopLength: 400 }, true);
            while (main.busy) await sleep(2);
            await sleep(2);
            const x = song.samples[id], y = there.song.samples[id];
            let same = y.data !== before && y.data.length === x.data.length;
            for (let i = 0; same && i < x.data.length; i++) same = x.data[i] === y.data[i];
            check(same && y.loopType === 2 && y.loopStart === 100 && y.loopLength === 400 && y.attack === x.attack && y.unit === x.unit && y.wrapAt === x.wrapAt && thread.arrays.size === 0,
                `${name}: sample ${id} with a ping-pong loop of 400 frames arrives as built (${x.data.length} samples, unrolled by ${x.unit})`);
        }
        console.log(`  ${name}: ${song.samples.filter((x) => x).length} samples, ${(floats * 4 / 1048576).toFixed(2)} MB in ${parts} parts and ${messages} messages, the same 20 s`);
    }
}

/* }}} */

const args = process.argv.slice(2);
let dir = path.join(os.homedir(), "nidium-assets", "mods");
const at = args.indexOf("--mods");
if (at >= 0) { dir = path.resolve(args[at + 1]); args.splice(at, 2); }
const all = { tables, pitch, timing, clock: () => clock(dir), null: () => nulls(dir), quality, wire: () => wire(dir) };
const names = args.length ? args : Object.keys(all);
(async () => {
    for (const n of names) {
        if (!all[n]) { console.error(`Unknown check: ${n} (${Object.keys(all).join(", ")})`); process.exit(1); }
        await all[n]();
    }
    console.log(`${checks} checks, ${failures} failed`);
    process.exit(failures ? 1 : 0);
})();
