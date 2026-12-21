/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// A native module linked into the application (NIDIUM_JS_MODULE(), nidium_module()) : hello.cpp,
// imported by its name. With the frontend built with it,
//   cmake --preset release -DNIDIUM_MODULES=<the absolute path of tests/jsunittest/Modules> && cmake --build --preset release
// the tests use it ; without, they check what a name that isn't linked gives.
// (A property of Object.prototype of the name of a module, before it's first asked for, isn't the module)
Object.prototype.hello = { polluted: true };

const [linked, polluted] = (() => {
    try {
        return [true, nativeModule("hello").polluted === true];
    } catch (e) {
        return [false, false];
    } finally {
        delete Object.prototype.hello;
    }
})();

if (!linked) {
    Tests.register("Modules.linked, a name that isn't linked", function() {
        try {
            nativeModule("hello");
            Assert(false, "nativeModule() of a name that isn't linked throws");
        } catch (e) {
            Assert(String(e).indexOf("No native module \"hello\" is linked") >= 0, String(e));
            Assert(String(e).indexOf("(linked : ") >= 0, "it says what is linked");
        }
    });
} else {
    Tests.register("Modules.linked, not what Object.prototype has", function() {
        Assert.strictEqual(polluted, false);
    });

    Tests.registerAsync("Modules.linked, imported by its name", function(next) {
        import("hello").then(function(module) {
            var h = new module.hello("hello");

            Assert.equal(h.cwd(), process.cwd(), "A class of nidium called by the module");
            Assert.equal(module.default.hello, module.hello, "The object it registered is the default export");
            Assert.equal(nativeModule("hello"), module.default, "nativeModule() gives the same exports : once per context");
            Assert(new (nativeModule("hello").hello)("again") instanceof module.hello, "its class is the same one");
            Assert.equal(module.greet("you"), "Hello, you", "A function of the module, a named export");
            Assert.equal(module.default.greet("\u00e9t\u00e9"), "Hello, \u00e9t\u00e9");
            next();
        });
    });

    // A typed array is given to the module without a copy (JSUtils::WithTypedArray())
    Tests.register("Modules.linked, a typed array read where it is", function() {
        var h = new (nativeModule("hello").hello)("hello");

        Assert.equal(h.sum(new Float32Array([1, 2, 3.5])), 6.5);
        // A small one lives in the heap of JS, a part of a buffer starts at its offset
        Assert.equal(h.sum(new Float32Array(new Float32Array([8, 1, 2, 4]).buffer, 4, 2)), 3);
        Assert.equal(h.sum(new Float32Array(0)), 0);
        // Over memory that is shared with the threads
        if (typeof SharedArrayBuffer == "function") {
            var shared = new Float32Array(new SharedArrayBuffer(16));

            shared.set([1, 2, 4, 8]);
            Assert.equal(h.sum(shared), 15);
        }

        for (var other of [new Float64Array([1]), [1, 2], null]) {
            try {
                h.sum(other);
                Assert(false, "Something else than a Float32Array throws");
            } catch (e) {
                Assert(String(e).indexOf("Float32Array") >= 0, String(e));
            }
        }
    });

    // require() is still there on this fork : it gives what import gives
    Tests.register("Modules.linked, given by require()", function() {
        var module = require("hello");

        Assert.strictEqual(module, nativeModule("hello"), "The same exports as nativeModule()");
        Assert.equal(new module.hello("hello").cwd(), process.cwd());

        (function() {
            // From inside a function, and a second time : what the name resolved to is kept
            Assert.strictEqual(require("hello"), module);
        })();
    });

    Tests.registerAsync("Modules.linked, in a Thread", function(next) {
        var thread = new Thread(function() {
            return typeof nativeModule("hello").hello;
        });

        thread.oncomplete = function(event) {
            Assert.equal(event.data, "function");
            next();
        };
        thread.start();
    });

    // The thread of the audio has its own context, where nothing is imported either : a node asks there
    if (typeof Audio != "undefined")
    Tests.registerAsync("Modules.linked, on the audio thread", function(next) {
        var dsp = Audio.getContext();
        var source = dsp.createNode("custom-source", 0, 2);
        var mute = dsp.createNode("gain", 2, 2);
        var target = dsp.createNode("target", 2, 0);
        var said = null;

        for (var i = 0; i < 2; i++) {
            dsp.connect(source.output[i], mute.input[i]);
            dsp.connect(mute.output[i], target.input[i]);
        }

        mute.set("gain", 0);

        source.assignProcessor(function(frames, scope) {
            var module = nativeModule("hello");

            this.send({ type: typeof module.hello, same: nativeModule("hello") === module });
        });

        source.addEventListener("message", function(msg) {
            said = msg.data;
        });

        source.play();

        setTimeout(function() {
            source.stop();
            source.assignProcessor(null);

            Assert(said !== null, "The processor said nothing");
            Assert.equal(said.type, "function", "The class of the module, in the context of the audio");
            Assert.equal(said.same, true, "Its exports are made once there too");

            next();
        }, 600);
    }, 5000);
}
