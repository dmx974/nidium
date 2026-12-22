/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    A picture of the same frame of each version, in .work/pictures: they have to show the same thing.

        node picture.js --bench=control-wall [--only=nml,html-chrome] [--freeze=120]
        node picture.js --bench=audio --live=4000

    With live the application runs as it's measured, and the picture is the one of its window after this time
    (Windows only): for what has no frame that is the same twice, a sound or videos.
*/

import { execFile } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { BENCHES } from "./benches.js";
import { ROOT, WORK, options, close, listen, start } from "./programs.js";

const { bench: id = "control-wall", only, live, ...given } = options;
const bench = BENCHES.find((one) => one.id === id);
const pictures = join(WORK, "pictures");
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/* The content of the window of a process, whatever is over it */
const capture = (child, file) => promisify(execFile)("powershell", ["-ExecutionPolicy", "Bypass", "-File",
    join(ROOT, "tools/windows/screenshot.ps1"), "-ProcessId", child.pid, "-Out", file]).catch((error) => error);

async function running(version, file) {
    const child = start(bench, version, { ...bench.given, measure: 60000, ...given }, { background: true });
    await pause(Number(live));
    const { stderr } = await capture(child, file);
    child.kill();
    return (stderr ?? "").trim();
}

async function nidium(version, file) {
    const child = start(bench, version, { ...bench.given, freeze: 120, ...given }, { background: true });
    let log = "";
    const frozen = new Promise((done) => {
        for (const stream of [child.stdout, child.stderr]) {
            stream.on("data", (part) => { log += part; if (log.includes('"frozen"')) done(); });
        }
    });

    await Promise.race([frozen, pause(15000)]);
    await pause(700);
    const { stderr } = await capture(child, file);
    child.kill();
    return (log.replace(/^.*BENCH \{.*$/gm, "") + (stderr ?? "")).trim();
}

async function chrome(version, file) {
    rmSync(file, { force: true });
    const child = start({ ...bench, width: bench.width - 16, height: bench.height - 44 }, version, { ...bench.given, freeze: 120, ...given }, {
        headless: ["--headless=new", `--screenshot=${file}`, "--hide-scrollbars", "--force-device-scale-factor=1", "--virtual-time-budget=8000"]
    });
    await new Promise((done) => child.on("exit", done));
    return "";
}

mkdirSync(pictures, { recursive: true });
await listen();

for (const version of bench.versions.filter((one) => only ? only.split(",").includes(one.id) : !one.control)) {
    const file = join(pictures, `${bench.id}-${version.id}.png`);
    const said = await (live ? running : version.engine === "nidium" ? nidium : chrome)(version, file);
    console.log(`${file}${said && "\n" + said.slice(0, 1500)}`);
}
close();
