#!/usr/bin/env node
/*
 * Reads modules with the replayer of the tracker and prints what they are: format, channels, patterns, length.
 *
 *   node demos/audio/tracker/tools/scan.js [files or directories]      # the modules of ~/nidium-assets/mods by default
 */
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const engine = require("./engine.js");

const args = process.argv.slice(2);
if (!args.length) args.push(path.join(os.homedir(), "nidium-assets", "mods"));
const files = [];
for (const a of args) {
    if (fs.statSync(a).isDirectory()) for (const f of fs.readdirSync(a).sort()) files.push(path.join(a, f));
    else files.push(a);
}
for (const f of files) {
    const core = engine.create(44100);
    try {
        const t0 = process.hrtime.bigint();
        const song = core.load(new Uint8Array(fs.readFileSync(f)));
        const scan = core.scan();
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        const m = Math.floor(scan.seconds / 60), s = scan.seconds - m * 60;
        console.log(`${path.basename(f).padEnd(30)} ${song.type.padEnd(4)} ${String(song.channels).padStart(2)} ch  ${String(song.orders.length).padStart(3)} pos  ${String(song.patterns.length).padStart(3)} pat  ` +
            `${String(scan.rows.length).padStart(6)} rows  ${m}:${s.toFixed(2).padStart(5, "0")}  ${scan.loops ? "loops" : "ends "}  "${song.title}"  (${ms.toFixed(0)} ms)`);
    } catch (e) {
        console.log(`${path.basename(f).padEnd(30)} ${e.message}`);
    }
}
