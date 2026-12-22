/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* NML 2 templates (lib/Template.js) : {{ }}, :prop, @event, n-if, n-show, n-for, n-model, ref, <script setup> */

var TPL = require("Template");
var TR = require("Reactive");

/* Creates |nml| in a new container, with |vars| as scope */
function TplMount(nml, vars) {
    var box = new (require("Elements").element)({});
    document.canvas.add(box);
    TPL.withScope(vars || {}, function() {
        NML.CreateTree(nml, box);
    });
    return box;
}

/* The children of |el| that aren't anchors */
function TplKids(el) {
    return el.getChildren().filter(function(c) { return c.tagName != "comment" && !(c instanceof require("Elements").comment); });
}

function TplText(el) {
    return TplKids(el).map(function(c) { return c.nodeValue !== undefined ? c.nodeValue : TplKids(c).map(function(t) { return t.nodeValue; }).join(""); });
}

/* After the effects (they run in a microtask) */
function TplLater(fn) {
    setTimeout(fn, 0);
}

Tests.register("Template expressions : names, members, literals and what is not a name", function() {
    var ev = function(code, vars) { return TPL.evaluate(code, vars); };

    Assert.equal(ev("a + b * c", { a: 1, b: 2, c: 3 }), 7);
    /* A member is not a name of the scope */
    Assert.equal(ev("user.name", { name: "scope", user: { name: "member" } }), "member");
    Assert.equal(ev("user?.name", { name: "scope", user: { name: "member" } }), "member");
    Assert.equal(ev("{ name: 5 }.name", { name: "x" }), 5);
    /* Strings, template literals and their ${ } */
    Assert.equal(ev("'name' + \"name\"", { name: "x" }), "namename");
    Assert.equal(ev("`n ${name} ${ items.length + 1 } n`", { name: "x", items: [1, 2] }), "n x 3 n");
    Assert.equal(ev("`a${ `b${ name }` }`", { name: "x" }), "abx");
    /* Arrows and their parameters, shorthand properties, spread */
    Assert.equal(ev("items.map(x => x * k).join()", { k: 2, items: [1, 2, 3] }), "2,4,6");
    Assert.equal(ev("JSON.stringify({ a, b })", { a: 1, b: 2 }), "{\"a\":1,\"b\":2}");
    Assert.equal(ev("Math.max(...items)", { items: [3, 9, 4] }), 9);
    /* A ref is unwrapped, the scope wins over the global of the same name */
    Assert.equal(ev("count + 1", { count: TR.ref(4) }), 5);
    Assert.equal(ev("Math", { Math: "mine" }), "mine");
    Assert.equal(ev("typeof Math", {}), "object");
    /* A name that no scope has */
    Assert.equal(ev("missing", {}), undefined);
    Assert.equal(ev("typeof missing", {}), "undefined");
    /* Numbers, a division and a regular expression (read with the Proxy) */
    Assert.equal(ev("1e3 / a + 0x10 + 1.5", { a: 10 }), 117.5);
    Assert.equal(ev("/a+/.test(text)", { text: "baab" }), true);
    Assert.equal(ev("a / b / c", { a: 8, b: 2, c: 2 }), 2);
});

Tests.register("Template expressions : a computed that throws where a condition guards it", function() {
    var open = TR.ref(false);
    var data = TR.computed(function() {
        if (!open.value) throw new Error("not open");
        return 42;
    });
    Assert.equal(TPL.evaluate("open ? data : 0", { open: open, data: data }), 0);
    open.value = true;
    Assert.equal(TPL.evaluate("open ? data : 0", { open: open, data: data }), 42);
});

Tests.registerAsync("Template {{ }} in text follows refs", function(next) {
    var name = TR.ref("Ada");
    var box = TplMount('<span>Hello {{ name }}, {{ 1 + 2 }}!</span>', { name: name });
    var text = TplKids(TplKids(box)[0])[0];
    Assert.equal(text.nodeValue, "Hello Ada, 3!");
    name.value = "Grace";
    TplLater(function() {
        Assert.equal(text.nodeValue, "Hello Grace, 3!");
        box.removeFromParent();
        next();
    });
}, 2000);

Tests.registerAsync("Template :prop on a style key, a property and a <ui-*> prop", function(next) {
    var w = TR.ref(40);
    var label = TR.ref("Save");
    var box = TplMount('<section :width="w * 2" :opacity="0.5"></section><ui-button :label="label"></ui-button>',
                       { w: w, label: label });
    var kids = TplKids(box);
    Assert.equal(kids[0].style.width, 80);
    Assert.equal(kids[1].label, "Save");
    w.value = 50;
    label.value = "Saved";
    TplLater(function() {
        Assert.equal(kids[0].style.width, 100);
        Assert.equal(kids[1].label, "Saved");
        box.removeFromParent();
        next();
    });
}, 2000);

Tests.registerAsync("Template @event : expression, handler, $event, .once", function(next) {
    var count = TR.ref(0);
    var got = [];
    var box = TplMount('<section @ping="count++" @pong="onPong" @tick.once="got.push($event.n)"></section>',
                       { count: count, got: got, onPong: function(e) { got.push("pong " + e.n); } });
    var el = TplKids(box)[0];
    el.emit("ping", {});
    el.emit("ping", {});
    el.emit("pong", { n: 7 });
    el.emit("tick", { n: 1 });
    el.emit("tick", { n: 2 });
    Assert.equal(count.value, 2, "count++ sets the ref");
    Assert.equal(JSON.stringify(got), JSON.stringify(["pong 7", 1]));
    box.removeFromParent();
    next();
}, 2000);

Tests.registerAsync("Template n-if / n-else-if / n-else, n-show", function(next) {
    var n = TR.ref(0);
    var visible = TR.ref(true);
    var box = TplMount('<span n-if="n == 0">zero</span><span n-else-if="n == 1">one</span><span n-else>many {{ n }}</span>' +
                       '<section n-show="visible"></section>', { n: n, visible: visible });
    Assert.equal(JSON.stringify(TplText(box).slice(0, 1)), JSON.stringify(["zero"]));
    var shown = TplKids(box)[1];
    Assert.notEqual(shown.style.display, "none");
    n.value = 1;
    visible.value = false;
    TplLater(function() {
        Assert.equal(TplText(box)[0], "one");
        Assert.equal(TplKids(box)[1], shown, "n-show keeps the element");
        Assert.equal(shown.style.display, "none", "n-show sets style.display");
        visible.value = true;
        TplLater(function() {
            Assert.notEqual(shown.style.display, "none", "and gives it back");
        });
        n.value = 5;
        TplLater(function() {
            var many = TplKids(box)[0];
            Assert.equal(TplText(box)[0], "many 5");
            n.value = 6;
            TplLater(function() {
                Assert.equal(TplKids(box)[0], many, "the same branch is kept");
                Assert.equal(TplText(box)[0], "many 6");
                box.removeFromParent();
                next();
            });
        });
    });
}, 2000);

Tests.registerAsync("Template anchors are not in getChildren() and nextRender() waits for the rows", function(next) {
    var items = TR.ref([]);
    var box = TplMount('<span n-for="i in items" :key="i">{{ i }}</span><span n-if="items.length">tail</span>', { items: items });
    items.value = ["a", "b"];
    nextRender(function() {
        var kids = box.getChildren();
        Assert.equal(kids.every(function(c) { return !(c instanceof require("Elements").comment); }), true, "no anchor listed");
        Assert.equal(kids.length, 3, "two rows and the branch");
        box.removeFromParent();
        next();
    });
}, 2000);

Tests.registerAsync("Template n-model on a nested path, watch([a, b]) and ui-toggle {active}", function(next) {
    var form = TR.reactive({ user: { name: "Ada" } });
    var on = TR.ref(false);
    var box = TplMount('<ui-input n-model="form.user.name"></ui-input><ui-toggle @input="on = $event.active">T</ui-toggle>',
                       { form: form, on: on });
    TplLater(function() {
        var kids = TplKids(box);
        Assert.equal(kids[0].value, "Ada", "the value is shown");
        kids[0].emit("input", { value: "Grace" });
        Assert.equal(form.user.name, "Grace", "written back to the nested path");
        kids[1].emit("input", { active: true });
        Assert.equal(on.value, true, "$event.active of the toggle");
        var a = TR.ref(1), b = TR.ref(1), runs = 0;
        TR.watch([a, b], function() { runs++; });
        a.value = 2;
        b.value = 2;
        TplLater(function() {
            Assert.equal(runs >= 1, true, "watch([a, b]) runs when one changes");
            box.removeFromParent();
            next();
        });
    });
}, 2000);

Tests.registerAsync("Template <ui-sheet> keeps the n-for rows of its body", function(next) {
    var items = TR.ref(["a", "b"]);
    var box = TplMount('<ui-sheet title="List"><span n-for="i in items" :key="i">{{ i }}</span></ui-sheet>', { items: items });
    TplLater(function() {
        var sheet = TplKids(box)[0];
        Assert.equal(sheet._body.getChildren().filter(function(c) { return c.nodeName != "comment"; }).length, 2, "rows in the body");
        items.value = ["a", "b", "c"];
        TplLater(function() {
            Assert.equal(sheet._body.getChildren().filter(function(c) { return c.nodeName != "comment"; }).length, 3, "a row added later joins the body");
            box.removeFromParent();
            next();
        });
    });
}, 2000);

Tests.registerAsync("Template n-if stops the bindings of a removed branch", function(next) {
    var on = TR.ref(true);
    var runs = 0;
    var label = TR.ref("a");
    var box = TplMount('<span n-if="on">{{ track(label) }}</span>',
                       { on: on, label: label, track: function(l) { runs++; return l; } });
    Assert.equal(runs, 1);
    on.value = false;
    TplLater(function() {
        label.value = "b";
        TplLater(function() {
            Assert.equal(runs, 1, "no run after the branch is gone");
            box.removeFromParent();
            next();
        });
    });
}, 2000);

Tests.registerAsync("Template n-for keyed : reuses, moves, adds and removes", function(next) {
    var list = TR.reactive([{ id: 1, t: "a" }, { id: 2, t: "b" }, { id: 3, t: "c" }]);
    var box = TplMount('<span n-for="(item, i) in list" :key="item.id">{{ i }}:{{ item.t }}</span>', { list: list });
    Assert.equal(TplText(box).join(","), "0:a,1:b,2:c");
    var els = TplKids(box);
    list.reverse();
    TplLater(function() {
        Assert.equal(TplText(box).join(","), "0:c,1:b,2:a");
        var now = TplKids(box);
        Assert.equal(now[0], els[2], "c reused");
        Assert.equal(now[2], els[0], "a reused");
        list.splice(1, 1);
        list.push({ id: 4, t: "d" });
        list[0].t = "C";
        TplLater(function() {
            Assert.equal(TplText(box).join(","), "0:C,1:a,2:d");
            Assert.equal(TplKids(box)[1], els[0], "a still the same element");
            box.removeFromParent();
            next();
        });
    });
}, 2000);

Tests.registerAsync("Template n-for of a number and nested in an element", function(next) {
    var n = TR.ref(3);
    var box = TplMount('<section><span n-for="k in n">{{ k }}</span><span>end</span></section>', { n: n });
    var section = TplKids(box)[0];
    Assert.equal(TplText(section).join(","), "1,2,3,end");
    n.value = 1;
    TplLater(function() {
        Assert.equal(TplText(section).join(","), "1,end");
        box.removeFromParent();
        next();
    });
}, 2000);

Tests.registerAsync("Template n-model on <ui-input> and <ui-switch>", function(next) {
    var text = TR.ref("hi");
    var state = TR.reactive({ on: false });
    var box = TplMount('<ui-input n-model="text"></ui-input><ui-switch n-model="state.on"></ui-switch>',
                       { text: text, state: state });
    var input = TplKids(box)[0], sw = TplKids(box)[1];
    Assert.equal(input.value, "hi", "ref -> input");
    input.selectAll();
    input.onText("hello");
    Assert.equal(text.value, "hello", "input -> ref");
    sw.emit("input", { checked: true });
    Assert.equal(state.on, true, "switch -> store");
    text.value = "bye";
    TplLater(function() {
        Assert.equal(input.value, "bye", "ref -> input again");
        box.removeFromParent();
        next();
    });
}, 2000);

Tests.registerAsync("Template <script setup> gives its names to the template", function(next) {
    var box = TplMount(
        '<script setup>\n' +
        '    const count = ref(1);\n' +
        '    let label = "n";\n' +
        '    function inc(by) { count.value += by || 1; }\n' +
        '    const { unused } = {};\n' +
        '</script>' +
        '<span @bump="inc(2)">{{ label }}={{ count }}</span>');
    var span = TplKids(box)[0];
    Assert.equal(TplText(box)[0], "n=1");
    span.emit("bump", {});
    TplLater(function() {
        Assert.equal(TplText(box)[0], "n=3");
        Assert.equal(JSON.stringify(TPL.topLevelNames("const a = 1, b = f(x, y); let c; function d() { const e = 1; } class F {}")),
                     JSON.stringify(["a", "b", "c", "d", "F"]));
        box.removeFromParent();
        next();
    });
}, 2000);

Tests.registerAsync("Template <script setup> gives what it destructures", function(next) {
    var names = (code) => TPL.topLevelNames(code).sort().join(" ");

    Assert.equal(names("const { a, b: c, d = f(1, 2), e: { g, h: [i] }, ...j } = o, k = { l: 1 };"), "a c d g i j k", "an object");
    Assert.equal(names("let [m, , n = [1, 2], ...o] = list; const p = 1, { q } = r;"), "m n o p q", "a list, and after a comma");
    Assert.equal(names("const s = { t, u }; f({ v }); [w] = x; if (y) { const { z } = y; }"), "s", "what declares nothing");

    var box = TplMount('<script setup>\n    const { title, note } = { title: "one", note: "two" };\n</script><span>{{ title }} {{ note }}</span>', {});

    TplLater(function() {
        try {
            Assert.equal(box.firstChild.innerText || box.getChildren()[0].getChildren()[0].nodeValue, "one two", "in the template");
        } finally {
            box.removeFromParent();
        }
        next();
    });
});

Tests.registerAsync("Template <script setup> sees the enclosing scope, the globals and what it shadows", function(next) {
    var base = TR.ref(10);
    var box = TplMount(
        '<script setup>\n' +
        '    const root = Math.sqrt(16) + base.value + offset;\n' +
        '    function later() { return Math.max(1, 2) + offset; }\n' +
        '</script>' +
        '<span>{{ root }} {{ later() }}</span>', { base: base, offset: 1000 });
    Assert.equal(TplText(box)[0], "1014 1002");
    box.removeFromParent();

    /* A name the setup declares itself hides the one of the scope */
    var box3 = TplMount('<script setup>\n    const shadow = (function() { const offset = 100; return offset + 1; })();\n</script><span>{{ shadow }}</span>', { offset: 1000 });
    Assert.equal(TplText(box3)[0], "101");
    box3.removeFromParent();

    /* A setup that assigns a name of the enclosing scope writes to it */
    var vars = { total: 1 };
    var box2 = TplMount('<script setup>\n    total = total + 41;\n    const seen = total;\n</script><span>{{ seen }}</span>', vars);
    Assert.equal(vars.total, 42);
    Assert.equal(TplText(box2)[0], "42");
    box2.removeFromParent();
    next();
}, 2000);

Tests.registerAsync("Template removing an element stops the bindings of its subtree", function(next) {
    var x = TR.ref(1);
    var runs = 0;
    var box = TplMount('<section><span n-for="k in 3">{{ track(x) }}</span></section>',
                       { x: x, track: function(v) { runs++; return v; } });
    Assert.equal(runs, 3);
    box.removeFromParent();
    x.value = 2;
    TplLater(function() {
        Assert.equal(runs, 3, "no run after the removal");
        next();
    });
}, 2000);

Tests.registerAsync("Template ref= sets a ref to the element", function(next) {
    var target = TR.ref(null);
    var box = TplMount('<section ref="target" id="tpl-ref"></section>', { target: target });
    Assert.equal(target.value, TplKids(box)[0]);
    box.removeFromParent();
    next();
}, 2000);

Tests.registerAsync("Template <template n-if> groups elements", async function(next) {
    var on = TR.ref(true), more = TR.ref(false), list = TR.ref([1, 2]);
    var box = TplMount('<section><span>first</span><template n-if="on"><span>a</span><template n-if="more"><span>b</span></template>' +
                       '<template n-for="i in list"><span>{{ i }}</span></template></template><span n-else>none</span><span>last</span></section>',
                       { on: on, more: more, list: list });
    var texts = () => TplText(TplKids(box)[0]).join();

    Assert.equal(texts(), "first,a,1,2,last");
    more.value = true;
    list.value = [1, 2, 3];
    await TR.nextTick();
    Assert.equal(texts(), "first,a,b,1,2,3,last");
    on.value = false;
    await TR.nextTick();
    Assert.equal(texts(), "first,none,last");
    on.value = true;
    await TR.nextTick();
    Assert.equal(texts(), "first,a,b,1,2,3,last");
    box.removeFromParent();
    next();
}, 2000);

Tests.registerAsync("Template :style only sets what changed", async function(next) {
    var look = TR.ref({ width: 40, opacity: 1 });
    var box = TplMount('<section><section :style="look"></section></section>', { look: look });
    var el = TplKids(TplKids(box)[0])[0];

    el.style.opacity = 0.5;             /* As an animation does */
    look.value = { width: 60, opacity: 1 };
    await TR.nextTick();
    Assert.equal(el.style.width + " " + el.style.opacity, "60 0.5");
    look.value = { width: 60, opacity: 0.8 };
    await TR.nextTick();
    Assert.equal(Math.round(el.style.opacity * 10), 8);
    box.removeFromParent();
    next();
}, 2000);

Tests.registerAsync("Template :style forgets what its object hasn't anymore", async function(next) {
    var look = TR.ref({ width: 50, height: 20, opacity: 0.5, backgroundColor: "#ff0000", left: 30, position: "relative", flexGrow: 1 });
    var box = TplMount('<section style="width: 300; height: 300; alignItems: \'flex-start\'"><section :style="look" class="h-8"><section style="width: 80; height: 10"></section></section></section>', { look: look });
    var el = TplKids(TplKids(box)[0])[0];
    var size = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
        var d = el.getDimensions();
        done([d.width, d.height, Math.round(el.opacity * 10) / 10, el.style.backgroundColor, el.position].join(" "));
    })));
    var first = await size();
    look.value = { opacity: 0.8 };
    await TR.nextTick();
    var second = await size();
    look.value = null;
    await TR.nextTick();
    var third = await size();
    look.value = { width: 60 };
    await TR.nextTick();
    var last = await size();
    box.removeFromParent();
    Assert.strictEqual(first, "50 20 0.5 #ff0000 relative");
    Assert.strictEqual(second, "80 32 0.8  default", "its content, its class, and nothing painted");
    Assert.strictEqual(third, "80 32 1  default");
    Assert.strictEqual(last, "60 32 1  default");
    next();
}, 4000);

Tests.registerAsync("Template ref= of a ref that has an array collects the rows of a n-for", async function(next) {
    var rows = TR.ref([]), list = TR.ref(["a", "b", "c"]);
    var box = TplMount('<section n-for="id in list" :key="id" ref="rows" :id="id"></section>', { rows: rows, list: list });
    var ids = () => rows.value.map((el) => el.id).join(" ");
    var all = ids();

    list.value = ["a", "c", "d"];
    await TR.nextTick();
    var changed = ids();
    box.removeFromParent();
    var after = rows.value.length;
    Assert.strictEqual(all, "a b c");
    Assert.strictEqual(changed, "a c d", "the one that went left it, the new one came");
    Assert.strictEqual(after, 0, "nothing once they are removed");
    next();
}, 2000);

Tests.register("Template an import only the template uses is kept in a TypeScript setup", function() {
    var js = Nidium.stripTypes('import { ITEMS, type Item } from "./items.ts";', "card.nts?setup");
    Assert.ok(js.includes("ITEMS") && !js.includes("type Item"), js);
    Assert.ok(!Nidium.stripTypes('import { ITEMS } from "./items.ts";', "mod.ts").includes("ITEMS"), "a module drops it");
});

Tests.registerAsync("Template NML 1 trees don't go through the templates", function(next) {
    Assert.equal(TPL.handles([{ type: "section", attributes: { class: "a", "on:click": "x()" }, children: [] },
                              { type: "textNode", text: "plain" }]), false);
    Assert.equal(TPL.handles([{ type: "textNode", text: "{{ a }}" }]), true);
    Assert.equal(TPL.handles([{ type: "span", attributes: { ":width": "1" } }]), true);
    next();
}, 2000);

Tests.registerAsync("Template n-for of 10 000 rows : create, reverse, remove half", function(next) {
    var items = [];
    for (var i = 0; i < 10000; i++) items.push({ id: i, t: "row " + i });
    var list = TR.ref(items);
    var t0 = Date.now();
    var box = TplMount('<span n-for="item in list" :key="item.id">{{ item.t }}</span>', { list: list });
    var tCreate = Date.now() - t0;
    Assert.equal(TplKids(box).length, 10000);
    requestAnimationFrame(function() {
    var tFrame = Date.now() - t0;

    t0 = Date.now();
    var moves0 = TPL.stats.moves;
    list.value = items.slice().reverse();
    TplLater(function() {
        var tReverse = Date.now() - t0;
        var movesReverse = TPL.stats.moves - moves0;
        var kids = TplKids(box);
        Assert.equal(kids[0].getChildren()[0].nodeValue, "row 9999");
        Assert.equal(movesReverse, 9999, "a reverse moves n - 1 rows");

        /* The last row first : one move */
        var arr = list.value.slice();
        arr.unshift(arr.pop());
        moves0 = TPL.stats.moves;
        t0 = Date.now();
        list.value = arr;
        TplLater(function() {
        var tMove = Date.now() - t0;
        var movesOne = TPL.stats.moves - moves0;
        Assert.equal(movesOne, 1, "one row moved");
        Assert.equal(TplKids(box)[0].getChildren()[0].nodeValue, "row 0");
        t0 = Date.now();
        list.value = list.value.filter(function(it) { return it.id % 2 == 0; });
        TplLater(function() {
            var tHalf = Date.now() - t0;
            Assert.equal(TplKids(box).length, 5000);
            t0 = Date.now();
            box.removeFromParent();
            var tRemove = Date.now() - t0;
            console.log("[Template perf] 10000 rows : create " + tCreate + " ms (first frame after " + tFrame +
                        " ms), reverse " + tReverse + " ms (" + movesReverse + " moves), last row first " + tMove +
                        " ms (" + movesOne + " move), remove half " + tHalf + " ms, remove all " + tRemove + " ms");
            next();
        });
        });
    });
    });
}, 30000);

/* {{{ Components (<component name="x-...">, .nc) */

Tests.register("Inspector observes and traps a single SFC ref without evaluating computed values", function() {
    const box = TplMount(
        '<component name="x-signal-test">' +
        '<template><span>{{ count }}</span></template>' +
        '<script setup>const count = ref(3); const lazy = computed(() => count.value * 2);</script>' +
        '</component><x-signal-test/>'
    );
    try {
        const host = TplKids(box)[0];
        const read = () => TPL.inspectComponent(TplKids(host)[0]).signals;
        const write = n => TPL.inspectComponent(host, { key: "count", value: String(n) });
        Assert.equal(read().find(s => s.key === "lazy").value, "(lazy)");
        Assert.equal(TPL.breakOnWrite(host, "lazy"), null);
        const armed = TPL.breakOnWrite(host, "count");
        write(3);
        Assert(armed(false), "same value must not trip the breakpoint");
        write(4);
        Assert(!armed(false), "first change disarms");
        write(5);
        Assert.equal(read().find(s => s.key === "count").value, "5");
        const cancel = TPL.breakOnWrite(host, "count");
        Assert(cancel(true) && !cancel(false), "disarmed manually");
    } finally { box.removeFromParent(); }
});

Tests.registerAsync("Template component : props from attributes and :prop, typed and reactive", function(next) {
    var name = TR.ref("x");
    var n = TR.ref(5);
    var box = TplMount(
        '<component name="x-t-badge">' +
        '  <template><span>{{ label }}:{{ twice }}:{{ big ? "B" : "s" }}</span></template>' +
        '  <script setup>' +
        '    const props = defineProps({ label: String, count: { type: Number, default: 1 }, big: Boolean });' +
        '    const twice = computed(() => props.count * 2);' +
        '  </script>' +
        '</component>' +
        '<x-t-badge label="a" count="3" big></x-t-badge>' +
        '<x-t-badge :label="name" :count="n"></x-t-badge>', { name: name, n: n });
    var hosts = TplKids(box);
    Assert.equal(hosts.length, 2);
    Assert.equal(hosts[0].count, 3, "attribute converted to a Number");
    Assert.equal(hosts[0].big, true, "a Boolean attribute");
    Assert.equal(TplText(hosts[0])[0], "a:6:B");
    Assert.equal(TplText(hosts[1])[0], "x:10:s");
    n.value = 7;
    TplLater(function() {
        Assert.equal(TplText(hosts[1])[0], "x:14:s", ":count follows the parent");
        hosts[0].count = 10;
        TplLater(function() {
            Assert.equal(TplText(hosts[0])[0], "a:20:B", "a prop set on the element");
            /* Created from JS : rendered after the constructor */
            var js = require("Elements").Create("x-t-badge", { label: "js" });
            box.add(js);
            TplLater(function() {
                Assert.equal(TplText(js)[0], "js:2:s");
                box.removeFromParent();
                next();
            });
        });
    });
}, 3000);

Tests.registerAsync("Template component : emit() and @event, setup reads the bound props", function(next) {
    var last = TR.ref(null);
    var box = TplMount(
        '<component name="x-t-counter">' +
        '  <template><ui-button @press="inc()">{{ value }}</ui-button></template>' +
        '  <script setup>' +
        '    const props = defineProps({ start: { type: Number, default: 0 } });' +
        '    const emit = defineEmits(["bump"]);' +
        '    const value = ref(props.start);' +
        '    function inc() { value.value++; emit("bump", value.value); }' +
        '  </script>' +
        '</component>' +
        '<x-t-counter :start="5" @bump="last = $event"></x-t-counter>', { last: last });
    var host = TplKids(box)[0];
    var button = TplKids(host)[0];
    Assert.equal(button.label, "5", "the setup saw :start");
    button.emit("press", {});
    TplLater(function() {
        Assert.equal(last.value, 6, "$event is the payload");
        Assert.equal(button.label, "6");
        box.removeFromParent();
        next();
    });
}, 3000);

Tests.registerAsync("Template component : onMounted, onUnmounted, the effects stop", function(next) {
    var log = [];
    var on = TR.ref(true);
    var tick = TR.ref(0);
    var box = TplMount(
        '<component name="x-t-life">' +
        '  <template><span>life</span></template>' +
        '  <script setup>' +
        '    onMounted(() => log.push("mounted " + $el.tagName));' +
        '    onUnmounted(() => log.push("unmounted"));' +
        '    watchEffect(() => log.push("tick " + tick.value));' +
        '  </script>' +
        '</component>' +
        '<x-t-life n-if="on"></x-t-life>', { log: log, on: on, tick: tick });
    TplLater(function() {
        Assert.equal(log.join(","), "tick 0,mounted x-t-life");
        tick.value = 1;
        TplLater(function() {
            on.value = false;
            TplLater(function() {
                Assert.equal(log.join(","), "tick 0,mounted x-t-life,tick 1,unmounted");
                tick.value = 2;
                TplLater(function() {
                    Assert.equal(log.length, 4, "no effect after the unmount");
                    box.removeFromParent();
                    next();
                });
            });
        });
    });
}, 3000);

Tests.registerAsync("Template component : default, named, fallback and scoped slots", function(next) {
    var who = TR.ref("Ada");
    var items = TR.reactive(["a", "b"]);
    var box = TplMount(
        '<component name="x-t-card">' +
        '  <template>' +
        '    <section><slot name="header"><span>no header</span></slot></section>' +
        '    <section><slot></slot></section>' +
        '    <section n-if="$slots.footer"><slot name="footer"></slot></section>' +
        '    <section><span n-for="it in items" :key="it"><slot name="row" :item="it" :up="it.toUpperCase()"></slot></span></section>' +
        '  </template>' +
        '  <script setup>const props = defineProps({ items: { type: Array, default: () => [] } });</script>' +
        '</component>' +
        '<x-t-card :items="items">' +
        '  <span n-slot:header>Title {{ who }}</span>' +
        '  <span>body {{ who }}</span>' +
        '  <template n-slot:row="{ item, up }"><span>{{ item }}-{{ up }}</span></template>' +
        '</x-t-card>' +
        '<x-t-card></x-t-card>', { who: who, items: items });
    var cards = TplKids(box);
    var s1 = TplKids(cards[0]), s2 = TplKids(cards[1]);
    Assert.equal(s1.length, 3, "no footer section");
    Assert.equal(TplText(s1[0])[0], "Title Ada");
    Assert.equal(TplText(s1[1])[0], "body Ada");
    Assert.equal(TplKids(s1[2]).map(function(r) { return TplText(r)[0]; }).join(","), "a-A,b-B");
    Assert.equal(TplText(s2[0])[0], "no header", "fallback");
    Assert.equal(TplKids(s2[1]).length, 0);
    who.value = "Bob";
    items.push("c");
    TplLater(function() {
        Assert.equal(TplText(s1[0])[0], "Title Bob", "slot content follows the scope of the parent");
        Assert.equal(TplKids(s1[2]).map(function(r) { return TplText(r)[0]; }).join(","), "a-A,b-B,c-C");
        box.removeFromParent();
        next();
    });
}, 3000);

Tests.register("Template component : scoped <nss> and :host", function() {
    var box = TplMount(
        '<component name="x-t-styled">' +
        '  <nss>":host": { width: 77 }, tpill: { height: 33 }</nss>' +
        '  <template><section class="tpill"></section></template>' +
        '  <script setup></script>' +
        '</component>' +
        '<x-t-styled></x-t-styled><section class="tpill"></section>');
    var kids = TplKids(box);
    Assert.equal(kids[0].style.width, 77, ":host");
    Assert.equal(TplKids(kids[0])[0].style.height, 33, "a class of the component");
    Assert.notEqual(kids[1].style.height, 33, "not outside the component");
    box.removeFromParent();
});

Tests.registerAsync("Template n-for moves the fewest rows (longest increasing subsequence)", function(next) {
    var list = TR.ref([1, 2, 3, 4, 5, 6]);
    var box = TplMount('<span n-for="n in list" :key="n">{{ n }}</span>', { list: list });
    var m = TPL.stats.moves;
    list.value = [6, 1, 2, 3, 4, 5];
    TplLater(function() {
        Assert.equal(TplText(box).join(""), "612345");
        Assert.equal(TPL.stats.moves - m, 1, "last to first : 1 move");
        m = TPL.stats.moves;
        list.value = [6, 4, 2, 3, 1, 5];
        TplLater(function() {
            Assert.equal(TplText(box).join(""), "642315");
            Assert.equal(TPL.stats.moves - m, 2, "a swap : 2 moves");
            m = TPL.stats.moves;
            list.value = [1, 2, 3, 4, 5, 6];
            TplLater(function() {
                Assert.equal(TplText(box).join(""), "123456");
                Assert.equal(TPL.stats.moves - m, 3, "642315 to 123456 : 3 moves (2 3 5 stay)");
                m = TPL.stats.moves;
                list.value = [6, 5, 4, 3, 2, 1];
                TplLater(function() {
                    Assert.equal(TplText(box).join(""), "654321");
                    Assert.equal(TPL.stats.moves - m, 5, "a reverse : n - 1 moves");
                    box.removeFromParent();
                    next();
                });
            });
        });
    });
}, 3000);

Tests.register("Template <script setup> after the elements of its level (as in <application>)", function() {
    var box = TplMount('<span>{{ greet }}</span><script setup>const greet = (1 < 2 && who) ? "hi " + who : "no";</script>', { who: "x" });
    Assert.equal(TplText(TplKids(box)[0])[0], "hi x");
    box.removeFromParent();
});

Tests.register("Template component in a .nc file : <component src> and require()", function() {
    var box = TplMount('<component src="Template/x-t-item.nc"></component><x-t-item label="file" :done="true"></x-t-item>');
    var host = TplKids(box)[0];
    Assert.equal(host.tagName, "x-t-item");
    Assert.equal(TplText(TplKids(host)[0]).join(""), "[x] file");
    var cls = require("./Template/x-t-item.nc");
    Assert.equal(cls, require("Elements")["x-t-item"]);
    box.removeFromParent();
});

/* }}} */

/* The forms with an empty value, from before the attributes without value */
Tests.registerAsync("Template attributes with an empty value : setup=\"\", n-else=\"\", n-slot:x=\"\"", function(next) {
    var box = TplMount(
        '<component name="x-t-compat"><template><slot name="x"><span>none</span></slot></template><script setup=""></script></component>' +
        '<script setup="">const flag = ref(false);</script>' +
        '<span n-if="flag">yes</span><span n-else="">no</span>' +
        '<x-t-compat><span n-slot:x="">given</span></x-t-compat>');
    var kids = TplKids(box);
    Assert.equal(TplText(kids[0])[0], "no");
    Assert.equal(TplText(kids[1])[0], "given");
    box.removeFromParent();
    next();
}, 2000);

Tests.registerAsync("Template component : n-model (value + input), comments in defineProps()", function(next) {
    var text = TR.ref("a");
    var box = TplMount(
        '<component name="x-t-model">' +
        '  <template><span>{{ value }}</span></template>' +
        '  <script setup>' +
        '    const props = defineProps({\n' +
        '        value: String,   // isn\'t a "string" (a quote in a comment)\n' +
        '        n: { type: Number, default: 4 } /* (another) */\n' +
        '    });\n' +
        '    defineExpose({ type(v) { emit("input", { value: v }); } });' +
        '  </script>' +
        '</component>' +
        '<x-t-model n-model="text"></x-t-model>', { text: text });
    var host = TplKids(box)[0];
    Assert.equal(host.n, 4, "defineProps() read with its comments");
    Assert.equal(TplText(host)[0], "a");
    host.type("b");
    TplLater(function() {
        Assert.equal(text.value, "b", "n-model gets the value emitted");
        Assert.equal(TplText(host)[0], "b");
        box.removeFromParent();
        next();
    });
}, 3000);

/* What the compiled expressions and setups must keep of with (Proxy) */
Tests.register("Template expressions : a write reaches the scope", function() {
    var vars = { a: 1, b: 2, n: 5, ref: TR.ref(1), total: 0 };
    Assert.equal(TPL.evaluate("total = a + b", vars), 3);
    Assert.equal(vars.total, 3, "An assignment");
    TPL.evaluate("n++", vars);
    Assert.equal(vars.n, 6, "++");
    TPL.evaluate("--n", vars);
    Assert.equal(vars.n, 5, "--");
    TPL.evaluate("n += 10", vars);
    Assert.equal(vars.n, 15, "A compound assignment");
    TPL.evaluate("n >>= 1", vars);
    Assert.equal(vars.n, 7, ">>=");
    TPL.evaluate("ref = 9", vars);
    Assert.equal(vars.ref.value, 9, "The value of a ref");
    /* Comparisons and arrows are not writes */
    var before = TPL._stats.fast;
    Assert.equal(TPL.evaluate("a == 1 && b >= 2 && a <= b && a != b && a !== b && a === 1", vars), true);
    Assert.equal(TPL.evaluate("[1].map(x => x + a)[0]", vars), 2);
    Assert.equal(TPL._stats.fast - before, 2, "Both on the fast path");
});

Tests.register("Template expressions : a name nobody has is still an error, arrows and keys are not names", function() {
    var logged = [];
    var error = console.error;
    console.error = function() { logged.push(Array.prototype.join.call(arguments, " ")); };
    try {
        Assert.equal(TPL.evaluate("typo + 1", { a: 1 }), undefined);
    } finally {
        console.error = error;
    }
    Assert.equal(logged.length, 1, "The typo is logged");
    Assert(/typo is not defined/.test(logged[0]), logged[0]);

    var stats = TPL._stats;
    var fast = stats.fast, slow = stats.slow;
    Assert.equal(TPL.evaluate("items.map(x => x * k).join()", { k: 2, items: [1, 2, 3] }), "2,4,6");
    Assert.equal(TPL.evaluate("items.reduce((s, x) => s + x, 0)", { items: [1, 2, 3] }), 6);
    Assert.equal(JSON.stringify(TPL.evaluate("({ a: 1, b: k, c })", { k: 2, c: 3 })), '{"a":1,"b":2,"c":3}');
    Assert.equal(TPL.evaluate("ok ? { a: 1 }.a : 2", { ok: true }), 1);
    Assert.equal(stats.slow - slow, 0, "No Proxy for arrow functions and object literals");
    Assert.equal(stats.fast - fast, 4);
});

Tests.register("Template expressions : a scope variable named $g or $s", function() {
    Assert.equal(TPL.evaluate("$g + $s", { $g: 1, $s: 2 }), 3);
});

Tests.registerAsync("Template bindings : the names of a scope, whatever they are and whatever they have", async function(next) {
    var late = computed(function() { if (!ready.value) throw new Error("not ready"); return "late"; });
    var ready = ref(false), vars = { $h: "h", $r: ref("r"), $v: 1, $e: 2, plain: 1, ready: ready, late: late };
    var box = TplMount('<section>' +
        '<span :title="$h + $r + $v + $e">x</span>' +
        '<span :title="ready ? late : \'waits\'">x</span>' +
        '<span :title="plain + Math.max(1, 2)">x</span></section>', vars);
    var titles = () => box.getChildren()[0].getChildren().map((span) => span.title).join();

    Assert.equal(titles(), "hr12,waits,3");
    vars.$r.value = "s";
    ready.value = true;
    await nextRender();
    Assert.equal(titles(), "hs12,late,3");
    box.removeFromParent();
    next();
});

Tests.registerAsync("Template :style as an object literal sets what changed, by the names it has", async function(next) {
    var x = ref(5), color = ref("red"), wide = ref(false), sets = 0;
    var box = TplMount('<section>' +
        '<section :style="{ left: x, \'backgroundColor\': color, width: 10 }"></section>' +
        '<section :style="{ left: x, ...(wide ? { width: 40 } : {}) }"></section>' +
        '<section :style="{ narrow, large }[wide ? \'large\' : \'narrow\']"></section></section>',
        { x: x, color: color, wide: wide, narrow: { width: 1, height: 3 }, large: { width: 2 } });
    var parts = box.getChildren()[0].getChildren();
    var look = () => parts.map((part) => [part.style.left, part.style.width].join(":")).join();

    Assert.equal(look(), "5:10,5:,:1");
    Assert.equal(parts[0].style.backgroundColor, "red");

    /* What a script gives the element stays while its property doesn't change */
    parts[0].style.width = 30;
    x.value = 7;
    await nextRender();
    Assert.equal(parts[0].style.left + ":" + parts[0].style.width, "7:30");
    color.value = "blue";
    x.value = 8;
    wide.value = true;
    await nextRender();
    Assert.equal(parts[0].style.left + ":" + parts[0].style.backgroundColor, "8:blue");
    Assert.equal(parts[1].style.width + ":" + parts[2].style.width, "40:2");
    wide.value = false;
    await nextRender();
    Assert(parts[1].style.width != 40, "the property that is gone");
    Assert.equal(parts[2].style.width + ":" + parts[2].style.height, "1:3");
    box.removeFromParent();
    next();
});

Tests.registerAsync("Template <script setup> keeps with() for what it writes through a pattern, and for primitives", function(next) {
    var stats = TPL._stats;
    var run = function(vars, code) {
        var slow = stats.setupSlow, fast = stats.setupFast;
        var box = TplMount('<script setup>\n' + code + '\n</script><span>x</span>', vars);
        var path = stats.setupSlow > slow ? "slow" : stats.setupFast > fast ? "fast" : "none";
        box.removeFromParent();
        return path;
    };

    /* An object of the scope: the fast path */
    Assert.equal(run({ cfg: { a: 1 } }, "const v = cfg.a + Math.abs(-1);"), "fast");

    /* Destructuring assignments */
    var v = { a: 1, b: 2 };
    Assert.equal(run(v, "[a, b] = [b, a];"), "slow");
    Assert.equal(v.a + "," + v.b, "2,1", "Swapped in the scope");
    var o = { a: 1, src: { a: 7 } };
    Assert.equal(run(o, "({ a } = src);"), "slow");
    Assert.equal(o.a, 7);
    var l = { item: 0, list: [4, 5] };
    Assert.equal(run(l, "for (item of list) {}"), "slow");
    Assert.equal(l.item, 5, "for (name of ...)");
    var k = { key: "", map: { x: 1, y: 2 } };
    Assert.equal(run(k, "for (key in map) {}"), "slow");
    Assert.equal(k.key, "y");
    /* Declarations and index writes are not patterns */
    Assert.equal(run({ list: [1], n: {} }, "const [first] = list; const { z } = n; list[0] = 3;"), "fast");

    /* A primitive that something replaces later: with() reads it at each call */
    var vars = { count: 1 };
    var box = TplMount('<script setup>\n    globalThis.__tplRead = function() { return count; };\n</script><span>x</span>', vars);
    Assert.equal(globalThis.__tplRead(), 1);
    vars.count = 2;
    Assert.equal(globalThis.__tplRead(), 2, "Not the value of when the setup ran");
    delete globalThis.__tplRead;
    box.removeFromParent();
    next();
}, 2000);

["sheet", "drawer", "dialog", "popover"].forEach((kind) => {
    Tests.registerAsync(`Template in a <ui-${kind}>, opened twice`, async function(next) {
        const text = TR.ref("one"), wait = (ms) => new Promise((done) => setTimeout(done, ms));
        const box = TplMount(`<section><ui-${kind}>${kind == "popover" ? "<span>trigger</span>" : ""}<span>{{ text }}</span><span n-if="text == 'two'">more</span></ui-${kind}></section>`,
                             { text: text });
        const el = TplKids(TplKids(box)[0])[0], body = el._body || el._content, shown = () => TplText(body).join();

        el.open();
        await wait(400);
        Assert.equal(shown(), "one");
        el.close();
        await wait(500);
        el.open();
        text.value = "two";
        await wait(400);
        Assert.equal(shown(), "two,more", "it still follows");
        Assert(body.getParent(), "it's shown");
        el.close();
        await wait(500);
        box.removeFromParent();
        text.value = "gone";
        await wait(20);
        Assert.equal(shown(), "two,more", "it ends with its tag");
        next();
    }, 5000);
});
