# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

#NamespaceDoc("WebSocket Client & Server", """Native implementation of WebSocket Client & Server
#
#* Client : Connect to a WebSocket server.
#* Server : Create a WebSocket server where clients cant connect to.
#""",
#    products=["Frontend", "Server"]
#)

ClassDoc( "WebSocketServer", "WebSocket Server handling.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    section="WebSocket Client & Server"
)

ClassDoc( "WebSocketServerClient", "Class that the WebSocket server creates for it's connections.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    section="WebSocket Client & Server"
)

ConstructorDoc( "WebSocketServer", "Constructor for a WebSocket listener.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    NO_Examples,
    [ ParamDoc( "host", "hostname or ws:// url", "string", NO_Default, IS_Obligated ),
     ParamDoc( "protocol", "No-use yet", "string", NO_Default, IS_Optional ) ],
    ReturnDoc( "WebSocket instance", "WebSocketServer" )
)

EventDoc( "WebSocketServer.onmessage", "Event triggered when a message arrives.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    NO_Examples,
    [ParamDoc( "client", "The connected client", "WebSocketServerClient", NO_Default, IS_Obligated ),
    ParamDoc( "event", "event object with key data", ObjectDoc([]), NO_Default, IS_Obligated ) ]
)

EventDoc( "WebSocketServer.onopen", "Event triggered when a client connects.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    NO_Examples,
    [ParamDoc( "client", "The connected client", "WebSocketServerClient", NO_Default, IS_Obligated ),
    ParamDoc( "request", "The request of the handshake : `{method, url, headers}`, the names of the headers in lower case", ObjectDoc([]), NO_Default, IS_Obligated ) ]
)

EventDoc( "WebSocketServer.onupgrade", """Called before the handshake of a connection, to accept or refuse it (its path, its `origin` header...).

Returning `false`, or throwing, refuses it : the client gets a `403` and the connection is closed. Anything else accepts it.""",
    SeesDocs( "WebSocketServer.onopen|WebSocketServer.onrequest"),
    [ExampleDoc("""var server = new WebSocketServer("ws://127.0.0.1:9100/");
var token = WebSocketServer.randomUUID();
server.onupgrade = function(request) {
    // Only the clients that know the token, and no web page
    return request.url == "/" + token && !/^https?:/.test(request.headers.origin || "");
};""")],
    [ParamDoc( "request", "`{method, url, headers}`, the names of the headers in lower case", ObjectDoc([]), NO_Default, IS_Obligated ) ]
)

EventDoc( "WebSocketServer.onrequest", """Called for an HTTP request that doesn't ask for a WebSocket. One request per connection.

Return a string (a `200`, as text), or `{status, headers, body}` (`body` is a string). Nothing (no `onrequest`, or `undefined`) answers `404`, and an exception `500`.""",
    SeesDocs( "WebSocketServer.onupgrade|WebSocketServer.onopen"),
    [ExampleDoc("""var server = new WebSocketServer("ws://127.0.0.1:9100/");
server.onrequest = function(request) {
    if (request.url == "/status") {
        return { status: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clients: 2 }) };
    }
};""")],
    [ParamDoc( "request", "`{method, url, headers}`, the names of the headers in lower case", ObjectDoc([]), NO_Default, IS_Obligated ) ]
)

FunctionDoc("WebSocketServer.randomUUID", "A random UUID (version 4), from the generator of the system : a secret that can't be guessed (a token in the path of the server).",
    SeesDocs( "WebSocketServer.onupgrade"),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc("The UUID, such as `\"0b1f4e9c-3a5d-4c2e-9f7a-6d8e1b2c3a4f\"`", "string")
)

FunctionDoc("WebSocketServer.pump", """Handles the sockets of this server (the listening one and its clients) without returning to the event loop: nothing else runs meanwhile, neither timers nor the other sockets. The events of the server (`onopen`, `onmessage`, `onclose`...) are fired from it, and the jobs of the Promises they create are run before it returns.

This is what a debugger paused in JavaScript uses to keep talking with its client: a nested loop that only knows its own connections.""",
    SeesDocs( "WebSocketServer.onmessage|Window.keepResponsive" ),
    [ExampleDoc("""var server = new WebSocketServer("ws://127.0.0.1:9100/");
var resumed = false;
server.onmessage = function(client, message) {
    if (message.data == "resume") resumed = true;
};
// Called from somewhere that must not return before a client says so
while (!resumed) {
    server.pump(100);
}""")],
    IS_Dynamic, IS_Public, IS_Slow,
    [ParamDoc("timeout", "How long to wait for something to happen, in milliseconds (`-1`: until something happens)", "integer", 0, IS_Optional)],
    ReturnDoc("The number of sockets that had something to handle (0 when the time ran out), -1 on error", "integer")
)

FunctionDoc("WebSocketServerClient.send", "Send an message over a WebSocket connection.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ParamDoc("message", "Message to be send", "string|ArrayBuffer", NO_Default, IS_Obligated)],
    ReturnDoc("0 on success, or null if failed.", "integer", nullable=True)
)

FunctionDoc("WebSocketServerClient.close", "Closes an existing WebSocket connection.",
    SeesDocs( "WebSocketServerClient|WebSocketServer|WebSocket"),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

