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
    var box = TplMount('<span n-if="n == 0">zero</span><span n-else-if="n == 1">one</span><span n-else="">many {{ n }}</span>' +
                       '<section n-show="visible"></section>', { n: n, visible: visible });
    Assert.equal(JSON.stringify(TplText(box).slice(0, 1)), JSON.stringify(["zero"]));
    var shown = TplKids(box)[1];
    Assert.equal(shown.isVisible(), true);
    n.value = 1;
    visible.value = false;
    TplLater(function() {
        Assert.equal(TplText(box)[0], "one");
        Assert.equal(TplKids(box)[1], shown, "n-show keeps the element");
        Assert.equal(shown.isVisible(), false);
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
        '<script setup="">\n' +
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
    list.value = items.slice().reverse();
    TplLater(function() {
        var tReverse = Date.now() - t0;
        var kids = TplKids(box);
        Assert.equal(kids[0].getChildren()[0].nodeValue, "row 9999");
        t0 = Date.now();
        list.value = list.value.filter(function(it) { return it.id % 2 == 0; });
        TplLater(function() {
            var tHalf = Date.now() - t0;
            Assert.equal(TplKids(box).length, 5000);
            t0 = Date.now();
            box.removeFromParent();
            var tRemove = Date.now() - t0;
            console.log("[Template perf] 10000 rows : create " + tCreate + " ms (first frame after " + tFrame +
                        " ms), reverse " + tReverse + " ms, remove half " + tHalf + " ms, remove all " + tRemove + " ms");
            next();
        });
    });
    });
}, 30000);
