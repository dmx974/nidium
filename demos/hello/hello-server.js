// hello-server.js: an HTTP server run by nidium-server, which answers "hello".

// Listen on 127.0.0.1, port 8080
const http = new HTTPServer("127.0.0.1", 8080);

// Called for each request, once it has been read completely
http.onrequest = function(request, response) {
    console.log(request.method + " " + request.url);

    // The status and the headers, then the body, which ends the response
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end("hello\n");
};

console.log("Listening on http://127.0.0.1:8080");
