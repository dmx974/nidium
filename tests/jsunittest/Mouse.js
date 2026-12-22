/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* window.simulateMouse() and the pointerEvents of the canvases */

/* A phone : fingers and no mouse, a screen the system covers a part of, an engine of haptics */
const PHONE = require("OS").platform == "ios";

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
    if (PHONE) {
        // The mouse, the wheel and the keys of SDL : a phone has its fingers, which the tests of touch give
        Assert.strictEqual(window._systemEvent("move", 60, 61), false);
        next();
        return;
    }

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

/*
    window.touch() gives a finger as a touch screen does : the application gets each one (the "finger" event of
    the window, with a number of its own from 1), the first one is also its mouse, and it scrolls what scrolls.
*/
Tests.registerAsync("Mouse a finger is given to the window, and makes the mouse of the canvas under it", function(next) {
    var a = MouseCanvas(document.canvas, 20, 20, 60, 60);
    var fingers = [], got = [];
    var finger = function(e) { fingers.push([e.phase, e.id, e.x, e.y].join(":")); };

    window.addEventListener("finger", finger);
    a.on("mousedown", function(e) { got.push(["down", e.layerX, e.layerY, e.touch === true].join(":")); });
    a.on("mouseup", function(e) { got.push(["up", e.touch === true, e.cancelled === true].join(":")); });

    MouseSteps([
        function() { window.touch("start", 41, 30, 40); },
        function() { window.touch("move", 41, 32, 41); },
        function() { window.touch("end", 41, 32, 41); },
        // A second one while the first is down : another number, and no mouse
        function() { window.touch("start", 41, 30, 40); window.touch("start", 42, 50, 50); },
        function() { window.touch("end", 42, 50, 50); window.touch("cancel", 41, 30, 40); }
    ], function() {
        window.removeEventListener("finger", finger);
        a.removeFromParent();
        Assert.equal(fingers.join(" "), "start:1:30:40 move:1:32:41 end:1:32:41 start:1:30:40 start:2:50:50 end:2:50:50 cancel:1:30:40",
                     "the fingers, numbered from 1");
        Assert.equal(got.join(" "), "down:10:20:true up:true:false down:10:20:true up:true:true",
                     "the mouse of the first finger : a tap, then a press the system took back");
        next();
    });
}, 3000);

Tests.registerAsync("Mouse a finger the application keeps makes no mouse", function(next) {
    var a = MouseCanvas(document.canvas, 20, 20, 60, 60);
    var got = [];
    var keep = function(e) { if (e.phase == "start") e.preventDefault(); };

    a.on("mousedown", function() { got.push("down"); });
    a.on("mouseup", function() { got.push("up"); });
    window.addEventListener("finger", keep);

    MouseSteps([
        function() { window.touch("start", 1, 30, 40); },
        function() { window.touch("end", 1, 30, 40); },
        function() { window.removeEventListener("finger", keep); },
        function() { window.touch("start", 1, 30, 40); },
        function() { window.touch("end", 1, 30, 40); }
    ], function() {
        window.removeEventListener("finger", keep);
        a.removeFromParent();
        Assert.equal(got.join(" "), "down up", "only the finger that wasn't kept pressed");
        next();
    });
}, 3000);

Tests.registerAsync("Mouse a finger scrolls what scrolls under it, and its press is let go", function(next) {
    var box = MouseCanvas(document.canvas, 20, 20, 100, 100);
    var content = new Canvas(100, 400);
    var got = [];

    box.overflow = false;
    box.scrollableY = true;
    box.add(content);
    content.on("mousedown", function(e) { got.push("down"); });
    content.on("mouseup", function(e) { got.push(e.cancelled === true ? "cancelled" : "up"); });

    var steps = [function() { window.touch("start", 1, 60, 100); }];

    [90, 80, 70, 60, 50, 40].forEach(function(y) {
        steps.push(function() { window.touch("move", 1, 60, y); });
    });

    MouseSteps(steps, function() {
        var scrolled = box.scrollTop;

        window.touch("end", 1, 60, 40);
        // A finger that comes down stops what the one before threw
        window.touch("start", 1, 60, 100);
        window.touch("end", 1, 60, 100);

        setTimeout(function() {
            box.removeFromParent();
            Assert.ok(scrolled > 20, "scrolled by the finger : " + scrolled);
            Assert.equal(got.slice(0, 2).join(" "), "down cancelled", "the press is let go without a click");
            next();
        }, 100);
    });
}, 5000);

/*
    A knob takes the wheel, so it's scrollable, and is dragged up and down : with touchAction "none" its
    drag isn't taken for a scroll. |action| on what is in a list, which a finger goes up on.
*/
function MouseDragUp(action, scrollable, next, end) {
    var box = MouseCanvas(document.canvas, 20, 20, 100, 100);
    var content = new Canvas(100, 400), knob = new Canvas(100, 100);
    var got = [], moves = 0;

    box.overflow = false;
    box.scrollableY = true;
    box.add(content);
    content.add(knob);
    knob.touchAction = action;
    knob.scrollableY = scrollable;
    knob.on("mousedown", function() { got.push("down"); });
    knob.on("mousemove", function() { moves++; });
    // (on the list : what it scrolled is under the finger by then)
    box.on("mouseup", function(e) { got.push(e.cancelled === true ? "cancelled" : "up"); });

    // (the canvases are found where a frame placed them)
    var steps = [function() {}, function() { window.touch("start", 1, 60, 100); }];

    [90, 80, 70, 60, 50, 40].forEach(function(y) {
        steps.push(function() { window.touch("move", 1, 60, y); });
    });
    steps.push(function() { window.touch("end", 1, 60, 40); });

    MouseSteps(steps, function() {
        var scrolled = box.scrollTop;

        // What was thrown is stopped
        window.touch("start", 1, 60, 100);
        window.touch("end", 1, 60, 100);

        setTimeout(function() {
            box.removeFromParent();
            end(got.slice(0, 2).join(" "), moves, scrolled);
            next();
        }, 100);
    });
}

Tests.registerAsync("Mouse touchAction none : a finger drags what takes the wheel", function(next) {
    MouseDragUp("none", true, next, function(got, moves, scrolled) {
        Assert.equal(got, "down up", "the press is kept until the finger lifts");
        Assert.ok(moves >= 6, "with every move : " + moves);
        Assert.equal(scrolled, 0, "the list around doesn't scroll");
    });
}, 5000);

Tests.registerAsync("Mouse touchAction pan-y : a finger that goes up scrolls the list around", function(next) {
    MouseDragUp("pan-y", false, next, function(got, moves, scrolled) {
        Assert.equal(got, "down cancelled");
        Assert.ok(scrolled > 20, "scrolled by the finger : " + scrolled);
    });
}, 5000);

/*
    What scrolls takes a gesture along the axis it scrolls only : a finger that goes sideways on what is
    in a list (a slider) is a drag of it. Until 2026-12-21 the list took it, scrolled by nothing, and the
    press was let go (seen in the simulator of iOS).
*/
Tests.registerAsync("Mouse a finger that goes across what scrolls is a drag, not a scroll", function(next) {
    var box = MouseCanvas(document.canvas, 20, 20, 200, 100);
    var content = new Canvas(200, 400);
    var got = [], moves = 0;

    box.overflow = false;
    box.scrollableY = true;
    box.add(content);
    content.on("mousedown", function(e) { got.push("down"); });
    content.on("mousemove", function(e) { moves++; });
    content.on("mouseup", function(e) { got.push(e.cancelled === true ? "cancelled" : "up"); });

    var steps = [function() { window.touch("start", 1, 40, 60); }];

    [50, 60, 70, 80, 90, 100, 110, 120].forEach(function(x) {
        steps.push(function() { window.touch("move", 1, x, 60); });
    });
    steps.push(function() { window.touch("end", 1, 120, 60); });

    MouseSteps(steps, function() {
        var scrolled = box.scrollTop;

        setTimeout(function() {
            box.removeFromParent();
            Assert.equal(scrolled, 0, "nothing scrolled");
            Assert.equal(got.join(" "), "down up", "the press is kept until the finger lifts");
            Assert.ok(moves >= 6, "the moves of the finger are the ones of the mouse : " + moves);
            next();
        }, 100);
    });
}, 5000);

/*
    The click of an element of the framework is made from its mouseup (elements/node.js) : the one of a
    press a scroll took has "cancelled" and is none. Until 2026-12-21 a list scrolled by a finger
    clicked the row the finger came down on (seen in the simulator of iOS, the first platform with fingers).
*/
Tests.registerAsync("Mouse a press a scroll lets go is no click for an element, a tap is one", function(next) {
    const Elements = require("Elements");
    var box = Elements.Create("section", {});
    var content = Elements.Create("section", {});
    var got = [];

    box.style.position = "absolute";
    box.style.left = 20;
    box.style.top = 20;
    box.style.width = 100;
    box.style.height = 100;
    box.overflow = false;
    box.scrollableY = true;
    content.style.width = 100;
    content.style.height = 400;
    content.style.backgroundColor = "#444";
    box.add(content);
    document.canvas.add(box);

    content.on("click", function(e) { got.push("click"); });
    content.on("mouseup", function(e) { got.push(e.cancelled === true ? "cancelled" : "up"); });

    var steps = [function() {}, function() { window.touch("start", 1, 60, 100); }];

    [96, 92, 88, 84, 80, 70, 60, 50].forEach(function(y) {
        steps.push(function() { window.touch("move", 1, 60, y); });
    });

    steps.push(function() { window.touch("end", 1, 60, 50); });
    steps.push(function() { got.push("|"); });
    // A finger that comes down stops what the one before threw (it presses nothing while that moves)
    steps.push(function() { window.touch("start", 1, 60, 60); });
    steps.push(function() { window.touch("end", 1, 60, 60); });
    steps.push(function() {});
    steps.push(function() { got.push("|"); });
    steps.push(function() { window.touch("start", 1, 60, 60); });
    steps.push(function() { window.touch("end", 1, 60, 60); });
    steps.push(function() {});

    MouseSteps(steps, function() {
        var scrolled = box.scrollTop;

        box.removeFromParent();
        Assert.ok(scrolled > 10, "scrolled by the finger : " + scrolled);
        var parts = got.join(" ").split(" | ");

        Assert.equal(parts[0], "cancelled", "the press the scroll took is no click");
        Assert.equal(parts[2], "click up", "a tap is one");
        next();
    });
}, 5000);

/* document.getCanvasAt() : the canvas an event of the mouse would be given first, asked without waiting for a frame */
/*
    What the system covers at the top of the window (the status bar of a phone) is out of the application of
    the framework, as its title bar is : the window JS sees starts under it. window._systemEvent() says
    what a phone would.
*/
Tests.registerAsync("Mouse the top of the safe area is out of the application, as a title bar", function(next) {
    var a = MouseCanvas(document.canvas, 20, 0, 60, 30);
    // What the system covers for real (nothing on a desktop), which the test leaves as it found it
    var sides = function() { return ["top", "right", "bottom", "left"].map(function(k) { return window.safeAreaInsets[k]; }); };

    window.keepSafeArea(false);

    var real = sides();

    window.keepSafeArea();

    var top = window.contentTop, height = window.innerHeight;
    // Where the application starts once the top is 47, and once it's left to the application, from where it is now
    var kept = 47 - real[0], left = -real[0];
    var seen = [], got = [];
    var resized = function(e) { seen.push("resize:" + (height - e.height)); };
    var safe = function(e) { seen.push("safe:" + [e.top, e.right, e.bottom, e.left].join(",")); };
    var state = function() {
        var d = a.getDimensions();

        return [window.contentTop - top, height - window.innerHeight, d.atop, a.__top,
                Object.keys(window.safeAreaInsets).map(function(k) { return window.safeAreaInsets[k]; }).join(",")].join(":");
    };
    var states = [], filled = [];
    // The document and what fills it are what is left of the window : not as high as it, under its bottom
    var view = require("Elements").Create("view");
    var fills = function() {
        [document.canvas, view].forEach(function(one) {
            var d = one.getDimensions();

            filled.push(d.atop + ":" + (d.height - window.innerHeight));
        });
    };

    document.canvas.add(view);
    window.addEventListener("resize", resized);
    window.addEventListener("safeareachange", safe);
    a.on("mousedown", function(e) { got.push([e.x, e.y, e.layerX, e.layerY].join(",")); });

    MouseSteps([
        // The canvas has a place once a frame laid it out
        function() {},
        function() { states.push(state()); window._systemEvent("safearea", 47, 3, 34, 0); },
        function() { states.push(state()); fills(); view.hide(); window.simulateMouse("click", 30, 10); },
        function() { states.push(document.getCanvasAt(30, 10) === a); window.touch("start", 1, 40, 20); },
        function() { window.touch("end", 1, 40, 20); },
        // Left to the application : the top comes back, and the window is as it was
        function() { window.keepSafeArea(false); },
        function() { states.push(state()); view.show(); },
        function() { fills(); window.keepSafeArea(); },
        function() { fills(); window._systemEvent("safearea", 0, 0, 0, 0); },
        function() { states.push(state()); }
    ], function() {
        window.removeEventListener("resize", resized);
        window.removeEventListener("safeareachange", safe);
        window._systemEvent("safearea", real[0], real[1], real[2], real[3]);
        window.keepSafeArea();
        a.removeFromParent();
        view.removeFromParent();

        Assert.equal(filled.join(" "), "0:0 0:0 0:0 0:0 0:0 0:0", "the document and a <view> fill what is left of the window");
        Assert.equal(states.join(" "),
                     [`0:0:0:0:0,${real.slice(1).join(",")}`, `${kept}:${kept}:0:0:0,3,34,0`, "true",
                      `${left}:${left}:0:0:47,3,34,0`, `${left}:${left}:0:0:0,0,0,0`].join(" "),
                     "where the application starts, what it lost in height, where a canvas at its top is, what is still covered");
        Assert.equal(seen.join(" "), `resize:${kept} safe:0,3,34,0 resize:${left} resize:${kept} resize:${left} safe:0,0,0,0`,
                     "the application is told its height, then what is still covered");
        Assert.equal(got.join(" "), "30,10,10,10 40,20,20,20", "the mouse and a finger, in the application");
        next();
    });
}, 4000);

Tests.registerAsync("Mouse a link the system opens is told, and kept until it's read", function(next) {
    const got = [];
    const told = (e) => got.push(e.url);

    Assert.equal(window.openedURL, "", "nothing opened yet");
    window.addEventListener("openurl", told);
    window._systemEvent("openurl", "nidium://tests/one?a=1");

    setTimeout(() => {
        window.removeEventListener("openurl", told);
        const kept = window.openedURL;
        window.openedURL = "";
        Assert.equal(got.join(), "nidium://tests/one?a=1", "the event, once");
        Assert.equal(kept, "nidium://tests/one?a=1", "kept for the application that starts next");
        Assert.equal(window.openedURL, "", "forgotten once it was followed");
        next();
    }, 50);
}, 2000);

Tests.register("Mouse the bars of a phone are kept where there are none, and nothing vibrates", function() {
    var was = [window.statusBarText, window.statusBarHidden, window.homeIndicatorHidden, window.edgeGesturesDeferred];

    Assert.equal(was.join(), "auto,false,false,false", "what a window says before anything asked");

    window.statusBarText = "light";
    window.statusBarHidden = 1;
    window.homeIndicatorHidden = true;
    window.edgeGesturesDeferred = "yes";
    Assert.equal([window.statusBarText, window.statusBarHidden, window.homeIndicatorHidden, window.edgeGesturesDeferred].join(),
                 "light,true,true,true", "what was asked is read back");

    // A text that isn't one is ignored, as a value CSS doesn't know
    window.statusBarText = "purple";
    Assert.equal(window.statusBarText, "light");
    window.statusBarText = "dark";
    Assert.equal(window.statusBarText, "dark");

    window.statusBarText = "auto";
    window.statusBarHidden = false;
    window.homeIndicatorHidden = false;
    window.edgeGesturesDeferred = false;
    Assert.equal([window.statusBarText, window.statusBarHidden, window.homeIndicatorHidden, window.edgeGesturesDeferred].join(),
                 was.join());

    // No engine of haptics behind a desktop : asked as on a phone, answered false. A phone says whether it has one
    var answered = function(value) { return PHONE ? typeof value == "boolean" : value === false; };

    Assert(answered(window.haptic("light")));
    Assert(answered(window.haptic("success", 0.5)));
    Assert(answered(window.haptic([{ time: 0, duration: 0.1, intensity: 1, sharpness: 0.5 }, { time: 0.2 }])));
    Assert.strictEqual(window.haptic([]), false, "an empty pattern");

    var thrown = [];

    [function() { window.haptic("thump"); }, function() { window.haptic([1]); }].forEach(function(fn) {
        try {
            fn();
            thrown.push("nothing");
        } catch (e) {
            thrown.push(/isn't a feedback|is an object/.test(e.message));
        }
    });
    Assert.equal(thrown.join(), "true,true", "what isn't a feedback nor a pattern throws");
});

Tests.registerAsync("Mouse document.getCanvasAt() is the canvas the mouse would be on", function(next) {
    var root = document.canvas;
    var a = MouseCanvas(root, 20, 20, 100, 100);
    var inner = MouseCanvas(a, 10, 10, 200, 30);
    var over = MouseCanvas(root, 60, 60, 100, 100);
    var turned = MouseCanvas(root, 300, 20, 100, 20);
    var hidden = MouseCanvas(root, 20, 200, 50, 50);

    a.overflow = false;
    inner.position = "relative";
    turned.rotate = 90;
    hidden.visible = false;

    // The places are the ones of the last frame
    MouseSteps([function() {}, function() {}], function() {
        var at = function(x, y) { return document.getCanvasAt(x, y); };
        var seen = [
            at(25, 25) === a, at(40, 40) === inner,
            // What a parent clips isn't there
            at(150, 40) === root,
            // The last one drawn is over the others
            at(80, 80) === over, at(170, 170) === root,
            // Turned around its middle : 20 wide and 100 high
            at(350, 70) === turned, at(310, 30) === root,
            at(30, 210) === root,
            // Out of the window
            at(-5, 10) === null, at(100000, 10) === null
        ];

        over.pointerEvents = false;
        seen.push(at(80, 80) === a);

        [a, over, turned, hidden].forEach(function(c) { c.removeFromParent(); });
        Assert.equal(seen.join(), "true,true,true,true,true,true,true,true,true,true,true", "the canvas at each place");
        Assert.strictEqual(document.getCanvasAt(NaN, 0), null, "not a place");
        next();
    });
}, 3000);
