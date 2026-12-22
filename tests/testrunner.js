/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

import Assert from "./assert.js";
import OS from "OS";

// Make Assert object global for ease of use during the tests
globalThis.Assert = Assert;

var log = {
    error: function(...args) {
        args.unshift(31);
        log._raw(...args);
    },
    info: function(...args) {
        args.unshift("38;5;33");
        log._raw(...args);
    },
    warning: function(...args) {
        args.unshift(35);
        log._raw(...args);
    },
    success: function(...args) {
        args.unshift(32);
        log._raw(...args);
    },
    print: function(...args) {
        console.write(...args);
    },
    _raw: function(...args) {
        var color = args.shift();
        args = args.join(" , ");
        console.write("\x1b[" + color + "m" + args + "\x1b[0m");
    }
}

function clear() {
    // Remove any added canvas
    var childrens = document.canvas.getChildren();
    for (var children of childrens) {
        children.removeFromParent();
    }

    // Clear the root canvas, when something drew on it : it has no context before
    var ctx = document.canvas.ctx;
    if (ctx) {
        ctx.clearRect(0, 0, document.canvas.width, document.canvas.height);
    }
}

function sanitize(str) {
    return str.replace(/[^a-zA-Z0-9-]/g, "_");
}

// {{{ Picture tests
/*
    A picture test (registerVisual) draws, then calls the function it was given : what the
    window shows by then is compared, pixel by pixel, with a reference picture. A reference
    is a PNG of the window at one pixel per point : gr/base/<test>.png, or
    gr/base/<test>.<platform>.png where a platform draws something of its own (a text, with
    its fonts). What was shown is kept in gr/comparison/, and a failure leaves a picture of
    what differs in gr/results/.

    --save records what is shown as the reference of every platform, --save=platform as the
    one of this platform only. Look at the picture before committing it.

    For what a few pixels tell (a color, an edge) CanvasPixels.js is the place : a whole
    window is for what a list of pixels wouldn't describe.
*/
const PICTURES = "gr/";
// What a channel can differ by : what two GPUs make of the same color
const PICTURE_TOLERANCE = 3;

function writeFile(path, bytes) {
    var f = new File(path);

    f.openSync("w+");
    f.writeSync(bytes);
    f.closeSync();
}

// The pixels of a PNG (a path, or its bytes), as an ImageData
function decodePicture(source) {
    return new Promise(function(resolve, reject) {
        var img = new Image();

        img.onload = function() {
            var canvas = new Canvas(img.width, img.height);
            // A pixel of the picture is a pixel of the surface, whatever the display
            canvas.setSurfaceSize(img.width, img.height);

            var ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);

            resolve(ctx.getImageData(0, 0, img.width, img.height));
        };
        img.onerror = function(ev) {
            reject(new Error((ev && ev.error) || "Not a picture"));
        };
        img.src = source;
    });
}

// The PNG of pixels
function encodePicture(pixels) {
    var canvas = new Canvas(pixels.width, pixels.height);
    canvas.setSurfaceSize(pixels.width, pixels.height);

    var ctx = canvas.getContext("2d");
    var data = ctx.createImageData(pixels.width, pixels.height);
    data.data.set(pixels.data);
    ctx.putImageData(data, 0, 0);

    var encoded = atob(canvas.toDataURL().split(",")[1] || "");
    var bytes = new Uint8Array(encoded.length);

    for (var i = 0; i < encoded.length; i++) {
        bytes[i] = encoded.charCodeAt(i);
    }

    return bytes.buffer;
}

/*
    Compares what is shown with its reference. A display with several pixels per point shows
    a picture that many times bigger : the pixel in the middle of each block is the one of
    the reference. Returns null when they are the same, otherwise what to say and the
    picture of the difference : the reference faded, with what differs in red.
*/
function comparePictures(shown, expected) {
    var ratio = shown.width / expected.width;

    if (ratio < 1 || ratio != Math.floor(ratio) || shown.height != expected.height * ratio) {
        return {
            message: "the window is " + shown.width + "x" + shown.height
                + " and its reference " + expected.width + "x" + expected.height
        };
    }

    var width = expected.width, height = expected.height;
    var a = shown.data, e = expected.data, middle = Math.floor(ratio / 2);
    var diff = new Uint8ClampedArray(width * height * 4);
    var count = 0, first = null;
    var bounds = {left: width, top: height, right: -1, bottom: -1};

    for (var y = 0; y < height; y++) {
        for (var x = 0; x < width; x++) {
            var i = (y * width + x) * 4;
            var j = ((y * ratio + middle) * shown.width + x * ratio + middle) * 4;
            var same = true;

            for (var c = 0; c < 4; c++) {
                if (Math.abs(a[j + c] - e[i + c]) > PICTURE_TOLERANCE) {
                    same = false;
                }
            }

            if (same) {
                // A quarter of the reference, over white
                for (var c = 0; c < 3; c++) {
                    diff[i + c] = 191 + (e[i + c] >> 2);
                }
                diff[i + 3] = 255;
                continue;
            }

            diff[i] = 255;
            diff[i + 1] = diff[i + 2] = 0;
            diff[i + 3] = 255;

            if (!first) {
                first = "at " + x + "x" + y + " : rgba(" + Array.from(a.slice(j, j + 4))
                    + ") where the reference has rgba(" + Array.from(e.slice(i, i + 4)) + ")";
            }
            bounds.left   = Math.min(bounds.left, x);
            bounds.top    = Math.min(bounds.top, y);
            bounds.right  = Math.max(bounds.right, x);
            bounds.bottom = Math.max(bounds.bottom, y);
            count++;
        }
    }

    if (!count) {
        return null;
    }

    return {
        message: count + " of " + (width * height) + " pixels differ, between "
            + bounds.left + "x" + bounds.top + " and " + bounds.right + "x" + bounds.bottom
            + ", the first one " + first,
        picture: {width: width, height: height, data: diff}
    };
}
// }}}

const TestsRunner = function() {
    this.tests = [];
    this.lastFile = null;
    this.counters = {
        "fails": 0,
        "success": 0,
        "total": 0,
        "suites": 0
    };
    this.failedTests = [];
    // The names of the pictures : two tests must not have the same
    this.pictures = {};
    // false, true (the references of every platform) or "platform"
    this.savePictures = false;

    this.lastException = {
        "trace": [],
        "exception": null
    };

    this.testWatchdogTimer = -1;
    this.currentTest = null;

    this.currentFile = null;
    this.completionCallback = null;

    // Set by a test while it expects an exception nobody catches
    this.expectUncaught = false;
};

TestsRunner.prototype = {
    reportLastException: function() {
            log.error("Exception : " + this.lastException.exception + "\n");

            var stack = this.lastException.exception && this.lastException.exception.stack;
            if (typeof stack != "string") {
                return;
            }

            // The files of the runner itself are noise there
            var regex = new RegExp(process.cwd() + '[^/]+\\.js:');
            var lines = stack.split("\n");

            for (var i = 0; i < lines.length; i++) {
                if (!/^\s+at /.test(lines[i]) || regex.test(lines[i])) {
                    continue;
                }

                console.write("\t" + lines[i].trim() + "\n");
            }
    },

    initDebugger: function() {
        // An exception nobody caught (in a callback : the ones a test throws
        // while it's called are caught below) fails the test that runs. The
        // engine gives it to this function of the global object, which says
        // it was handled : nothing is written to the console.
        var testRunner = this;

        globalThis._onuncaught = function(error, promise) {
            // A rejection nobody handles is only logged, and so is the exception
            // a test waits for (a module that throws when it's evaluated)
            if (promise || testRunner.expectUncaught
                    || !testRunner.currentTest || testRunner.currentTest.finished) {
                return false;
            }

            testRunner.lastException.exception = error !== undefined
                ? error : "No exception error :(";
            testRunner._reportTest(false);

            return true;
        };
    },

    register: function(name, fn, watchdogDelay=0, async=false, visual=false) {
        if (this.testRegex && !this.testRegex.test(name)) {
            return;
        }

        this.tests.push({
            "name": name, 
            "function": fn, 
            "file": this.currentFile,
            "watchdogDelay": watchdogDelay, 
            "async": async,
            "visual": visual,
            "finished": false,
            "ending": false
        });

        this.counters.total++;
    },

    registerAsync: function(name, fn, watchdogDelay) {
        this.register(name, fn, watchdogDelay, true);
    },

    /*
        What an asynchronous test got of what it waits for, with the time since
        it started : a test that times out then says how far it went
        ("Timeout reached after: the server has a client +3 ms, ...")
    */
    step: function(what) {
        var test = this.currentTest;

        if (test) {
            (test.steps = test.steps || []).push(what + " +" + (Date.now() - test.started) + " ms");
        }
    },

    registerVisual: function(name, fn, watchdogDelay) {
        if (OS.platform == "ios") {
            // A reference is the picture of a window of the size its document asks for : the one of a phone is its screen
            console.log("Not run, the window is the screen : " + name);
            return;
        }

        this.register(name, fn, watchdogDelay, true, true);
    },

    setTestRegex: function(regex) {
        if (!(regex instanceof RegExp)) {
            regex = new RegExp(regex);
        }
        this.testRegex = regex;
    },

    // Records what the picture tests show as their reference : for every platform
    // (true), or for this one only ("platform")
    setSavePictures: function(how) {
        this.savePictures = how === "platform" ? "platform" : !!how;
    },

    // The suites are modules, relative to |base| (the import.meta.url of who asks)
    load: async function(suites, base) {
        log.info("Loading tests...\n");

        for (var i = 0; i < suites.length; i++) {
            var includeName = suites[i];
            console.write("- " + includeName);

            this.currentFile = includeName;
            this.counters.suites++;

            // Expose to tests the current instance of the TestsRunner
            globalThis.Tests = this;

            try {
                await import(new URL(includeName, base).href);
            } catch(e) {
                log.error(e);
                process.exit(2)
            }

            log.success("\t OK\n");
        }

        return true;
    },

    _reportTest: function(success, test) {
        clearTimeout(this.testWatchdogTimer);

        if (!test) test = this.currentTest;
        if (test.finished) {
            log.error("Test \"" + test.name + "\" already reported his status. Tests are overlapping, fix it !");
            process.exit(2);
            return;
        }

        test.finished = true;

        if (success) {
            log.success("\r[ SUCCESS ]");
            console.write("\n");
            this.counters.success++;
        } else {
            log.error("\r[  ERROR  ]");
            console.write("\n");
            this.reportLastException();
            // XXX : Should we exit here ? 
            this.counters.fails++;
            this.failedTests.push(test);
        }

        this.currentTest = null;

        setImmediate(this._nextTest.bind(this));
    },

    // What an asynchronous test calls when it's done. It's reported once what
    // called this returned : a test that ends itself while it cleans up after
    // a failed assertion (finally { next(); }) is still the test that runs
    // when the exception gets to _onuncaught, which fails it. Reported at
    // once, it was printed as a success and the exception was only logged :
    // one test failed that way from 2026-12-11 to 2026-12-19.
    _endTest: function(test) {
        if (test.finished || test.ending) {
            // Twice : reported at once, which says so and stops
            this._reportTest(true, test);
            return;
        }

        test.ending = true;

        setImmediate(function() {
            if (!test.finished) {
                this._reportTest(true, test);
            }
        }.bind(this));
    },

    // What a picture test called once it had drawn
    _finalizeVisualTest: function(test) {
        // A few frames, for what was drawn to be on the window
        setTimeout(function() {
            this._comparePicture(test).then(function() {
                clear();
                this._reportTest(true, test);
            }.bind(this), function(error) {
                clear();
                this.lastException.exception = error;
                this._reportTest(false, test);
            }.bind(this));
        }.bind(this), 16 * 4);
    },

    _comparePicture: async function(test) {
        var name = sanitize(test.name);

        if (this.pictures[name]) {
            throw new Error("Two picture tests are named " + name);
        }
        this.pictures[name] = true;

        var png = document.toDataArray();
        if (!png) {
            throw new Error("The window can't be read");
        }

        var shown = PICTURES + "comparison/" + name + ".png";
        var shared = PICTURES + "base/" + name + ".png";
        var own = PICTURES + "base/" + name + "." + OS.platform + ".png";

        writeFile(shown, png.data.buffer);

        if (this.savePictures) {
            var pixels = await decodePicture(png.data.buffer);

            if (pixels.width != window.innerWidth) {
                // A reference is one pixel per point : it's then good for any display
                throw new Error("References are recorded on a display that has one pixel per point");
            }

            writeFile(this.savePictures == "platform" ? own : shared, png.data.buffer);
            log.info("Recorded " + (this.savePictures == "platform" ? own : shared) + "\n");

            return;
        }

        var expected = null, reference = own;

        try {
            expected = await decodePicture(own);
        } catch (e) {
            reference = shared;
            try {
                expected = await decodePicture(shared);
            } catch (e) {
                throw new Error("No reference picture (" + shared + ") : look at " + shown
                    + ", then record it with --save");
            }
        }

        var difference = comparePictures(await decodePicture(png.data.buffer), expected);

        if (!difference) {
            return;
        }

        var message = "The window isn't " + reference + " : " + difference.message
            + ". What it showed is " + shown;

        if (difference.picture) {
            var result = PICTURES + "results/" + name + ".png";

            writeFile(result, encodePicture(difference.picture));
            message += ", what differs is in red in " + result;
        }

        throw new Error(message);
    },

    _nextTest: function() {
        var test = this.tests.shift();
        this.currentTest = test;

        if (!test) {
            // All tests are finished
            if (this.completionCallback) this.completionCallback();
            return;
        }

        if (test.file != this.lastFile) {
            console.write("-----------------------------\n");
            log.info("Running tests for " + test.file + "\n");
            console.write("-----------------------------\n");
            this.lastFile = test.file;
        }

        console.write("[ " + (test.visual ? "PREPARING" : "RUNNING") + " ] " + test.name);
        console.write("\n");

        test.started = Date.now();

        var success = false;
        (function() {
            try {
                if (test.visual) {
                    clear(); // Clear canvas before if previous tests drawed something
                    test["function"](this._finalizeVisualTest.bind(this, test));
                } else {
                    test["function"](this._endTest.bind(this, test));
                }
                success = true;
            } catch (err) {
                success = false;
                this.lastException.exception = err;
            }
        }.bind(this))();

        if (!test.async || success === false) {
            this._reportTest(success, test);
        } else if (test.watchdogDelay) {
            if (this.currentTest == null || test.ending) {
                // Test already finished in a sync way,
                // no need to setup a timer
                return;
            }
            this.testWatchdogTimer = setTimeout(function() {
                throw new Error("Timeout reached" + (test.steps ? " after: " + test.steps.join(", ") : ""));
            }, test.watchdogDelay);
        }
    },

    // "2/3" : one test in three, from the second. A long suite is run as several processes at once
    setPart: function(text) {
        const [index, count] = text.split("/").map(Number);

        if (!(index >= 1 && index <= count)) {
            throw new Error(`--part=${text} : a part is 1/3, 2/3 or 3/3`);
        }
        this.part = { index: index - 1, count };
    },

    run: function(callback) {
        this.initDebugger();

        this.completionCallback = callback;

        if (this.part) {
            this.tests = this.tests.filter((test, i) => i % this.part.count == this.part.index);
            this.counters.total = this.tests.length;
        }

        this._nextTest();
    },

    report: function(exit=false) {
        var success = this.counters.success == this.counters.total && this.counters.fails == 0;
        var reportLog = success ? log.success : log.error;

        if (success) {
            reportLog("\n+-----------P A S S E D------------+\n");
        } else {
            reportLog("\n+-----------F A I L E D-------------+\n");
        }

        reportLog("|");
        reportLog("\r\x1b[35C |\n");
        reportLog("| Tests\t\t: " + this.counters.total + " (" + this.counters.suites + " suites)");
        reportLog("\r\x1b[35C |\n");
        reportLog("| Success\t: " + this.counters.success);
        reportLog("\r\x1b[35C |\n");
        reportLog("| Failed\t: " + this.counters.fails);
        reportLog("\r\x1b[35C |\n");
        reportLog("|");
        reportLog("\r\x1b[35C |\n");
        reportLog("+-----------------------------------+\n");

        if (!success) {
            log.info("Failed tests :\n");
            for (var i = 0; i < this.failedTests.length; i++) {
                try {
                    console.write("    - " + this.failedTests[i].name + "\n");
                } catch (e) {
                    log.info(e);
                }
            }
        }

        if (exit) {
            process.exit(success ? 0 : 1);
        }

        return success;
    }
}

export default TestsRunner;

