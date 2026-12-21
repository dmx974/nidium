/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerAsync("Promise", function(next) {
    var order = [];

    setTimeout(function() {
        // Jobs are executed before the next timer
        Assert.equal(order.join(","), "sync,job");
        next();
    }, 0);

    Promise.resolve().then(() => order.push("job"));
    order.push("sync");
}, 1000);

Tests.registerAsync("async/await", function(next) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    (async function() {
        await sleep(20);

        // try/catch can't be used : the debugger of the tests runner considers that
        // an exception thrown by the resumed function is not caught
        const caught = await Promise.reject(new Error("rejected"))
                                    .catch((e) => e.message === "rejected");

        Assert(caught, "The rejection should have been caught");
        next();
    })();
}, 1000);

/*
    The timeout of Atomics.waitAsync() is a delayed task of V8 that settles a promise : the loop is woken up at its
    time (LoopPlatform), and the jobs run after the task (they waited for the next call into JS)
*/
Tests.registerAsync("Atomics.waitAsync timeout, on time", function(next) {
    const i32 = new Int32Array(new SharedArrayBuffer(4));
    let left = 3;

    function wait() {
        const start = Date.now();

        Atomics.waitAsync(i32, 0, 0, 50).value.then((result) => {
            const took = Date.now() - start;

            Assert.equal(result, "timed-out");
            Assert(took >= 49 && took < 150, "A wait of 50 ms took " + took + " ms");

            if (--left) {
                wait();
            } else {
                next();
            }
        });
    }

    wait();
}, 3000);

/*
    A native given to then() is called with no JS under it : what it throws rejects the promise of then(), as a
    function of JS would (it was reported as an uncaught exception, and the promise was resolved with undefined)
*/
Tests.registerAsync("A native that throws as the reaction of a promise rejects it", function(next) {
    var file = new File("does_not_exist");
    var seen = [];

    // A function of the global object (a TypeError on the server, a DOMException in the frontend), and a method of a native class
    Promise.resolve("\u20ac").then(btoa).then(
        (value) => seen.push("btoa resolved with " + value),
        (error) => seen.push("btoa " + /Latin1/.test(error.message)));

    Promise.resolve(undefined).then(file.seekSync.bind(file)).then(
        (value) => seen.push("seekSync resolved with " + value),
        (error) => seen.push("seekSync " + error.message));

    setTimeout(function() {
        Assert.equal(seen.join(", "), "btoa true, seekSync First argument must be a number");
        next();
    }, 20);
}, 1000);
