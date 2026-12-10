# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

NamespaceDoc("Profiler", """A sampling profiler of the JavaScript of the main thread.

At each interval, a thread asks the engine to stop the JavaScript at its next check (a loop, a call) and the stack is recorded there. A sample taken while no JavaScript runs is `(garbage collector)`, `(program)` (a frame of nidium, or JavaScript that ended before it could be stopped) or `(idle)` (the loop waits).

It costs nothing while it doesn't record. The Profiler domain of the DevTools uses it (see the guide, "Debugging with DevTools").""",
    NO_Sees,
    [ExampleDoc("""var Profiler = require("Profiler");

Profiler.start(1000);
work();
var profile = Profiler.stop();

var counts = {};
for (var node of profile.samples) {
    var name = profile.frames[profile.nodeFrames[node]].functionName;
    counts[name] = (counts[name] || 0) + 1;
}
console.log(JSON.stringify(counts));""")],
    products=["Frontend", "Server"]
)

FunctionDoc("Profiler.start", """Starts recording, in the main thread only.

Windows doesn't wake a thread up more often than every 0.5 ms: a shorter interval gives fewer samples than asked.""",
    NO_Sees,
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc("interval", "The time between two samples, in microseconds (100 to 1 000 000)", "integer", 1000, IS_Optional)],
    ReturnDoc("`false` if a profile is already being recorded", "boolean")
)

FunctionDoc("Profiler.stop", """Stops recording and gives what was recorded.

The times are in microseconds, the lines and the columns count from 1. `frames` are the places the samples saw (where each function was when it was sampled, not where it starts); the frames 0 to 3 are `(root)`, `(program)`, `(idle)` and `(garbage collector)`. The stacks are a tree of nodes: `parents[node]` is the parent of a node (-1 for the root, the node 0) and `nodeFrames[node]` its frame. Each sample is a node, at the time of the same index in `timestamps`.""",
    NO_Sees,
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc("The profile, or `null` if nothing was being recorded", ObjectDoc([
        ("startTime", "When the recording started", "integer"),
        ("endTime", "When it stopped", "integer"),
        ("interval", "The interval asked", "integer"),
        ("frames", "The places: `{functionName, url, lineNumber, columnNumber}`", "Array"),
        ("parents", "The parent node of each node", "Array"),
        ("nodeFrames", "The frame of each node", "Array"),
        ("samples", "The node of each sample", "Array"),
        ("timestamps", "The time of each sample", "Array")
    ]), nullable=True)
)

FunctionDoc("Profiler.isRunning", """Tells whether a profile is being recorded.""",
    NO_Sees,
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc("`true` between `start()` and `stop()`", "boolean")
)
