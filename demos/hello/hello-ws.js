// hello-ws.js: a WebSocket server and a client in the same script, which echoes a message.

// The server listens on ws://127.0.0.1:8090/
const server = new WebSocketServer("ws://127.0.0.1:8090/");

// A message from a client: the server answers with the same text
server.onmessage = function(client, ev) {
    console.log("server got: " + ev.data);
    client.send("echo: " + ev.data);
};

// The client connects to the server, and sends a message once connected
const client = new WebSocket("ws://127.0.0.1:8090/");

client.onopen = function() {
    client.send("hello, websocket");
};

// The echo of the server arrives here: the client closes the connection
client.onmessage = function(ev) {
    console.log("client got: " + ev.data);
    client.close();
};
