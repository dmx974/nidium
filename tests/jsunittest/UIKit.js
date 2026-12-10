/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// The UI kit (src/Embed/framework/ui/base.js) through <ui-button> (framework/ui/button.js)

(function() {

const Elements = require("Elements");
const R = require("Reactive");

var uid = 0;
function name(base) {
    return base + "_" + (++uid);
}

// Elements of |nml| in a container added to the document, given to |callback| once laid out
function create(nml, callback) {
    var container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 300;
    container.style.height = 200;
    document.canvas.add(container);

    NML.CreateTree(nml, container, document.canvas.shadowRoot);

    setTimeout(function() {
        callback(container);
    }, 100);
}

function done(container, next) {
    container.removeFromParent();
    next();
}

function find(container, id) {
    return document.canvas.shadowRoot.getElementById(id);
}

function width(button) {
    button.measure();
    return Number(button.style.width);
}

Tests.registerAsync("UIKit props from attributes", function(next) {
    const b = Elements.Create("ui-button", { variant: "outline", size: "sm" });
    Assert.equal(b.variant, "outline", "variant from the attribute");
    Assert.equal(b.size, "sm", "size from the attribute");

    const d = Elements.Create("ui-button", {});
    Assert.equal(d.variant, "default", "default variant");
    Assert.equal(d.size, "md", "default size");
    Assert.equal(d.disabled, false, "default disabled");
    next();
}, 2000);

Tests.registerAsync("UIKit label from the text of the element", function(next) {
    const id = name("save");
    create(`<ui-button id="${id}">Save</ui-button>`, function(container) {
        const el = find(container, id);
        Assert(el, "the button exists");
        Assert.equal(el.label, "Save", "label given by the text");
        Assert(el.focusable, "a button takes the focus");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("UIKit prop bound to a ref follows it", function(next) {
    const label = R.ref("First");
    const b = Elements.Create("ui-button", { label: label });
    Assert.equal(b.label, "First", "the value of the ref at creation");

    label.value = "Second";
    setTimeout(function() {
        Assert.equal(b.label, "Second", "the label follows the ref");
        next();
    }, 0);
}, 2000);

Tests.registerAsync("UIKit measure() is wider for a longer label", function(next) {
    const short = Elements.Create("ui-button", { label: "Ok" });
    const long = Elements.Create("ui-button", { label: "Save changes for everyone" });
    const wShort = width(short), wLong = width(long);

    Assert(wShort > 0, "a short button has a width : " + wShort);
    Assert(wLong > wShort, "longer label, wider button : " + wLong + " > " + wShort);

    const sm = Elements.Create("ui-button", { label: "Save", size: "sm" });
    const lg = Elements.Create("ui-button", { label: "Save", size: "lg" });
    Assert(width(lg) > width(sm), "size lg is wider than sm for the same label");
    next();
}, 2000);

Tests.registerAsync("UIKit measure() follows a label change", function(next) {
    const b = Elements.Create("ui-button", { label: "A" });
    const before = width(b);
    b.label = "A much longer label";
    setTimeout(function() {
        Assert(width(b) > before, "the width grows with the new label");
        next();
    }, 0);
}, 2000);

Tests.registerAsync("UIKit UI.setTheme changes the tokens", function(next) {
    Assert(UI.themes.light, "a light theme exists");
    Assert(UI.themes.dark, "a dark theme exists");

    UI.setTheme("light");
    try {
        Assert.equal(UI.theme.background, UI.themes.light.background, "background of the light theme");
        Assert.notEqual(UI.theme.background, UI.themes.dark.background, "not the dark background");
    } finally {
        UI.setTheme("dark");
    }
    Assert.equal(UI.theme.background, UI.themes.dark.background, "back to the dark theme");
    next();
}, 2000);

Tests.registerAsync("UIKit UI.measureText grows with the text", function(next) {
    const short = UI.measureText("Hi");
    const long = UI.measureText("Hi there, this is longer");
    Assert(short > 0, "a width for a short text : " + short);
    Assert(long > short, "a longer text is wider : " + long + " > " + short);

    const big = UI.measureText("Hi", { fontSize: 40 });
    Assert(big > short, "a bigger font is wider");
    next();
}, 2000);

// Keyboard : what the focused component gets (base.js onKeyDown)
function key(el, code) {
    el.onKeyDown({ keyCode: code, shiftKey: false, ctrlKey: false, metaKey: false });
}

Tests.registerAsync("UIKit switch props, measure and space", function(next) {
    const s = Elements.Create("ui-switch", { checked: true, label: "Notify" });
    Assert.equal(s.checked, true, "checked from the attribute");
    Assert.equal(s.label, "Notify", "label from the attribute");

    s.checked = false;
    Assert.equal(s.checked, false, "checked set from JS and read back");

    const short = Elements.Create("ui-switch", { label: "A" });
    const long = Elements.Create("ui-switch", { label: "A much longer label" });
    Assert(width(short) > 0, "a switch has a width");
    Assert(width(long) > width(short), "longer label, wider switch");

    key(s, 32);
    Assert.equal(s.checked, true, "space toggles the switch");
    key(s, 32);
    Assert.equal(s.checked, false, "a second space toggles it back");
    next();
}, 2000);

Tests.registerAsync("UIKit checkbox props, measure and space", function(next) {
    const c = Elements.Create("ui-checkbox", { indeterminate: true, label: "All" });
    Assert.equal(c.indeterminate, true, "indeterminate from the attribute");
    Assert.equal(c.checked, false, "checked defaults to false");

    c.checked = true;
    Assert.equal(c.checked, true, "checked set from JS and read back");

    Assert(width(c) > 0, "a checkbox has a width");
    const longer = Elements.Create("ui-checkbox", { label: "A much longer label" });
    Assert(width(longer) > width(Elements.Create("ui-checkbox", { label: "A" })), "longer label, wider");

    key(c, 32);
    Assert.equal(c.checked, false, "space unchecks it");
    Assert.equal(c.indeterminate, false, "space clears indeterminate");
    key(c, 32);
    Assert.equal(c.checked, true, "space checks it again");
    next();
}, 2000);

Tests.registerAsync("UIKit slider props, measure and arrows", function(next) {
    const s = Elements.Create("ui-slider", { min: 0, max: 100, value: 30, step: 5 });
    Assert.equal(s.value, 30, "value from the attribute");
    Assert.equal(s.max, 100, "max from the attribute");
    Assert.equal(s.step, 5, "step from the attribute");

    s.value = 70;
    Assert.equal(s.value, 70, "value set from JS and read back");

    Assert(width(s) > 0, "a slider has a width : " + width(s));

    key(s, 39);
    Assert.equal(s.value, 75, "right arrow raises the value by one step");
    key(s, 37);
    Assert.equal(s.value, 70, "left arrow lowers it");
    key(s, 35);
    Assert.equal(s.value, 100, "end goes to max");
    key(s, 36);
    Assert.equal(s.value, 0, "home goes to min");
    next();
}, 2000);

Tests.registerAsync("UIKit progress props and measure", function(next) {
    const p = Elements.Create("ui-progress", { value: 40, max: 200 });
    Assert.equal(p.value, 40, "value from the attribute");
    Assert.equal(p.max, 200, "max from the attribute");

    p.value = 70;
    Assert.equal(p.value, 70, "value set from JS and read back");

    const d = width(p);
    Assert(d > 0, "a progress bar has a width : " + d);
    Assert.equal(p.style.height, 8, "track height");
    next();
}, 2000);

Tests.registerAsync("UIKit badge props and measure", function(next) {
    const b = Elements.Create("ui-badge", { variant: "secondary", label: "New" });
    Assert.equal(b.variant, "secondary", "variant from the attribute");
    Assert.equal(b.label, "New", "label from the attribute");
    Assert.equal(Elements.Create("ui-badge", {}).variant, "default", "default variant");

    Assert(width(b) > 0, "a badge has a width");
    Assert(width(Elements.Create("ui-badge", { label: "Shipped this week" })) > width(b),
           "longer label, wider badge");

    b.label = "Old";
    Assert.equal(b.label, "Old", "label set from JS and read back");
    next();
}, 2000);

Tests.registerAsync("UIKit card and card-header props and measure", function(next) {
    const card = Elements.Create("ui-card", { hover: true });
    Assert.equal(card.hover, true, "hover from the attribute");
    card.hover = false;
    Assert.equal(card.hover, false, "hover set from JS and read back");

    const header = Elements.Create("ui-card-header", { title: "Title", description: "Some text" });
    Assert.equal(header.title, "Title", "title from the attribute");
    Assert.equal(header.description, "Some text", "description from the attribute");
    header.measure();
    Assert(Number(header.style.height) > 0, "the header has a height : " + header.style.height);
    next();
}, 2000);

Tests.registerAsync("UIKit tabs value and arrows", function(next) {
    const container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 300;
    container.style.height = 200;
    document.canvas.add(container);

    const id = name("tabs");
    NML.CreateTree(`<ui-tabs id="${id}" value="a">` +
                   `<ui-tab value="a" label="Account"></ui-tab>` +
                   `<ui-tab value="b" label="Password"></ui-tab>` +
                   `</ui-tabs>`, container, document.canvas.shadowRoot);

    setTimeout(function() {
        try {
            const t = find(container, id);
            Assert(t, "the tabs exist");
            Assert.equal(t.value, "a", "value from the attribute");

            key(t, 39);
            Assert.equal(t.value, "b", "right arrow selects the next tab");
            key(t, 39);
            Assert.equal(t.value, "b", "no tab after the last one");
            key(t, 37);
            Assert.equal(t.value, "a", "left arrow selects the previous tab");

            t.value = "b";
            Assert.equal(t.value, "b", "value set from JS and read back");
        } finally {
            done(container, next);
        }
    }, 100);
}, 2000);

Tests.registerAsync("UIKit input props, measure and typing", function(next) {
    const i = Elements.Create("ui-input", { value: "abc", placeholder: "Name", size: "lg" });
    Assert.equal(i.value, "abc", "value from the attribute");
    Assert.equal(i.placeholder, "Name", "placeholder from the attribute");
    Assert.equal(i.size, "lg", "size from the attribute");

    i.measure();
    Assert(Number(i.style.width) > 0, "an input has a width : " + i.style.width);
    Assert(Number(i.style.height) > 0, "an input has a height : " + i.style.height);

    i.value = "xy";
    Assert.equal(i.value, "xy", "value set from JS and read back");

    i.value = "";
    i.onText("ab");
    Assert.equal(i.value, "ab", "typed text is inserted");
    key(i, 8);
    Assert.equal(i.value.length, 1, "backspace removes a character");
    next();
}, 2000);

// Real mouse events through the native path (window.simulateMouse), a frame apart
function MouseSteps(steps, end) {
    var i = 0;
    (function step() {
        if (i == steps.length) {
            end();
            return;
        }
        steps[i++]();
        setTimeout(step, 50);
    })();
}

// NML in a container at (0, 0) of the window, |callback| once laid out
function mouseCreate(nml, callback) {
    var container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 300;
    container.style.height = 200;
    document.canvas.add(container);
    NML.CreateTree(nml, container, document.canvas.shadowRoot);
    setTimeout(function() {
        callback(container);
    }, 100);
}

Tests.registerAsync("UIKit switch toggles on a simulated click", function(next) {
    const id = name("sw");
    mouseCreate(`<ui-switch id="${id}" label="Notify"></ui-switch>`, function(container) {
        const sw = find(container, id);
        const b = UI.bounds(sw);
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        Assert.equal(sw.checked, false, "unchecked at first");

        MouseSteps([
            function() { window.simulateMouse("click", x, y); }
        ], function() {
            try {
                Assert.equal(sw.checked, true, "checked after a click");
            } finally {
                done(container, next);
            }
        });
    });
}, 3000);

Tests.registerAsync("UIKit slider value follows a simulated drag", function(next) {
    const id = name("sl");
    mouseCreate(`<ui-slider id="${id}" min="0" max="100" value="0"></ui-slider>`, function(container) {
        const sl = find(container, id);
        const b = UI.bounds(sl);
        const at = (f) => b.left + b.width * f;
        const y = b.top + b.height / 2;
        const before = sl.value;
        let mid = null;

        MouseSteps([
            function() { window.simulateMouse("down", at(0.3), y); },
            function() { mid = sl.value; window.simulateMouse("move", at(0.8), y); },
            function() { window.simulateMouse("up", at(0.8), y); }
        ], function() {
            try {
                Assert.equal(before, 0, "value at the start");
                Assert(mid > 0 && mid < 100, "pressed : the value followed the mouse : " + mid);
                Assert(sl.value > mid, "moved to the right : " + mid + " -> " + sl.value);
            } finally {
                done(container, next);
            }
        });
    });
}, 3000);

Tests.registerAsync("UIKit tabs select a tab on a simulated click", function(next) {
    const id = name("tabs");
    mouseCreate(`<ui-tabs id="${id}" value="a">` +
                `<ui-tab value="a" label="Account"></ui-tab>` +
                `<ui-tab value="b" label="Password"></ui-tab>` +
                `</ui-tabs>`, function(container) {
        const t = find(container, id);
        const b = UI.bounds(t);
        const rects = t.layoutTabs();
        const x = b.left + rects[1].x + 4, y = b.top + 4;
        Assert.equal(t.value, "a", "first tab at first");

        MouseSteps([
            function() { window.simulateMouse("click", x, y); }
        ], function() {
            try {
                Assert.equal(t.value, "b", "second tab selected after a click");
            } finally {
                done(container, next);
            }
        });
    });
}, 3000);

Tests.registerAsync("UIKit checkbox toggles on a simulated click", function(next) {
    const id = name("cb");
    mouseCreate(`<ui-checkbox id="${id}" label="Accept"></ui-checkbox>`, function(container) {
        const cb = find(container, id);
        const b = UI.bounds(cb);
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        Assert.equal(cb.checked, false, "unchecked at first");

        MouseSteps([
            function() { window.simulateMouse("click", x, y); }
        ], function() {
            try {
                Assert.equal(cb.checked, true, "checked after a click");
            } finally {
                done(container, next);
            }
        });
    });
}, 3000);

})();
