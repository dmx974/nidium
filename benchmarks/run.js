/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Runs the versions of the benchmarks one after the other and prints a table for each one (README.md).

        node run.js [--bench=control-wall,...] [--only=nml,html-chrome] [--runs=3] [--controls]
                    [--background] [--uncapped] [--json=<file>] [--<option of the application>=<value>]

    Each version is started, told to be measured by itself (shared/meter.js), and ended. What it prints
    (nidium) or posts (Chrome) gives the times; the processor and the memory are the ones of its processes,
    all of them: a browser has several.
*/

import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { BENCHES } from "./benches.js";
import { WORK, onMessage, options, close, listen, start } from "./programs.js";

const TIMEOUT = 45000;
const runs = Number(options.runs ?? 1);

function chosen(what, all, byDefault) {
    const ids = options[what] ? String(options[what]).split(",") : byDefault;
    const unknown = ids.filter((id) => !all.some((one) => one.id === id));
    if (unknown.length) throw new Error(`--${what}: nothing is named ${unknown.join(", ")}`);
    return all.filter(({ id }) => ids.includes(id));
}

/* What the applications are given: every option that isn't one of this program */
const OURS = new Set(["bench", "only", "runs", "background", "uncapped", "controls", "json"]);
const given = Object.fromEntries(Object.entries(options).filter(([name]) => !OURS.has(name)));

/* {{{ The processes: { seconds: processor time, bytes: private memory, ids } of a process and its children */
const WINDOWS_PROCESSES = `
while ($line = [Console]::In.ReadLine()) {
    $root = [int]$line
    $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,KernelModeTime,UserModeTime,PrivatePageCount
    $ids = @{ $root = $true }
    do { $before = $ids.Count; foreach ($p in $all) { if ($ids[[int]$p.ParentProcessId]) { $ids[[int]$p.ProcessId] = $true } } } while ($ids.Count -gt $before)
    $ours = @($all | Where-Object { $ids[[int]$_.ProcessId] })
    $time = ($ours | ForEach-Object { [double]$_.KernelModeTime + [double]$_.UserModeTime } | Measure-Object -Sum).Sum / 1e7
    $bytes = ($ours | ForEach-Object { [double]$_.PrivatePageCount } | Measure-Object -Sum).Sum
    [Console]::Out.WriteLine((@{ seconds = $time; bytes = $bytes; ids = @($ours | ForEach-Object { [int]$_.ProcessId }) } | ConvertTo-Json -Compress))
}`;

class Processes {
    constructor() {
        if (process.platform !== "win32") return;
        this.helper = spawn("powershell", ["-NoProfile", "-Command", WINDOWS_PROCESSES], { stdio: ["pipe", "pipe", "inherit"] });
        this.waiting = [];
        createInterface({ input: this.helper.stdout }).on("line", (line) => this.waiting.shift()?.(JSON.parse(line)));
    }

    async sample(root) {
        const at = performance.now();

        if (this.helper) {
            return { at, ...await new Promise((done) => {
                this.waiting.push(done);
                this.helper.stdin.write(`${root}\n`);
            }) };
        }

        const all = execFileSync("ps", ["-axo", "pid=,ppid=,time=,rss="], { encoding: "utf8" }).trim().split("\n")
            .map((line) => line.trim().split(/\s+/));
        const ids = new Set([root]);
        for (let size = 0; size !== ids.size;) {
            size = ids.size;
            for (const [pid, parent] of all) if (ids.has(Number(parent))) ids.add(Number(pid));
        }
        const ours = all.filter(([pid]) => ids.has(Number(pid)));
        const seconds = (time) => time.split(/[-:]/).reduce((sum, part) => sum * 60 + Number(part), 0);
        return {
            at, ids: [...ids],
            seconds: ours.reduce((sum, [, , time]) => sum + seconds(time), 0),
            bytes: ours.reduce((sum, [, , , rss]) => sum + rss * 1024, 0)
        };
    }

    close() {
        this.helper?.stdin.end();
    }
}

function end(child, ids) {
    for (const id of new Set([child.pid, ...ids])) {
        try { process.kill(id); } catch { /* It ended with its parent */ }
    }
}
/* }}} */

async function measure(bench, version, processes) {
    const startedAt = Date.now();
    const child = start(bench, version, { ...bench.given, ...given }, options);
    const errors = [];
    let ready, first, last, timer;

    try {
        return await new Promise((done, failed) => {
            timer = setTimeout(() => failed(new Error(`no result after ${TIMEOUT / 1000} s\n${errors.join("\n")}`)), TIMEOUT);

            const heard = async (message) => {
                if (message.type === "ready") {
                    ready = message;
                } else if (message.type === "start") {
                    first = processes.sample(child.pid);
                } else if (message.type === "result") {
                    [first, last] = await Promise.all([first, processes.sample(child.pid)]);
                    done({
                        ...message,
                        startup: ready.at - startedAt - ready.apart,
                        mount: ready.mount,
                        cores: (last.seconds - first.seconds) * 1000 / (last.at - first.at),
                        megabytes: last.bytes / 1048576,
                        processes: last.ids.length
                    });
                }
            };

            onMessage(heard);
            child.on("error", failed);
            if (child.stdout) {
                createInterface({ input: child.stdout }).on("line", (line) => {
                    const at = line.indexOf("BENCH {");
                    if (at >= 0) heard(JSON.parse(line.slice(at + 6)));
                    else if (line.trim()) errors.push(line);
                });
                createInterface({ input: child.stderr }).on("line", (line) => errors.push(line));
            }
        });
    } finally {
        clearTimeout(timer);
        onMessage(() => {});
        end(child, last?.ids ?? []);
        /* The profile of Chrome is free once its processes are gone */
        await new Promise((next) => setTimeout(next, 700));
    }
}

const median = (values) => values.slice().sort((a, b) => a - b)[values.length >> 1];

function table(results, columns = []) {
    const titles = [
        "Version", ...columns.map(([title]) => title), "Frames per second", "Frame, average", "Frame, p95", "Frame, worst",
        "Script", "Start to picture", "Elements made and shown", "Processor (cores)", "Memory"
    ];
    const lines = [`| ${titles.join(" | ")} |`, `|${titles.map(() => "---").join("|")}|`];
    for (const { version, all } of results) {
        const of = (pick) => median(all.map(pick));
        lines.push(`| ${[
            version.name, ...columns.map(([, pick, write]) => write(of(pick))), of((r) => r.fps).toFixed(1), `${of((r) => r.interval.avg).toFixed(2)} ms`,
            `${of((r) => r.interval.p95).toFixed(2)} ms`, `${of((r) => r.interval.max).toFixed(1)} ms`,
            `${of((r) => r.script.avg).toFixed(2)} ms`, `${of((r) => r.startup).toFixed(0)} ms`,
            `${of((r) => r.mount).toFixed(0)} ms`, of((r) => r.cores).toFixed(2), `${of((r) => r.megabytes).toFixed(0)} MB`
        ].join(" | ")} |`);
    }
    return lines.join("\n");
}

mkdirSync(WORK, { recursive: true });
await listen();

const processes = new Processes();
const report = [];

for (const bench of chosen("bench", BENCHES, BENCHES.map(({ id }) => id))) {
    const byDefault = bench.versions.filter((version) => options.controls || !version.control).map(({ id }) => id);
    const results = chosen("only", bench.versions, byDefault).map((version) => ({ version, all: [] }));

    /* Whole rounds: what the machine does meanwhile is shared by the versions */
    for (let run = 1; run <= runs; run++) {
        for (const { version, all } of results) {
            const name = `${bench.id} ${run}/${runs} ${version.id}`;
            try {
                const result = await measure(bench, version, processes);
                all.push(result);
                console.error(`${name}: ${result.fps} fps, script ${result.script.avg} ms, ${result.cores.toFixed(2)} cores`);
            } catch (error) {
                console.error(`${name}: ${error.message}`);
                process.exitCode = 1;
            }
        }
    }

    const complete = results.filter(({ all }) => all.length);
    console.log(`\n### ${bench.title}\n\n${table(complete, bench.columns)}\n`);
    report.push({ id: bench.id, versions: complete.map(({ version, all }) => ({ id: version.id, name: version.name, runs: all })) });
}

processes.close();
close();

if (options.json) {
    writeFileSync(String(options.json), JSON.stringify(report, null, 2) + "\n");
}
