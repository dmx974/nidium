/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* lib/Store.js : defineStore(), Pinia-like stores */

var ST = require("Store");
var ST_R = require("Reactive");
var ST_DB = new (require("DB"))("private://store-tests");
ST.useDB(ST_DB);

/* After the effects of the changes (they run in microtasks) */
function StLater(fn) {
    setTimeout(fn, 0);
}

function StUseCart() {
    return ST.defineStore("st-cart", {
        state: function() { return { items: [], coupon: "", user: { name: "Ada", plan: "free" } }; },
        getters: {
            count: function(state) { return state.items.length; },
            total: function() { return this.items.reduce(function(t, i) { return t + i.price; }, 0); }
        },
        actions: {
            add: function(name, price) { this.items.push({ name: name, price: price }); return this.items.length; },
            later: function(v) { var self = this; return new Promise(function(r) { setTimeout(function() { self.coupon = v; r(v); }, 1); }); },
            fail: function() { return Promise.reject(new Error("no")); }
        }
    });
}

Tests.registerAsync("Store : state, getters, actions; one store per id; reactive", function(next) {
    var useCart = StUseCart();
    var cart = useCart();
    Assert.equal(useCart(), cart, "the same store");
    Assert.equal(ST.defineStore("st-cart", {})(), cart, "the same store from another defineStore() of the id");
    Assert.equal(cart.$id, "st-cart");
    Assert.equal(cart.count, 0);
    var seen = [];
    var stop = ST_R.watchEffect(function() { seen.push(cart.count + "/" + cart.total); });
    Assert.equal(cart.add("Tea", 3), 1, "an action returns its value");
    cart.add("Cake", 4);
    cart.coupon = "WELCOME";
    Assert.equal(cart.total, 7, "a getter with this");
    Assert.equal(cart.$state.coupon, "WELCOME");
    StLater(function() {
        Assert.equal(seen.join(","), "0/0,2/7", "effects follow the state and the getters (once per tick)");
        stop();
        cart.$dispose();
        next();
    });
}, 2000);

Tests.registerAsync("Store : $patch, $reset, $subscribe (one call per tick, with the changes), $onAction", function(next) {
    var cart = StUseCart()();
    var mutations = [], actions = [];
    var unsubscribe = cart.$subscribe(function(m, state) { mutations.push(m); }, { detached: true });
    cart.$onAction(function(c) {
        actions.push(c.name + "(" + c.args.join(",") + ")");
        c.after(function(r) { actions.push("after " + c.name + " = " + r); });
        c.onError(function(e) { actions.push("error " + c.name + " " + e.message); });
    }, true);

    cart.$patch({ coupon: "A", user: { plan: "pro" } });
    StLater(function() {
        var m = mutations[0];
        Assert.equal(mutations.length, 1);
        Assert.equal(m.type, "patch object");
        Assert.equal(m.storeId, "st-cart");
        Assert.equal(JSON.stringify(m.payload), '{"coupon":"A","user":{"plan":"pro"}}');
        Assert.equal(m.changes.map(function(c) { return c.key; }).join(","), "coupon,user");
        Assert.equal(cart.user.name, "Ada", "objects are merged");
        Assert.equal(cart.user.plan, "pro");

        cart.$patch(function(state) { state.items.push({ name: "x", price: 1 }); state.coupon = "B"; });
        cart.add("Tea", 3);
        cart.fail().catch(function() {});
        StLater(function() {
            Assert.equal(mutations.length, 2, "one mutation for the changes of one tick");
            Assert.equal(mutations[1].type, "patch function");
            Assert.equal(actions.join(" | "), "add(Tea,3) | after add = 2 | fail() | error fail no");

            cart.add("Cake", 4);
            StLater(function() {
                Assert.equal(mutations[2].type, "direct");
                Assert.equal(mutations[2].action, "add", "a change made by an action");
                Assert.equal(mutations[2].changes[0].key, "items");

                cart.$reset();
                StLater(function() {
                    Assert.equal(mutations[3].type, "reset");
                    Assert.equal(cart.count, 0);
                    Assert.equal(cart.user.plan, "free");
                    unsubscribe();
                    cart.coupon = "C";
                    cart.later("D").then(function(v) {
                        Assert.equal(v, "D", "an async action");
                        StLater(function() {
                            Assert.equal(mutations.length, 4, "unsubscribed");
                            Assert.ok(actions.indexOf("after later = D") >= 0, "after() of an async action");
                            cart.$dispose();
                            next();
                        });
                    });
                });
            });
        });
    });
}, 3000);

Tests.registerAsync("Store : a $subscribe in an effect scope (a component) stops with it, unless detached", function(next) {
    var cart = StUseCart()();
    var a = 0, b = 0;
    var scope = ST_R.effectScope();
    scope.run(function() {
        cart.$subscribe(function() { a++; });
        cart.$subscribe(function() { b++; }, { detached: true });
    });
    cart.coupon = "1";
    StLater(function() {
        scope.stop();
        cart.coupon = "2";
        StLater(function() {
            Assert.equal(a, 1, "stopped with the scope");
            Assert.equal(b, 2, "detached");
            cart.$dispose();
            next();
        });
    });
}, 2000);

Tests.registerAsync("Store : a setup store; storeToRefs()", function(next) {
    var useCounter = ST.defineStore("st-counter", function() {
        var n = ST_R.ref(1);
        var double = ST_R.computed(function() { return n.value * 2; });
        function inc(by) { n.value += by || 1; }
        return { n: n, double: double, inc: inc };
    });
    var c = useCounter();
    var types = [];
    c.$subscribe(function(m) { types.push(m.type + ":" + (m.action || "")); }, { detached: true });
    c.inc(2);
    Assert.equal(c.n, 3);
    Assert.equal(c.double, 6);
    var refs = ST.storeToRefs(c);
    Assert.ok(ST_R.isRef(refs.n) && ST_R.isRef(refs.double));
    refs.n.value = 10;
    Assert.equal(c.n, 10, "a ref of storeToRefs() writes the store");
    Assert.equal(refs.double.value, 20);
    Assert.equal(typeof refs.inc, "undefined", "actions aren't refs");
    c.$patch({ n: 5 });
    Assert.equal(c.double, 10);
    StLater(function() {
        Assert.equal(types.join(","), "direct:inc", "the changes of one tick are one mutation (the first kind)");
        Assert.equal(JSON.stringify(ST.snapshot()["st-counter"]), '{"n":5}', "Store.snapshot()");
        Assert.ok(ST.all().has("st-counter"));
        c.$dispose();
        Assert.ok(!ST.all().has("st-counter"), "disposed");
        next();
    });
}, 2000);

Tests.registerAsync("Store : persist, saved in the DB and read back by the next store", function(next) {
    ST_DB.delete("st-prefs");
    var def = {
        state: function() { return { theme: "dark", size: 12, draft: "" }; },
        persist: { key: "st-prefs", paths: ["theme", "size"] }
    };
    var prefs = ST.defineStore("st-prefs", def)();
    prefs.theme = "light";
    prefs.size = 14;
    prefs.draft = "not saved";
    StLater(function() {
        var saved = ST_DB.get("st-prefs");
        Assert.equal(JSON.stringify(saved), '{"theme":"light","size":14}', "only the paths");
        prefs.$dispose();
        var again = ST.defineStore("st-prefs", def)();
        Assert.ok(again !== prefs, "a new store");
        Assert.equal(again.theme, "light", "read back");
        Assert.equal(again.size, 14);
        Assert.equal(again.draft, "", "not persisted");
        again.$dispose();

        ST_DB.delete("st-simple");
        var simple = ST.defineStore("st-simple", { state: function() { return { n: 0 }; }, persist: "st-simple" })();
        simple.n = 3;
        StLater(function() {
            Assert.equal(ST_DB.get("st-simple").n, 3, "persist : \"key\"");
            simple.$dispose();
            ST_DB.delete("st-prefs");
            ST_DB.delete("st-simple");
            next();
        });
    });
}, 2000);

Tests.registerAsync("Store : shared by two components; Store.onEvent() sees mutations and actions", function(next) {
    window.useStShared = ST.defineStore("st-shared", {
        state: function() { return { count: 0 }; },
        actions: { inc: function() { this.count++; } }
    });
    var events = [];
    var off = ST.onEvent(function(e) { events.push(e.kind + ":" + e.storeId + ":" + (e.name || e.type)); });
    var box = new (require("Elements").element)({});
    document.canvas.add(box);
    NML.CreateTree(
        '<component name="x-st-a"><template><span>A {{ s.count }}</span></template>' +
        '<script setup>defineProps([]); const s = useStShared();</script></component>' +
        '<component name="x-st-b"><template><span>B {{ s.count }}</span></template>' +
        '<script setup>defineProps([]); const s = useStShared();</script></component>' +
        '<x-st-a></x-st-a><x-st-b></x-st-b>', box);
    StLater(function() {
        useStShared().inc();
        StLater(function() {
            var texts = [];
            (function walk(n) {
                if (typeof n.nodeValue == "string" && n.nodeValue.trim()) texts.push(n.nodeValue);
                (n.getChildren ? n.getChildren() : []).forEach(walk);
            })(box);
            Assert.equal(texts.join("|"), "A 1|B 1", "both components follow the store");
            Assert.equal(events.join(","), "action:st-shared:inc,mutation:st-shared:direct");
            off();
            box.removeFromParent();
            useStShared().$dispose();
            delete window.useStShared;
            next();
        });
    });
}, 2000);

Tests.registerAsync("Store : Store.get(id) and $store(id) give the store without importing its file", function(next) {
    ST.defineStore("st-get", { state: function() { return { n: 1 }; }, getters: { double: function(s) { return s.n * 2; } } });
    var a = ST.get("st-get");
    Assert.equal(a.double, 2);
    Assert.equal($store("st-get"), a, "the same store from the global");
    Assert.equal(ST.get("st-unknown"), undefined, "unknown id");
    next();
}, 1000);
