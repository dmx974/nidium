/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    window.simulateKey(), window.simulateText(), window.captureWindow() and the control channel
    of lib/RemoteInput.js (what tools/nidium-mcp uses)
*/

var KeyboardElements = require("Elements");

/* |steps| one after the other, a few frames apart */
function KeyboardSteps(steps, end) {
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

Tests.register("Keyboard simulateKey fires keydown/keyup and the legacy callbacks", function() {
    var got = [];
    var down = function(e) {
        got.push(["keydown", e.keyCode, e.shiftKey, e.ctrlKey, e.altKey, e.metaKey, e.repeat, e.location]);
    };
    var up = function(e) { got.push(["keyup", e.keyCode, e.ctrlKey]); };
    var legacy = [];
    var prevDown = window._onkeydown, prevUp = window._onkeyup;

    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window._onkeydown = function(e) { legacy.push("d" + e.keyCode); };
    window._onkeyup = function(e) { legacy.push("u" + e.keyCode); };

    try {
        Assert.strictEqual(window.simulateKey("down", 65, { shift: true, repeat: true, location: 1 }), true);
        Assert.strictEqual(window.simulateKey("up", 65), true);
        Assert.strictEqual(window.simulateKey("press", 13, { ctrl: true }), true);
        /* A modifier key sets its own flag, as a keyboard does */
        window.simulateKey("down", 17);
        Assert.strictEqual(window.simulateKey("nope", 13), false, "unknown type");
    } finally {
        window.removeEventListener("keydown", down);
        window.removeEventListener("keyup", up);
        window._onkeydown = prevDown;
        window._onkeyup = prevUp;
        /* Ctrl isn't held for the next tests */
        window.simulateKey("up", 17);
    }

    Assert.equal(JSON.stringify(got), JSON.stringify([
        ["keydown", 65, true, false, false, false, true, 1],
        ["keyup", 65, false],
        ["keydown", 13, false, true, false, false, false, 0],
        ["keyup", 13, true],
        ["keydown", 17, false, true, false, false, false, 0]
    ]));
    Assert.equal(legacy.join(), "d65,u65,d13,u13,d17");
});

Tests.register("Keyboard simulated modifiers are held until released", function() {
    var got = [];
    var down = function(e) { got.push(e.keyCode + (e.shiftKey ? "s" : "") + (e.ctrlKey ? "c" : "")); };

    window.addEventListener("keydown", down);
    try {
        window.simulateKey("down", 16);
        window.simulateKey("press", 65);
        window.simulateKey("down", 17);
        window.simulateKey("press", 66);
        window.simulateKey("up", 16);
        window.simulateKey("press", 67);
        window.simulateKey("up", 17);
        window.simulateKey("press", 68);
    } finally {
        window.removeEventListener("keydown", down);
    }

    Assert.equal(got.join(), "16s,65s,17sc,66sc,67c,68");
});

Tests.registerAsync("Keyboard Shift+click : mouse events have the simulated modifiers", function(next) {
    var c = new Canvas(60, 60);
    c.position = "absolute";
    c.left = 20;
    c.top = 20;
    document.canvas.add(c);
    var got = [];
    c.on("mousedown", function(e) {
        got.push((e.shiftKey ? "s" : "") + (e.ctrlKey ? "c" : "") + (e.altKey ? "a" : "") + (e.metaKey ? "m" : "") || "-");
    });

    KeyboardSteps([
        function() { window.simulateKey("down", 16); },
        function() { window.simulateMouse("click", 40, 40); },
        function() { window.simulateKey("down", 18); window.simulateKey("down", 91); },
        function() { window.simulateMouse("click", 40, 40); },
        function() { window.simulateKey("up", 16); window.simulateKey("up", 18); window.simulateKey("up", 91); },
        function() { window.simulateMouse("click", 40, 40); }
    ], function() {
        c.removeFromParent();
        Assert.equal(got.join(), "s,sam,-");
        next();
    });
}, 3000);

Tests.register("Keyboard simulateText goes through keypress and _ontextinput", function() {
    var got = [];
    var prev = window._ontextinput;
    var press = function(e) { got.push("press:" + e.char); };

    window._ontextinput = function(e) { got.push("text:" + e.val); };
    window.addEventListener("keypress", press);
    try {
        Assert.strictEqual(window.simulateText("é€"), true);
        window.simulateText("");
    } finally {
        window._ontextinput = prev;
        window.removeEventListener("keypress", press);
    }

    Assert.equal(got.join(), "press:é€,text:é€");
});

Tests.register("Keyboard captureWindow gives a PNG of the window", function() {
    var png = window.captureWindow();

    Assert.ok(png instanceof ArrayBuffer, "an ArrayBuffer");

    var bytes = new Uint8Array(png);
    var view = new DataView(png);

    Assert.equal(Array.prototype.slice.call(bytes, 0, 8).join(), "137,80,78,71,13,10,26,10", "PNG signature");
    var width = view.getUint32(16), height = view.getUint32(20);
    Assert.ok(width >= window.innerWidth && height >= window.innerHeight, "size " + width + "x" + height);
    // The whole window : what is kept free above the application too (a title bar, the status bar of a phone)
    Assert.equal(Math.round(width / window.innerWidth * 100),
                 Math.round(height / (window.innerHeight + window.contentTop) * 100),
                 "same ratio in both directions");

    var file = "keyboard-capture.png";
    Assert.strictEqual(window.captureWindow(file), true, "written");
    var data = File.readSync(file);
    Assert.equal(data.byteLength, png.byteLength, "the same PNG");
    new File(file).rm();
});

Tests.registerAsync("Keyboard simulated typing reaches a focused input of the UI kit", function(next) {
    var el = KeyboardElements.Create("ui-input", {});
    el.position = "absolute";
    el.left = 20;
    el.top = 20;
    el.width = 200;
    document.canvas.add(el);

    KeyboardSteps([
        function() { window.simulateMouse("click", 60, 35); },
        function() { window.simulateText("abc"); },
        function() { window.simulateKey("press", 8); /* Backspace */ },
        function() { window.simulateText("d"); }
    ], function() {
        Assert.equal(el.value, "abd");
        el.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Keyboard control channel : RemoteInput over a WebSocket", function(next) {
    var RemoteInput = require("RemoteInput");
    var port = RemoteInput.start({ port: 9431 });
    var ws = new WebSocket("ws://127.0.0.1:" + port + "/");
    var pending = {};
    var id = 0;
    var call = function(method, params) {
        return new Promise(function(resolve, reject) {
            pending[++id] = { resolve: resolve, reject: reject };
            ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
        });
    };
    var target = new Canvas(80, 40);
    target.id = "remote-target";
    target.position = "absolute";
    target.left = 300;
    target.top = 10;
    var clicks = 0, keys = [];
    target.on("mouseup", function() { clicks++; });
    var onKey = function(e) { keys.push(e.keyCode + (e.ctrlKey ? "c" : "") + (e.shiftKey ? "s" : "")); };
    window.addEventListener("keydown", onKey);

    ws.onmessage = function(ev) {
        var msg = JSON.parse(ev.data);
        var p = pending[msg.id];
        delete pending[msg.id];
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
    };

    ws.onopen = function() {
        document.canvas.add(target);
        /* Its place on the window is known once a frame placed it */
        new Promise(function(resolve) {
            window.requestAnimationFrame(function() { setTimeout(resolve, 20); });
        }).then(function() {
            return call("Nidium.info");
        }).then(function(info) {
            Assert.equal(info.width, window.innerWidth);
            return call("Nidium.find", { selector: "#remote-target" });
        }).then(function(r) {
            Assert.equal(JSON.stringify(r.elements[0].rect), JSON.stringify({ x: 300, y: 10, width: 80, height: 40 }));
            return call("Nidium.click", { selector: "#remote-target", pointer: "test" });
        }).then(function(r) {
            Assert.equal(r.x + "," + r.y, "340,30");
            return call("Nidium.key", { key: "Ctrl+Shift+Z" });
        }).then(function() {
            Assert.equal(keys.join(), "17c,16cs,90cs");
            return call("Nidium.eval", { js: "Promise.resolve(6 * 7)" });
        }).then(function(r) {
            Assert.strictEqual(r.value, 42);
            return call("Nidium.tree", { selector: "#remote-target" });
        }).then(function(r) {
            Assert.equal(r.tree.tag, "canvas");
            return call("Page.captureScreenshot");
        }).then(function(r) {
            Assert.equal(r.data.slice(0, 8), "iVBORw0K", "base64 PNG");
            return call("Nidium.pointers");
        }).then(function(r) {
            Assert.equal(JSON.stringify(r.pointers), JSON.stringify([{ name: "test", x: 340, y: 30 }]));
            return call("Nidium.nope").then(function() {
                throw new Error("an unknown method succeeded");
            }, function(e) {
                Assert.equal(e.message, "Unknown method Nidium.nope");
            });
        }).then(function() {
            Assert.equal(clicks, 1, "the canvas got the click");
        }).then(function() {
            window.removeEventListener("keydown", onKey);
            target.removeFromParent();
            ws.close();
            next();
        }).catch(function(e) {
            window.removeEventListener("keydown", onKey);
            target.removeFromParent();
            ws.close();
            try {
                Assert.ok(false, String(e && e.message || e));
            } finally {
                next();
            }
        });
    };
}, 5000);
