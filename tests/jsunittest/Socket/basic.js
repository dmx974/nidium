/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerAsync("Socket connect", function(next) {
    var client = new Socket(TESTS_SERVER_HOST, TESTS_SERVER_PORT).connect();

    client.onconnect = function() {
        Assert.equal(client, this);
        client.disconnect();
        next();
    }
}, 500);

Tests.registerAsync("Socket listen", function(next) {
    var server = new Socket("127.0.0.1", 9027).listen();

    var client = new Socket("127.0.0.1", 9027).connect();
    var done = false;

    server.onaccept = function(new_client) {
        new_client.foo = "bar";
        new_client.write("data");

        Assert.equal(new_client.ip, "127.0.0.1");
    }

    client.onread = function(data) {
        Assert.equal(data, "data");
        this.write("reply");
    }

    server.onread = function(new_client, data) {
        Assert.equal(data, "reply");
        Assert.equal(new_client.foo, "bar");

        new_client.disconnect();
        done = true;
    }

    client.ondisconnect = function() {
        Assert.equal(done, true);
        next();
    }

}, 500);


Tests.registerAsync("Socket framing", function(next) {
    var server = new Socket("127.0.0.1", 9028).listen();
    var client = new Socket("127.0.0.1", 9028).connect();

    server.readline = true;
    client.readline = true;

    var done = 0;

    const datainc = "lastframe\n";

    server.onaccept = function(new_client) {
        new_client.write("data");
        setTimeout(function() {
            new_client.write("data2\nframe2\n");

            for (let i = 0; i < datainc.length; i++) {
                setTimeout(function(pos) {
                    new_client.write(datainc[pos]);
                }, 50 * i, i);
            }
        }, 100);
    }

    client.onread = function(data) {
        if (done == 0) {
            Assert.equal(data, "datadata2");

        } else if (done == 1) {
            Assert.equal(data, "frame2");
        } else if (done == 2) {
            Assert.equal(data, "lastframe");
            this.disconnect();
            next();
        }

        done++;
    }

    server.onread = function(new_client, data) {

    }

    client.ondisconnect = function() {

    }

}, 3000);


Tests.registerAsync("Socket lz4", function(next) {
    var server = new Socket("127.0.0.1", 9029).listen("tcp-lz4");
    var client = new Socket("127.0.0.1", 9029).connect("tcp-lz4");

    client.encoding = "utf8";
    server.encoding = "utf8";

    client.readline = true;

    // Keep a compressible UTF-8 line of 1,631 characters and 1,649 bytes.
    const reading = "Station 07 recorded a low of 12°C and a high of 26°C. " +
        "The sensor records a reading every minute. Each report includes " +
        "the temperature, wind speed and time of the last measurement. ";
    const payload = reading.repeat(9) + "End of log.";

    console.log(payload.length);

    var done = 0;

    server.onaccept = function(new_client) {
        new_client.write(payload)
        new_client.write("\n");
    }

    client.onread = function(data) {
        console.log("Read", data.length);
        Assert.equal(data, payload);

        next();
    }

}, 500);

Tests.registerAsync("Socket lz4 sendFile", function(next) {
    var server = new Socket("127.0.0.1", 9031).listen("tcp-lz4");
    var client = new Socket("127.0.0.1", 9031).connect("tcp-lz4");

    client.encoding = "utf8";
    client.readline = true;

    server.onaccept = function(new_client) {
        // The file has to go through the compression like any other data
        new_client.sendFile(__dirname + "../File/doesexists/simplefile.txt");
        new_client.write("\n");
    }

    client.onread = function(data) {
        Assert.equal(data, "123456789");

        next();
    }

}, 1000);

Tests.registerAsync("Socket sendFile between two writes", function(next) {
    // 2 MB : more than a socket takes at once, the rest is read as it's sent
    var path = __dirname + "../AV/test.mp3";
    var expected = new Uint8Array(File.readSync(path, {encoding: null}));
    var server = new Socket("127.0.0.1", 9032).listen();
    var client = new Socket("127.0.0.1", 9032).connect();
    var received = new Uint8Array(expected.length + 2), got = 0;

    client.binary = true;

    server.onaccept = function(new_client) {
        new_client.write("<");
        new_client.sendFile(path);
        new_client.write(">");
    }

    client.onread = function(data) {
        var bytes = new Uint8Array(data);

        Assert(got + bytes.length <= received.length, "More than what was sent");
        received.set(bytes, got);
        got += bytes.length;

        if (got < received.length) {
            return;
        }

        Assert.equal(received[0], "<".charCodeAt(0));
        Assert.equal(received[received.length - 1], ">".charCodeAt(0));

        for (let i = 0; i < expected.length; i++) {
            if (received[i + 1] != expected[i]) {
                throw new Error("The file differs at byte " + i);
            }
        }

        client.disconnect();
        server.disconnect();
        next();
    }
}, 5000);

Tests.registerAsync("Socket ssl (untrusted certificate)", function(next) {
    var connect = function(options, callback) {
        var socket = new Socket(TESTS_SERVER_HOST, TESTS_SERVER_SECURE_PORT), data = "";

        socket.encoding = "utf8";
        socket.onconnect = function() {
            socket.write("GET /http/hello HTTP/1.0\r\n\r\n");
        };
        socket.onread = function(chunk) {
            data += chunk;
        };
        socket.ondisconnect = function() {
            callback(data);
        };
        socket.connect("ssl", 0, options);
    };

    connect({}, function(data) {
        Assert.equal(data, "", "The certificate should have been refused");

        connect({rejectUnauthorized: false}, function(data) {
            Assert(/Hello World/.test(data), "Unexpected response : " + data);
            next();
        });
    });
}, 5000);

Tests.register("Socket listen twice on the same port fails", function() {
    var first = new Socket("127.0.0.1", 9043).listen();
    var failed = false;
    try {
        new Socket("127.0.0.1", 9043).listen();
    } catch (e) {
        failed = true;
    }
    first.disconnect();
    Assert.strictEqual(failed, true, "the second listen() throws");
});
