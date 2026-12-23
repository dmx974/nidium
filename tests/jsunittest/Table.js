/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* The tables of the stores (lib/Table.js), over the columns of Core/DataTable */

var TB   = require("Store").table;
var TB_R = require("Reactive");

function TbProducts() {
    return TB({ title: String, price: Number, stock: "int", rate: "float", sold: Boolean }, [
        { title: "Oak table", price: 120.5, stock: 3, rate: 0.5, sold: false },
        { title: "Steel lamp", price: 40, stock: 0, rate: 0.1, sold: true },
        { title: "oak chair", price: 60, stock: 12, sold: false },
        { title: "\u00c9tag\u00e8re", price: 60, stock: -2, rate: 1 }
    ]);
}

function TbTitles(rows) { return Array.from(rows, function(row) { return row.title; }).join(); }

Tests.register("Table : rows are read and written as objects", function() {
    var t = TbProducts(), row = t.at(0);

    Assert.equal(t.length, 4);
    Assert.equal(row.title, "Oak table");
    Assert.equal(row.price, 120.5);
    Assert.equal(row.sold, false);
    Assert.equal(t.at(1).sold, true);
    Assert.equal(t.at(2).rate, 0, "A cell that isn't given");
    Assert.equal(t.at(-1).title, "\u00c9tag\u00e8re");
    Assert.equal(t.at(4), undefined);
    Assert.equal(t.at(0), row, "A row is one object");

    row.price = 99;
    row.title = "Pine";
    row.stock = 2.9;
    row.sold  = 1;
    Assert.equal(JSON.stringify(row), '{"title":"Pine","price":99,"stock":2,"rate":0.5,"sold":true}');
    Assert.equal(t.column("price")[0], 99);
    Assert.equal(t.add({ title: null, price: 5 }).title, "");
    Assert.equal(t.length, 5);
    t.clear();
    Assert.equal(t.length, 0);
    Assert.equal(row.$index, -1);
    Assert.equal(t.sum("price"), 0);
});

Tests.register("Table : what is asked of a view", function() {
    var t = TbProducts();
    var titles = function(options) { return TbTitles(t.view(options)); };

    Assert.equal(titles({}), "Oak table,Steel lamp,oak chair,\u00c9tag\u00e8re");
    Assert.equal(titles({ sort: "title" }), "oak chair,Oak table,Steel lamp,\u00c9tag\u00e8re");
    Assert.equal(titles({ sort: "price" }), "Steel lamp,oak chair,\u00c9tag\u00e8re,Oak table");
    Assert.equal(titles({ sort: "-price" }), "Oak table,oak chair,\u00c9tag\u00e8re,Steel lamp", "Equal rows keep their order");
    Assert.equal(titles({ where: { title: { contains: "OAK" } } }), "Oak table,oak chair");
    Assert.equal(titles({ where: { title: { startsWith: "\u00e9T" } } }), "\u00c9tag\u00e8re");
    Assert.equal(titles({ where: { title: "oak chair" } }), "oak chair");
    Assert.equal(titles({ where: { title: { not: "oak chair", contains: "oak" } } }), "Oak table");
    Assert.equal(titles({ where: { title: { contains: "" }, price: { max: undefined } } }), "Oak table,Steel lamp,oak chair,\u00c9tag\u00e8re");
    Assert.equal(titles({ where: { price: { min: 60, below: 100 }, stock: { above: 0 } } }), "oak chair");
    Assert.equal(titles({ where: { sold: true } }), "Steel lamp");
    Assert.equal(titles({ where: { rate: 0.1 } }), "Steel lamp", "A float is compared as one");
    Assert.equal(titles({ where: { stock: { max: 0 } }, sort: "stock" }), "\u00c9tag\u00e8re,Steel lamp");

    var cheap = t.view({ where: { price: { max: 60 } } });

    Assert.equal(cheap.length, 3);
    Assert.equal(cheap.sum("price"), 160);
    Assert.equal(cheap.min("stock"), -2);
    Assert.equal(cheap.max("stock"), 12);
    Assert.equal(cheap.average("price"), 160 / 3);
    Assert.equal(Array.from(cheap.rows).join(), "1,2,3");
    Assert.equal(TbTitles(cheap.slice(1, 9)), "oak chair,\u00c9tag\u00e8re");
    Assert.equal(cheap.at(-1).stock, -2);
    Assert.equal(cheap.at(3), undefined);
    Assert.throws(function() { t.view({ sort: "nothing" }).length; });
    Assert.throws(function() { t.view({ where: { price: { over: 3 } } }).length; });
    Assert.throws(function() { TB({ when: Date }); });
});

Tests.register("Table : rows go, the others are the same objects", function() {
    var t = TbProducts(), chair = t.at(2), lamp = t.at(1);

    lamp.remove();
    Assert.equal(t.length, 3);
    Assert.equal(lamp.$index, -1);
    lamp.price = 3;
    lamp.title = "gone";
    Assert.equal(chair.$index, 1);
    Assert.equal(chair.title, "oak chair");
    Assert.equal(t.at(1), chair);
    chair.stock = 7;
    Assert.equal(Array.from(t.column("stock")).join(), "3,7,-2");
    Assert.equal(t.sum("stock"), 8);
    t.remove(t.view({ where: { price: 60 } }));
    Assert.equal(TbTitles(t), "Oak table");
    t.remove(chair);
    Assert.equal(t.length, 1);
});

Tests.register("Table : columns at once, and as JSON", function() {
    var t = TB({ id: "int", title: String, on: Boolean }), n = 5000, ids = new Int32Array(n), titles = [];

    for (var i = 0; i < n; i++) { ids[i] = n - i; titles.push("row " + i); }
    t.add({ id: ids, title: titles });
    Assert.equal(t.length, n);
    Assert.equal(t.at(4999).title, "row 4999");
    Assert.equal(t.view({ sort: "id" }).at(0).title, "row 4999");

    t.column("id").fill(7, 0, 10);
    t.changed("id");
    Assert.equal(t.view({ where: { id: 7 } }).length, 11);

    t.remove(t.view({ where: { id: { below: 4985 } } }));
    Assert.equal(TbTitles(t), "row 10,row 11,row 12,row 13,row 14,row 15");
    t.at(0).on = true;
    var copy = TB({ id: "int", title: String, on: Boolean }).load(JSON.parse(JSON.stringify(t)));
    Assert.equal(JSON.stringify(copy), JSON.stringify(t));
    Assert.equal(copy.at(0).on, true);
});

Tests.registerAsync("Table : only what reads what changed runs again", async function(next) {
    var t = TbProducts(), search = TB_R.ref(""), runs = { row: 0, view: 0, sum: 0, all: 0 }, seen = {};
    var found = t.view(function() { return { where: { title: { contains: search.value } }, sort: "price" }; });
    var stops = [
        TB_R.watchEffect(function() { runs.row++; seen.row = t.at(0).price; }),
        TB_R.watchEffect(function() { runs.view++; seen.view = TB_R.untrack(function() { return TbTitles(found); }) + found.length; }),
        TB_R.watchEffect(function() { runs.sum++; seen.sum = t.sum("stock"); }),
        TB_R.watch(t, function() { runs.all++; })
    ];
    var check = async function(row, view, sum, all, why) {
        await TB_R.nextTick();
        Assert.equal([runs.row, runs.view, runs.sum, runs.all].join(), [row, view, sum, all].join(), why);
    };

    await check(1, 1, 1, 0, "at first");
    t.at(1).stock = 5;
    await check(1, 1, 2, 1, "a column the view asks nothing of");
    Assert.equal(seen.sum, 18);
    t.at(0).price = 1;
    await check(2, 2, 2, 2, "the price of the first row");
    Assert.equal(seen.view, "Oak table,Steel lamp,oak chair,\u00c9tag\u00e8re4");
    t.at(0).price = 1;
    await check(2, 2, 2, 2, "the same value");
    search.value = "OAK";
    await check(2, 3, 2, 2, "what is searched");
    Assert.equal(seen.view, "Oak table,oak chair2");
    TB_R.batch(function() { for (var i = 0; i < 100; i++) t.add({ title: "oak " + i, price: 1000 + i, stock: 1 }); });
    await TB_R.nextTick();
    Assert.equal(found.length, 102);
    Assert.equal(seen.sum, 118);
    stops.forEach(function(stop) { stop(); });
    var before = JSON.stringify(runs);
    t.at(0).price = 50;
    await TB_R.nextTick();
    Assert.equal(JSON.stringify(runs), before);
    next();
}, 5000);

Tests.registerAsync("Table : in a store, and in a template", async function(next) {
    var Store = require("Store"), Elements = require("Elements"), box = new Elements.element({});
    var useShop = Store.defineStore("tb-shop", {
        state: function() { return { products: TbProducts(), search: "" }; },
        getters: {
            found: function(state) {
                return state.products.view(function() { return { where: { title: { contains: state.search } }, sort: "price" }; });
            }
        },
        actions: { sell: function(row) { row.sold = true; row.stock--; } }
    });
    var shop = useShop(), told = 0;
    var texts = function() {
        var out = [];
        (function walk(el) { el.getChildren().forEach(function(c) { if (c.nodeValue !== undefined && c.nodeValue.trim()) out.push(c.nodeValue.trim()); else walk(c); }); })(box);
        return out.join("|");
    };

    shop.$subscribe(function() { told++; });
    document.canvas.add(box);
    require("Template").withScope({ shop: shop }, function() {
        NML.CreateTree('<section><span n-for="p in shop.found" :key="p.$index">{{ p.title }} {{ p.stock }}</span><span>{{ shop.found.length }}</span></section>', box);
    });
    await TB_R.nextTick();
    Assert.equal(texts(), "Steel lamp 0|oak chair 12|\u00c9tag\u00e8re -2|Oak table 3|4");
    shop.search = "oak";
    await TB_R.nextTick();
    Assert.equal(texts(), "oak chair 12|Oak table 3|2");
    shop.sell(shop.found.at(0));
    await TB_R.nextTick();
    Assert.equal(texts(), "oak chair 11|Oak table 3|2");
    Assert.equal(told, 2, "$subscribe() is told of a row");
    shop.products.at(0).price = 1;
    await TB_R.nextTick();
    Assert.equal(texts(), "Oak table 3|oak chair 11|2");
    shop.products.at(0).remove();
    await TB_R.nextTick();
    Assert.equal(texts(), "oak chair 11|1");
    shop.$reset();
    await TB_R.nextTick();
    Assert.equal(texts(), "Steel lamp 0|oak chair 12|\u00c9tag\u00e8re -2|Oak table 3|4");
    shop.$dispose();
    box.removeFromParent();
    next();
}, 5000);

/* What C++ answers is what the arrays of JS do, while rows come, change and go */
Tests.register("Table : the same answers as arrays", function() {
    var seed = 11, random = function(max) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 0x7fffffff * max); };
    var words = ["steel", "Oak", "amber", "Nova"], t = TB({ name: String, price: Number, on: Boolean }), rows = [];
    var make = function() { return { name: words[random(4)] + random(30), price: random(200) / 4, on: random(2) === 1 }; };
    var view = t.view({ where: { price: { below: 30 }, name: { contains: "o" } }, sort: "-name" });

    for (var round = 0; round < 60; round++) {
        var added = Array.from({ length: random(40) }, make);
        t.add(added);
        rows = rows.concat(added.map(function(row) { return Object.assign({}, row); }));
        for (var i = 0; i < 10 && rows.length; i++) {
            var at = random(rows.length), next = make();
            Object.assign(rows[at], next);
            Object.assign(t.at(at), next);
        }
        if (round % 3 === 2) {
            var gone = rows.map(function() { return random(4) === 0; });
            t.remove(Array.from(t).filter(function(row, i) { return gone[i]; }));
            rows = rows.filter(function(row, i) { return !gone[i]; });
        }
        var expected = rows.filter(function(row) { return row.price < 30 && row.name.toLowerCase().includes("o"); }).sort(function(a, b) {
            var x = a.name.toLowerCase(), y = b.name.toLowerCase();
            return x < y ? 1 : x > y ? -1 : 0;
        });
        Assert.equal(JSON.stringify(view), JSON.stringify(expected), "round " + round);
        Assert.equal(view.sum("price"), expected.reduce(function(sum, row) { return sum + row.price; }, 0));
    }
});
