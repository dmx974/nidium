/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerAsync("WebSocket echo (plain)", function(next) {
    var done = false;
    var client = new WebSocket(WS_TEST_URL);

    client.onopen = function() {
        client.send("echo me");
    }

    client.onmessage = function(ev) {
        Assert.equal(ev.data, "echo me");
        client.close();
        done = true;
    }

    client.onclose = function() {
        Assert.equal(done, true, "Connection has been closed before the end of test");
        next();
    }
}, 3000);


Tests.registerAsync("WebSocket echo (Secure)", function(next) {
    var done = false;
    var client = new WebSocket(WS_TEST_SECURE_URL, {rejectUnauthorized: false});

    client.onopen = function() {
        client.send("echo me");
    }

    client.onmessage = function(ev) {
        Assert.equal(ev.data, "echo me");
        client.close();
        done = true;
    }

    client.onclose = function() {
        Assert.equal(done, true, "Connection has been closed before the end of test");
        next();
    }
}, 3000);

Tests.registerAsync("WebSocket (untrusted certificate)", function(next) {
    var client = new WebSocket(WS_TEST_SECURE_URL);

    client.onopen = function() {
        throw new Error("The certificate should have been refused");
    }

    client.onclose = function() {
        next();
    }
}, 3000);

Tests.registerAsync("WebSocket echo (binary)", function(next) {
    var done = false;
    var client = new WebSocket(WS_TEST_URL);

    client.onopen = function() {
        client.send(new Uint8Array([42, 90]).buffer);
    }

    client.onmessage = function(ev) {
        Assert.equal(ev.data instanceof ArrayBuffer, true, "Data should be an ArrayBuffer");
        Assert.equal(ev.data.byteLength, 2, "ArrayBuffer length should be 2");

        var v = new Uint8Array(ev.data);

        Assert.equal(v[0], 42);
        Assert.equal(v[1], 90);

        client.close();
        done = true;
    }

    client.onclose = function() {
        Assert.equal(done, true, "Connection has been closed before the end of test");
        next();
    }
}, 3000);

Tests.registerAsync("WebSocket send() leaves its ArrayBuffer as it is", function(next) {
    var done = false;
    var client = new WebSocket(WS_TEST_URL);
    var bytes = new Uint8Array(1000);

    for (var i = 0; i < bytes.length; i++) {
        bytes[i] = i & 0xff;
    }

    function check(what, v) {
        Assert.equal(v.length, bytes.length, what + " : length");

        for (var i = 0; i < v.length; i++) {
            if (v[i] != (i & 0xff)) {
                Assert.equal(v[i], i & 0xff, what + " : byte " + i);
            }
        }
    }

    client.onopen = function() {
        client.send(bytes.buffer);

        /* A client masks what it sends : in a copy, not in the buffer of the script */
        check("the buffer after send()", bytes);
    }

    client.onmessage = function(ev) {
        check("what came back", new Uint8Array(ev.data));

        client.close();
        done = true;
    }

    client.onclose = function() {
        Assert.equal(done, true, "Connection has been closed before the end of test");
        next();
    }
}, 3000);

// What a server is sent before it accepts : a plain socket reads it
function handshakeOf(port, options, check) {
    var received = "";
    var server = new Socket("127.0.0.1", port).listen();

    server.onread = function(client, data) {
        received += data;

        if (received.indexOf("\r\n\r\n") != -1) {
            client.disconnect();
        }
    };

    var client = new WebSocket("ws://127.0.0.1:" + port + "/somewhere?a=b", options);

    client.onclose = function() {
        server.disconnect();
        check(received, received.split("\r\n"));
    };
}

Tests.registerAsync("WebSocket : the headers of the handshake", function(next) {
    handshakeOf(9041, {
        headers: {"Authorization": "Bearer abc", "X-Number": 12, "X-Nothing": undefined, "X-Null": null}
    }, function(received, lines) {
        Assert(received != "", "The server was asked");
        Assert.equal(lines[0], "GET /somewhere?a=b HTTP/1.1");
        Assert(lines.indexOf("Authorization: Bearer abc") > 0, received);
        Assert(lines.indexOf("X-Number: 12") > 0, received);
        Assert(received.indexOf("X-Nothing") == -1, received);
        Assert(received.indexOf("X-Null") == -1, received);
        Assert(received.indexOf("Sec-WebSocket-Key: ") > 0, received);
        Assert(lines.indexOf("Origin: file://") > 0, "The origin of an application : " + received);
        Assert(received.indexOf("User-Agent: ") > 0, received);
        Assert(received.endsWith("\r\n\r\n"), "The headers end the request");
        next();
    });
}, 3000);

Tests.registerAsync("WebSocket : a header of the handshake that is given replaces the one of nidium", function(next) {
    handshakeOf(9042, {
        headers: {"origin": "https://example.org", "User-Agent": "tests/1.0"}
    }, function(received, lines) {
        var named = (name) => lines.filter((line) => line.toLowerCase().startsWith(name + ":"));

        Assert.equal(named("origin").join("|"), "origin: https://example.org");
        Assert.equal(named("user-agent").join("|"), "User-Agent: tests/1.0");
        Assert.equal(named("pragma").join("|"), "Pragma: no-cache");
        Assert.equal(named("host").join("|"), "Host: 127.0.0.1:9042");
        next();
    });
}, 3000);

Tests.registerAsync("WebSocket : no headers", function(next) {
    handshakeOf(9044, {headers: null}, function(received, lines) {
        Assert.equal(lines[0], "GET /somewhere?a=b HTTP/1.1");
        Assert(received.endsWith("\r\n\r\n") && !received.endsWith("\r\n\r\n\r\n"), JSON.stringify(received));
        next();
    });
}, 3000);

Tests.register("WebSocket : invalid headers", function() {
    var thrower = {};

    Object.defineProperty(thrower, "headers", {get() { throw new RangeError("from the getter"); }});

    [{headers: {"X-A": "b\r\nX-C: d"}}, {headers: {"X A": "b"}}, {headers: {"Host": "other"}},
     {headers: {"Sec-WebSocket-Key": "a"}}, {headers: {"sec-websocket-protocol": "a"}},
     {headers: {"Upgrade": "h2c"}}, {headers: {"X-A": "caf\u00e9\u0000"}}, {headers: "X-A: b"},
     {headers: 12}, thrower].forEach(function(options) {
        var error = null;

        try {
            new WebSocket("ws://127.0.0.1:9041/", options);
        } catch (e) {
            error = e;
        }

        Assert(error !== null, (options === thrower ? "a getter that throws" : JSON.stringify(options))
            + " should have been refused");

        if (options === thrower) {
            Assert(error instanceof RangeError, "The exception of the getter : " + error);
        }
    });
});
