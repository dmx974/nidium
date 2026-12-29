/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerAsync("Websocket - Echo local server (plain)", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9099/");
    var done = false;

    server.onopen = function(client) {
        Tests.step("the server has a client");
        client.send("hello !");
    }

    server.onmessage = function(client, ev) {
        Tests.step("the server got the echo");
        Assert.equal(ev.data, "hello !");

        done = true;
        client.close();
    }

    server.onclose = function(client) {
        Assert.equal(done, true);
        next();
    }

    var wsclient = new WebSocket("ws://127.0.0.1:9099/");

    wsclient.onopen = function() {
        Tests.step("the client is connected");
    }

    wsclient.onmessage = function(ev) {
        Tests.step("the client got the message");
        Assert.equal(ev.data, "hello !");
        wsclient.send(ev.data);
    }

    wsclient.onclose = function() {
        Tests.step("the client is closed");
    }

}, 3000);


Tests.registerAsync("Websocket - Many clients (plain)", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9101/");
    var count = 0;
    var close = 0;
    var total = 100;

    server.onopen = function(client) {
        client.send("hello !");
    }

    server.onmessage = function(client, ev) {
        Assert.equal(ev.data, "hello !");

        count++;
        client.close();
    }

    server.onclose = function(client) {
        
        close++;

        if (count == total && close == total) {
            next();
        }
    }

    for (var i = 0; i < total; i++) {
        let wsclient = new WebSocket("ws://127.0.0.1:9101/");

        wsclient.onopen = function() {
            
        }

        wsclient.onmessage = function(ev) {
            Assert.equal(ev.data, "hello !");

            this.send(ev.data);
        }

        wsclient.onclose = function() {

        }
    };


}, 1000);


Tests.registerAsync("Websocket - Client object used after close", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9103/");

    server.onopen = function(client) {
        client.close();
    }

    server.onclose = function(client) {
        // The connection is gone, the object is still in the hands of the script
        setTimeout(function() {
            Assert.equal(client.send("too late"), -1);
            client.close();

            next();
        }, 50);
    }

    var wsclient = new WebSocket("ws://127.0.0.1:9103/");

}, 3000);

/*
    A client that is a socket, which sends what a browser does for a long
    message : several frames, the last one with FIN, and a ping between them.
*/
Tests.registerAsync("Websocket - A message in several frames", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9100/");
    var messages = [];
    var sent = false;

    function frame(opcode, fin, text) {
        var key = [0x12, 0x34, 0x56, 0x78];
        var out = [(fin ? 0x80 : 0) | opcode, 0x80 | text.length].concat(key);

        for (var i = 0; i < text.length; i++) {
            out.push(text.charCodeAt(i) ^ key[i % 4]);
        }

        return out;
    }

    server.onmessage = function(client, ev) {
        messages.push(ev.data);

        if (messages.length == 2) {
            Assert.equal(messages[0], "hello world");
            Assert.equal(messages[1], "ok");

            raw.disconnect();
            next();
        }
    }

    var raw = new Socket("127.0.0.1", 9100).connect();

    raw.onconnect = function() {
        raw.write("GET / HTTP/1.1\r\nHost: 127.0.0.1:9100\r\nUpgrade: websocket\r\n"
                  + "Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                  + "Sec-WebSocket-Version: 13\r\n\r\n");
    }

    raw.onread = function(data) {
        if (sent) {
            return;
        }
        sent = true;

        Assert(data.indexOf(" 101 ") != -1, "The handshake was refused : " + data);

        raw.write(new Uint8Array([].concat(
            frame(0x1, false, "hello"),
            frame(0x0, false, " wor"),
            frame(0x9, true, ""),
            frame(0x0, true, "ld"),
            frame(0x1, true, "ok"))).buffer);
    }
}, 3000);

Tests.register("WebSocketServer.randomUUID()", function() {
    var a = WebSocketServer.randomUUID();
    var b = WebSocketServer.randomUUID();

    Assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(a), a);
    Assert(a != b);
});

Tests.registerAsync("Websocket - onupgrade refuses, onopen gets the request", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9104/");
    var upgrades = [];
    var opened = null;

    server.onupgrade = function(request) {
        upgrades.push(request.url);
        return request.url == "/good?x=1";
    }

    server.onopen = function(client, request) {
        opened = request;
        client.close();
    }

    var refused = new WebSocket("ws://127.0.0.1:9104/bad");
    refused.onopen = function() {
        Assert(false, "A refused connection opened");
    }

    setTimeout(function() {
        var accepted = new WebSocket("ws://127.0.0.1:9104/good?x=1");
    }, 100);

    setTimeout(function() {
        Assert.equal(upgrades.join(","), "/bad,/good?x=1");
        Assert(opened != null, "onopen wasn't called");
        Assert.equal(opened.url, "/good?x=1");
        Assert.equal(opened.method, "GET");
        Assert.equal(opened.headers.upgrade.toLowerCase(), "websocket");
        Assert(opened.headers.host.indexOf("127.0.0.1") == 0, opened.headers.host);

        next();
    }, 600);
}, 3000);

Tests.registerAsync("Websocket - onrequest answers plain HTTP", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9105/");

    server.onrequest = function(request) {
        if (request.url == "/json") {
            return { status: 200, headers: { "Content-Type": "application/json", "X-Test": "yes" },
                     body: JSON.stringify({ path: request.url, method: request.method }) };
        }
        if (request.url == "/text") {
            return "h\u00e9llo";
        }
    }

    /* |cb| once : the server closes the connection after its answer, which can also give an "error" */
    var get = function(path, cb) {
        var h = new HTTP("http://127.0.0.1:9105" + path);
        var called = false;
        var once = function(ev) {
            if (called) return;
            called = true;
            cb(ev);
        };
        h.on("response", once);
        h.on("error", once);
        h.request({ method: "GET" });
    }

    get("/json", function(ev) {
        Assert.equal(ev.statusCode, 200);
        Assert.equal(ev.headers["x-test"] || ev.headers["X-Test"], "yes");
        Assert.equal(ev.data.path, "/json");
        Assert.equal(ev.data.method, "GET");

        get("/text", function(ev) {
            Assert.equal(ev.statusCode, 200);
            Assert.equal(ev.data, "h\u00e9llo");

            get("/missing", function(ev) {
                Assert.equal(ev.statusCode, 404);
                next();
            });
        });
    });
}, 3000);

// One request was enough to crash the server
Tests.registerAsync("Websocket - A key that is too long is refused", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9107/");
    var told = [];
    var answer = "";

    server.onupgrade = function() {
        told.push("onupgrade");
        return true;
    }

    server.onopen = function() {
        told.push("onopen");
    }

    var raw = new Socket("127.0.0.1", 9107).connect();

    raw.onconnect = function() {
        raw.write("GET / HTTP/1.1\r\nHost: 127.0.0.1:9107\r\nUpgrade: websocket\r\n"
                  + "Connection: Upgrade\r\nSec-WebSocket-Key: " + "A".repeat(33) + "\r\n"
                  + "Sec-WebSocket-Version: 13\r\n\r\n");
    }

    raw.onread = function(data) {
        answer += data;

        if (answer.indexOf("\r\n\r\n") == -1) {
            return;
        }

        raw.onread = null;
        raw.disconnect();

        Assert(answer.startsWith("HTTP/1.1 426"), answer);
        Assert.equal(told.join(","), "", "Nobody is told of a client");
        next();
    }
}, 3000);

// It has no TLS : it took this URL, and spoke in clear
Tests.register("Websocket - a server with wss:// throws", function() {
    var error = null;

    try {
        new WebSocketServer("wss://127.0.0.1:9102/");
    } catch (e) {
        error = e;
    }

    Assert(error !== null && /TLS/.test(error.message), "" + error);

    // Nothing listens there
    new Socket("127.0.0.1", 9102).listen().disconnect();
});

// Both sides cut a string at its first NUL
Tests.registerAsync("Websocket - NUL in a string", function(next) {
    var text = "ab\0c\u00e9d", done = false;
    var server = new WebSocketServer("ws://127.0.0.1:9055/");
    var client = new WebSocket("ws://127.0.0.1:9055/");

    server.onopen = function(peer) {
        peer.send(text);
    };

    client.onmessage = function(ev) {
        Assert.strictEqual(ev.data, text, "from the server");
        client.send(text);
    };

    server.onmessage = function(peer, ev) {
        Assert.strictEqual(ev.data, text, "from the client");
        done = true;
        peer.close();
    };

    server.onclose = function() {
        Assert.equal(done, true);
        next();
    };
}, 3000);

// Half a pair of surrogates has no UTF-8 : the other end would refuse the text
Tests.registerAsync("Websocket - half a pair of surrogates", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9056/");
    var client = new WebSocket("ws://127.0.0.1:9056/");
    var got = [];

    server.onmessage = function(peer, ev) {
        peer.send(ev.data + "\ud83d");
    };

    client.onopen = function() {
        client.send("a\ud83db \u00e9\ud83d\ude00");
    };

    client.onmessage = function(ev) {
        got.push(ev.data);
        client.close();
    };

    client.onclose = function() {
        Assert.equal(got.join("|"), "a\ufffdb \u00e9\ud83d\ude00\ufffd");
        next();
    };
}, 3000);

// Refused with their code, and never given to the application
Tests.registerAsync("Websocket - frames the protocol doesn't allow", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9057/");
    var messages = [];
    var answers = [];
    var cases = [
        [0x81, 0x82, 0, 0, 0, 0, 0xce, 0x61],   // a text that isn't UTF-8 : 1007
        [0xc1, 0x81, 0, 0, 0, 0, 0x61],         // a reserved bit : 1002
        [0x88, 0x82, 0, 0, 0, 0, 0x03, 0xed]    // a code that is never sent : 1002
    ];

    server.onmessage = function(peer, ev) {
        messages.push(ev.data);
    };

    function run() {
        var bytes = cases.shift();

        if (!bytes) {
            Assert.equal(answers.join(" "), "136,2,3,239 136,2,3,234 136,2,3,234");
            Assert.equal(messages.length, 0);
            next();
            return;
        }

        var raw = new Socket("127.0.0.1", 9057).connect();
        var upgraded = false;

        raw.binary = true;

        raw.onconnect = function() {
            raw.write("GET / HTTP/1.1\r\nHost: 127.0.0.1:9057\r\nUpgrade: websocket\r\n"
                      + "Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                      + "Sec-WebSocket-Version: 13\r\n\r\n");
        };

        raw.onread = function(data) {
            if (!upgraded) {
                upgraded = true;
                raw.write(new Uint8Array(bytes));
                return;
            }

            answers.push(Array.from(new Uint8Array(data)).join(","));
            raw.onread = null;
            raw.disconnect();
            run();
        };
    }

    run();
}, 3000);
