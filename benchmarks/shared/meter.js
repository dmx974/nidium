/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The loop of every version, and what it measures.

        begin()                         first thing: what "mount" is counted from
        run(update, show, { count, more, forever })    once the elements are made

    update(frame)   gives the elements what they are at this frame. It returns a promise when the
                    framework only touches the elements later in the same frame (a microtask)
    show(stats)     the numbers of the header, twice a second
    more()          what else the result says, asked at the end
    forever         the application goes on once it was measured

    The interval between two frames is the one between two requestAnimationFrame() callbacks, the time
    of the script the one from the callback to the end of the update and of its microtasks.

    What run.js is told: "ready" (the first picture is out), "start" and "result" (the measure).
    With the option freeze=<frame> the application shows this frame and stops there. With profile=1 (nidium)
    the functions of JS the measure spent its time in are written after it.
*/

import { inNidium, numberOption } from "./options.js";

const WARM_UP = numberOption("warmup", 1000);
const MEASURE = numberOption("measure", 4000);
const FREEZE = numberOption("freeze", -1);
const PROFILE = numberOption("profile", 0);
const SHOW_EVERY = 500;
const MAX_FRAMES = 20000;

let begunAt = performance.now();
let apart = 0, apartBefore = 0;

export function begin() {
    begunAt = performance.now();
    apartBefore = apart;
}

/* |ms| went in a measure before the first picture: they aren't a part of how long the application takes to start */
export function leaveOut(ms) {
    apart += ms;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function tell(type, data) {
    const line = JSON.stringify({ type, at: Date.now(), ...data });

    if (inNidium) {
        console.log("BENCH " + line);
    } else if (location.protocol.startsWith("http")) {
        fetch("/bench", { method: "POST", body: line, keepalive: true });
    }
}

const round = (value) => Math.round(value * 100) / 100;

function summary(values) {
    const sorted = values.slice().sort();
    const at = (part) => round(sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))]);
    const total = sorted.reduce((sum, value) => sum + value, 0);

    return { avg: round(total / sorted.length), p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

/* What nidium knows of its frames: the average time of each step, in ms */
function stepsSince(first) {
    if (!inNidium || !document.getFrameRecords) return null;

    const records = document.getFrameRecords(first);
    const names = ["js", "layout", "layerize", "comp", "draw", "flush", "events", "wait", "gcMs", "gpu"];
    const steps = {};

    for (const name of names) {
        const values = records.map((record) => record[name]).filter((value) => typeof value === "number");
        if (values.length) steps[name] = round(values.reduce((sum, value) => sum + value, 0) / values.length);
    }

    return steps;
}

/* The module of nidium, asked so that Vite doesn't look for a package of this name */
const profiler = () => globalThis.require("Profiler");

/* The functions that were running, and the lines of each: how much of the samples they had */
function profileOf({ frames, nodeFrames, samples }) {
    const functions = new Map();

    for (const node of samples) {
        const { functionName, url, lineNumber } = frames[nodeFrames[node]];
        const name = `${functionName || "(anonymous)"} ${url.slice(url.lastIndexOf("/") + 1)}:${lineNumber}`;
        functions.set(name, (functions.get(name) || 0) + 1);
    }

    return [...functions].sort((a, b) => b[1] - a[1]).slice(0, 45)
        .map(([name, count]) => `${(100 * count / samples.length).toFixed(1).padStart(5)} %  ${name}`).join("\n");
}

export async function run(update, show, { count = 0, more = () => ({}), forever = false } = {}) {
    if (FREEZE >= 0) {
        await update(FREEZE);
        await nextFrame();
        await nextFrame();
        tell("frozen", {});
        return;
    }

    /* The first frame shows the elements, the second one starts once it's made */
    await nextFrame();
    await nextFrame();
    tell("ready", { mount: round(performance.now() - begunAt - (apart - apartBefore)), apart: round(apart) });

    const intervals = new Float64Array(MAX_FRAMES);
    const scripts = new Float64Array(MAX_FRAMES);
    const loopStart = performance.now();
    let done = false, frame = 0, measured = 0, measureStart = 0, previous = 0, shownAt = loopStart, shownFrame = 0;

    function tick() {
        const start = performance.now();

        if (done) {
            /* Nothing is measured anymore */
        } else if (measureStart) {
            intervals[measured] = start - previous;
            measured++;
            if (start - measureStart >= MEASURE || measured === MAX_FRAMES) {
                finish(start);
                done = true;
                if (!forever) return;
            }
        } else if (start - loopStart >= WARM_UP) {
            measureStart = start;
            if (PROFILE) profiler().start(500);
            tell("start", {});
        }
        previous = start;

        if (start - shownAt >= SHOW_EVERY) {
            const ms = (start - shownAt) / (frame - shownFrame);
            show({ fps: Math.round(1000 / ms), ms: ms.toFixed(1) });
            shownAt = start;
            shownFrame = frame;
        }

        const slot = measured;
        /* What an update leaves for the end of its turn (a microtask) is a part of it: nidium gives its elements their boxes there */
        (update(++frame) || Promise.resolve()).then(() => { scripts[slot] = performance.now() - start; });

        requestAnimationFrame(tick);
    }

    function finish(end) {
        if (PROFILE) console.log(profileOf(profiler().stop()));

        const seconds = (end - measureStart) / 1000;

        tell("result", {
            count,
            frames: measured,
            seconds: round(seconds),
            fps: round(measured / seconds),
            interval: summary(intervals.subarray(0, measured)),
            script: summary(scripts.subarray(0, measured)),
            steps: stepsSince(0),
            size: [window.innerWidth, window.innerHeight],
            ...more()
        });
    }

    requestAnimationFrame(tick);
}
