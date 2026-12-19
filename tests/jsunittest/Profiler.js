/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The sampling profiler (require("Profiler"), Binding/JSProfiler.cpp), alone
    and through the Profiler domain of RemoteDebug.js (Chrome DevTools protocol).
*/
(function() {
    const PORT = 9231;

    function hot(n) {
        let x = 0;
        for (let i = 0; i < n; i++) x += Math.sqrt(i) * Math.sin(i); /* HOT-LOOP */
        return x;
    }

    function light(n) {
        let x = 0;
        for (let i = 0; i < n; i++) x += i;
        return x;
    }

    function busy(ms) {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            hot(20000);
            light(200);
        }
    }

    /* The leaf frame of each sample of a raw profile, by name */
    function leaves(raw) {
        const counts = {};
        for (const node of raw.samples) {
            const name = raw.frames[raw.nodeFrames[node]].functionName;
            counts[name] = (counts[name] || 0) + 1;
        }
        return counts;
    }

    /* How far apart samples are, for the message of a count that isn't the one expected */
    function gaps(times, deltas) {
        const d = deltas ? deltas.slice(1) : times.slice(1).map((t, i) => t - times[i]);
        if (!d.length) {
            return "no gap";
        }
        d.sort((a, b) => a - b);
        const median = d[d.length >> 1];
        const long = d.filter(gap => gap > 3 * median);
        return "gaps: median " + Math.round(median) + " µs, most " + Math.round(d[d.length - 1]) + " µs, " +
               long.length + " of " + d.length + " over 3 medians, " +
               Math.round(long.reduce((a, b) => a + b, 0) / 1000) + " ms in all";
    }

    /*
        How many samples a profile has is what the machine let the thread of the
        sampler take. A virtual machine doesn't run it for tens of milliseconds
        now and then (the macOS runners of the CI : 102 samples in 200 ms, half
        of them a millisecond apart and two of them 30) : a profile that hasn't
        the samples a test counts on is taken again, three times in all. A
        sampler that is late by itself is late each time.
    */
    const ATTEMPTS = 3;

    function retake(left, what) {
        if (left > 1) {
            console.log("[profiler] taken again, " + what);
        }
        return left > 1;
    }

    function steady(take, enough, describe) {
        for (let left = ATTEMPTS;; left--) {
            const taken = take();
            if (enough(taken) || !retake(left, describe(taken))) {
                return taken;
            }
        }
    }

    Tests.register("Profiler - samples at the interval, the busy function on top", function() {
        const Profiler = require("Profiler");

        Assert.equal(Profiler.isRunning(), false);
        Assert.equal(Profiler.stop(), null, "stop() without start()");

        const said = raw => "samples: " + raw.samples.length + " in " + (raw.endTime - raw.startTime) + " µs " +
                            JSON.stringify(leaves(raw)) + ", " + gaps(raw.timestamps);
        const raw = steady(() => {
            Assert.equal(Profiler.start(1000), true);
            Assert.equal(Profiler.start(1000), false, "one profile at a time");
            Assert.equal(Profiler.isRunning(), true);
            busy(300);
            const taken = Profiler.stop();
            Assert.equal(Profiler.isRunning(), false);
            return taken;
        }, raw => raw.samples.length >= 150, said);

        const duration = raw.endTime - raw.startTime;
        Assert.ok(duration >= 290000, "lasts what the code ran (Date.now() is in ms): " + duration);
        Assert.equal(raw.samples.length, raw.timestamps.length);
        /* ~1 per ms : the machines of the tests can be slow */
        Assert.ok(raw.samples.length >= 150 && raw.samples.length <= 400, said(raw));

        for (let i = 1; i < raw.timestamps.length; i++) {
            Assert.ok(raw.timestamps[i] >= raw.timestamps[i - 1], "ordered timestamps");
        }

        const counts = leaves(raw);
        Assert.ok((counts.hot || 0) > raw.samples.length * 0.6, "hot is on top: " + JSON.stringify(counts));

        /* The parent of hot is busy, then the test */
        const hotNode = raw.samples.find(n => raw.frames[raw.nodeFrames[n]].functionName == "hot");
        const parent = raw.frames[raw.nodeFrames[raw.parents[hotNode]]];
        Assert.equal(parent.functionName, "busy");
        Assert.ok(/Profiler\.js$/.test(parent.url), "the url of the frame: " + parent.url);
    });

    Tests.registerAsync("Profiler - idle time", function(next) {
        const Profiler = require("Profiler");
        const wait = (left) => {
            Profiler.start(1000);
            setTimeout(() => {
                const raw = Profiler.stop();
                const counts = leaves(raw);
                const waited = (counts["(idle)"] || 0) + (counts["(program)"] || 0);
                const said = "the loop waits: " + JSON.stringify(counts) + ", " + gaps(raw.timestamps);
                if (waited <= 100 && retake(left, said)) {
                    wait(left - 1);
                    return;
                }
                Assert.ok(waited > 100, said);
                Assert.ok((counts.hot || 0) == 0, "no JavaScript ran");
                next();
            }, 200);
        };
        wait(ATTEMPTS);
    }, 3000);

    Tests.register("Profiler - clock of performance.now(), rolling profile", function() {
        const Profiler = require("Profiler");

        const said = p => "first take: " + p.first.samples.length + ", " + gaps(p.first.timestamps) +
                          "; second take: " + p.second.samples.length + ", " + gaps(p.second.timestamps);
        const { before, first, since, second, raw, after } = steady(() => {
            const p = { before: performance.now() * 1000 };
            Assert.equal(Profiler.start(1000, { ring: 0.2 }), true);
            busy(150);
            p.first = Profiler.take();
            busy(250);
            p.since = p.first.timestamps[p.first.timestamps.length - 1];
            p.second = Profiler.take(p.since);
            Assert.equal(Profiler.isRunning(), true, "take() doesn't stop it");
            p.raw = Profiler.stop();
            p.after = performance.now() * 1000;
            return p;
        }, p => p.first.samples.length >= 70 && p.second.samples.length >= 120, said);

        Assert.ok(first.startTime >= before - 1000 && first.startTime <= before + 5000,
                  "startTime on the clock of performance.now(): " + first.startTime + " " + before);
        Assert.ok(raw.endTime <= after + 1000, "endTime " + raw.endTime + " " + after);
        Assert.ok(first.samples.length >= 70, said({ first, second }));
        Assert.ok(second.timestamps.every(t => t > since), "only the samples after since");
        Assert.ok(second.samples.length >= 120, said({ first, second }));

        /* Only the last 200 ms are kept */
        const span = raw.timestamps[raw.timestamps.length - 1] - raw.timestamps[0];
        Assert.ok(span <= 200000 && raw.samples.length <= 230, "ring of 200 ms: " + span + " µs, " + raw.samples.length);
        Assert.equal(Profiler.take(), null, "take() once stopped");
    });

    Tests.registerAsync("Profiler - Profiler domain of the DevTools", function(next) {
        let rd;
        try {
            rd = require("../../src/Embed/lib/RemoteDebug.js");
        } catch (e) {
            try {
                rd = require("RemoteDebug");
            } catch (e2) {
                throw e;
            }
        }
        rd.start({ port: PORT });

        let nextId = 1;
        const pending = new Map();
        const ws = new WebSocket(rd.webSocketURL());
        const call = (method, params = {}) => {
            const id = nextId++;
            ws.send(JSON.stringify({ id, method, params }));
            return new Promise(resolve => pending.set(id, resolve));
        };
        ws.onmessage = (e) => {
            const m = JSON.parse(e.data);
            if (m.id && pending.has(m.id)) {
                pending.get(m.id)(m);
                pending.delete(m.id);
            }
        };
        ws.onopen = async () => {
            try {
                await call("Debugger.enable");
                await call("Profiler.enable");
                await call("Profiler.setSamplingInterval", { interval: 500 });
                let p, said;
                for (let left = ATTEMPTS;; left--) {
                    const started = await call("Profiler.start");
                    Assert.ok(!!started.result, "started: " + JSON.stringify(started.error));

                    busy(200);

                    const res = await call("Profiler.stop");
                    p = res.result.profile;
                    said = "samples at 500 µs: " + p.samples.length + ", " + gaps(null, p.timeDeltas);
                    if (p.samples.length > 200 || !retake(left, said)) {
                        break;
                    }
                }
                Assert.equal(p.samples.length, p.timeDeltas.length);
                Assert.ok(p.samples.length > 200, said);
                Assert.equal(p.nodes[0].callFrame.functionName, "(root)");

                const ids = new Set(p.nodes.map(n => n.id));
                for (const s of p.samples) Assert.ok(ids.has(s), "a sample is a node");

                const hotNode = p.nodes.find(n => n.callFrame.functionName == "hot");
                Assert.ok(!!hotNode, "a node for hot");
                Assert.ok(hotNode.hitCount > 0);
                /* The protocol counts from 0 : where the function starts */
                const src = hot.toString().split("\n")[0];
                Assert.ok(hotNode.callFrame.lineNumber >= 0 && /Profiler\.js$/.test(hotNode.callFrame.url), src);
                Assert.notEqual(hotNode.callFrame.scriptId, "0", "the script is known");

                /* The ticks are on the line of the loop, from 1 */
                const ticks = hotNode.positionTicks || [];
                const loop = ticks.reduce((a, t) => (t.ticks > a.ticks ? t : a), { line: 0, ticks: 0 });
                Assert.ok(loop.line > hotNode.callFrame.lineNumber + 1, "the hot line is in the body: " + JSON.stringify(ticks));

                /* No frame of RemoteDebug.js */
                Assert.ok(!p.nodes.some(n => /RemoteDebug\.js$/.test(n.callFrame.url)), "the debugger isn't profiled");

                const again = await call("Profiler.stop");
                Assert.ok(!!again.error, "stop without start");

                /* The rolling profile of the inspector of nidium */
                const rolling = await call("Nidium.profilerStart", { interval: 1000, ring: 5 });
                Assert.ok(!!rolling.result, "rolling: " + JSON.stringify(rolling.error));
                busy(100);
                const taken = await call("Nidium.profilerTake", { since: 0 });
                const tp = taken.result.profile;
                Assert.ok(tp.nodes.some(n => n.callFrame.functionName == "hot"), "hot in the rolling profile");
                Assert.equal(tp.samples.length, tp.timeDeltas.length);
                const end = await call("Profiler.stop");
                Assert.ok(!!end.result.profile, "Profiler.stop ends it");

                ws.close();
                next();
            } catch (e) {
                /*
                    The client goes : left there with its Debugger domain enabled, the
                    next debugger statement of the suites would wait for it to resume
                */
                ws.close();
                Tests._reportTest(false);
                throw e;
            }
        };
    }, 8000);
})();
