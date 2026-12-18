/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* window.simulateMouse() and the pointerEvents of the canvases */

function MouseCanvas(parent, left, top, width, height) {
    var c = new Canvas(width, height);
    c.position = "absolute";
    c.left = left;
    c.top = top;
    parent.add(c);
    return c;
}

/* |steps| run one after the other, a few frames apart (the events are delivered by the frame) */
function MouseSteps(steps, end) {
    var i = 0;
    (function step() {
        if (i == steps.length) {
            end();
            return;
        }
        steps[i++]();
        setTimeout(step, 50);
    })();
}

Tests.registerAsync("Mouse simulated click reaches the canvas under it", function(next) {
    var root = document.canvas;
    var a = MouseCanvas(root, 20, 20, 60, 60);
    var got = [];
    var mods = null;
    a.on("mousedown", function(e) {
        got.push(["down", e.layerX, e.layerY]);
        mods = [typeof e.shiftKey, typeof e.ctrlKey, typeof e.altKey, typeof e.metaKey].join();
    });
    a.on("mouseup", function() { got.push(["up"]); });

    MouseSteps([
        function() { Assert.strictEqual(window.simulateMouse("click", 30, 40), true, "known type"); },
        function() { window.simulateMouse("click", 200, 200); }
    ], function() {
        Assert.equal(JSON.stringify(got), JSON.stringify([["down", 10, 20], ["up"]]), "events of the canvas");
        Assert.equal(mods, "boolean,boolean,boolean,boolean", "modifier keys of the event");
        Assert.strictEqual(window.simulateMouse("nope", 0, 0), false, "unknown type");
        a.removeFromParent();
        next();
    });
}, 3000);

/*
    An event is only made for a canvas that has a listener or an on<name>
    function, both read when the event comes: what is under the mouse and
    listens to nothing doesn't stop it from bubbling to what listens.
*/
Tests.registerAsync("Mouse events reach on<name> functions and listeners added later, through canvases that don't listen", function(next) {
    var root = document.canvas;
    var outer = MouseCanvas(root, 20, 20, 100, 100);
    var inner = new Canvas(60, 60);
    inner.position = "relative";
    inner.left = 10;
    inner.top = 10;
    outer.add(inner);

    var got = [];
    outer.onmousemove = function(e) {
        got.push(["outer", e.type, e.target === inner, e.layerX, e.layerY]);
        /* What an event has can be changed by who gets it */
        e.x = -1;
        got.push(["written", e.x]);
    };

    MouseSteps([
        function() { window.simulateMouse("move", 40, 50); },
        function() {
            inner.on("mousemove", function(e) { got.push(["inner", e.layerX, e.layerY]); });
        },
        function() { window.simulateMouse("move", 41, 50); },
        function() { outer.onmousemove = null; },
        function() { window.simulateMouse("move", 42, 50); }
    ], function() {
        Assert.equal(JSON.stringify(got), JSON.stringify([
            ["outer", "mousemove", true, 10, 20], ["written", -1],
            ["inner", 11, 20],
            ["outer", "mousemove", true, 11, 20], ["written", -1],
            ["inner", 12, 20]
        ]), "events of the canvases");
        outer.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Mouse goes through a canvas without pointerEvents", function(next) {
    var root = document.canvas;
    var below = MouseCanvas(root, 20, 20, 60, 60);
    var over = MouseCanvas(root, 0, 0, 300, 200);
    var child = new Canvas(40, 40);
    child.position = "relative";
    child.left = 200;
    child.top = 100;
    over.add(child);

    var got = [];
    below.on("mousedown", function() { got.push("below"); });
    over.on("mousedown", function(e) { got.push(e.target === child ? "child" : "over"); });

    Assert.strictEqual(over.pointerEvents, true, "pointerEvents by default");
    over.pointerEvents = false;

    MouseSteps([
        function() { window.simulateMouse("click", 40, 40); },
        function() { window.simulateMouse("click", 210, 110); },
        function() {
            Assert.equal(got.join(), "below,child", "through the canvas, not through its child");
            got = [];
            over.pointerEvents = true;
            window.simulateMouse("click", 40, 40);
        }
    ], function() {
        Assert.equal(got.join(), "over", "the canvas above takes it again");
        below.removeFromParent();
        over.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Mouse simulated wheel scrolls a scrollable canvas", function(next) {
    var root = document.canvas;
    var box = MouseCanvas(root, 20, 20, 100, 100);
    box.overflow = false;
    box.scrollableY = true;
    var content = new Canvas(100, 400);
    box.add(content);

    var got = [];
    box.on("scroll", function(e) { got.push(e); });

    MouseSteps([
        function() { window.simulateMouse("wheel", 50, 50, 0, 30); }
    ], function() {
        Assert.equal(got.length, 1, "one scroll event");
        Assert.equal(got[0].relY, 30, "relY of the event");
        Assert.equal(box.scrollTop, 30, "scrolled down by 30");
        box.removeFromParent();
        next();
    });
}, 3000);

/*
    A slow scroll (a trackpad : less than a pixel at a time) adds up, from an end too. On a display with
    one pixel per point, what was left of a pixel was dropped at each step while the canvas was at an
    end : its content never moved.
*/
Tests.registerAsync("Mouse a slow scroll adds up, from an end too", function(next) {
    var root = document.canvas;
    var box = MouseCanvas(root, 20, 20, 100, 100);
    box.overflow = false;
    box.scrollableY = true;
    var content = new Canvas(100, 400);
    box.add(content);

    var START = 0, MOVE = 1, END = 2, GESTURE = 1;
    // A gesture as the system tells it : ten steps of |dy| points
    var slow = function(dy) {
        window.scrollWheel(50, 70, 0, dy, START, GESTURE);

        for (var i = 0; i < 9; i++) {
            window.scrollWheel(50, 70, 0, dy, MOVE, GESTURE);
        }

        window.scrollWheel(50, 70, 0, 0, END, GESTURE);
    };

    MouseSteps([
        // A frame first : what is under the mouse is known once it was drawn
        function() {},
        function() { slow(0.4); },
        function() {
            Assert.equal(box.scrollTop, 4, "ten times 0.4 from the start");
            box.scrollTop = 300;
        },
        function() { slow(-0.4); }
    ], function() {
        Assert.equal(box.scrollTop, 296, "and back from the end");
        box.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Mouse events on a transformed canvas", function(next) {
    var root = document.canvas;
    // 100..140, twice as big around its center : 80..160 on the window
    var a = MouseCanvas(root, 100, 100, 40, 40);
    a.scale = 2;
    var got = [];
    a.on("mousedown", function(e) { got.push([e.layerX, e.layerY]); });

    MouseSteps([
        function() { window.simulateMouse("click", 84, 156); },
        function() { window.simulateMouse("click", 170, 120); },
        function() { a.scale = 1; a.rotate = 90; },
        // Turned by a quarter : the point 4 px right of the left edge is 4 px below the top
        function() { window.simulateMouse("click", 120, 104); }
    ], function() {
        a.removeFromParent();
        Assert.equal(got.length, 2, "two clicks on it : " + JSON.stringify(got));
        Assert.equal(JSON.stringify(got[0]), JSON.stringify([2, 38]), "where on the canvas, scaled");
        Assert.ok(Math.abs(got[1][0] - 4) < 0.01 && Math.abs(got[1][1] - 20) < 0.01,
                  "where on the canvas, turned : " + JSON.stringify(got[1]));
        next();
    });
}, 3000);

Tests.registerAsync("Mouse click on the text of a span targets the span", function(next) {
    const Elements = require("Elements");
    var span = Elements.Create("span", {});
    span.style.position = "absolute";
    span.style.left = 20;
    span.style.top = 120;
    span.style.width = 200;
    span.style.height = 40;
    var text = Elements.Create("textnode", "Hello, text");
    span.add(text);
    document.canvas.add(span);

    var targets = [];
    span.on("mousedown", function(e) { targets.push(e.target); });

    // Once laid out, a click in the middle of the text's own box (the text node is what is hit)
    setTimeout(function() {
        var d = text.getDimensions();
        Assert.ok(d.height > 0, "the text has a box: " + JSON.stringify(d));
        MouseSteps([
            function() { window.simulateMouse("click", d.aleft + 10, d.atop + d.height / 2); }
        ], function() {
            span.removeFromParent();
            Assert.equal(targets.length, 1, "the click reached the span");
            Assert.strictEqual(targets[0], span, "the span is the target, not its text node");
            Assert.notStrictEqual(targets[0], text, "a text node is never a target");
            next();
        });
    }, 100);
}, 3000);

Tests.registerAsync("Mouse window.on gets mousemove, mousedown, mouseup, wheel and textinput once, next to the _on callbacks", function(next) {
    var got = [];
    var legacy = [];
    var names = ["mousemove", "mousedown", "mouseup", "wheel", "textinput"];
    var legacyNames = { mousemove: "_onmousemove", mousedown: "_onmousedown", mouseup: "_onmouseup", wheel: "_onmousewheel", textinput: "_ontextinput" };
    var saved = {};
    var listeners = {};

    names.forEach(function(n) {
        saved[n] = window[legacyNames[n]];
        window[legacyNames[n]] = function(e) { legacy.push(n); };
        listeners[n] = function(e) { got.push(n + ":" + (n == "textinput" ? e.val : n == "wheel" ? e.yrel : e.x + "," + e.y)); };
        if (n == "mousemove") {
            window.on(n, listeners[n]);
        } else {
            window.addEventListener(n, listeners[n]);
        }
    });

    MouseSteps([
        function() { window.simulateMouse("move", 120, 130); },
        function() { window.simulateMouse("down", 120, 130, 1); },
        function() { window.simulateMouse("up", 120, 130, 1); },
        function() { window.simulateMouse("wheel", 120, 130, 0, 30); },
        function() { window.simulateText("a"); window.simulateText(""); }
    ], function() {
        names.forEach(function(n) {
            window.removeEventListener(n, listeners[n]);
            window[legacyNames[n]] = saved[n];
        });
        var events = got.map(function(s) { return s.split(":")[0]; });
        ["mousemove", "mousedown", "mouseup", "wheel", "textinput"].forEach(function(n) {
            Assert.equal(events.filter(function(x) { return x == n; }).length, 1, n + " listener fired once: " + got.join(" "));
            Assert.equal(legacy.filter(function(x) { return x == n; }).length, 1, n + " callback fired once: " + legacy.join());
        });
        Assert.ok(got.indexOf("mousedown:120,130") >= 0, "the event has the position: " + got.join(" "));
        Assert.ok(got.indexOf("textinput:a") >= 0, "the text of textinput");
        next();
    });
}, 3000);

/*
    While simulated input drives the application, the mouse, the wheel and the keyboard of the system are ignored
    until 1 s after the last simulated event : a wheel turned over a window behind the others (Windows gives it
    the wheel) or a key typed in it. window._systemEvent() gives an event as the system does.
*/
Tests.registerAsync("Mouse the real mouse, wheel and keyboard are ignored for 1 s after simulated input", function(next) {
    var box = MouseCanvas(document.canvas, 20, 20, 100, 100);
    box.overflow = false;
    box.scrollableY = true;
    box.add(new Canvas(100, 400));

    var got = [];
    var listeners = {
        mousemove: function(e) { if (e.x == 60 && e.y == 61) got.push("mousemove"); },
        wheel: function(e) { got.push("wheel"); },
        keydown: function(e) { if (e.keyCode == 65) got.push("keydown"); },
        keyup: function(e) { if (e.keyCode == 65) got.push("keyup"); },
        textinput: function(e) { if (e.val == "z") got.push("textinput"); }
    };
    Object.keys(listeners).forEach(function(n) { window.addEventListener(n, listeners[n]); });

    var system = function() {
        window._systemEvent("move", 60, 61);
        // A step towards the user : down
        window._systemEvent("wheel", 50, 50, 0, -1);
        window._systemEvent("keydown", 97);
        window._systemEvent("keyup", 97);
        window._systemEvent("text", "z");
    };
    var all = ["mousemove", "wheel", "keydown", "keyup", "textinput"];
    var end = function(fn) {
        Object.keys(listeners).forEach(function(n) { window.removeEventListener(n, listeners[n]); });
        box.removeFromParent();
        // A failure is reported by the exception (next() would count the test as passed)
        fn();
        next();
    };

    Assert.strictEqual(window._systemEvent("nope", 0), false, "unknown type");

    MouseSteps([
        function() { window.simulateMouse("move", 5, 5); },
        system
    ], function() {
        var ignored = got.slice();
        var scrolled = box.scrollTop;

        // Past the second, the system has the application again
        setTimeout(function() {
            var down, up, reversed;
            var initial = window.scrollDirection;
            MouseSteps([system, function() {
                down = box.scrollTop;
                window._systemEvent("wheel", 50, 50, 0, 1);
            }, function() {
                up = box.scrollTop;
                window.scrollDirection = "reverse";
                window._systemEvent("wheel", 50, 50, 0, 1);
            }], function() {
                reversed = box.scrollTop;
                window.scrollDirection = initial;
                end(function() {
                    Assert.equal(ignored.join(), "", "nothing of the system while simulated input drives");
                    Assert.equal(scrolled, 0, "the wheel of the system didn't scroll");
                    all.forEach(function(n) {
                        Assert.ok(got.indexOf(n) >= 0, n + " of the system after 1 s : " + got.join());
                    });
                    Assert.equal(initial, "normal", "wheel down moves the page up by default");
                    Assert.ok(down > 0, "SDL wheel down (-1) increases scrollTop and moves the page up");
                    Assert.equal(up, 0, "SDL wheel up (+1) reverses the previous step");
                    Assert.equal(reversed, down, "JS can reverse the wheel for this window");
                });
            });
        }, 1100);
    });
}, 5000);
