/*
    Voices the piano: measures how loud each key is without the color of the soundboard (two velocities, the
    loudest 50 ms) and prints the table of gains (VOICING in core.js) that makes the keyboard even, the bass
    3 dB and the top 5 dB under the middle. Run it again after a change of the hammers or of the strings.

        node demos/audio/piano/tools/voice.js [--write]
*/
"use strict";
const path = require("path"), fs = require("fs");
const file = path.join(__dirname, "..", "core.js");
const PianoCore = require(file);
const SR = 48000;
const measure = (vel) => {
    const lv = [];
    for (let k = 0; k < 88; k++) {
        const p = PianoCore(SR);
        for (const n of ["noise", "body", "air", "duplex"]) p.set(n, 0);
        const n = 28800, m = new Float32Array(n), bl = new Float32Array(256), br = new Float32Array(256);
        p.cmd({ op: "on", key: k, vel });
        for (let q = 0; q + 256 <= n; q += 256) { p.process(bl, br, 256); for (let i = 0; i < 256; i++) m[q + i] = 0.5 * (bl[i] + br[i]); }
        let best = -200;
        for (let t = 960; t + 2400 < n; t += 1200) { let s = 0; for (let i = t; i < t + 2400; i++) s += m[i] * m[i]; best = Math.max(best, 10 * Math.log10(s / 2400 + 1e-20)); }
        lv.push(best);
    }
    return lv;
};
const src = fs.readFileSync(file, "utf8"), found = src.match(/const VOICING = \[([^\]]*)\];/);
const now = found[1].split(",").map(Number);
const a = measure(0.45), b = measure(0.8), lv = a.map((x, k) => 0.5 * (x + b[k]));
const target = (k) => -30 - 3 * Math.max(0, (20 - k) / 20) - 5 * Math.max(0, (k - 66) / 21);
const next = lv.map((x, k) => Math.round((now[k] + target(k) - x) * 10) / 10);
const off = lv.map((x, k) => Math.abs(x - target(k)));
console.log("off the target by " + Math.max(...off).toFixed(1) + " dB at most");
const text = "const VOICING = [" + next.map((x, i) => (i && i % 12 === 0 ? "\n        " : "") + x.toFixed(1)).join(", ").replace(/, \n/g, ",\n") + "];";
if (process.argv.includes("--write")) { fs.writeFileSync(file, src.replace(found[0], text)); console.log("written"); } else console.log(text);
