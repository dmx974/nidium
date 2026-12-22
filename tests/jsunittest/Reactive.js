/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// Reactivity (src/Embed/lib/Reactive.js) : ref, computed, watch, watchEffect, reactive, batch, untrack

(function() {

const R = require("Reactive");

// Effects run in a microtask, a timer is after all of them
function later(fn) {
    setTimeout(fn, 0);
}

Tests.registerAsync("Reactive ref get/set", function(next) {
    const r = R.ref(1);
    Assert.equal(r.value, 1, "initial value");
    Assert(R.isRef(r), "isRef");
    Assert(!R.isRef(1), "a plain value isn't a ref");
    Assert.equal(R.unref(r), 1, "unref");
    Assert.equal(R.toValue(() => 7), 7, "toValue of a getter");
    r.value = 5;
    Assert.equal(r.value, 5, "value after set");
    Assert.equal(r.peek(), 5, "peek");
    next();
}, 2000);

Tests.registerAsync("Reactive computed is lazy and cached", function(next) {
    const n = R.ref(2);
    let runs = 0;
    const double = R.computed(() => { runs++; return n.value * 2; });

    Assert.equal(runs, 0, "the getter doesn't run at creation");
    Assert.equal(double.value, 4, "value on first read");
    Assert.equal(runs, 1, "one run on first read");
    Assert.equal(double.value, 4, "value on second read");
    Assert.equal(runs, 1, "cached : no run on a second read");

    n.value = 3;
    Assert.equal(runs, 1, "no run on a change : lazy");
    Assert.equal(double.value, 6, "new value on read");
    Assert.equal(runs, 2, "one run after the change");
    next();
}, 2000);

Tests.registerAsync("Reactive computed with a setter", function(next) {
    const n = R.ref(1);
    const c = R.computed({ get: () => n.value + 1, set: (v) => { n.value = v - 1; } });
    c.value = 10;
    Assert.equal(n.value, 9, "the setter wrote the source");
    Assert.equal(c.value, 10, "the computed follows");

    const readonly = R.computed(() => 1);
    var threw = false;
    try { readonly.value = 2; } catch (e) { threw = true; }
    Assert(threw, "a read-only computed refuses a write");
    next();
}, 2000);

Tests.registerAsync("Reactive diamond computes d once per change", function(next) {
    const a = R.ref(1);
    let runsD = 0;
    const b = R.computed(() => a.value * 1);
    const c = R.computed(() => a.value * 2);
    const d = R.computed(() => { runsD++; return b.value + c.value; });

    Assert.equal(d.value, 3, "first value");
    Assert.equal(runsD, 1, "d computed once at first read");

    a.value = 2;
    Assert.equal(d.value, 6, "value after the change");
    Assert.equal(runsD, 2, "d computed once after the change, not twice");

    a.value = 3;
    Assert.equal(d.value, 9, "value after a second change");
    Assert.equal(runsD, 3, "still once per change");
    next();
}, 2000);

Tests.registerAsync("Reactive watch calls back with value and old value after a microtask", function(next) {
    const x = R.ref(1);
    const calls = [];
    R.watch(x, (value, old) => { calls.push([value, old]); });

    x.value = 2;
    x.value = 3;
    Assert.equal(calls.length, 0, "not called synchronously");

    later(function() {
        Assert.equal(calls.length, 1, "called once for the batch of changes");
        Assert.equal(calls[0][0], 3, "new value");
        Assert.equal(calls[0][1], 1, "old value (before the first change)");
        next();
    });
}, 2000);

Tests.registerAsync("Reactive watch immediate", function(next) {
    const x = R.ref("a");
    const calls = [];
    R.watch(x, (value, old) => { calls.push([value, old]); }, { immediate: true });

    Assert.equal(calls.length, 1, "called at once");
    Assert.equal(calls[0][0], "a", "with the value");
    Assert.equal(calls[0][1], undefined, "without an old value");

    x.value = "b";
    later(function() {
        Assert.equal(calls.length, 2, "called again on change");
        Assert.equal(calls[1][0], "b");
        Assert.equal(calls[1][1], "a");
        next();
    });
}, 2000);

Tests.registerAsync("Reactive watch a computed and a getter", function(next) {
    const x = R.ref(1);
    const c = R.computed(() => x.value * 10);
    const seen = [];
    R.watch(c, (v) => seen.push(v));
    R.watch(() => x.value + 1, (v) => seen.push("getter " + v));

    x.value = 2;
    later(function() {
        Assert.deepEqual(seen, [20, "getter 3"], "computed and getter called");
        next();
    });
}, 2000);

Tests.registerAsync("Reactive watchEffect re-runs and stop() stops it", function(next) {
    const x = R.ref(1);
    let runs = 0;
    let last = null;
    const stop = R.watchEffect(() => { runs++; last = x.value; });

    Assert.equal(runs, 1, "runs at once");
    Assert.equal(last, 1, "read the value");

    x.value = 2;
    later(function() {
        Assert.equal(runs, 2, "re-ran after the change");
        Assert.equal(last, 2, "with the new value");

        stop();
        x.value = 3;
        later(function() {
            Assert.equal(runs, 2, "stopped : no run after stop()");
            Assert.equal(last, 2, "stopped : the value isn't read again");
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive watchEffect cleanup", function(next) {
    const x = R.ref(0);
    let cleaned = 0;
    const stop = R.watchEffect((onCleanup) => {
        x.value;
        onCleanup(() => { cleaned++; });
    });

    x.value = 1;
    later(function() {
        Assert.equal(cleaned, 1, "cleanup of the previous run called before the next one");
        stop();
        Assert.equal(cleaned, 2, "cleanup called by stop()");
        next();
    });
}, 2000);

Tests.registerAsync("Reactive batch runs the effects once", function(next) {
    const a = R.ref(1), b = R.ref(1);
    let runs = 0;
    R.watchEffect(() => { runs++; a.value + b.value; });

    R.batch(() => {
        a.value = 2;
        b.value = 3;
        a.value = 4;
    });
    Assert.equal(runs, 1, "not run inside the batch");

    later(function() {
        Assert.equal(runs, 2, "run once after the batch");
        next();
    });
}, 2000);

Tests.registerAsync("Reactive reactive() object : keys and new keys", function(next) {
    const state = R.reactive({ count: 0, items: [] });
    let runs = 0;
    R.watchEffect(() => { runs++; state.count; });

    state.count++;
    later(function() {
        Assert.equal(runs, 2, "a key changed : the effect re-ran");
        Assert.equal(R.isReactive(state), true, "isReactive");

        const seen = [];
        R.watch(() => Object.keys(state).length, (v) => seen.push(v));
        state.added = true;
        later(function() {
            Assert.deepEqual(seen, [3], "a new key triggers the watchers");
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive reactive() array : push triggers watchers", function(next) {
    const list = R.reactive([1, 2]);
    const lengths = [];
    R.watchEffect(() => { lengths.push(list.length); });

    list.push(3);
    later(function() {
        Assert.deepEqual(lengths, [2, 3], "push re-ran the effect with the new length");

        let sum = null;
        R.watchEffect(() => { sum = list.reduce((a, b) => a + b, 0); });
        Assert.equal(sum, 6, "sum at first");
        list.push(4);
        later(function() {
            Assert.equal(sum, 10, "sum after push");
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive reactive() nested objects", function(next) {
    const state = R.reactive({ user: { name: "a" } });
    const seen = [];
    R.watch(() => state.user.name, (v, old) => seen.push([v, old]));

    state.user.name = "b";
    later(function() {
        Assert.deepEqual(seen, [["b", "a"]], "a nested key triggers the watcher");
        next();
    });
}, 2000);

Tests.register("Reactive reactive() leaves the native objects as they are", function() {
    class Point { constructor() { this.x = 1; } }
    const canvas = new Canvas(10, 20), date = new Date(0), map = new Map([["a", 1]]);
    const state = R.reactive({ canvas, date, map, bytes: new Uint8Array(3), point: new Point() });

    Assert.strictEqual(state.canvas, canvas);
    Assert.equal(state.canvas.width, 10);
    Assert.equal(state.date.getTime() + state.map.get("a") + state.bytes.byteLength, 4);
    Assert(R.isReactive(state.point), "an object of a class of JS is followed");
    Assert(!R.isReactive(state.map));
});

Tests.registerAsync("Reactive reactive() of an object doesn't change the raw one", function(next) {
    const raw = { n: 1 };
    const state = R.reactive(raw);
    state.n = 2;
    Assert.equal(raw.n, 2, "the raw object is written");
    Assert.equal(R.toRaw(state), raw, "toRaw gives the raw object");
    Assert.equal(R.reactive(raw), state, "the same proxy for the same object");
    next();
}, 2000);

Tests.registerAsync("Reactive computed unchanged value doesn't re-run watchers", function(next) {
    const n = R.ref(1);
    const positive = R.computed(() => n.value > 0);
    let runs = 0;
    R.watch(positive, () => { runs++; });

    n.value = 2;
    later(function() {
        Assert.equal(runs, 0, "positive stayed true : the watcher didn't run");
        n.value = -1;
        later(function() {
            Assert.equal(runs, 1, "the value changed : the watcher ran once");
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive untrack doesn't make the effect depend on the read", function(next) {
    const tracked = R.ref(1), free = R.ref(1);
    let runs = 0;
    R.watchEffect(() => {
        runs++;
        tracked.value;
        R.untrack(() => free.value);
    });

    free.value = 2;
    later(function() {
        Assert.equal(runs, 1, "a change of the untracked ref doesn't run the effect");
        tracked.value = 2;
        later(function() {
            Assert.equal(runs, 2, "a change of the tracked ref does");
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive ref trigger() after an in-place change", function(next) {
    const obj = { v: 1 };
    const r = R.ref(obj);
    const seen = [];
    // Same object as before : only a deep watcher compares what is inside
    R.watch(r, (v) => seen.push(v.v), { deep: true });

    obj.v = 2;
    r.trigger();
    later(function() {
        Assert.deepEqual(seen, [2], "trigger() notifies the watcher");
        next();
    });
}, 2000);

Tests.registerAsync("Reactive an effect only follows what its last run read", function(next) {
    const which = R.ref("a"), a = R.ref(1), b = R.ref(1), end = R.ref(1);
    const seen = [];
    const stop = R.watchEffect(() => seen.push(which.value + (which.value == "a" ? a : b).value + end.value));

    which.value = "b";
    later(function() {
        Assert.deepEqual(seen, ["a11", "b11"]);
        Assert.deepEqual([a, b, end].map(R._subscribers), [0, 1, 1], "a isn't read anymore");
        a.value = 2;
        later(function() {
            Assert.equal(seen.length, 2, "a change of a doesn't run it");
            b.value = 3;
            end.value = 4;
            later(function() {
                Assert.deepEqual(seen.slice(2), ["b34"], "both changes, one run");
                stop();
                Assert.deepEqual([which, a, b, end].map(R._subscribers), [0, 0, 0, 0], "stopped");
                next();
            });
        });
    });
}, 2000);

// A computed (or an effect) that runs inside of an effect reads the same source between two reads of it
Tests.registerAsync("Reactive an effect that writes what it reads again after a computed runs once", function(next) {
    const a = R.ref(1);
    const twice = R.computed(() => a.value * 2);
    const seen = [];
    let inside = 0;

    R.watchEffect(() => {
        const before = [a.value, twice.value];

        R.untrack(() => R.watchEffect(() => { a.value; inside++; }));
        if (seen.length == 0) a.value = 5;
        seen.push([...before, twice.value, a.value]);
    });

    later(function() {
        Assert.deepEqual(seen, [[1, 2, 10, 5]], "it knows the value it wrote");
        Assert.equal(inside, 2, "the one inside is told");
        Assert.equal(R._subscribers(a), 3);
        a.value = 6;
        later(function() {
            Assert.deepEqual(seen.slice(1), [[6, 12, 12, 6]]);
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive an effect that stops itself follows nothing", function(next) {
    const a = R.ref(1), b = R.ref(1);
    let runs = 0, stop = null;

    stop = R.watchEffect(() => {
        runs++;
        if (a.value == 2) stop();
        b.value;
    });

    a.value = 2;
    later(function() {
        Assert.equal(runs, 2);
        Assert.deepEqual([a, b].map(R._subscribers), [0, 0]);
        b.value = 2;
        later(function() {
            Assert.equal(runs, 2);
            next();
        });
    });
}, 2000);

Tests.registerAsync("Reactive reactive() gives a frozen object as it is", function(next) {
    const first = Object.freeze({ place: { x: 1 } }), second = Object.freeze({ place: { x: 2 } });
    const store = R.reactive({ state: first });
    const seen = [];

    Assert.strictEqual(store.state, first);
    Assert.strictEqual(store.state.place, first.place, "and what it has");
    Assert.strictEqual(R.reactive(first), first);

    R.watchEffect(() => seen.push(store.state.place.x));
    store.state = second;
    later(function() {
        Assert.deepEqual(seen, [1, 2], "another object is a change");
        next();
    });
}, 2000);

})();
