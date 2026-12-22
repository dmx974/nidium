/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* The bindings that are compiled together (lib/Blocks.js), and what they lean on : props, the order of the effects,
   the boxes given in one call, the canvases that only move */

var BL     = require("Blocks");
var BL_R   = require("Reactive");
var BL_TPL = require("Template");

function BlMount(nml, vars) {
    var box = new (require("Elements").element)({});

    document.canvas.add(box);
    BL_TPL.withScope(vars || {}, function() {
        NML.CreateTree(nml, box);
    });
    return box;
}

/* The elements of |el|, without the anchors of n-if and n-for */
function BlKids(el) {
    return el.getChildren().filter(function(c) { return !(c instanceof require("Elements").comment); });
}

function BlText(el) {
    return BlKids(el).map(function(c) { return c.nodeValue !== undefined ? c.nodeValue : BlText(c); }).join("");
}

/* A random number that is the same at each run */
function BlRandom(seed) {
    return function(max) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return Math.floor(seed / 0x7fffffff * max);
    };
}

Tests.register("Expressions : the properties of a literal", function() {
    var of = function(code) {
        var found = require("Expressions").properties(code);
        return found && found.map(function(p) { return p.name + "=" + p.code; }).join("|");
    };

    Assert.equal(of("{ left: x, top: y + 1 }"), "left=x|top=y + 1");
    Assert.equal(of("{ left, 'top': a ? 'b,c' : \"}\", }"), "left=left|top=a ? 'b,c' : \"}\"");
    Assert.equal(of("{ left: [1, 2][i], top: { a: 1 }.a, width: w / 2 }"), "left=[1, 2][i]|top={ a: 1 }.a|width=w / 2");
    Assert.equal(of("{ ...others, left: 1 }"), null);
    Assert.equal(of("{ [name]: 1 }"), null);
    Assert.equal(of("{ left() { return 1; } }"), null);
    Assert.equal(of("{ left: 1, left: 2 }"), null, "The last one wins : not here");
    Assert.equal(of("{}"), null);
    Assert.equal(of("ok ? { a: 1 } : {}"), null);
});

Tests.registerAsync("Blocks : the bindings of a component, and what a script gives stays", async function(next) {
    var x = ref(5), name = ref("a"), big = ref(true), made = BL.stats.components;
    var box = BlMount(
        '<component name="x-bl-card"><template>' +
        '  <section :style="{ left: x, top: x * 2, width: big ? 10 : 20 }"><span>{{ name }}!</span></section>' +
        '  <section n-if="big" :style="{ height: x }"></section>' +
        '</template><script setup>const props = defineProps({ x: Number, name: String, big: Boolean });</script></component>' +
        '<x-bl-card :x="x" :name="name" :big="big"></x-bl-card><x-bl-card :x="x + 1" :name="name" :big="true"></x-bl-card>',
        { x: x, name: name, big: big });
    var cards = BlKids(box), first = BlKids(cards[0])[0];
    var look = function() {
        return cards.map(function(card) {
            return BlKids(card).map(function(el) {
                return [el.style.left, el.style.top, el.style.width, el.style.height, BlText(el)].map(function(v) { return v === undefined || v !== v ? "" : v; }).join(":");
            }).join();
        }).join(" ");
    };

    Assert(BL.stats.components > made, "Compiled");
    Assert.equal(look(), "5:10:10::a!,:::5: 6:12:10::a!,:::6:");

    first.style.top = 99;
    name.value = "b";
    await nextRender();
    Assert.equal(first.style.top, 99, "Nothing of |top| changed");
    x.value = 7;
    big.value = false;
    await nextRender();
    Assert.equal(look(), "7:14:20::b! 8:16:10::b!,:::8:");
    big.value = true;
    x.value = 8;
    await nextRender();
    Assert.equal(look(), "8:16:10::b!,:::8: 9:18:10::b!,:::9:");
    box.removeFromParent();
    x.value = 9;
    await nextRender();
    Assert.equal(first.style.left, 8, "Removed : nothing follows");
    next();
});

Tests.registerAsync("Blocks : the rows of a n-for are what their items say, whatever happens to them", async function(next) {
    var random = BlRandom(7), id = 0, made = BL.stats.tables;
    var item = function() { return Object.freeze({ id: ++id, x: random(100), name: "n" + random(1000), wide: random(2) == 0 }); };
    var rows = BL_R.shallowRef([item(), item(), item()]), lit = ref(1), accent = ref("red"), shown = ref(true);
    var box = BlMount(
        '<section><section n-for="(row, i) in rows" :key="row.id" :style="{ left: row.x, backgroundColor: i &lt; lit ? accent : \'black\' }">' +
        '<span>{{ i }} {{ row.name }}</span><section n-if="shown && row.wide" :style="{ width: row.x + lit }"></section></section></section>',
        { rows: rows, lit: lit, accent: accent, shown: shown });
    var list = BlKids(box)[0];
    var check = function(step) {
        var found = BlKids(list).map(function(el) {
            var kids = BlKids(el);
            return [el.style.left, el.style.backgroundColor, BlText(kids[0]), kids[1] ? kids[1].style.width : "-"].join();
        }).join(" ");
        var wanted = rows.value.map(function(row, i) {
            return [row.x, i < lit.value ? accent.value : "black", i + " " + row.name, shown.value && row.wide ? row.x + lit.value : "-"].join();
        }).join(" ");
        Assert.equal(found, wanted, "Step " + step);
    };

    check("start");
    Assert(BL.stats.tables > made, "Compiled");
    for (var step = 0; step < 150; step++) {
        for (var n = random(3) + 1; n > 0; n--) {
            var now = rows.value.slice();
            var at  = random(now.length + 1);

            switch (random(9)) {
                case 0: now.splice(at, 0, item(), item()); break;
                case 1: now.splice(at, random(4)); break;
                case 2: now.reverse(); break;
                case 3: if (at < now.length) now[at] = Object.freeze(Object.assign({}, now[at], { x: random(100), name: "m" + step })); break;
                case 4: if (at < now.length) now.push(now.splice(at, 1)[0]); break;
                case 5: if (step % 40 == 0) now = []; break;
                case 6: lit.value = random(6); break;
                case 7: accent.value = random(2) ? "red" : "blue"; break;
                case 8: shown.value = random(4) > 0; break;
            }
            rows.value = now;
        }
        await nextRender();
        check(step);
    }
    box.removeFromParent();
    next();
}, 5000);

Tests.registerAsync("Blocks : a handler gives the variable of a row another value", async function(next) {
    var rows = BL_R.shallowRef([1, 2, 3]);
    var box = BlMount('<section><section n-for="n in rows" :style="{ left: n * 10 }" @tap="n = n + 5"><span>{{ n }}</span></section></section>', { rows: rows });
    var kids = function() { return BlKids(BlKids(box)[0]); };
    var look = function() { return kids().map(function(el) { return el.style.left + ":" + BlText(el); }).join(); };

    kids()[1].fireEvent("tap", {});
    await nextRender();
    Assert.equal(look(), "10:1,70:7,30:3");
    rows.value = [1, 4, 3];
    await nextRender();
    Assert.equal(look(), "10:1,40:4,30:3");
    box.removeFromParent();
    next();
});

Tests.registerAsync("Blocks : rows that are reactive objects have an effect each", async function(next) {
    var rows = reactive([]), gaveUp = BL.stats.gaveUp;

    for (var i = 0; i < 40; i++) rows.push({ x: i });

    var box = BlMount('<section><section n-for="row in rows" :style="{ left: row.x }"></section></section>', { rows: rows });
    var kids = function() { return BlKids(BlKids(box)[0]); };

    Assert.equal(BL.stats.gaveUp, gaveUp + 1, "Too many things to follow for one");
    rows[30].x = 500;
    rows[2].x = 200;
    await nextRender();
    Assert.equal(kids().map(function(el) { return el.style.left; }).join(), rows.map(function(row) { return row.x; }).join());
    rows.splice(2, 1);
    rows.push({ x: 41 });
    await nextRender();
    rows[rows.length - 1].x = 42;
    await nextRender();
    Assert.equal(kids().map(function(el) { return el.style.left; }).join(), rows.map(function(row) { return row.x; }).join());
    box.removeFromParent();
    next();
});

Tests.registerAsync("Blocks : what throws is reported once it's an effect, and works again after", async function(next) {
    var user = BL_R.shallowRef({ at: { x: 3 } }), logged = [], error = console.error;
    var box = BlMount('<component name="x-bl-throws"><template><section :style="{ left: user.at.x }"></section></template>' +
        '<script setup>const props = defineProps({ user: Object });</script></component><x-bl-throws :user="user"></x-bl-throws>', { user: user });
    var el = BlKids(BlKids(box)[0])[0];

    Assert.equal(el.style.left, 3);
    console.error = function() { logged.push(Array.prototype.join.call(arguments, " ")); };
    try {
        user.value = {};
        await nextRender();
    } finally {
        console.error = error;
    }
    Assert(logged.length == 1 && /user\.at\.x/.test(logged[0]), "Reported : " + logged.join(" / "));
    user.value = { at: { x: 8 } };
    await nextRender();
    Assert.equal(el.style.left, 8);
    box.removeFromParent();
    next();
});

Tests.registerAsync("Blocks : a prop is the ref of its parent until a script sets it", async function(next) {
    var level = ref(1), inner, runs = 0;
    window.blSeen = function(props, scope) { inner = props; };
    var box = BlMount('<component name="x-bl-prop"><template><section :style="{ left: level }"></section></template>' +
        '<script setup>const props = defineProps({ level: Number, other: Number }); blSeen(props);</script></component>' +
        '<x-bl-prop :level="level" :other="level * 2"></x-bl-prop>', { level: level });
    var card = BlKids(box)[0], el = BlKids(card)[0];
    var stop = watchEffect(function() { runs++; return inner.level + inner.other; });

    Assert.equal(inner.level + "," + inner.other + "," + card.level, "1,2,1");
    level.value = 4;
    await nextRender();
    Assert.equal(inner.level + "," + inner.other + "," + el.style.left + "," + runs, "4,8,4,2");
    card.level = 9;
    card.other = 1;
    await nextRender();
    Assert.equal(inner.level + "," + inner.other + "," + el.style.left + "," + level.value, "9,1,9,4", "Set by a script");
    level.value = 5;
    await nextRender();
    Assert.equal(inner.level + "," + inner.other + "," + el.style.left, "5,10,5", "The parent has another value");
    stop();
    box.removeFromParent();
    delete window.blSeen;
    next();
});

Tests.registerAsync("Blocks : a n-if goes before what it holds is worked out", async function(next) {
    var user = BL_R.shallowRef({ name: "Ada" }), logged = [], error = console.error;
    var box = BlMount('<section><section n-if="user"><span>{{ user.name }}</span><section :style="{ width: user.name.length }"></section></section></section>', { user: user });

    console.error = function() { logged.push(Array.prototype.join.call(arguments, " ")); };
    try {
        user.value = null;
        await nextRender();
        user.value = { name: "Grace" };
        await nextRender();
    } finally {
        console.error = error;
    }
    Assert.equal(logged.join(), "");
    Assert.equal(BlText(BlKids(BlKids(box)[0])[0]), "Grace");
    box.removeFromParent();
    next();
});

Tests.registerAsync("Canvases out of the flow only move : the layout is the one Yoga would have", async function(next) {
    var box = BlMount('<section style="{ width: 200, height: 100 }"><section id="bl-a" style="{ position: \'relative\', width: 20, height: 10, left: 1, top: 2 }"><section id="bl-b" style="{ width: 5, height: 5, marginLeft: 3 }"></section></section></section>');
    var a = document.getElementById("bl-a"), b = document.getElementById("bl-b");
    var place = function(el) { var d = el.getDimensions(true); return [d.left, d.top, d.width, d.height].join(); };

    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    Assert.equal(place(a) + " " + place(b), "1,2,20,10 3,0,5,5");
    a.left = 30;
    a.top  = 40;
    Assert.equal(place(a), "30,40,20,10", "At once");
    a.width = 25;
    a.left  = 31;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    Assert.equal(place(a) + " " + place(b), "31,40,25,10 3,0,5,5");
    box.removeFromParent();
    next();
});
