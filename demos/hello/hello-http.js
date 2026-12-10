// hello-http.js: a client request made from the server side, run with nidium-server.

// The URL to fetch (example.com answers over HTTP; the tests server is http://127.0.0.1:8888/ when it runs)
const url = "http://example.com/";

// new HTTP(url, callback): the callback gets the response once its body is complete
new HTTP(url, function(ev) {
    // statusCode is the HTTP status (200 = OK), data is the body
    console.log("status " + ev.statusCode);
    console.log("body starts with: " + ev.data.slice(0, 60).replace(/\s+/g, " "));
});

console.log("request sent to " + url);
