/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The debugger of RemoteDebug.js (Chrome DevTools protocol), driven by a
    WebSocket client of the same process. A paused application only handles the
    sockets of the DevTools server, so the client can't talk once it's paused :
    each test sends what the pause has to do (evaluate, step, resume) before
    running the code that pauses, the pause reads it from the socket.
*/
(function() {
    const PORT = 9231;
    let rd = null;
    let ws = null;
    let nextId = 1;
    const pending = new Map();
    const replies = new Map();
    let events = [];
    let logged = [];
    let scriptURL = null;
    let scriptId = null;
    let lines = [];

    /* The line (from 0) of a marker of this file */
    function lineOf(marker) {
        const i = lines.findIndex(l => l.indexOf("/* " + marker + " */") != -1);
        if (i == -1) throw new Error("No marker " + marker);
        return i;
    }

    function call(method, params = {}) {
        const id = nextId++;
        ws.send(JSON.stringify({ id, method, params }));
        return new Promise(resolve => pending.set(id, resolve));
    }

    /* Read by the next pause */
    function queue(method, params = {}) {
        const id = nextId++;
        ws.send(JSON.stringify({ id, method, params }));
        return id;
    }

    function pauses() {
        return events.filter(e => e.method == "Debugger.paused");
    }

    function where(pause) {
        const f = pause.params.callFrames[0];
        return f.functionName + ":" + f.location.lineNumber;
    }

    /* Replies and events of what the pause handled arrive with the loop */
    function later(fn) {
        setTimeout(() => {
            try {
                fn();
            } catch (e) {
                Tests._reportTest(false);
                throw e;
            }
        }, 200);
    }

    function work(n) {
        let local = n * 2;
        const obj = { a: local }; /* BP-WORK */
        return local + obj.a; /* WORK-RETURN */
    }

    function outer(x) {
        const r = work(x); /* BP-OUTER */
        return r + 1; /* OUTER-RETURN */
    }

    /* Caught here : the test runner reports the exceptions that leave a frame resumed by await */
    function parseBroken() {
        try {
            JSON.parse("{");
        } catch (e) {
            return true;
        }
        return false;
    }

    function withStatement(v) {
        const twice = v * 2;
        debugger; /* DEBUGGER */
        return twice;
    }

    function says(text) {
        console.log(text); /* CONSOLE */
    }

    Tests.registerAsync("Debugger - connect, breakpoint locations", function(next) {
        /* The server has no embed:// : the file of the sources */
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

        ws = new WebSocket(rd.webSocketURL());
        ws.onmessage = (e) => {
            const m = JSON.parse(e.data);
            if (m.id) {
                replies.set(m.id, m);
                if (pending.has(m.id)) {
                    pending.get(m.id)(m);
                    pending.delete(m.id);
                }
            } else if (m.method == "Debugger.scriptParsed") {
                if (/\/Debugger\.js$/.test(m.params.url)) {
                    scriptId = m.params.scriptId;
                    scriptURL = m.params.url;
                }
            } else if (m.method == "Runtime.consoleAPICalled") {
                logged.push(m);
            } else {
                events.push(m);
            }
        };
        ws.onopen = async () => {
            await call("Runtime.enable");
            await call("Debugger.enable");
            Assert.notEqual(scriptId, null, "scriptParsed of this file");
            /* Not the path V8 names it by : DevTools shows the files of a URL in their directories */
            Assert.ok(/^file:\/\/\//.test(scriptURL), "a script is told by its URL : " + scriptURL);

            const src = await call("Debugger.getScriptSource", { scriptId });
            lines = src.result.scriptSource.split("\n");

            const possible = await call("Debugger.getPossibleBreakpoints", {
                start: { scriptId, lineNumber: lineOf("BP-WORK") - 1, columnNumber: 0 },
                end: { scriptId, lineNumber: lineOf("WORK-RETURN") + 1, columnNumber: 0 }
            });
            const onLines = possible.result.locations.map(l => l.lineNumber);
            Assert.ok(onLines.includes(lineOf("BP-WORK")), "a location on the line of the breakpoint");
            Assert.ok(onLines.includes(lineOf("WORK-RETURN")), "a location on the return");

            next();
        };
    }, 5000);

    Tests.registerAsync("Debugger - breakpoint, evaluate, step over, step out", function(next) {
        (async () => {
            const bp = await call("Debugger.setBreakpointByUrl", { lineNumber: lineOf("BP-WORK"), urlRegex: "/Debugger\\.js$" });
            Assert.equal(bp.result.locations.length, 1);
            Assert.equal(bp.result.locations[0].lineNumber, lineOf("BP-WORK"));

            /* The same one again */
            const again = await call("Debugger.setBreakpointByUrl", { lineNumber: lineOf("BP-WORK"), urlRegex: "/Debugger\\.js$" });
            Assert.ok(!!again.error, "a breakpoint twice is an error");

            events = [];
            const ev1 = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:0", expression: "local + 1000" });
            const refused = queue("DOM.removeNode", { nodeId: 1 });
            queue("Debugger.stepOver");
            const ev2 = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:0", expression: "obj.a" });
            queue("Debugger.stepOut");
            const ev3 = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:0", expression: "r + ':' + x" });
            const resumed = queue("Debugger.resume");

            Assert.equal(outer(20), 81, "the application goes on");

            later(async () => {
                const p = pauses();
                Assert.equal(p.length, 3, "three pauses");
                Assert.equal(where(p[0]), "work:" + lineOf("BP-WORK"));
                Assert.equal(p[0].params.hitBreakpoints[0], bp.result.breakpointId);
                Assert.equal(p[0].params.callFrames[1].functionName, "outer");
                Assert.equal(p[0].params.callFrames[0].scopeChain[0].type, "local");
                Assert.equal(where(p[1]), "work:" + lineOf("WORK-RETURN"));
                Assert.equal(where(p[2]), "outer:" + lineOf("OUTER-RETURN"));
                Assert.equal(events.filter(e => e.method == "Debugger.resumed").length, 3);

                Assert.equal(replies.get(ev1).result.result.value, 1040);
                Assert.equal(replies.get(refused).error.message, "nidium is paused in the debugger");
                Assert.equal(replies.get(ev2).result.result.value, 40);
                Assert.equal(replies.get(ev3).result.result.value, "80:20");
                Assert.ok(!!replies.get(resumed).result);

                await call("Debugger.removeBreakpoint", { breakpointId: bp.result.breakpointId });
                events = [];
                outer(1);
                later(() => {
                    Assert.equal(pauses().length, 0, "no pause once removed");
                    next();
                });
            });
        })();
    }, 5000);

    Tests.registerAsync("Debugger - step into, scopes, condition", function(next) {
        (async () => {
            const bp = await call("Debugger.setBreakpointByUrl", { lineNumber: lineOf("BP-OUTER"), urlRegex: "/Debugger\\.js$",
                                                                  condition: "x == 7" });
            events = [];
            queue("Debugger.stepInto");
            const n = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:0", expression: "n" });
            const x = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:1", expression: "x" });
            queue("Debugger.resume");

            outer(3);
            outer(7);

            later(async () => {
                const p = pauses();
                Assert.equal(p.length, 2, "only when the condition is true, then in the function stepped into");
                Assert.equal(where(p[0]), "outer:" + lineOf("BP-OUTER"));
                Assert.equal(p[1].params.callFrames[0].functionName, "work");
                Assert.equal(replies.get(n).result.result.value, 7);
                Assert.equal(replies.get(x).result.result.value, 7, "the frames of the caller");

                const types = p[1].params.callFrames[0].scopeChain.map(s => s.type);
                Assert.equal(types[0], "local");
                Assert.equal(types[types.length - 1], "global");

                await call("Debugger.removeBreakpoint", { breakpointId: bp.result.breakpointId });
                next();
            });
        })();
    }, 5000);

    Tests.registerAsync("Debugger - debugger statement, pause on exceptions", function(next) {
        (async () => {
            events = [];
            const twice = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:0", expression: "twice" });
            queue("Debugger.resume");
            Assert.equal(withStatement(5), 10);

            later(async () => {
                Assert.equal(pauses().length, 1);
                Assert.equal(where(pauses()[0]), "withStatement:" + lineOf("DEBUGGER"));
                Assert.equal(replies.get(twice).result.result.value, 10);

                /* Inactive breakpoints skip the debugger statements too */
                await call("Debugger.setBreakpointsActive", { active: false });
                events = [];
                withStatement(1);
                await call("Debugger.setBreakpointsActive", { active: true });
                Assert.equal(pauses().length, 0, "breakpoints inactive");

                await call("Debugger.setPauseOnExceptions", { state: "all" });
                events = [];
                queue("Debugger.resume");
                Assert.ok(parseBroken());
                await call("Debugger.setPauseOnExceptions", { state: "none" });

                later(() => {
                    const p = pauses();
                    Assert.equal(p.length, 1);
                    Assert.equal(p[0].params.reason, "exception");
                    Assert.equal(p[0].params.data.className, "SyntaxError");
                    next();
                });
            });
        })();
    }, 5000);

    /*
        The stacks are the ones of V8 ("at fn (file:line:column)") : until 2026-12-18 they were read as the
        ones of SpiderMonkey, so a message of the console had no place and an error no stack.
    */
    Tests.registerAsync("Debugger - a console message and an error say where they come from", function(next) {
        (async () => {
            logged = [];
            says("where from");

            const thrown = await call("Runtime.evaluate", {
                expression: "(function failing() { throw new Error('nope'); })()"
            });

            later(() => {
                const message = logged.find(m => m.params.args.length && m.params.args[0].value == "where from");
                Assert.ok(!!message, "the message of the console");

                const frames = message.params.stackTrace ? message.params.stackTrace.callFrames : [];
                Assert.ok(frames.length > 0, "its stack");
                Assert.equal(frames[0].functionName, "says");
                Assert.equal(frames[0].url, scriptURL);
                Assert.equal(frames[0].scriptId, scriptId);
                Assert.equal(frames[0].lineNumber, lineOf("CONSOLE"));

                const details = thrown.result.exceptionDetails;
                Assert.ok(!!details, "the details of the exception");
                Assert.ok(!!details.stackTrace && details.stackTrace.callFrames.length > 0, "its stack");
                Assert.equal(details.stackTrace.callFrames[0].functionName, "failing");

                /* A breakpoint asked by the URL the script was told by is one of V8, which names it by its path */
                call("Debugger.setBreakpointByUrl", { lineNumber: lineOf("CONSOLE"), url: scriptURL }).then((bp) => {
                    Assert.equal(bp.result.locations.length, 1, "a breakpoint by the URL of the script");
                    Assert.equal(bp.result.locations[0].scriptId, scriptId);

                    return call("Debugger.removeBreakpoint", { breakpointId: bp.result.breakpointId });
                }).then(() => next());
            });
        })();
    }, 5000);

    Tests.registerAsync("Debugger - breakpoint in a script loaded later", function(next) {
        (async () => {
            const bp = await call("Debugger.setBreakpointByUrl", { lineNumber: 2, url: "debugger-later.js" });
            Assert.equal(bp.result.locations.length, 0, "not loaded yet");

            events = [];
            const v = queue("Debugger.evaluateOnCallFrame", { callFrameId: "nidium-frame:0", expression: "a" });
            queue("Debugger.resume");
            const ret = require("VM").run("var later = (function() {\n    var a = 41;\n    a++;\n    return a;\n})();\nlater;",
                               { filename: "debugger-later.js" });
            Assert.equal(ret, 42);

            later(() => {
                const resolved = events.find(e => e.method == "Debugger.breakpointResolved");
                Assert.ok(!!resolved, "breakpointResolved");
                Assert.equal(resolved.params.breakpointId, bp.result.breakpointId);
                Assert.equal(resolved.params.location.lineNumber, 2);
                Assert.equal(events.indexOf(resolved) < events.indexOf(pauses()[0]), true, "resolved before the pause");
                Assert.equal(replies.get(v).result.result.value, 41);

                /* Without a client, the debugger stops pausing */
                ws.onclose = () => {
                    setTimeout(() => {
                        Assert.equal(withStatement(2), 4);
                        next();
                    }, 100);
                };
                ws.close();
            });
        })();
    }, 5000);
})();
