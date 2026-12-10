/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerAsync("Websocket - Echo local server (plain)", function(next) {
    var server = new WebSocketServer("ws://127.0.0.1:9099/");
    var done = false;

    server.onopen = function(client) {
        client.send("hello !");
    }

    server.onmessage = function(client, ev) {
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
        
    }

    wsclient.onmessage = function(ev) {
        Assert.equal(ev.data, "hello !");
        wsclient.send(ev.data);
    }

    wsclient.onclose = function() {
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

/*
Tests.registerAsync("Websocket - Echo local server (Secure)", function(next) {
    var server = new WebSocketServer("wss://127.0.0.1:9102/");
    var done = false;

    server.onopen = function(client) {
        client.send("hello !");
    }

    server.onmessage = function(client, ev) {
        Assert.equal(ev.data, "hello !");

        done = true;
        client.close();
    }

    server.onclose = function(client) {
        Assert.equal(done, true);
        next();
    }

    var wsclient = new WebSocket("wss://127.0.0.1:9102/");

    wsclient.onopen = function() {
        
    }

    wsclient.onmessage = function(ev) {
        Assert.equal(ev.data, "hello !");
        wsclient.send(ev.data);
    }

    wsclient.onclose = function() {
    }

}, 3000);
*/
