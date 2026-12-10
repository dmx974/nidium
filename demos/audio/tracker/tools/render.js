#!/usr/bin/env node
/*
 * Renders a module to a WAV file with the replayer of the tracker, offline, and prints what was measured: peak,
 * RMS, time per block.
 *
 *   node demos/audio/tracker/tools/render.js song.mod out.wav [--seconds 30] [--interp none|linear|cubic|sinc]
 *        [--rate 44100] [--no-ramp] [--separation 0..1] [--amiga 0|1|2] [--solo n] [--float]
 */
"use strict";
const fs = require("fs");
const engine = require("./engine.js");

function option(args, name, fallback) {
    const i = args.indexOf("--" + name);
    if (i < 0) return fallback;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
}
function flag(args, name) {
    const i = args.indexOf("--" + name);
    if (i < 0) return false;
    args.splice(i, 1);
    return true;
}

// Renders `seconds` of a module (the whole song when 0) : { left, right, rate, peak, rms, blockMs, blockMaxMs, rows }
function render(file, o) {
    o = o || {};
    const rate = o.rate || 44100;
    const core = engine.create(rate);
    const song = core.load(new Uint8Array(fs.readFileSync(file)));
    if (o.setup) o.setup(core, song);
    const scan = core.scan();
    core.interpolation = o.interp === undefined ? 1 : o.interp;
    core.ramp = o.ramp !== false;
    if (o.separation !== undefined) core.separation = o.separation;
    if (o.amiga !== undefined) core.amiga = o.amiga;
    if (o.clip !== undefined) core.clip = o.clip;
    if (o.solo !== undefined) core.voices.forEach((v, i) => { v.mute = i !== o.solo; });
    core.loop = false;
    core.logRows = [];
    const total = Math.round((o.seconds ? Math.min(o.seconds, scan.seconds + 2) : scan.seconds + 2) * rate);
    const left = new Float32Array(total), right = new Float32Array(total);
    const block = o.block || 512, l = new Float32Array(block), r = new Float32Array(block);
    core.play(0, 0);
    let sum = 0, max = 0, blocks = 0;
    for (let at = 0; at < total; at += block) {
        const n = Math.min(block, total - at);
        const t0 = process.hrtime.bigint();
        core.process(l, r, n);
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        sum += ms; blocks++;
        if (ms > max && blocks > 20) max = ms;
        left.set(l.subarray(0, n), at);
        right.set(r.subarray(0, n), at);
    }
    let peak = 0, sq = 0;
    for (let i = 0; i < total; i++) {
        const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
        if (a > peak) peak = a;
        sq += left[i] * left[i] + right[i] * right[i];
    }
    return { core, song, scan, left, right, rate, peak, rms: Math.sqrt(sq / (2 * total)), blockMs: sum / blocks, blockMaxMs: max, rows: core.logRows };
}

function writeWav(file, left, right, rate, float) {
    const n = left.length, bytes = float ? 4 : 2;
    const b = Buffer.alloc(44 + n * 2 * bytes);
    b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2 * bytes, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
    b.writeUInt16LE(float ? 3 : 1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2 * bytes, 28);
    b.writeUInt16LE(2 * bytes, 32); b.writeUInt16LE(8 * bytes, 34); b.write("data", 36); b.writeUInt32LE(n * 2 * bytes, 40);
    for (let i = 0, o = 44; i < n; i++) {
        if (float) { b.writeFloatLE(left[i], o); b.writeFloatLE(right[i], o + 4); o += 8; }
        else {
            b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i] * 32767))), o);
            b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i] * 32767))), o + 2);
            o += 4;
        }
    }
    fs.writeFileSync(file, b);
}

module.exports = { render, writeWav };

if (require.main === module) {
    const args = process.argv.slice(2);
    const o = {
        seconds: +option(args, "seconds", 0), rate: +option(args, "rate", 44100),
        interp: ["none", "linear", "cubic", "sinc"].indexOf(option(args, "interp", "linear")),
        separation: +option(args, "separation", 1), amiga: +option(args, "amiga", 0),
        ramp: !flag(args, "no-ramp")
    };
    const solo = option(args, "solo");
    if (solo !== undefined) o.solo = +solo;
    const float = flag(args, "float");
    if (args.length < 1) { console.error("usage: render.js song.mod [out.wav] [options]"); process.exit(1); }
    const r = render(args[0], o);
    const db = (x) => (20 * Math.log10(Math.max(x, 1e-9))).toFixed(1);
    console.log(`${r.song.type} "${r.song.title}" ${r.song.channels} ch, ${r.scan.seconds.toFixed(2)} s, ${r.rows.length} rows`);
    console.log(`peak ${db(r.peak)} dBFS  rms ${db(r.rms)} dBFS  block ${r.blockMs.toFixed(3)} ms avg, ${r.blockMaxMs.toFixed(3)} ms max (512 frames = ${(512000 / r.rate).toFixed(1)} ms)`);
    if (args[1]) { writeWav(args[1], r.left, r.right, r.rate, float); console.log("written " + args[1]); }
}
