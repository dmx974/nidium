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

/*
    A file of the kit is read when it's first needed, so after the scripts of the
    application: one that made a global named load (a function declared in a block of
    a classic script is one) must not keep the kit from loading. Before UI.loadAll().
*/
Tests.register("A file of the UI kit loads whatever the global load() became", function() {
    const table = UI.files();
    let pending = null;

    for (const file in table) {
        const tag = table[file][1].split(" ")[0];
        const d = Object.getOwnPropertyDescriptor(Elements, tag);
        if (d && d.get) {
            pending = tag;
        }
    }
    Assert(pending !== null, "A file of the kit wasn't read yet (this test runs before UI.loadAll())");

    const native = globalThis.load;
    globalThis.load = function() {};
    try {
        Assert.equal(typeof Elements[pending], "function", "<" + pending + "> has its class");
    } finally {
        globalThis.load = native;
    }
});

/* What a file adds to UI.Overlays is in the table too: a sheet opened before any dialog had no backdrop */
Tests.register("The overlays of the UI kit load what they share", function() {
    const table = UI.files();

    for (const file in table) {
        if (file == "popover") {
            continue; /* It makes UI.Overlays */
        }
        const source = File.readSync("embed://framework/ui/" + file + ".js", { encoding: "utf8" });
        const listed = (table[file][2] || "").split(" ");
        for (const [, name] of source.matchAll(/\bO\.(\w+)\s*=(?!=)/g)) {
            Assert(listed.includes(name), "UI.Overlays." + name + " is in the table, for " + file + ".js");
        }
        for (const name of listed) {
            if (name) Assert.equal(typeof UI.Overlays[name], "function", "UI.Overlays." + name);
        }
    }
});

Tests.registerAsync("A sheet keeps out of what the system covers, and in the window", function(next) {
    const before = window.safeAreaInsets;
    const plain = UI.sheet({ side: "left", size: 200, title: "Title" });

    window._systemEvent("safearea", 20, 5, 34, 7);
    const covered = window.safeAreaInsets;
    const sheet = UI.sheet({ side: "left", size: 200, title: "Title" });
    const large = UI.sheet({ side: "right", size: 100000 });

    setTimeout(() => {
        try {
            const s = sheet.panel.style;
            /* (the top is 0 here: the application is already under it, unless it says safearea="manual") */
            Assert.equal(s.paddingTop, plain.panel.style.paddingTop + covered.top, "the title is under the status bar");
            Assert.equal(s.paddingBottom, 24 + 34, "the bottom");
            Assert.equal(s.paddingLeft, 24 + 7, "the side it touches");
            Assert.equal(s.width, 200 + 7, "is as much wider");
            Assert.equal(s.paddingRight, 24, "not the other one");
            Assert.equal(large.panel.style.width, window.innerWidth, "never larger than the window");
        } finally {
            plain.close();
            sheet.close();
            large.close();
            window._systemEvent("safearea", before.top, before.right, before.bottom, before.left);
            setTimeout(next, 300);
        }
    }, 50);
}, 5000);

/* What another application ran (a home screen, document.run()) can go back to it ; the runner of the tests was started alone */
Tests.register("An application nothing ran has nowhere to go back to", function() {
    Assert.strictEqual(document.canGoBack(), false);
    Assert.strictEqual(document.back(), false);
    Assert.strictEqual(require("BackButton").show(), null, "no button");
});

/* A phone that turns with a panel open: what is open had the size of the window it was opened in */
Tests.registerAsync("What is open follows the size of the window", function(next) {
    const width = window.innerWidth, height = window.innerHeight;
    const sheet = UI.sheet({ side: "right", size: 200, title: "Sheet" });
    const drawer = UI.drawer({ side: "bottom", size: 120, title: "Drawer" });
    const dialog = UI.dialog({ width: 440, title: "Dialog", body: "A text that takes a few lines in a narrow window. ".repeat(4) });
    const command = UI.command([{ label: "One" }]);
    const open = [sheet, drawer, dialog, command];

    const check = (w, h) => {
        const size = (el) => { const d = el.getDimensions(); return [d.left, d.top, d.width, d.height].map(Math.round).join(); };
        Assert.equal(size(sheet.backdrop), [0, 0, w, h].join(), "the backdrop");
        Assert.equal(size(sheet.panel), [w - 200, 0, 200, h].join(), "the sheet");
        const d = drawer.panel.getDimensions();
        Assert.equal([d.left, Math.round(d.top), d.width, d.height].join(), [0, h - 120, w, 120].join(), "the drawer");
        const card = dialog.card.getDimensions();
        Assert.equal(card.width, Math.min(440, w - 32), "the dialog fits in the window");
        Assert(Math.abs(card.left + card.width / 2 - w / 2) <= 1, "the dialog is in the middle");
        Assert.equal(command.panel.getDimensions().width, Math.min(580, w - 32), "the palette");
    };

    setTimeout(() => {
        try {
            check(width, height);
            window.setSize(402, 700);
        } catch (e) {
            open.forEach((o) => o.close());
            next();
            throw e;
        }
        setTimeout(() => {
            try {
                Assert.equal(window.innerWidth, 402, "the window is narrow");
                check(402, 700);
            } finally {
                open.forEach((o) => o.close());
                window.setSize(width, height);
                setTimeout(next, 500);
            }
        }, 200);
    }, 1500);
}, 8000);

/*
    The files of the kit are loaded when something they add is read: the table of
    framework/ui/index.js must list every tag and every name of UI that a file adds.
*/
Tests.register("The lazy table of the UI kit lists what each file adds", function() {
    const table = UI.files();
    const listed = new Set();
    const listedTags = new Set();
    for (const file in table) {
        for (const n of table[file][0].split(" ")) listed.add(n);
        for (const n of table[file][1].split(" ")) listedTags.add(n);
    }

    UI.loadAll();

    for (const key of Object.getOwnPropertyNames(Elements)) {
        if (key.startsWith("ui-")) {
            Assert(listedTags.has(key), "Elements[\"" + key + "\"] is in the table");
        }
    }
    for (const key of Object.getOwnPropertyNames(UI)) {
        const v = UI[key];
        if (typeof v == "function" && /^[A-Z]/.test(key) && v.prototype instanceof UI.Component) {
            Assert(listed.has(key), "UI." + key + " is in the table");
        }
    }
    for (const file in table) {
        for (const n of table[file][1].split(" ")) {
            if (n) Assert(typeof Elements[n] == "function", "Elements[\"" + n + "\"] is defined by " + file + ".js");
        }
    }
});

Tests.registerAsync("Lucide icons use NML classes and reactive names", function(next) {
    const id = name("lucide");
    create('<icon id="' + id + '" name="lucide:arrow-big-left" class="w-12 h-12"/>', function(container) {
        try {
            const icon = find(container, id);
            Assert.equal(icon.name, "lucide:arrow-big-left");
            Assert.equal(Number(icon.style.width), 48);
            Assert.equal(Number(icon.style.height), 48);
            Assert(UI.iconNames().includes(icon.name), "catalogue contains the requested icon");
            const ctx = new Canvas(48, 48).getContext("2d");
            Assert(UI.drawIcon(ctx, icon.name, 24, 24, 48, "#ff0000"), "draws a Lucide path");
            icon.name = "lucide:rocket";
            Assert(UI.drawIcon(ctx, icon.name, 24, 24, 24, "#00ff00"), "the name can be changed");
            Assert(!UI.drawIcon(ctx, "lucide:__proto__", 24, 24, 24), "invalid names are ignored");
        } finally { done(container, next); }
    });
});

Tests.registerAsync("Frame changes are opt-in and bounded", function(next) {
    const before = document.getFrameRecords(-1, true);
    const since = before.length ? before[before.length - 1].frame : -1;
    Assert.equal(document.getFrameChanges(-1), null, "an unknown frame has no trace");
    create('<section class="w-12 h-12 bg-blue-500"/>', function(container) {
        try {
            const frames = document.getFrameRecords(since);
            Assert(frames.length > 0, "observed a frontend frame");
            const changes = document.getFrameChanges(frames[0].frame);
            Assert(Array.isArray(changes), "traced frames expose a change list");
            Assert(changes.length <= 64, "per-frame limit");
            Assert(changes.every(c => c.idx >= 0 && c.mask > 0 && c.mask < 128), "every change has a reason");
        } finally { done(container, next); }
    });
});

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

Tests.registerAsync("UIKit button honors a width given by the style", function(next) {
    const auto = Elements.Create("ui-button", { label: "Save changes for everyone" });
    const w = width(auto);
    Assert(w > 100, "no width given : the label sizes the button : " + w);

    const given = Elements.Create("ui-button", { label: "Save changes for everyone" });
    given.style.width = 80;
    given.measure();
    Assert.equal(Number(given.style.width), 80, "a width set from the script is kept by measure()");
    given.label = "Another much longer label than before";
    setTimeout(function() {
        Assert.equal(Number(given.style.width), 80, "and after a label change");

        const id = name("fixed");
        create(`<ui-button id="${id}" style="width: 180">Ok</ui-button>`, function(container) {
            const el = find(container, id);
            Assert.equal(Number(el.style.width), 180, "an inline width is kept");
            Assert.equal(Math.round(el.getDimensions().width), 180, "and laid out : " + el.getDimensions().width);
            done(container, next);
        });
    }, 0);
}, 4000);

Tests.registerAsync("UIKit UI.drawIcon leaves the state of the context", function(next) {
    Assert(window.fontShapes && window.fontShapes["ion-heart"], "the icon font has a heart");
    const canvas = new Canvas(60, 40);
    const ctx = canvas.getContext("2d");
    ctx.fontFamily = "Arial";
    ctx.fontSize = 13;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ff0000";
    const before = [ctx.fontFamily, ctx.fontSize, ctx.textBaseline, ctx.fillStyle];

    Assert(UI.drawIcon(ctx, "ion-heart", 20, 20, 18, "#00ff00"), "the icon is drawn");
    const after = [ctx.fontFamily, ctx.fontSize, ctx.textBaseline, ctx.fillStyle];
    Assert.equal(after.join("|"), before.join("|"), "family, size, baseline and color are restored : " + after.join("|"));
    next();
}, 2000);

Tests.registerAsync("UIKit badge stays in the flow of a row", function(next) {
    const id = name("badge");
    create(`<section style='flexDirection: "row", alignItems: "center", height: 56, width: 280'>
                <ui-badge id="${id}">New</ui-badge>
            </section>`, function(container) {
        const d = find(container, id).getDimensions();
        Assert(Math.abs(d.top - (56 - 22) / 2) <= 1, "centered by the row, top " + d.top);
        done(container, next);
    });
}, 2000);

Tests.registerAsync("UIKit UI.create applies its props at once", function(next) {
    const stack = UI.create("stack", { gap: 7, direction: "row" });
    Assert.equal(stack.gap, 7, "the prop is set");
    Assert.equal(stack.style.flexDirection, "row", "and its effect on the style is there at once");
    Assert.equal(stack.style.rowGap, 7, "also the gap");
    stack.style.flexDirection = "column";
    stack.style.alignItems = "flex-start";

    const button = UI.create("button", { label: "A long label here" }, "Text");
    button.style.width = 222;
    setTimeout(function() {
        Assert.equal(stack.style.flexDirection, "column", "a style set right after is not overwritten");
        Assert.equal(stack.style.alignItems, "flex-start", "same for the alignment");
        Assert.equal(Number(button.style.width), 222, "nor the width of a button");
        Assert.equal(button.label, "Text", "the text goes in the text prop");
        next();
    }, 50);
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

// Overlays and navigation : a container at (0, 0) of the window, the overlays go to UI.layer()
function overlayRoot(callback) {
    var container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 300;
    container.style.height = 200;
    document.canvas.add(container);
    setTimeout(function() {
        callback(container);
    }, 50);
}

// Mounts |dd| (a ui-dropdown-menu with a ui-button trigger) and calls |callback| once laid out
function mountDropdown(items, callback) {
    overlayRoot(function(container) {
        var dd = Elements.Create("ui-dropdown-menu", { items: items });
        var trigger = Elements.Create("ui-button", { label: "Options" });
        dd.add(trigger);
        container.add(dd);
        setTimeout(function() {
            callback(container, dd, trigger);
        }, 100);
    });
}

Tests.registerAsync("UIKit dropdown menu opens on click and selects an item", function(next) {
    var items = [{ label: "Copy", value: "copy" }, { label: "Paste", value: "paste" }];
    mountDropdown(items, function(container, dd, trigger) {
        var selected = null;
        dd.on("select", function(e) { selected = e.value; });
        var tb = UI.bounds(trigger);
        var tx = tb.left + tb.width / 2, ty = tb.top + tb.height / 2;
        var panel = null, rows = null;

        MouseSteps([
            function() { window.simulateMouse("click", tx, ty); }
        ], function() {
            setTimeout(function() {
                try {
                    Assert(dd.isOpen, "the menu opened on a click of the trigger");
                    panel = dd._handle.panel;
                    rows = panel._rows;
                    var pb = UI.bounds(panel);
                    var ix = pb.left + 30, iy = pb.top + rows[1].y + 16;
                    // The pointer moves onto the item first (it sets the active row), then clicks
                    window.simulateMouse("move", ix, iy);
                    setTimeout(function() {
                        window.simulateMouse("click", ix, iy);
                    }, 50);
                    setTimeout(function() {
                        try {
                            Assert.equal(selected, "paste", "the clicked item was selected (open " + dd.isOpen +
                                         ", panel " + JSON.stringify(UI.bounds(panel)) + ", row " +
                                         JSON.stringify(rows[1].y) + ")");
                            Assert(!dd.isOpen, "the menu closed after the selection");
                        } finally {
                            container.removeFromParent();
                            next();
                        }
                    }, 150);
                } catch (e) {
                    container.removeFromParent();
                    throw e;
                }
            }, 300);
        });
    });
}, 4000);

Tests.registerAsync("UIKit dropdown menu closes on a click outside", function(next) {
    var items = [{ label: "Copy" }, { label: "Paste" }];
    mountDropdown(items, function(container, dd, trigger) {
        var closed = null;
        dd.on("close", function(e) { closed = e.reason; });
        var tb = UI.bounds(trigger);

        window.simulateMouse("click", tb.left + tb.width / 2, tb.top + tb.height / 2);
        setTimeout(function() {
            try {
                Assert(dd.isOpen, "open before the outside click");
                window.simulateMouse("click", 290, 190);
                setTimeout(function() {
                    try {
                        Assert(!dd.isOpen, "closed by a click outside");
                        Assert.equal(closed, "outside", "close reason");
                    } finally {
                        dd.close();
                        container.removeFromParent();
                        next();
                    }
                }, 200);
            } catch (e) {
                dd.close();
                container.removeFromParent();
                throw e;
            }
        }, 300);
    });
}, 4000);

Tests.registerAsync("UIKit dialog closes on Escape", function(next) {
    var dialog = UI.dialog({ title: "Confirm", body: "Are you sure?", actions: [{ label: "OK", value: "ok" }] });
    setTimeout(function() {
        var focused = UI.focused();
        Assert(focused, "something is focused in the dialog");
        focused.onKeyDown({ keyCode: 27, shiftKey: false, ctrlKey: false, metaKey: false });

        dialog.result.then(function(value) {
            Assert.equal(value, null, "dismissed : no value");
            setTimeout(function() {
                Assert(!dialog.card.getParent() || !dialog.card.getParent().getParent(), "the dialog was removed");
                next();
            }, 250);
        });
    }, 600);
}, 4000);

Tests.registerAsync("UIKit dialog closes on a click on the backdrop", function(next) {
    var dialog = UI.dialog({ title: "Confirm", body: "Are you sure?" });
    setTimeout(function() {
        window.simulateMouse("click", 5, 5);
        dialog.result.then(function(value) {
            Assert.equal(value, null, "dismissed by the backdrop");
            next();
        });
    }, 600);
}, 4000);

Tests.registerAsync("UIKit toast is added to UI.layer()", function(next) {
    var toast = UI.toast("Saved", { variant: "success", duration: 0 });
    setTimeout(function() {
        try {
            Assert(toast.toast.getParent(), "the toast has a parent");
            Assert.equal(toast.toast.getParent(), UI.layer(), "the toast is in UI.layer()");
        } finally {
            toast.dismiss();
            setTimeout(function() {
                UI.toast.dismissAll();
                setTimeout(function() {
                    Assert(!toast.toast.getParent(), "the toast was removed by dismiss()");
                    next();
                }, 400);
            }, 0);
        }
    }, 100);
}, 4000);

Tests.registerAsync("UIKit virtual list scrolls with the wheel", function(next) {
    overlayRoot(function(container) {
        var list = Elements.Create("ui-virtual-list", { count: 1000, rowHeight: 40 });
        list.style.width = 280;
        list.style.height = 180;
        container.add(list);

        setTimeout(function() {
            try {
                Assert.equal(list.count, 1000, "count from the attribute");
                var b = UI.bounds(list);
                var before = list.scroller.target;
                window.simulateMouse("wheel", b.left + b.width / 2, b.top + b.height / 2, 0, 300);
                setTimeout(function() {
                    try {
                        Assert(list.scroller.target > before, "the wheel scrolled down : " + list.scroller.target);
                        Assert(list.scroller.target > 0, "target moved below the top");
                    } finally {
                        list.scrollTo(0, false);
                        container.removeFromParent();
                        next();
                    }
                }, 300);
            } catch (e) {
                container.removeFromParent();
                throw e;
            }
        }, 150);
    });
}, 4000);

/* The layout counts in floats : 200 million points away a box was some points off, and as many too small */
Tests.registerAsync("UIKit virtual list of millions of rows, as exact at its end as at its start", function(next) {
    overlayRoot(function(container) {
        var list = Elements.Create("ui-virtual-list", { count: 2000000, rowHeight: 121 });
        var tops = [];
        list.style.width = 280;
        list.style.height = 300;
        list.renderRow = function(index, row) {
            if (!row.inside) {
                row.inside = new Canvas();
                row.inside.setLayout({ height: 97, marginTop: 11 });
                row.add(row.inside);
            }
        };
        list.on("scroll", function(e) { tops[tops.length - 1] !== e.top && tops.push(e.top); });
        container.add(list);

        var places = [0, 500 * 121 + 7, 542 * 121, 600 * 121 + 1, 1000000 * 121 + 33, 1999000 * 121 + 5, 1999500 * 121 + 5, 2000000 * 121 - 300];
        var step = function(i) {
            if (i == places.length) {
                Assert.equal(tops.join(), places.join(), "the list says where it is");
                container.removeFromParent();
                next();
                return;
            }
            list.scrollTo(places[i], false);
            setTimeout(function() {
                try {
                    var top = UI.bounds(list).top, first = Math.floor(places[i] / 121);
                    for (var index = first; index < first + 3; index++) {
                        var row = list._pool.find(function(row) { return row.index === index; });
                        var at = row.getDimensions(), inside = row.inside.getDimensions(), message = "row " + index + " at " + places[i];
                        Assert.equal(at.atop - top, index * 121 - places[i], message);
                        Assert.equal(at.height, 121, message + ", its height");
                        Assert.equal(inside.atop - at.atop, 11, message + ", what is in it");
                        Assert.equal(inside.height, 97, message + ", the height of what is in it");
                    }
                    if (i && i < places.length - 1) {
                        var b = UI.bounds(list), before = list.scroller.target;
                        window.simulateMouse("wheel", b.left + 50, b.top + 50, 0, 40);
                        setTimeout(function() {
                            Assert(list.scroller.target > before, "the wheel scrolls at " + places[i]);
                            list.scrollTo(places[i], false);
                            tops.splice(i + 1);
                            step(i + 1);
                        }, 60);
                        return;
                    }
                } catch (e) {
                    container.removeFromParent();
                    throw e;
                }
                step(i + 1);
            }, 60);
        };
        setTimeout(function() { tops.length = 0; step(0); }, 100);
    });
}, 6000);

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

// Forms : number input, calendar, date picker, select, textarea

Tests.registerAsync("UIKit number input clamps on commit", function(next) {
    var n = Elements.Create("ui-number-input", { min: 0, max: 10, value: "5" });
    Assert.equal(n.valueAsNumber, 5, "value from the attribute");

    n.value = "50";
    n.onKeyDown({ keyCode: 13, shiftKey: false, ctrlKey: false, metaKey: false });
    Assert.equal(n.valueAsNumber, 10, "clamped to max on Enter");
    Assert.equal(n.value, "10", "the text shows the clamped value");

    n.value = "-4";
    n.commit();
    Assert.equal(n.valueAsNumber, 0, "clamped to min on commit");
    next();
}, 2000);

Tests.registerAsync("UIKit number input Up adds a step and an expression gives its value", function(next) {
    var n = Elements.Create("ui-number-input", { min: 0, max: 10, step: 2, value: "3" });
    n.onKeyDown({ keyCode: 38, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false });
    Assert.equal(n.value, "5", "Up adds one step");

    n.value = "9";
    n.onKeyDown({ keyCode: 38, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false });
    Assert.equal(n.value, "10", "Up stops at max");

    var m = Elements.Create("ui-number-input", {});
    m.value = "2*8+1";
    m.onKeyDown({ keyCode: 13, shiftKey: false, ctrlKey: false, metaKey: false });
    Assert.equal(m.value, "17", "the expression is computed on Enter");
    Assert.equal(m.valueAsNumber, 17, "read as a number");
    next();
}, 2000);

Tests.registerAsync("UIKit calendar selects a day on a simulated click and arrows move it", function(next) {
    overlayRoot(function(container) {
        var cal = Elements.Create("ui-calendar", { value: "2026-03-15" });
        container.add(cal);
        setTimeout(function() {
            try {
                Assert.equal(cal.value, "2026-03-15", "value from the attribute");
                var b = UI.bounds(cal);
                // Grid cell 10 (row 1, column 3) : Monday 23 February + 10 days = 5 March 2026
                var x = b.left + 10 + 3 * 36 + 18, y = b.top + 76 + 36 + 18;
                MouseSteps([
                    function() { window.simulateMouse("click", x, y); }
                ], function() {
                    try {
                        Assert.equal(cal.value, "2026-03-05", "the clicked day is selected");
                        cal.onKeyDown({ keyCode: 39, shiftKey: false });
                        cal.onKeyDown({ keyCode: 13, shiftKey: false });
                        Assert.equal(cal.value, "2026-03-06", "right arrow then Enter selects the next day");
                    } finally {
                        container.removeFromParent();
                        next();
                    }
                });
            } catch (e) {
                container.removeFromParent();
                throw e;
            }
        }, 100);
    });
}, 3000);

Tests.registerAsync("UIKit date picker opens on click and a day click sets it", function(next) {
    overlayRoot(function(container) {
        var dp = Elements.Create("ui-date-picker", { value: "2026-03-15" });
        container.add(dp);
        var selected = null;
        dp.on("select", function(e) { selected = e.value; });
        setTimeout(function() {
            var closeAll = function() {
                if (dp.isOpen) dp.close();
                container.removeFromParent();
            };
            try {
                var b = UI.bounds(dp);
                MouseSteps([
                    function() { window.simulateMouse("click", b.left + b.width / 2, b.top + b.height / 2); }
                ], function() {
                    setTimeout(function() {
                        try {
                            Assert(dp.isOpen, "the calendar opened on a click");
                            var cb = UI.bounds(dp._cal);
                            var x = cb.left + 10 + 3 * 36 + 18, y = cb.top + 76 + 36 + 18;
                            window.simulateMouse("click", x, y);
                            setTimeout(function() {
                                try {
                                    Assert.equal(dp.value, "2026-03-05", "the clicked day is the value");
                                    Assert.equal(selected, "2026-03-05", "select event");
                                    Assert(!dp.isOpen, "closed after the choice");
                                } finally {
                                    closeAll();
                                    next();
                                }
                            }, 150);
                        } catch (e) {
                            closeAll();
                            throw e;
                        }
                    }, 300);
                });
            } catch (e) {
                closeAll();
                throw e;
            }
        }, 100);
    });
}, 4000);

Tests.registerAsync("UIKit select opens on click, an option click sets the value, outside closes", function(next) {
    overlayRoot(function(container) {
        var sel = Elements.Create("ui-select", { options: ["One", "Two", "Three"], placeholder: "Pick" });
        container.add(sel);
        var chosen = null;
        sel.on("select", function(e) { chosen = e.value; });
        var closeAll = function() {
            if (sel.isOpen) sel.close();
            container.removeFromParent();
        };
        setTimeout(function() {
            try {
                var b = UI.bounds(sel);
                window.simulateMouse("click", b.left + b.width / 2, b.top + b.height / 2);
                setTimeout(function() {
                    try {
                        Assert(sel.isOpen, "the list opened on a click");
                        var lb = UI.bounds(sel._list);
                        // Second row : PAD (4) + one row (32) + half a row
                        window.simulateMouse("click", lb.left + 30, lb.top + 4 + 32 + 16);
                        setTimeout(function() {
                            try {
                                Assert.equal(sel.value, "Two", "the clicked option is the value");
                                Assert.equal(chosen, "Two", "select event");
                                Assert(!sel.isOpen, "closed after the choice");

                                // Open again, then a click outside closes it
                                window.simulateMouse("click", b.left + b.width / 2, b.top + b.height / 2);
                                setTimeout(function() {
                                    try {
                                        Assert(sel.isOpen, "opened again");
                                        window.simulateMouse("click", 290, 190);
                                        setTimeout(function() {
                                            try {
                                                Assert(!sel.isOpen, "closed by a click outside");
                                            } finally {
                                                closeAll();
                                                next();
                                            }
                                        }, 200);
                                    } catch (e) {
                                        closeAll();
                                        throw e;
                                    }
                                }, 300);
                            } catch (e) {
                                closeAll();
                                throw e;
                            }
                        }, 150);
                    } catch (e) {
                        closeAll();
                        throw e;
                    }
                }, 300);
            } catch (e) {
                closeAll();
                throw e;
            }
        }, 100);
    });
}, 5000);

Tests.registerAsync("UIKit textarea makes two lines on a newline and wheel scrolls", function(next) {
    overlayRoot(function(container) {
        var ta = Elements.Create("ui-textarea", { rows: 3 });
        ta.style.width = 200;
        container.add(ta);
        setTimeout(function() {
            try {
                ta.onText("a\nb");
                Assert.equal(ta.value, "a\nb", "the newline is kept");
                Assert.equal(ta.lines().length, 2, "two lines");

                ta.value = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10";
                var b = UI.bounds(ta);
                setTimeout(function() {
                    try {
                        window.simulateMouse("wheel", b.left + b.width / 2, b.top + b.height / 2, 0, 60);
                        setTimeout(function() {
                            try {
                                Assert(ta._scrollY > 0, "the wheel scrolled the content : " + ta._scrollY);
                            } finally {
                                container.removeFromParent();
                                next();
                            }
                        }, 300);
                    } catch (e) {
                        container.removeFromParent();
                        throw e;
                    }
                }, 100);
            } catch (e) {
                container.removeFromParent();
                throw e;
            }
        }, 100);
    });
}, 4000);

// Carousel, hover card, scroll area

Tests.registerAsync("UIKit carousel index, drag flick and Right key", function(next) {
    overlayRoot(function(container) {
        var id = name("car");
        NML.CreateTree(`<ui-carousel id="${id}" index="1" style="{width: 240, height: 120}">` +
                       `<section>A</section><section>B</section><section>C</section></ui-carousel>`,
                       container, document.canvas.shadowRoot);
        setTimeout(function() {
            var car = find(container, id);
            var finish = function() { container.removeFromParent(); next(); };
            try {
                Assert.equal(car.index, 1, "index from the attribute");
                var b = UI.bounds(car);
                var y = b.top + b.height / 2, x0 = b.left + 180;
                var selected = null;
                car.on("select", function(e) { selected = e.index; });

                // A flick to the left : three moves 50 ms apart, then the release
                window.simulateMouse("down", x0, y);
                setTimeout(function() { window.simulateMouse("move", x0 - 40, y); }, 50);
                setTimeout(function() { window.simulateMouse("move", x0 - 80, y); }, 100);
                setTimeout(function() { window.simulateMouse("move", x0 - 120, y); }, 150);
                setTimeout(function() {
                    window.simulateMouse("up", x0 - 120, y);
                    setTimeout(function() {
                        try {
                            Assert.equal(car.index, 2, "the flick went to the next slide");
                            Assert.equal(selected, 2, "select event");
                        } catch (e) {
                            finish();
                            throw e;
                        }
                        // Right key : next slide (the carousel is focused by the press)
                        car.onKeyDown({ keyCode: 39, shiftKey: false, ctrlKey: false, metaKey: false });
                        try {
                            Assert.equal(car.index, 2, "no slide after the last one without loop");
                            car.onKeyDown({ keyCode: 37, shiftKey: false, ctrlKey: false, metaKey: false });
                            Assert.equal(car.index, 1, "Left goes to the previous slide");
                        } finally {
                            finish();
                        }
                    }, 800);
                }, 200);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

Tests.registerAsync("UIKit hover card opens after its delay, stays on the card, closes", function(next) {
    overlayRoot(function(container) {
        var id = name("hc");
        NML.CreateTree(`<ui-hover-card id="${id}" open-delay="300" close-delay="150">` +
                       `<ui-button>Hover me</ui-button><section>Card text</section></ui-hover-card>`,
                       container, document.canvas.shadowRoot);
        var hc = find(container, id);
        var finish = function() {
            hc.close();
            container.removeFromParent();
            next();
        };
        setTimeout(function() {
            try {
                var tb = UI.bounds(hc.getChildren()[0]);
                window.simulateMouse("move", tb.left + tb.width / 2, tb.top + tb.height / 2);
                setTimeout(function() {
                    try {
                        Assert(!hc.isOpen, "not open before the open delay");
                    } catch (e) { finish(); throw e; }
                    setTimeout(function() {
                        try {
                            Assert(hc.isOpen, "open after the open delay");
                            var cb = UI.bounds(hc._content);
                            window.simulateMouse("move", cb.left + 10, cb.top + 10);
                        } catch (e) { finish(); throw e; }
                        setTimeout(function() {
                            try {
                                Assert(hc.isOpen, "stays open while the pointer is on the card");
                                window.simulateMouse("move", 290, 190);
                            } catch (e) { finish(); throw e; }
                            setTimeout(function() {
                                try {
                                    Assert(!hc.isOpen, "closed after leaving the trigger and the card");
                                } finally {
                                    finish();
                                }
                            }, 400);
                        }, 250);
                    }, 400);
                }, 100);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

Tests.registerAsync("UIKit default ScrollArea: wheel down moves rows up and the thumb down", function(next) {
    if (require("OS").platform == "ios") {
        // The wheel of SDL : a phone has none, and what a finger scrolls is in Mouse.js
        next();
        return;
    }

    overlayRoot(function(container) {
        const area = Elements.Create("ui-scroll-area", {});
        area.style.width = 200;
        area.style.height = 100;
        container.add(area);
        const content = Elements.Create("section", {});
        content.style.height = 500;
        content.style.flexShrink = 0;
        area.viewport.add(content);
        // Wait for the engine's one-second exclusion of real input after any
        // preceding simulateMouse test. Inject SDL steps, not pre-signed pixels.
        setTimeout(() => {
            const r = UI.windowRect(area);
            const y = Math.round(r.top + 40);
            const before = UI.windowRect(content).top;
            const thumb = area.bar.thumb().y;
            const wheel = (x, sign) => window._systemEvent("wheel", Math.round(r.left + x), y, 0, sign);
            wheel(40, -1);
            setTimeout(() => {
                const down = area.scroller.target;
                const movedUp = UI.windowRect(content).top < before;
                const thumbDown = area.bar.thumb().y > thumb;
                wheel(195, -1);
                setTimeout(() => {
                    const overBar = area.scroller.target;
                    wheel(40, 1);
                    setTimeout(() => {
                        const up = area.scroller.target;
                        container.removeFromParent();
                        Assert(!area.invert && !UI.Scroller.invert, "no component compensation");
                        Assert(down > 0 && movedUp && thumbDown, "page goes up, thumb goes down");
                        Assert.equal(overBar, 2 * down, "wheel on the overlay bar scrolls once");
                        Assert.equal(up, down, "wheel up reverses one step");
                        next();
                    }, 100);
                }, 100);
            }, 200);
        }, 1100);
    });
}, 4000);

Tests.registerAsync("UIKit scroll area sticks to the bottom and scrollToBottom reaches max", function(next) {
    overlayRoot(function(container) {
        var sa = Elements.Create("ui-scroll-area", { stickToBottom: true });
        sa.style.width = 200;
        sa.style.height = 100;
        container.add(sa);
        var finish = function() { container.removeFromParent(); next(); };
        var row = function() {
            var r = Elements.Create("section", {});
            r.style.height = 30;
            r.style.width = 180;
            return r;
        };
        setTimeout(function() {
            try {
                for (var i = 0; i < 10; i++) sa.viewport.add(row());
                setTimeout(function() {
                    try {
                        Assert(sa.maxScroll > 0, "content taller than the view : " + sa.maxScroll);
                        Assert(Math.abs(sa.scrollPosition - sa.maxScroll) < 2,
                               "stuck to the bottom : " + sa.scrollPosition + " / " + sa.maxScroll);
                        var before = sa.maxScroll;
                        sa.viewport.add(row());
                        setTimeout(function() {
                            try {
                                Assert(sa.maxScroll > before, "the max grew with the new child");
                                Assert(Math.abs(sa.scrollPosition - sa.maxScroll) < 2,
                                       "followed the new child : " + sa.scrollPosition + " / " + sa.maxScroll);

                                sa.scrollTo(0, { smooth: false });
                                sa.scrollToBottom();
                                setTimeout(function() {
                                    try {
                                        Assert(Math.abs(sa.scrollPosition - sa.maxScroll) < 2,
                                               "scrollToBottom reached the max : " + sa.scrollPosition);
                                        Assert(sa.scrollPosition > 0, "moved down");
                                    } finally {
                                        finish();
                                    }
                                }, 800);
                            } catch (e) { finish(); throw e; }
                        }, 800);
                    } catch (e) { finish(); throw e; }
                }, 800);
            } catch (e) { finish(); throw e; }
        }, 100);
    });
}, 6000);

// Smoke test : every ui-* element of the kit can be created, laid out and painted, in both themes.
// The layout is computed by a frame (getDimensions() is NaN before), then each paint() runs alone on
// a 2D context inside a try/catch : every failure is collected by tag and theme.
Tests.registerAsync("UIKit smoke test, every ui-* element", function(next) {
    var tags = Object.keys(Elements).filter(function(k) { return k.startsWith("ui-"); });
    var failures = [];
    var container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 300;
    container.style.height = 200;
    document.canvas.add(container);

    var finish = function() {
        container.removeFromParent();
        UI.setTheme("dark");
        Assert.equal(failures.length, 0, tags.length + " tags in each theme, failing: " + failures.join(" | "));
        next();
    };

    // One theme : create and lay out every tag (a frame), then paint each one alone
    var runTheme = function(theme, done) {
        UI.setTheme(theme);
        var made = [];
        tags.forEach(function(tag) {
            try {
                var el = Elements.Create(tag, {});
                made.push({ tag: tag, el: el });
                container.add(el);
            } catch (e) {
                failures.push(theme + " " + tag + " (create): " + e);
            }
        });

        setTimeout(function() {
            var sizes = [];
            made.forEach(function(item) {
                try {
                    var d = item.el.getDimensions();
                    var bad = ["left", "top", "width", "height"].filter(function(k) {
                        return typeof d[k] == "number" && isNaN(d[k]);
                    });
                    if (bad.length) {
                        failures.push(theme + " " + item.tag + " (layout): NaN in " + bad.join(", "));
                    }
                    sizes.push({ w: d.width > 0 ? d.width : 200, h: d.height > 0 ? d.height : 40 });
                } catch (e) {
                    failures.push(theme + " " + item.tag + " (layout): " + e);
                    sizes.push({ w: 200, h: 40 });
                }
            });

            made.forEach(function(item, i) {
                try {
                    item.el.getParent() && item.el.removeFromParent();
                } catch (e) {
                    failures.push(theme + " " + item.tag + " (remove): " + e);
                }
                try {
                    var canvas = new Canvas(Math.ceil(sizes[i].w), Math.ceil(sizes[i].h));
                    item.el.paint(canvas.getContext("2d"), sizes[i].w, sizes[i].h);
                } catch (e) {
                    failures.push(theme + " " + item.tag + " (paint): " + e);
                }
            });
            done();
        }, 50);
    };

    runTheme("light", function() {
        runTheme("dark", finish);
    });
}, 60000);

// Chart (framework/ui/chart.js)

Tests.registerAsync("UIKit chart each type creates and paints with data", function(next) {
    var types = {
        line: [3, 5, 4, 8], area: [3, 5, 4, 8], bar: [3, 5, 4, 8], sparkline: [3, 5, 4, 8],
        donut: [{ name: "a", value: 3 }, { name: "b", value: 5 }, { name: "c", value: 2 }]
    };
    var names = Object.keys(types);
    var failures = [];
    overlayRoot(function(container) {
        var i = 0;
        var finish = function() {
            container.removeFromParent();
            Assert.equal(failures.length, 0, names.length + " types, failing: " + failures.join(" | "));
            next();
        };
        var one = function() {
            if (i == names.length) {
                finish();
                return;
            }
            var type = names[i++];
            var data = types[type];
            var chart = null;
            try {
                chart = Elements.Create("ui-chart", {
                    type: type,
                    data: type == "donut" ? data : [{ name: "s", values: data }],
                    labels: ["Mon", "Tue", "Wed", "Thu"]
                });
                chart.style.width = 280;
                container.add(chart);
            } catch (e) {
                failures.push(type + " (create): " + e);
                one();
                return;
            }
            setTimeout(function() {
                try {
                    if (chart.count() != (type == "donut" ? 1 : data.length)) {
                        failures.push(type + " (count): " + chart.count());
                    }
                    var d = chart.getDimensions();
                    if (isNaN(d.width) || isNaN(d.height)) {
                        failures.push(type + " (layout): NaN");
                    }
                    var canvas = new Canvas(280, 240);
                    chart.paint(canvas.getContext("2d"), 280, 240);
                } catch (e) {
                    failures.push(type + " (paint): " + e);
                }
                chart.removeFromParent();
                one();
            }, 900);
        };
        one();
    });
}, 20000);

Tests.registerAsync("UIKit chart changing data keeps it working", function(next) {
    overlayRoot(function(container) {
        var chart = Elements.Create("ui-chart", { type: "line", data: [{ name: "s", values: [1, 2, 3] }] });
        chart.style.width = 280;
        container.add(chart);
        setTimeout(function() {
            var finish = function() {
                chart.removeFromParent();
                container.removeFromParent();
                next();
            };
            try {
                chart.data = [{ name: "s", values: [5, 1, 9, 4, 7] }];
                setTimeout(function() {
                    try {
                        Assert.equal(chart.count(), 5, "count after the new data");
                        Assert.equal(chart._to.series[0].values.join(","), "5,1,9,4,7", "values after the new data");
                        var canvas = new Canvas(280, 240);
                        chart.paint(canvas.getContext("2d"), 280, 240);
                        Assert(chart._to.axis.max >= 9 || chart._to.axis.ticks.some(function(t) { return t >= 9; }),
                               "the axis follows the new maximum");
                    } finally {
                        finish();
                    }
                }, 900);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

Tests.registerAsync("UIKit chart hover over the plot shows the hovered index", function(next) {
    overlayRoot(function(container) {
        var chart = Elements.Create("ui-chart", { type: "line", data: [{ name: "s", values: [3, 5, 4, 8] }] });
        chart.style.width = 280;
        container.add(chart);
        setTimeout(function() {
            var finish = function() {
                chart.removeFromParent();
                container.removeFromParent();
                next();
            };
            try {
                var b = UI.bounds(chart);
                var d = chart.getDimensions();
                var p = chart.plot(d.width, d.height);
                // Past the middle of the plot, closer to the 3rd of the 4 values than to the 2nd (the middle
                // itself is where one becomes the other : which one it gave depended on a rounding)
                var x = b.left + p.x + p.w * 0.6, y = b.top + p.y + p.h / 2;
                Assert.equal(chart._hover, -1, "nothing hovered at first");
                window.simulateMouse("move", x, y);
                setTimeout(function() {
                    try {
                        Assert.equal(chart._hover, 2, "the hovered index is the closest point : " + chart._hover);
                        window.simulateMouse("move", 290, 190);
                        setTimeout(function() {
                            try {
                                Assert.equal(chart._hover, -1, "no hovered index after leaving the chart");
                            } finally {
                                finish();
                            }
                        }, 150);
                    } catch (e) {
                        finish();
                        throw e;
                    }
                }, 150);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

// Sortable, kanban, node editor, markdown, code block, chat

Tests.registerAsync("UIKit sortable reorders on a simulated drag", function(next) {
    overlayRoot(function(container) {
        var sortable = Elements.Create("ui-sortable", { axis: "y", spacing: 8 });
        sortable.style.width = 200;
        sortable.style.height = 150;
        var items = [];
        for (var i = 0; i < 3; i++) {
            var item = Elements.Create("section", {});
            item.style.width = 200;
            item.style.height = 30;
            sortable.add(item);
            items.push(item);
        }
        container.add(sortable);
        var detail = null;
        sortable.on("reorder", function(e) { detail = e; });
        var finish = function() {
            container.removeFromParent();
            next();
        };
        setTimeout(function() {
            try {
                var b = UI.bounds(items[0]);
                var x = b.left + 100, y0 = b.top + 15;
                window.simulateMouse("down", x, y0);
                setTimeout(function() { window.simulateMouse("move", x, y0 + 30); }, 50);
                setTimeout(function() { window.simulateMouse("move", x, y0 + 70); }, 100);
                setTimeout(function() { window.simulateMouse("move", x, y0 + 110); }, 150);
                setTimeout(function() {
                    window.simulateMouse("up", x, y0 + 110);
                    setTimeout(function() {
                        try {
                            Assert(detail, "reorder fired");
                            Assert.equal(detail.from, 0, "from");
                            Assert.equal(detail.to, 2, "to");
                            Assert.equal(sortable.getChildren().indexOf(items[0]), 2, "the item is last now");
                        } finally {
                            finish();
                        }
                    }, 400);
                }, 200);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

Tests.registerAsync("UIKit kanban columns and data return the same cards", function(next) {
    var columns = [
        { title: "To do", cards: [{ title: "A" }, { title: "B" }] },
        { title: "Done", cards: [{ title: "C" }] }
    ];
    overlayRoot(function(container) {
        var board = Elements.Create("ui-kanban", {});
        container.add(board);
        var finish = function() {
            container.removeFromParent();
            next();
        };
        try {
            board.columns = columns;
            var data = board.data();
            Assert.equal(data.length, 2, "two columns");
            Assert.equal(data[0].title, "To do", "first column title");
            Assert.equal(data[0].cards.map(function(c) { return c.title; }).join(","), "A,B", "first column cards");
            Assert.equal(data[1].cards.map(function(c) { return c.title; }).join(","), "C", "second column cards");
        } finally {
            finish();
        }
    });
}, 3000);

Tests.registerAsync("UIKit node editor connects two nodes and zooms with ctrl + wheel", function(next) {
    overlayRoot(function(container) {
        var ed = Elements.Create("ui-node-editor", {});
        ed.style.width = 280;
        ed.style.height = 180;
        container.add(ed);
        var finish = function() {
            window.emit("keyup", { keyCode: 17, ctrlKey: false });
            container.removeFromParent();
            next();
        };
        setTimeout(function() {
            try {
                ed.addNode({ id: "a", title: "A", outputs: ["out"] });
                ed.addNode({ id: "b", title: "B", inputs: ["in"] });
                ed.connect("a", 0, "b", 0);
                Assert.equal(ed.wires.length, 1, "one wire between the two nodes");

                var b = UI.bounds(ed);
                var zoom = ed.view.zoom;
                window.emit("keydown", { keyCode: 17, ctrlKey: true });
                window.simulateMouse("wheel", b.left + b.width / 2, b.top + b.height / 2, 0, 300);
                setTimeout(function() {
                    try {
                        Assert(ed.view.zoom < zoom, "ctrl + wheel down zooms out : " + ed.view.zoom);
                    } finally {
                        finish();
                    }
                }, 600);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

Tests.registerAsync("UIKit markdown makes a code block child", function(next) {
    overlayRoot(function(container) {
        var md = Elements.Create("ui-markdown", {
            source: "# Title\n\n- one\n- two\n\n```js\nconst a = 1\n```"
        });
        container.add(md);
        setTimeout(function() {
            try {
                var kids = md.getChildren();
                var hasCode = kids.some(function(k) { return k instanceof UI.CodeBlock; });
                Assert(hasCode, "a code block child for the fenced block (" + kids.length + " children)");
                Assert(kids.length >= 3, "a heading, a list and the code block : " + kids.length);
            } finally {
                container.removeFromParent();
                next();
            }
        }, 150);
    });
}, 3000);

Tests.registerAsync("UIKit code block highlight gives the keyword", function(next) {
    var lines = UI.highlight("const a = 1", "js");
    try {
        Assert.equal(lines.length, 1, "one line");
        var tokens = lines[0];
        Assert(tokens.length > 0, "tokens");
        var kw = tokens.filter(function(t) { return t[0] == "keyword" && t[1] == "const"; });
        Assert.equal(kw.length, 1, "const is a keyword");
        var num = tokens.filter(function(t) { return t[0] == "number" && t[1] == "1"; });
        Assert.equal(num.length, 1, "1 is a number");
    } finally {
        next();
    }
}, 2000);

Tests.registerAsync("UIKit chat addMessage three times stays at the bottom", function(next) {
    overlayRoot(function(container) {
        var chat = Elements.Create("ui-chat", { me: "me" });
        chat.style.width = 280;
        chat.style.height = 150;
        container.add(chat);
        var finish = function() {
            container.removeFromParent();
            next();
        };
        setTimeout(function() {
            try {
                var long = new Array(12).join("word ");
                chat.addMessage({ author: "Ada", text: long });
                chat.addMessage({ author: "me", text: long });
                chat.addMessage({ author: "Ada", text: long });
                Assert.equal(chat.messages.length, 3, "three messages");
                setTimeout(function() {
                    try {
                        var sa = chat.scroll;
                        Assert(sa.maxScroll > 0, "the content is taller than the view : " + sa.maxScroll);
                        Assert(Math.abs(sa.scrollPosition - sa.maxScroll) < 2,
                               "at the bottom : " + sa.scrollPosition + " / " + sa.maxScroll);
                    } finally {
                        finish();
                    }
                }, 900);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 5000);

// Transforms (scale, rotate, translate, origin) : the mouse goes through them

Tests.registerAsync("UIKit switch rotated 90 degrees : the click follows the rotated box", function(next) {
    overlayRoot(function(container) {
        var sw = Elements.Create("ui-switch", {});
        sw.style.position = "absolute";
        sw.style.left = 100;
        sw.style.top = 80;
        container.add(sw);
        sw.rotate = 90;
        setTimeout(function() {
            var finish = function() {
                container.removeFromParent();
                next();
            };
            try {
                // Where it would be without the rotation (UI.windowRect() gives the rotated box)
                var d = sw.getDimensions();
                var r = { left: sw.__left, top: sw.__top, width: d.width, height: d.height };
                var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
                Assert.equal(sw.checked, false, "unchecked at first");
                // Rotated, the switch is vertical : its right end (unrotated) is now outside it
                var outX = r.left + r.width - 2;
                window.simulateMouse("click", outX, cy);
                setTimeout(function() {
                    try {
                        Assert.equal(sw.checked, false, "a click where the unrotated right end is doesn't toggle");
                        window.simulateMouse("click", cx, cy);
                        setTimeout(function() {
                            try {
                                Assert.equal(sw.checked, true, "a click at the rotated center toggles it");
                            } finally {
                                finish();
                            }
                        }, 150);
                    } catch (e) {
                        finish();
                        throw e;
                    }
                }, 150);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 4000);

Tests.registerAsync("UIKit button under a parent scaled by 2 gets the press at twice its coordinates", function(next) {
    overlayRoot(function(container) {
        var btn = Elements.Create("ui-button", { label: "Go" });
        btn.style.position = "relative";
        btn.style.left = 30;
        btn.style.top = 20;
        container.add(btn);
        container.scale = 2;
        container.originX = 0;
        container.originY = 0;
        var presses = 0;
        btn.on("press", function() { presses++; });
        setTimeout(function() {
            var finish = function() {
                container.removeFromParent();
                next();
            };
            try {
                // Scaled by 2 from the origin (0, 0) : UI.windowRect() gives the scaled box
                var r = UI.windowRect(btn);
                var d = btn.getDimensions();
                Assert(Math.abs(r.width - 2 * d.width) < 0.01, "the box is scaled : " + JSON.stringify(r));
                Assert(Math.abs(r.left - 2 * btn.__left) < 0.01, "and placed twice as far : " + JSON.stringify(r));
                var x = r.left + r.width / 2, y = r.top + r.height / 2;
                window.simulateMouse("click", x, y);
                setTimeout(function() {
                    try {
                        Assert(presses >= 1, "the press reached the button : " + presses);
                    } finally {
                        finish();
                    }
                }, 150);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 4000);

Tests.registerAsync("UIKit style.rotate sets the rotate property", function(next) {
    var el = Elements.Create("section", {});
    el.style.rotate = 30;
    Assert.equal(el.rotate, 30, "rotate read back");
    el.rotate = 45;
    Assert.equal(el.style.rotate, 45, "rotate set on the element reads back from the style");
    next();
}, 2000);

Tests.registerAsync("UIKit slider translated 100 px : a click on its moved middle sets the middle", function(next) {
    overlayRoot(function(container) {
        var sl = Elements.Create("ui-slider", { min: 0, max: 100, value: 0 });
        sl.style.position = "absolute";
        sl.style.left = 20;
        sl.style.top = 60;
        container.add(sl);
        setTimeout(function() {
            var finish = function() {
                sl.translateX = 0;
                container.removeFromParent();
                next();
            };
            try {
                sl.translateX = 100;
                var r = UI.windowRect(sl);
                var cy = r.top + r.height / 2;
                // 100 px right of the unmoved middle : the middle of the moved slider
                var x = r.left + r.width / 2 + 100;
                window.simulateMouse("click", x, cy);
                setTimeout(function() {
                    try {
                        Assert(Math.abs(sl.value - 50) < 5, "value near the middle : " + sl.value);
                    } finally {
                        finish();
                    }
                }, 150);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 4000);

Tests.registerAsync("UIKit windowRect counts the scroll of the parents", function(next) {
    var box = new Canvas(100, 100);
    box.position = "absolute";
    box.left = 10;
    box.top = 10;
    box.scrollableY = true;
    var child = new Canvas(50, 300);
    box.add(child);
    var inner = new Canvas(20, 20);
    inner.position = "relative";
    inner.top = 60;
    child.add(inner);
    document.canvas.add(box);
    setTimeout(function() {
        box.scrollTop = 25;
        setTimeout(function() {
            try {
                var r = UI.windowRect(inner);
                Assert.equal(r.top, 10 + 60 - 25, "top, scrolled : " + JSON.stringify(r));
                Assert.equal(r.left, 10, "left");
                Assert.equal(r.width, 20, "width");
            } finally {
                box.removeFromParent();
            }
            next();
        }, 100);
    }, 100);
}, 2000);

// The box that contains a transformed canvas (scale, rotate of it or of its parents), as the frame composes it
Tests.registerAsync("UIKit windowRect of a transformed canvas", function(next) {
    var box = new Canvas(100, 40);
    box.position = "absolute";
    box.left = 50;
    box.top = 60;
    var child = new Canvas(20, 20);
    child.position = "relative";
    box.add(child);
    document.canvas.add(box);
    box.scale = 2;

    var near = function(r, expected, msg) {
        ["left", "top", "width", "height"].forEach(function(k, i) {
            Assert(Math.abs(r[k] - expected[i]) < 0.01, msg + " " + k + " : " + JSON.stringify(r) + " expected " + expected);
        });
    };

    setTimeout(function() {
        // Scaled by 2 around its center (100, 80)
        near(UI.windowRect(box), [0, 40, 200, 80], "scaled");
        // Its child follows : (50, 60, 20x20) scaled around (100, 80)
        near(UI.windowRect(child), [0, 40, 40, 40], "child of a scaled canvas");

        box.scale = 1;
        box.rotate = 90;
        setTimeout(function() {
            var r = UI.windowRect(box);
            box.removeFromParent();
            // Turned a quarter around its center : 40 wide, 100 high
            near(r, [80, 30, 40, 100], "rotated");
            next();
        }, 100);
    }, 100);
}, 2000);

// Text rewrap on resize, and a text in a card shown after being hidden

Tests.registerAsync("UIKit text rewraps when its parent gets wider", function(next) {
    overlayRoot(function(container) {
        var id = name("wrap"), sid = name("sec");
        var long = new Array(40).join("lorem ipsum ");
        NML.CreateTree(`<section id="${sid}" style="{width: 300}"><span id="${id}">${long}</span></section>`,
                       container, document.canvas.shadowRoot);
        setTimeout(function() {
            var finish = function() {
                container.removeFromParent();
                next();
            };
            try {
                var span = find(container, id), section = find(container, sid);
                var text = span.getChildren()[0];
                Assert(text && text.nodeValue, "the span has its text node");
                var before = text._textData.lines.length;
                Assert(before > 1, "wrapped on 300 px : " + before + " lines");
                section.style.width = 600;
                setTimeout(function() {
                    try {
                        var after = text._textData.lines.length;
                        Assert(after < before, "fewer lines on 600 px : " + before + " -> " + after);
                        Assert(after >= 1, "still some lines");
                    } finally {
                        finish();
                    }
                }, 250);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 4000);

Tests.registerAsync("UIKit ui-text in a hidden card has a size once shown", function(next) {
    overlayRoot(function(container) {
        var id = name("card"), tid = name("txt");
        NML.CreateTree(`<ui-card id="${id}" style="{display: 'none'}"><ui-text id="${tid}">Some text in a card</ui-text></ui-card>`,
                       container, document.canvas.shadowRoot);
        setTimeout(function() {
            var finish = function() {
                container.removeFromParent();
                next();
            };
            try {
                var card = find(container, id), txt = find(container, tid);
                card.style.display = "flex";
                setTimeout(function() {
                    try {
                        var d = txt.getDimensions();
                        Assert(d.width > 0, "the text has a width once the card is shown : " + d.width);
                        Assert(d.height > 0, "the text has a height once the card is shown : " + d.height);
                    } finally {
                        finish();
                    }
                }, 200);
            } catch (e) {
                finish();
                throw e;
            }
        }, 150);
    });
}, 4000);

// Every tag registered with UI.define, created bare (no props, no children), laid out, resized to 0 and back
Tests.registerAsync("UIKit every UI.define tag, created bare and resized", function(next) {
    var tags = Object.keys(Elements).filter(function(k) { return k.startsWith("ui-"); });
    var failures = [];
    var container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 300;
    container.style.height = 200;
    document.canvas.add(container);

    var frames = function(n, fn) {
        if (n == 0) { fn(); return; }
        requestAnimationFrame(function() { frames(n - 1, fn); });
    };

    var i = 0;
    var finish = function() {
        container.removeFromParent();
        Assert.equal(failures.length, 0, tags.length + " tags, failing: " + failures.join(" | "));
        next();
    };

    var one = function() {
        if (i == tags.length) {
            finish();
            return;
        }
        var tag = tags[i++];
        var el = null;
        console.log("bare " + tag);
        try {
            el = Elements.Create(tag, {});
            container.add(el);
        } catch (e) {
            failures.push(tag + " (create): " + e);
            one();
            return;
        }
        frames(2, function() {
            try {
                container.style.width = 0;
                frames(1, function() {
                    try {
                        container.style.width = 300;
                        frames(1, function() {
                            try {
                                el.getDimensions();
                            } catch (e) {
                                failures.push(tag + " (resize): " + e);
                            }
                            el.getParent() && el.removeFromParent();
                            one();
                        });
                    } catch (e) {
                        failures.push(tag + " (resize back): " + e);
                        one();
                    }
                });
            } catch (e) {
                failures.push(tag + " (resize to 0): " + e);
                one();
            }
        });
    };
    one();
}, 120000);

// {{{ Input OTP, rating, stepper, tree, drawer, timeline (simulated mouse)

// A wider container than mouseCreate() gives
function wideCreate(nml, callback) {
    mouseCreate(nml, function(container) {
        container.style.width = 700;
        container.style.height = 420;
        setTimeout(function() { callback(container); }, 60);
    });
}

function typeText(text) {
    window._ontextinput({ val: text });
}

Tests.registerAsync("UIKit input : the clipboard and a text being composed", function(next) {
    const id = name("field"), get = document.getPasteBuffer, set = document.setPasteBuffer;
    wideCreate(`<ui-input id="${id}" value="one two"></ui-input>`, function(container) {
        const field = find(container, id);
        let board = "";

        /* The clipboard of the system is never touched : stubs */
        document.getPasteBuffer = () => board;
        document.setPasteBuffer = (text) => { board = text; };
        try {
            UI.focus(field);
            field.select(0, 3);
            field.onKeyDown({ keyCode: 67, metaKey: true });
            Assert.equal(board + "|" + field.value, "one|one two", "copied");
            field.select(3, 7);
            field.onKeyDown({ keyCode: 88, ctrlKey: true });
            Assert.equal(board + "|" + field.value, " two|one", "cut");
            field.onKeyDown({ keyCode: 86, ctrlKey: true });
            Assert.equal(field.value, "one two", "pasted");
            field.type = "password";
            board = "";
            field.selectAll();
            field.onKeyDown({ keyCode: 67, metaKey: true });
            Assert.equal(board, "", "a password isn't copied");
            field.type = "text";

            field.select(3, 7);
            window._ontextedit({ val: "´", start: 1 });
            Assert.equal(field.value, "one´", "composed in place of the selection");
            window._ontextedit({ val: "に", start: 1 });
            Assert.equal(field.value, "oneに", "the next step replaces it");
            window._ontextedit({ val: "", start: 0 });
            typeText("é");
            Assert.equal(field.value, "oneé", "then typed");
            window._ontextedit({ val: "x", start: 1 });
            typeText("y");
            Assert.equal(field.value, "oneéy", "typed without an end");
        } finally {
            document.getPasteBuffer = get;
            document.setPasteBuffer = set;
            UI.blur();
            container.removeFromParent();
        }
        next();
    });
}, 4000);

Tests.registerAsync("UIKit input-otp : click, typing, Backspace, paste", function(next) {
    const id = name("otp");
    wideCreate(`<ui-input-otp id="${id}" length="6" separator="3"></ui-input-otp>`, function(container) {
        const otp = find(container, id);
        const b = UI.bounds(otp);
        let completed = null;
        otp.on("complete", function(e) { completed = e.value; });
        const paste = document.getPasteBuffer;
        MouseSteps([
            function() { window.simulateMouse("click", b.left + 20, b.top + b.height / 2); },
            function() { typeText("1"); typeText("x"); typeText("23"); },
            function() { key(otp, 8); },
            function() {
                /* The clipboard of the system is never read : a stub */
                document.getPasteBuffer = function() { return "98-76 54"; };
                otp.onKeyDown({ keyCode: 36, ctrlKey: false });
                otp.onKeyDown({ keyCode: 86, ctrlKey: true });
                document.getPasteBuffer = paste;
            },
            function() { key(otp, 8); key(otp, 8); },
            function() { window.simulateMouse("click", b.left + b.width - 10, b.top + b.height / 2); }
        ], function() {
            document.getPasteBuffer = paste;
            try {
                Assert.equal(UI.focused(), otp, "focused by a click");
                Assert.equal(completed, "987654", "a paste fills every box (separators dropped), then complete");
                Assert.equal(otp.value, "9876", "Backspace empties the last box, then goes back");
                Assert.equal(otp.index, 4, "a click past the value puts the caret in the first empty box");
                Assert.equal(b.width, 6 * 44 + 5 * 8 + 24, "6 boxes and a separator");
            } finally {
                UI.blur();
                done(container, next);
            }
        });
    });
}, 4000);

Tests.registerAsync("UIKit input-otp : typed text in the middle and the pattern", function(next) {
    const otp = Elements.Create("ui-input-otp", { length: 4, pattern: "alphanumeric" });
    otp.value = "ab-c!d9";
    Assert.equal(otp.value, "abcd", "the value keeps what the pattern accepts, cut to the length");
    otp.moveTo(1);
    otp.onText("Z");
    Assert.equal(otp.value, "aZcd", "typing replaces the box of the caret");
    Assert.equal(otp.index, 2, "and goes to the next box");
    key(otp, 37); key(otp, 46);
    Assert.equal(otp.value, "acd", "Delete removes the box of the caret");
    next();
}, 2000);

Tests.registerAsync("UIKit rating : simulated clicks, half stars, clear and keys", function(next) {
    const id = name("rt");
    wideCreate(`<ui-rating id="${id}" size="20" half="true"></ui-rating>`, function(container) {
        const r = find(container, id);
        const b = UI.bounds(r);
        const at = function(star, part) { return b.left + 2 + star * 24 + 20 * part; };
        const y = b.top + b.height / 2;
        const values = [];
        r.on("input", function(e) { values.push(e.value); });
        MouseSteps([
            function() { window.simulateMouse("click", at(3, 0.8), y); },
            function() { window.simulateMouse("click", at(1, 0.2), y); },
            function() { window.simulateMouse("move", at(4, 0.9), y); },
            function() { values.push("preview " + r._preview); },
            function() { window.simulateMouse("click", at(1, 0.2), y); },
            function() { key(r, 39); key(r, 39); key(r, 39); key(r, 37); }
        ], function() {
            try {
                Assert.equal(values.join(","), "4,1.5,preview 5,0,0.5,1,1.5,1",
                             "4, a half star, the preview, a click on the value clears it, the arrows");
                Assert.equal(r.value, 1, "the value");
            } finally {
                done(container, next);
            }
        });
    });
}, 4000);

Tests.registerAsync("UIKit stepper : linear clicks, next and keyboard", function(next) {
    const id = name("st");
    wideCreate(`<ui-stepper id="${id}" steps="One, Two, Three, Four" current="1" style="width: 600"></ui-stepper>`, function(container) {
        const st = find(container, id);
        const b = UI.bounds(st);
        const dotX = function(i) { return b.left + 14 + i * (600 - 28) / 3; };
        const y = b.top + 14;
        const seen = [];
        st.on("input", function(e) { seen.push(e.index); });
        MouseSteps([
            function() { window.simulateMouse("click", dotX(3), y); },
            function() { seen.push("c" + st.current); window.simulateMouse("click", dotX(0), y); },
            function() { st.next(); st.next(); },
            function() { UI.focus(st); key(st, 37); key(st, 37); key(st, 13); }
        ], function() {
            try {
                Assert.equal(seen.join(","), "c1,0,1,2,0", "a step ahead can't be clicked, a done one can, next(), the keys");
                Assert.equal(st.current, 0, "current");
                st.linear = false;
                st.go(3);
                Assert.equal(st.current, 3, "not linear : any step");
                st.complete();
                Assert.equal(st.current, 4, "complete() : every step done");
            } finally {
                UI.blur();
                done(container, next);
            }
        });
    });
}, 4000);

Tests.registerAsync("UIKit tree : 10 000 nodes, wheel, keys, clicks and lazy children", function(next) {
    const id = name("tr");
    wideCreate(`<ui-tree id="${id}" style="width: 400, height: 300"></ui-tree>`, function(container) {
        const tree = find(container, id);
        const list = [];
        for (let a = 0; a < 100; a++) {
            const kids = [];
            for (let k = 0; k < 99; k++) kids.push({ label: "Item " + a + "." + k });
            list.push({ label: "Group " + a, children: kids });
        }
        list.push({ label: "Lazy", children: true });
        tree.loadChildren = function(node) {
            return new Promise(function(ok) { setTimeout(function() { ok([{ label: "Loaded 1" }, { label: "Loaded 2" }]); }, 30); });
        };
        tree.items = list;
        Assert.equal(tree.rowCount, 101, "closed : one row per group");
        tree.expandAll();
        Assert.equal(tree.rowCount, 10001, "every node once opened");
        const b = UI.bounds(tree);
        const toggles = [];
        tree.on("toggle", function(e) { toggles.push(e.node.label + (e.open ? "+" : "-")); });
        let painted = 0, scrolled = 0;
        MouseSteps([
            function() {},
            function() { painted = tree.paintedRows; window.simulateMouse("wheel", b.left + 100, b.top + 100, 0, 280); },
            function() { scrolled = tree.scrollPosition; },
            function() { tree.scrollPosition = 0; },
            /* A click on the label of the second row selects it, on the chevron of the first closes it */
            function() { window.simulateMouse("click", b.left + 120, b.top + 28 + 14); },
            function() { window.simulateMouse("click", b.left + 16, b.top + 14); },
            function() {
                UI.focus(tree);
                key(tree, 36);                  /* Group 0 */
                key(tree, 40);                  /* Group 1 */
                key(tree, 39);                  /* its first child */
                key(tree, 37);                  /* back to Group 1 */
                key(tree, 37);                  /* closes it */
                key(tree, 35);                  /* the last row : Lazy */
                key(tree, 39);                  /* loads it */
            },
            function() {}, function() {}
        ], function() {
            try {
                Assert(painted > 0 && painted <= 13, "only the visible rows are painted : " + painted);
                Assert(scrolled > 0, "the wheel scrolls : " + scrolled);
                Assert.equal(toggles.join(","), "Group 0-,Group 1-,Lazy+", "the toggles");
                Assert.equal(tree.selected.label, "Lazy", "End selects the last row");
                Assert.equal(tree.items[100].children.length, 2, "the lazy children are loaded");
                Assert.equal(tree.rowCount, 10001 - 99 - 99 + 2, "rows once closed and loaded");
                key(tree, 40);
                Assert.equal(tree.selected.label, "Loaded 1", "Down goes into the loaded children");
            } finally {
                UI.blur();
                done(container, next);
            }
        });
    });
}, 5000);

Tests.registerAsync("UIKit drawer : a finger on one that closes doesn't keep it", function(next) {
    const d = UI.drawer({ side: "bottom", size: 200, title: "Drawer" });

    setTimeout(() => d.close(), 400);
    setTimeout(() => { d.ctl.dragStart(); d.ctl.dragEnd(); }, 440);
    setTimeout(() => {
        const left = !!d.backdrop.getParent();

        left && d.backdrop.removeFromParent();
        Assert(!left, "it went on closing");
        next();
    }, 1200);
}, 5000);

Tests.registerAsync("The click after a long press that moved isn't lost", function(next) {
    const box = Elements.Create("section", { style: "position: 'absolute', left: 20, top: 20, width: 200, height: 60" });
    let clicks = 0;

    document.canvas.add(box);
    box.on("click", () => clicks++);
    const wait = (n) => Array.from({ length: n }, () => () => {});
    MouseSteps([
        ...wait(2),
        () => window.simulateMouse("down", 40, 40),
        ...wait(26),
        () => window.simulateMouse("move", 90, 40),
        () => window.simulateMouse("up", 90, 40),
        ...wait(2),
        () => window.simulateMouse("down", 60, 40),
        () => window.simulateMouse("up", 60, 40),
        ...wait(3)
    ], () => {
        box.removeFromParent();
        Assert.equal(clicks, 1);
        next();
    });
}, 6000);

Tests.registerAsync("UIKit drawer : a slow drag snaps, a throw dismisses", function(next) {
    const d = UI.drawer({ side: "bottom", size: 400, snapPoints: [0.5, 1], title: "Drawer" });
    let closed = false;
    d.result.then(function() { closed = true; });
    const steps = [];
    let x, y0, opened = 0, snapped = 0;
    const wait = function(n) { for (let i = 0; i < n; i++) steps.push(function() {}); };
    wait(16);
    steps.push(function() {
        opened = d.shown;
        const b = UI.bounds(d.panel);
        x = b.left + 200;
        y0 = b.top + 14;
        window.simulateMouse("down", x, y0);
    });
    /* 150 px down, slowly, then held still before the release */
    for (let i = 1; i <= 6; i++) steps.push((function(i) { return function() { window.simulateMouse("move", x, y0 + i * 25); }; })(i));
    wait(3);
    steps.push(function() { window.simulateMouse("up", x, y0 + 150); });
    wait(16);
    steps.push(function() {
        snapped = d.shown;
        const b = UI.bounds(d.panel);
        y0 = b.top + 14;
        window.simulateMouse("down", x, y0);
    });
    steps.push(function() { window.simulateMouse("move", x, y0 + 50); });
    steps.push(function() { window.simulateMouse("move", x, y0 + 110); });
    steps.push(function() { window.simulateMouse("up", x, y0 + 110); });
    wait(16);
    MouseSteps(steps, function() {
        try {
            Assert(Math.abs(opened - 400) < 1, "opens to the biggest snap point : " + opened);
            Assert(Math.abs(snapped - 200) < 1, "a slow drag of 150 px rests at the half snap point : " + snapped);
            Assert(closed, "a throw down dismisses it");
            Assert(!d.backdrop.getParent(), "and removes it");
        } finally {
            if (!closed) d.close();
            next();
        }
    });
}, 6000);

Tests.registerAsync("UIKit timeline : items, first and last", function(next) {
    const id = name("tl");
    wideCreate(`<ui-timeline id="${id}" style="width: 400"></ui-timeline>`, function(container) {
        const tl = find(container, id);
        tl.setItems([{ title: "One", time: "now", text: "First event" }, { title: "Two", pending: true }, { title: "Three", icon: "3" }]);
        setTimeout(function() {
            try {
                const items = tl.getChildren();
                Assert.equal(items.length, 3, "three items");
                Assert(items[0].first && !items[0].lastItem && items[2].lastItem, "the line stops at the first and the last");
                Assert(items[2].prevPending, "the line after a pending item is dashed");
                Assert(UI.bounds(items[0]).height > UI.bounds(items[2]).height, "the text of an item takes room");
            } finally {
                done(container, next);
            }
        }, 150);
    });
}, 3000);

// }}}

// {{{ Fixes of the kit findings

Tests.registerAsync("UIKit classes apply to a component that sets default sizes", function(next) {
    var a = name("a"), b = name("b"), id = name("stat");
    create(`<nss>${a}: { width: 120 }, ${b}: { height: 30 }</nss>` +
           `<ui-stat id="${id}" class="${a} ${b}" label="x" value="1"></ui-stat>`, function(container) {
        var el = find(container, id);
        Assert.equal(el.style.width, 120, "width of the first class");
        Assert.equal(el.style.height, 30, "height of the second class");
        done(container, next);
    });
}, 3000);

Tests.registerAsync("UIKit card keeps the direction of its NSS class", function(next) {
    var a = name("row"), id = name("card"), id2 = name("card");
    create(`<nss>${a}: { flexDirection: "row" }</nss>` +
           `<ui-card id="${id}" class="${a}"></ui-card><ui-card id="${id2}"></ui-card>`, function(container) {
        Assert.equal(find(container, id).style.flexDirection, "row", "class");
        Assert.equal(find(container, id2).style.flexDirection, "column", "default");
        done(container, next);
    });
}, 3000);

Tests.registerAsync("UIKit text in a row takes the width of its text", function(next) {
    var id = name("t"), id2 = name("t2");
    create(`<section style="flexDirection: 'row', width: 300, height: 40"><ui-text id="${id}">Hello world</ui-text>` +
           `<ui-text id="${id2}" style="width: 50">Hello world</ui-text></section>`, function(container) {
        setTimeout(function() {
            var w = find(container, id).getDimensions().width;
            Assert.equal(w > 40, true, "measured (" + w + ")");
            Assert.equal(find(container, id2).getDimensions().width, 50, "given width kept");
            done(container, next);
        }, 100);
    });
}, 3000);

Tests.registerAsync("UIKit stat inverse swaps the colors", function(next) {
    var id = name("stat");
    create(`<ui-stat id="${id}" label="x" value="1" delta="-3%" inverse="true"></ui-stat>`, function(container) {
        var el = find(container, id);
        Assert.equal(el.inverse, true, "prop");
        Assert.equal(find(container, id).delta, "-3%", "delta");
        done(container, next);
    });
}, 3000);

Tests.registerAsync("UIKit a component class not given to UI.define is repaired and reported once", function(next) {
    var id = name("raw"), errors = [], old = console.error;
    class Raw extends UI.Component {
        constructor(attributes) { super(attributes); this.style.height = 33; }
        paint() {}
    }
    console.error = function(m) { errors.push(String(m)); };
    var e1 = new Raw({}), e2 = new Raw({});
    console.error = old;
    Assert.equal(errors.length, 1, "reported once");
    Assert.equal(errors[0].indexOf("UI.define") >= 0, true, "message");
    Assert.equal("width" in require("ElementsStyles").StyleContainer.Get(Raw.prototype).prototype, true, "repaired");
    next();
}, 3000);

// }}}

// {{{ Data table (simulated mouse)

function tableRows(n) {
    const REGIONS = ["Europe", "Asia", "Africa", "Oceania", "America"];
    const rows = new Array(n);
    for (let i = 0; i < n; i++) {
        rows[i] = { name: "N" + i, region: REGIONS[i % 5], amount: ((i * 7919) % 100000) / 100,
                    score: i % 101, date: new Date(2025, 0, 1 + (i % 365)) };
    }
    return rows;
}

function mountTable(callback) {
    const id = name("dt");
    wideCreate(`<ui-data-table id="${id}" selectable="true" filters="true" style="width: 680, height: 400"></ui-data-table>`, function(container) {
        const table = find(container, id);
        table.columns = [
            { key: "name", label: "Name", width: 150 },
            { key: "region", label: "Region", width: 120 },
            { key: "amount", label: "Amount", type: "number", decimals: 2, width: 110 },
            { key: "score", label: "Score", type: "number", width: 90 },
            { key: "date", label: "Date", type: "date", width: 110 }
        ];
        table.rows = tableRows(100000);
        setTimeout(function() { callback(container, table, UI.bounds(table)); }, 100);
    });
}

function sortedBy(view, key, dir, count) {
    for (let i = 1; i < count; i++) {
        if (dir * (view[i][key] - view[i - 1][key]) < 0) return false;
    }
    return true;
}

Tests.registerAsync("UIKit data-table : header clicks sort, Shift adds a key", function(next) {
    mountTable(function(container, table, b) {
        const hy = b.top + 20;
        /* Without the region, the headers that are clicked are in the window of a phone too */
        table.columns = table.columns.filter((column) => column.key != "region");
        const amountX = b.left + 40 + 150 + 55, scoreX = b.left + 40 + 150 + 110 + 45;
        const seen = {};
        /* Reports once, even when the watchdog already gave up on this test; Shift never stays down for the next test */
        let finished = false;
        const finish = function() {
            if (finished) return;
            finished = true;
            window.emit("keyup", { keyCode: 16 });
            done(container, next);
        };
        MouseSteps([
            /* The pointer comes from the test before: move it over the header first, then click */
            function() { window.simulateMouse("move", amountX, hy); },
            function() { window.simulateMouse("click", amountX, hy); },
            function() { seen.asc = sortedBy(table.view, "amount", 1, 2000); seen.first = table.sort; },
            function() { window.simulateMouse("click", amountX, hy); },
            function() { seen.desc = sortedBy(table.view, "amount", -1, 2000); },
            function() { window.emit("keydown", { keyCode: 16, shiftKey: true }); },
            function() { window.simulateMouse("click", scoreX, hy); },
            function() { window.emit("keyup", { keyCode: 16 }); seen.multi = table.sort; },
            function() { window.simulateMouse("click", scoreX, hy); }
        ], function() {
            try {
                Assert.equal(JSON.stringify(seen.first), '[{"key":"amount","dir":"asc"}]', "a click sorts ascending");
                Assert(seen.asc, "the 2000 first rows ascending");
                Assert(seen.desc, "a second click : descending");
                Assert.equal(JSON.stringify(seen.multi), '[{"key":"amount","dir":"desc"},{"key":"score","dir":"asc"}]', "Shift + click adds a key");
                Assert.equal(JSON.stringify(table.sort), '[{"key":"score","dir":"desc"}]', "a click without Shift keeps only its column");
                Assert(table.paintedRows > 0 && table.paintedRows <= 10, "only the rows in view are painted : " + table.paintedRows);
            } finally {
                finish();
            }
        });
    });
}, 15000);

Tests.registerAsync("UIKit data-table : the filter row, text and ranges", function(next) {
    mountTable(function(container, table, b) {
        const fy = b.top + 40 + 18, regionX = b.left + 40 + 150 + 60;
        const seen = {};
        MouseSteps([
            function() { window.simulateMouse("click", regionX, fy); },
            function() { typeText("as"); typeText("ia"); },
            function() {
                seen.count = table.rowCount;
                seen.all = table.view.every(function(r) { return r.region == "Asia"; });
                key(table, 27);
            },
            function() {
                seen.cleared = table.rowCount;
                table.setFilter("score", "90..100");
                seen.range = table.rowCount;
                table.setFilter("amount", ">999.5");
                seen.both = table.view.every(function(r) { return r.amount > 999.5 && r.score >= 90; });
                table.setFilter("amount", "");
                table.setFilter("score", "");
                table.setFilter("date", "<2025-01-03");
                seen.date = table.view.every(function(r) { return r.date.getDate() < 3 && r.date.getMonth() == 0; }) && table.rowCount > 0;
            }
        ], function() {
            try {
                let expected = 0;
                for (let i = 0; i < 100000; i++) if (i % 101 >= 90) expected++;
                Assert.equal(seen.count, 20000, "typed in the filter of a column : its rows");
                Assert(seen.all, "only the rows that contain the text");
                Assert.equal(seen.cleared, 100000, "Escape clears the filter");
                Assert.equal(seen.range, expected, "a range of numbers");
                Assert(seen.both, "two filters at once");
                Assert(seen.date, "a date before");
            } finally {
                UI.blur();
                done(container, next);
            }
        });
    });
}, 6000);

Tests.registerAsync("UIKit data-table : hover event and highlight()", function(next) {
    mountTable(function(container, table, b) {
        var events = [];
        table.on("hover", function(e) { events.push(e.row ? e.row.name : null); });
        MouseSteps([
            /* below the header (40) and the filter row (36): the second row of the body */
            function() { window.simulateMouse("move", b.left + 20, b.top + 20); },
            function() { window.simulateMouse("move", b.left + 60, b.top + 130); },
            function() { window.simulateMouse("move", b.left + 64, b.top + 132); },
            function() { window.simulateMouse("move", b.left + 66, b.top + 130); },
            function() {},
            function() {},
            function() { window.simulateMouse("move", b.left + 64, b.top + 5000); },
            function() { window.simulateMouse("move", b.left + 64, b.top + 5002); },
            function() {},
            function() {}
        ], function() {
            try {
                Assert(events.length >= 1 && events[0] !== null, "hovering a row gives it : " + JSON.stringify(events));
                Assert.equal(events[events.length - 1], null, "leaving gives null");
                var n = events.length;
                table.highlight(table.rows[3]);
                Assert(table._hover >= 0, "highlight() shows a row");
                table.highlight(null);
                Assert.equal(table._hover, -1, "null clears it");
                Assert.equal(events.length, n, "highlight() emits nothing");
            } finally {
                done(container, next);
            }
        });
    });
}, 4000);

Tests.registerAsync("UIKit data-table : resize and move a column by dragging", function(next) {
    mountTable(function(container, table, b) {
        const hy = b.top + 20, edge = b.left + 40 + 150 + 120;
        let width = 0;
        MouseSteps([
            function() { window.simulateMouse("down", edge, hy); },
            function() { window.simulateMouse("move", edge + 20, hy); },
            function() { window.simulateMouse("move", edge + 40, hy); },
            function() { window.simulateMouse("up", edge + 40, hy); },
            function() { width = table.col("region").width; },
            /* Region (190 to 350) dragged over Score (460 to 550) */
            function() { window.simulateMouse("down", b.left + 250, hy); },
            function() { window.simulateMouse("move", b.left + 350, hy); },
            function() { window.simulateMouse("move", b.left + 500, hy); },
            function() { window.simulateMouse("up", b.left + 500, hy); }
        ], function() {
            try {
                Assert.equal(width, 160, "the edge dragged by 40 px");
                Assert.equal(table.columns.map(function(c) { return c.key; }).join(","), "name,amount,score,region,date", "the column moved");
                Assert.equal(table.sort.length, 0, "a drag doesn't sort");
            } finally {
                done(container, next);
            }
        });
    });
}, 6000);

Tests.registerAsync("UIKit data-table : checkboxes, Shift range, select all, keyboard, wheel", function(next) {
    mountTable(function(container, table, b) {
        const rowY = function(i) { return b.top + 76 + i * 36 + 18; };
        const cx = b.left + 20;
        const seen = {};
        MouseSteps([
            function() { window.simulateMouse("click", cx, rowY(0)); },
            function() { window.emit("keydown", { keyCode: 16, shiftKey: true }); },
            function() { window.simulateMouse("click", cx, rowY(3)); },
            function() { window.emit("keyup", { keyCode: 16 }); seen.range = table.selected.map(function(r) { return r.name; }).join(","); },
            function() { window.simulateMouse("click", cx, b.top + 20); },
            function() { seen.all = table.selected.length; window.simulateMouse("click", cx, b.top + 20); },
            function() { seen.none = table.selected.length; window.simulateMouse("click", b.left + 40 + 150 + 120 + 50, rowY(1)); },
            function() {
                seen.click = table.active.index + ":" + table.active.column.key;
                key(table, 40); key(table, 39); key(table, 32);
                seen.keys = table.active.index + ":" + table.active.column.key + ":" + table.isSelected(table.active.row);
                table.onKeyDown({ keyCode: 35, ctrlKey: true });
                seen.end = table.active.index + ":" + (table.scrollY == table.maxScrollY);
                table.onKeyDown({ keyCode: 36, ctrlKey: true });
            },
            function() { window.simulateMouse("wheel", b.left + 300, b.top + 200, 0, 360); },
            function() { seen.wheel = table.scrollY; }
        ], function() {
            try {
                Assert.equal(seen.range, "N0,N1,N2,N3", "a checkbox, then Shift + click : the range");
                Assert.equal(seen.all, 100000, "the checkbox of the header selects every row");
                Assert.equal(seen.none, 0, "and again none");
                Assert.equal(seen.click, "1:amount", "a click makes a cell active");
                Assert.equal(seen.keys, "2:score:true", "Down, Right, Space selects the row");
                Assert.equal(seen.end, "99999:true", "Ctrl+End : the last row, scrolled to");
                Assert(seen.wheel > 0, "the wheel scrolls : " + seen.wheel);
            } finally {
                UI.blur();
                done(container, next);
            }
        });
    });
}, 6000);

Tests.registerAsync("UIKit data-table : export to CSV", function(next) {
    const table = Elements.Create("ui-data-table", { selectable: true });
    table.columns = [
        { key: "name", label: "Name" },
        { key: "amount", label: "Amount", type: "number", decimals: 2 },
        { key: "date", label: "Date", type: "date" },
        { key: "spark", label: "Spark", type: "custom", paint: function() {} }
    ];
    table.rows = [{ name: 'A, "B"', amount: 1234.5, date: new Date(2025, 2, 4) }, { name: "C\nD", amount: null, date: null }];
    Assert.equal(table.export(), 'Name,Amount,Date\n"A, ""B""",1234.5,2025-03-04\n"C\nD",,\n', "quotes, separators, raw numbers, ISO dates, no custom column");
    table.select([table.rows[1]]);
    Assert.equal(table.export({ selectedOnly: true, header: false, separator: ";" }), '"C\nD";;\n', "the selected rows, without the header");
    table.setSort([{ key: "amount", dir: "asc" }]);
    Assert.equal(table.view[1].name, "C\nD", "empty values sort last");
    next();
}, 2000);

// }}}

// {{{ ui-icon src

// An SVG twice as wide as high (red | blue) in a 40x40 icon : drawn as vectors, centered, ratio kept
Tests.registerAsync("UIKit icon from an SVG file", function(next) {
    var file = new File("uikit_icon.svg");
    file.openSync("w+");
    file.writeSync('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10">' +
                   '<rect width="10" height="10" fill="#ff0000"/><rect x="10" width="10" height="10" fill="#0000ff"/></svg>');
    file.closeSync();

    var icon = Elements.Create("ui-icon", { src: "uikit_icon.svg", size: 40 });
    icon.style.position = "absolute";
    icon.style.left = 20;
    icon.style.top = 20;
    document.canvas.add(icon);

    var finish = function(msg) {
        icon.removeFromParent();
        file.rm();
        if (msg) Assert(false, msg);
        next();
    };
    icon.on("imageerror", function(e) { finish("the SVG wasn't loaded : " + e.error); });
    icon.on("imageload", function(e) {
        Assert.equal(e.width, 20, "width of the image");
        Assert.equal(e.height, 10, "height of the image");
        Assert(icon.image, "the image is kept");
        var ratio = window.devicePixelRatio || 1;
        document.getScreenData();
        setTimeout(function() {
            var screen = document.getScreenData();
            var px = function(x, y) {
                var i = (Math.round(y * ratio) * screen.width + Math.round(x * ratio)) * 4;
                return Array.from(screen.data.slice(i, i + 4));
            };
            var d = icon.getDimensions(), x = d.aleft, y = d.atop;
            var left = px(x + 6, y + 20), right = px(x + 34, y + 20), above = px(x + 20, y + 5);
            icon.removeFromParent();
            file.rm();
            Assert(left[0] > 240 && left[1] < 15 && left[2] < 15, "red on the left : " + left);
            Assert(right[2] > 240 && right[0] < 15 && right[1] < 15, "blue on the right : " + right);
            Assert(!(above[0] > 240 && above[2] < 15) && !(above[2] > 240 && above[0] < 15),
                   "nothing above the image (ratio kept) : " + above);
            next();
        }, 150);
    });
}, 3000);

// }}}

// {{{ Measured content, wrapping stacks, single toggle groups

Tests.registerAsync("UIKit scroll area measures its rows, follows them and stays inside a shorter content", function(next) {
    overlayRoot(function(container) {
        var sa = Elements.Create("ui-scroll-area", {});
        sa.style.width = 200;
        sa.style.height = 100;
        container.add(sa);
        var rows = [];
        var add = function(n) {
            for (var i = 0; i < n; i++) {
                var r = Elements.Create("section", {});
                r.style.height = 30;
                r.style.width = 180;
                r.style.flexShrink = 0;
                sa.viewport.add(r);
                rows.push(r);
            }
        };
        var finish = function(e) { container.removeFromParent(); e && Assert(false, String(e)); next(); };
        setTimeout(function() {
            try {
                add(10);
                setTimeout(function() {
                    try {
                        Assert(sa.scroller.content === undefined, "content is not given");
                        Assert(Math.abs(sa.maxScroll - 200) < 2, "10 rows of 30 in 100 : " + sa.maxScroll);
                        add(5);
                        setTimeout(function() {
                            try {
                                Assert(Math.abs(sa.maxScroll - 350) < 2, "15 rows : " + sa.maxScroll);
                                sa.scrollTo(350, false);
                                rows.splice(3).forEach(function(r) { r.removeFromParent(); });
                                setTimeout(function() {
                                    try {
                                        Assert(Math.abs(sa.maxScroll - 0) < 2, "3 rows fit : " + sa.maxScroll);
                                        Assert(sa.scrollPosition <= sa.maxScroll + 1, "the position follows : " + sa.scrollPosition);
                                        finish();
                                    } catch (e) { finish(e); }
                                }, 300);
                            } catch (e) { finish(e); }
                        }, 300);
                    } catch (e) { finish(e); }
                }, 300);
            } catch (e) { finish(e); }
        }, 150);
    });
}, 4000);

Tests.registerAsync("UIKit wrapping stack is as high as its lines, also in a scroll area", function(next) {
    overlayRoot(function(container) {
        var sa = Elements.Create("ui-scroll-area", {});
        sa.style.width = 460;
        sa.style.height = 150;
        container.add(sa);
        var stack = Elements.Create("ui-stack", { direction: "row", wrap: true, gap: 10, padding: 10, align: "start" });
        sa.viewport.add(stack);
        for (var i = 0; i < 9; i++) {
            var c = Elements.Create("section", {});
            c.style.width = 100;
            c.style.height = 40;
            c.style.flexShrink = 0;
            stack.add(c);
        }
        var finish = function(e) { container.removeFromParent(); e && Assert(false, String(e)); next(); };
        setTimeout(function() {
            try {
                /* 460 - 20 = 440 : 4 per line (4 * 100 + 3 * 10 = 430), 3 lines : 10 + 3 * 40 + 2 * 10 + 10 */
                Assert.equal(stack.getDimensions().height, 160, "3 lines");
                sa.style.width = 240;
                setTimeout(function() {
                    try {
                        /* 2 per line, 5 lines : 10 + 5 * 40 + 4 * 10 + 10 */
                        Assert.equal(stack.getDimensions().height, 260, "5 lines after a resize");
                        Assert(sa.maxScroll > 100, "the scroll area can scroll to the last line : " + sa.maxScroll);
                        finish();
                    } catch (e) { finish(e); }
                }, 400);
            } catch (e) { finish(e); }
        }, 400);
    });
}, 4000);

Tests.registerAsync("UIKit stack created by a script after the layout is as high as its children", function(next) {
    overlayRoot(function(container) {
        var stack = UI.create("stack", { gap: 8, padding: 10 });
        var wrapped = UI.create("stack", { direction: "row", wrap: true, gap: 8, padding: 10 });
        for (var i = 0; i < 3; i++) {
            var a = Elements.Create("section", {}); a.style.height = 30; a.style.flexShrink = 0; stack.add(a);
        }
        for (var j = 0; j < 10; j++) {
            var b = Elements.Create("section", {}); b.style.width = 100; b.style.height = 30; b.style.flexShrink = 0; wrapped.add(b);
        }
        container.add(stack);
        container.add(wrapped);
        var finish = function(e) { container.removeFromParent(); e && Assert(false, String(e)); next(); };
        setTimeout(function() {
            try {
                Assert.equal(stack.getDimensions().height, 126, "3 rows of 30, 2 gaps of 8 and a padding of 10");
                var row = stack.getDimensions().height;
                Assert(wrapped.getDimensions().height > 50, "a wrapping one has its lines : " + wrapped.getDimensions().height);
                wrapped.wrap = false;
                setTimeout(function() {
                    try {
                        Assert.equal(wrapped.getDimensions().height, 50, "unwrapped : one row, 30 and a padding of 10");
                        finish();
                    } catch (e) { finish(e); }
                }, 300);
            } catch (e) { finish(e); }
        }, 300);
    });
}, 3000);

Tests.registerAsync("UIKit data-table takes a percentage width and flexGrow", function(next) {
    overlayRoot(function(container) {
        container.style.width = 400;
        container.style.flexDirection = "column";
        var pct = Elements.Create("ui-data-table", {});
        pct.style.width = "50%";
        pct.style.height = 100;
        var stretch = Elements.Create("ui-data-table", {});
        stretch.style.alignSelf = "stretch";
        stretch.style.height = 100;
        var plain = Elements.Create("ui-data-table", {});
        plain.style.height = 100;
        var row = Elements.Create("section", {});
        row.style.flexDirection = "row";
        row.style.width = 400;
        var grow = Elements.Create("ui-data-table", {});
        grow.style.flexGrow = 1;
        grow.style.height = 100;
        row.add(grow);
        [pct, stretch, plain, row].forEach(function(e) { container.add(e); });
        var finish = function(e) { container.removeFromParent(); e && Assert(false, String(e)); next(); };
        setTimeout(function() {
            try {
                Assert.equal(pct.getDimensions().width, 200, "50% of 400");
                Assert.equal(stretch.getDimensions().width, 400, "alignSelf: stretch");
                Assert.equal(grow.getDimensions().width, 400, "flexGrow in a row");
                Assert.equal(plain.getDimensions().width, 800, "no size: the default");
                finish();
            } catch (e) { finish(e); }
        }, 300);
    });
}, 3000);

Tests.registerAsync("UIKit tabs size to their tabs and follow them when they come and go", function(next) {
    overlayRoot(function(container) {
        container.style.flexDirection = "row";
        var tabs = Elements.Create("ui-tabs", { variant: "pills" });
        var mk = function(v) { var t = Elements.Create("ui-tab", { value: v, label: "Tab " + v }); return t; };
        container.add(tabs);
        var finish = function(e) { container.removeFromParent(); e && Assert(false, String(e)); next(); };
        var w = function() { return tabs.getDimensions().width; };
        setTimeout(function() {
            try {
                var a = mk("a"), b = mk("b");
                tabs.add(a);
                tabs.add(b);
                setTimeout(function() {
                    try {
                        var two = w();
                        Assert(two > 100, "two tabs give a width : " + two);
                        Assert.equal(tabs.value, "a", "the first tab is selected");
                        var c = mk("c");
                        tabs.add(c);
                        setTimeout(function() {
                            try {
                                Assert(w() > two + 40, "a third tab widens it : " + w() + " vs " + two);
                                a.label = "A much longer label";
                                setTimeout(function() {
                                    try {
                                        Assert(w() > two + 100, "a longer label widens it : " + w());
                                        var wide = w();
                                        tabs.removeChild(c);
                                        setTimeout(function() {
                                            try {
                                                Assert(w() < wide - 40, "removing a tab narrows it : " + w());
                                                finish();
                                            } catch (e) { finish(e); }
                                        }, 150);
                                    } catch (e) { finish(e); }
                                }, 150);
                            } catch (e) { finish(e); }
                        }, 150);
                    } catch (e) { finish(e); }
                }, 150);
            } catch (e) { finish(e); }
        }, 100);
    });
}, 4000);

Tests.registerAsync("UIKit toggle group single : selected, n-model and required", function(next) {
    overlayRoot(function(container) {
        var g = Elements.Create("ui-toggle-group", { mode: "single", required: true, selected: "b" });
        ["a", "b", "c"].forEach(function(v) {
            var t = Elements.Create("ui-toggle", { value: v });
            t.content = v;
            g.add(t);
        });
        container.add(g);
        var finish = function(e) { container.removeFromParent(); e && Assert(false, String(e)); next(); };
        var got = null;
        g.on("input", function(e) { got = e; });
        setTimeout(function() {
            try {
                var ts = g.getChildren();
                Assert(!ts[0].active && ts[1].active && !ts[2].active, "selected=b is on at start");
                g.selected = "c";
                Assert(!ts[1].active && ts[2].active, "setting selected moves it : " + ts.map(function(t) { return t.active; }));
                ts[0].active = true;
                ts[0].emit("input", { active: true });
                Assert.equal(g.selected, "a", "pressing a toggle writes selected");
                Assert.equal(got.value, "a", "the event has value");
                Assert.deepEqual(got.values, ["a"], "and values");
                ts[0].active = false;
                ts[0].emit("input", { active: false });
                Assert.equal(g.selected, "a", "required : the one on stays on");
                Assert(ts[0].active, "and stays pressed");
                finish();
            } catch (e) { finish(e); }
        }, 300);
    });
}, 3000);

// }}}

// {{{ 3D components

// The pixels of the drawing buffer, which has more than one per point of the canvas on some displays
function glPixels(el) {
    var gl = el._gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    el.render();
    var out = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
}

function litPixels(px) {
    var n = 0;
    for (var i = 3; i < px.length; i += 4) {
        if (px[i] > 0) n++;
    }
    return n;
}

function chartCreate(attrs, callback) {
    const id = name("c3");
    wideCreate(`<ui-chart3d id="${id}" ${attrs} style="width: 600"></ui-chart3d>`, function(container) {
        const chart = find(container, id);
        setTimeout(function() { callback(container, chart); }, 900);
    });
}

var GRID = [[10, 40, 20, 30], [25, 5, 45, 15], [35, 30, 10, 50]];

Tests.registerAsync("UIKit chart3d : draws bars, picks them, and describes the hovered one", function(next) {
    chartCreate(`type="bars" :data="[[10, 40, 20, 30], [25, 5, 45, 15], [35, 30, 10, 50]]" prefix="$" labels='{"x": ["a", "b", "c", "d"], "z": ["x", "y", "z"]}'`, function(container, chart) {
        try {
            Assert.equal(chart.settled, true, "the transition ended");
            Assert.ok(chart._gl, "a WebGL 2 context");
            Assert.ok(litPixels(glPixels(chart)) > 2000, "something is drawn");

            var b = UI.bounds(chart), cam = chart._camState, g = chart._geom, L = g.L;
            // the top of the bar of row 1, column 2 (45)
            var p = UI.GL3D.project(cam.vp, [L.cx(2), L.hy(45) - 0.1, L.cz(1)], cam.w, cam.h);
            var hovers = [];
            chart.on("hover", function(e) { hovers.push(e); });
            MouseSteps([
                function() { window.simulateMouse("move", b.left + 5, b.top + 5); },
                function() { window.simulateMouse("move", b.left + p[0], b.top + p[1]); },
                function() { window.simulateMouse("move", b.left + p[0] + 1, b.top + p[1]); },
                function() {},
                function() {}
            ], function() {
                try {
                    var hit = hovers.filter(function(e) { return e.index >= 0; })[0];
                    Assert.ok(hit, "hovering a bar fires hover : " + JSON.stringify(hovers));
                    Assert.equal(hit.row + "," + hit.col, "1,2", "the bar under the mouse");
                    Assert.equal(hit.value, 45, "its value");
                    Assert.equal(chart.overlay.tip.title, "y / c", "the tooltip names it");
                    Assert.equal(chart.overlay.tip.sub, "$45", "and gives its value");
                    Assert.ok(chart._hl[hit.index] > 0.5, "the bar is lifted");
                } finally {
                    done(container, next);
                }
            });
        } catch (e) {
            done(container, next);
            throw e;
        }
    });
}, 6000);

Tests.registerAsync("UIKit chart3d : drag orbits, click selects, the wheel zooms", function(next) {
    chartCreate(`type="bars" wheel-zoom="true" :data="[[10, 40, 20, 30], [25, 5, 45, 15], [35, 30, 10, 50]]"`, function(container, chart) {
        var b = UI.bounds(chart), yaw0 = chart.yaw, zoom0 = chart.zoom, selects = [];
        chart.on("select", function(e) { selects.push(e); });
        var cx = b.left + 100, cy = b.top + 60;
        MouseSteps([
            function() { window.simulateMouse("move", cx, cy); },
            function() { window.simulateMouse("down", cx, cy); },
            function() { window.simulateMouse("move", cx + 30, cy); },
            function() { window.simulateMouse("move", cx + 80, cy); },
            function() { window.simulateMouse("up", cx + 80, cy); },
            function() {},
            function() { window.simulateMouse("wheel", cx + 80, cy, 0, -120); },
            function() {},
            function() {}
        ], function() {
            try {
                Assert.ok(Math.abs(chart.yaw - yaw0) > 0.3 || Math.abs(chart._cam.tyaw - yaw0) > 0.3, "the drag turned the camera (" + yaw0 + " -> " + chart._cam.tyaw + ")");
                Assert.equal(selects.length, 0, "a drag is not a click");
                Assert.ok(chart.zoom > zoom0, "the wheel zoomed in (" + chart.zoom + ")");
            } finally {
                done(container, next);
            }
        });
    });
}, 6000);

Tests.registerAsync("UIKit chart3d : new data animates, then nothing renders", function(next) {
    chartCreate(`type="bars" :data="[[10, 40, 20, 30], [25, 5, 45, 15], [35, 30, 10, 50]]" duration="400"`, function(container, chart) {
        try {
            chart.data = [[50, 10, 20, 30], [25, 25, 25, 25]];
            Assert.equal(chart.settled, false, "a transition starts");
            Assert.equal(chart._dims.R + "x" + chart._dims.C, "3x4", "the rows that go away are still there");
            setTimeout(function() {
                try {
                    Assert.equal(chart.settled, true, "the transition ended");
                    Assert.equal(chart._dims.R + "x" + chart._dims.C, "2x4", "then the grid has the size of the data");
                    Assert.equal(chart._cur[0], 50, "the value reached");
                    Assert.equal(chart._ax.y.max, 60, "the axis follows");
                    var frames = chart._frames;
                    setTimeout(function() {
                        try {
                            Assert.equal(chart._frames, frames, "an idle chart renders nothing");
                        } finally {
                            done(container, next);
                        }
                    }, 400);
                } catch (e) {
                    done(container, next);
                    throw e;
                }
            }, 700);
        } catch (e) {
            done(container, next);
            throw e;
        }
    });
}, 6000);

Tests.registerAsync("UIKit chart3d : a surface and a scatter", function(next) {
    var rows = [], i, j;
    for (i = 0; i < 12; i++) {
        rows.push([]);
        for (j = 0; j < 12; j++) rows[i].push(Math.round(50 + 40 * Math.sin(i / 2) * Math.cos(j / 2)));
    }
    chartCreate(`type="surface"`, function(container, chart) {
        try {
            chart.data = rows;
            setTimeout(function() {
                try {
                    Assert.ok(litPixels(glPixels(chart)) > 3000, "the surface is drawn");
                    var cam = chart._camState, L = chart._geom.L, top = 0;
                    for (i = 0; i < 144; i++) if (chart._cur[i] > chart._cur[top]) top = i;
                    var tr = Math.min(10, Math.floor(top / 12)), tc = Math.min(10, top % 12);
                    var yv = function(r, c) { return L.hy(chart._cur[r * 12 + c]); };
                    // the middle of a triangle of the mesh, not one of its vertices
                    var p = UI.GL3D.project(cam.vp, [(L.cx(tc) * 2 + L.cx(tc + 1)) / 3, (yv(tr, tc) + yv(tr, tc + 1) + yv(tr + 1, tc)) / 3, (L.cz(tr) * 2 + L.cz(tr + 1)) / 3], cam.w, cam.h), b = UI.bounds(chart);
                    var hit = null;
                    chart.on("hover", function(e) { if (e.index >= 0) hit = e; });
                    MouseSteps([
                        function() { window.simulateMouse("move", b.left + 3, b.top + 3); },
                        function() { window.simulateMouse("move", b.left + p[0], b.top + p[1]); },
                        function() { window.simulateMouse("move", b.left + p[0] + 1, b.top + p[1]); },
                        function() {}
                    ], function() {
                        try {
                            Assert.ok(hit && Math.abs(hit.row - tr) <= 1 && Math.abs(hit.col - tc) <= 1, "the surface is picked near the cell : " + JSON.stringify(hit));
                            Assert.equal(hit.value, rows[hit.row][hit.col], "with its value");
                        } finally {
                            chart.type = "scatter";
                            chart.data = [{ x: 0, y: 0, z: 0, label: "A" }, { x: 10, y: 5, z: 3 }, { x: 4, y: 9, z: 8, color: "#ff0000" }];
                            setTimeout(function() {
                                try {
                                    Assert.equal(chart.settled, true, "settled");
                                    Assert.ok(litPixels(glPixels(chart)) > 500, "the points are drawn");
                                    Assert.equal(chart._cur.length, 12, "three points");
                                } finally {
                                    done(container, next);
                                }
                            }, 900);
                        }
                    });
                } catch (e) {
                    done(container, next);
                    throw e;
                }
            }, 900);
        } catch (e) {
            done(container, next);
            throw e;
        }
    });
}, 9000);

function centerPixel(el) {
    var px = glPixels(el), gl = el._gl, w = gl.drawingBufferWidth, i = ((gl.drawingBufferHeight >> 1) * w + (w >> 1)) * 4;
    return [px[i], px[i + 1], px[i + 2]];
}

function globeCreate(attrs, callback) {
    const id = name("gl");
    wideCreate(`<ui-globe id="${id}" ${attrs} style="width: 600"></ui-globe>`, function(container) {
        const globe = find(container, id);
        setTimeout(function() { callback(container, globe); }, 1000);
    });
}

Tests.registerAsync("UIKit globe : the land is a distance field, sharp at any zoom", function(next) {
    globeCreate(`canvas-height="360" lit="false"`, function(container, globe) {
        try {
            globe.rotation = { lat: 5, lon: 20 };
            globe._cam.yaw = globe._cam.tyaw; globe._cam.pitch = globe._cam.tpitch;
            Assert.ok(globe._landLoaded, "the land texture loaded");
            var africa = centerPixel(globe);
            globe.rotation = { lat: 0, lon: -25 };
            setTimeout(function() {
                try {
                    var atlantic = centerPixel(globe);
                    var diff = Math.abs(africa[0] - atlantic[0]) + Math.abs(africa[1] - atlantic[1]) + Math.abs(africa[2] - atlantic[2]);
                    Assert.ok(diff > 40, "land and sea have other colors : " + africa + " / " + atlantic);
                    Assert.ok(litPixels(glPixels(globe)) > 20000, "the Earth is drawn");
                    var v = globe.getView();
                    Assert.ok(Math.abs(v.lon + 25) < 1 && Math.abs(v.lat) < 1, "the view follows rotation : " + JSON.stringify(v));
                } finally {
                    done(container, next);
                }
            }, 700);
        } catch (e) {
            done(container, next);
            throw e;
        }
    });
}, 6000);

Tests.registerAsync("UIKit globe : markers hover, a click gives lat/lon, flyTo, idle", function(next) {
    var pts = [{ lat: 20, lon: 10, label: "Center", value: 3 }, { lat: 40, lon: 30, label: "Far" }];
    globeCreate(`canvas-height="360"`, function(container, globe) {
        globe.points = pts;
        globe.arcs = [{ from: pts[0], to: pts[1] }];
        setTimeout(function() {
            try {
                Assert.ok(litPixels(glPixels(globe)) > 20000, "drawn with its markers and arcs");
                var b = UI.bounds(globe), cam = globe._camState, hovers = [], clicks = [];
                globe.on("hover", function(e) { hovers.push(e); });
                globe.on("select", function(e) { clicks.push(e); });
                var cx = b.left + cam.w / 2, cy = b.top + cam.h / 2;
                var m = globe._markers[1].u, p = UI.GL3D.project(cam.vp, [m[0] * 1.006, m[1] * 1.006, m[2] * 1.006], cam.w, cam.h);
                MouseSteps([
                    function() { window.simulateMouse("move", b.left + 4, b.top + 4); },
                    function() { window.simulateMouse("move", b.left + p[0], b.top + p[1]); },
                    function() { window.simulateMouse("move", b.left + p[0] + 1, b.top + p[1]); },
                    function() {},
                    function() { window.simulateMouse("move", cx, cy + 40); },
                    function() { window.simulateMouse("move", cx, cy); },
                    function() { window.simulateMouse("click", cx, cy); },
                    function() {}
                ], function() {
                    try {
                        var over = hovers.filter(function(e) { return e.index == 1; })[0];
                        Assert.ok(over && over.point.label == "Far", "hovering a marker gives it : " + JSON.stringify(hovers));
                        Assert.ok(hovers.some(function(e) { return e.index == -1; }), "leaving it fires index -1");
                        Assert.ok(clicks.length >= 1, "a click on the Earth fires select");
                        var c = clicks[clicks.length - 1];
                        Assert.ok(Math.abs(c.lat - 20) < 3 && Math.abs(c.lon - 10) < 3, "the center of the view is the rotation : " + c.lat + ", " + c.lon);
                        globe.flyTo(-30, 100, 300);
                        setTimeout(function() {
                            try {
                                var v = globe.getView();
                                Assert.ok(Math.abs(v.lat + 30) < 1 && Math.abs(v.lon - 100) < 1, "flyTo arrived : " + JSON.stringify(v));
                                var frames = globe._frames;
                                setTimeout(function() {
                                    try {
                                        Assert.equal(globe._frames, frames, "an idle globe renders nothing");
                                    } finally {
                                        done(container, next);
                                    }
                                }, 400);
                            } catch (e) {
                                done(container, next);
                                throw e;
                            }
                        }, 700);
                    } catch (e) {
                        done(container, next);
                        throw e;
                    }
                });
            } catch (e) {
                done(container, next);
                throw e;
            }
        }, 300);
    });
}, 9000);

// }}}
// {{{ What a phone has

/*
    The keyboard of a screen comes for the component that takes text, and a finger leaves nothing
    hovered. A desktop has neither : the natives are replaced and the finger is window.touch()
*/
Tests.registerAsync("UIKit the keyboard of a screen is asked for what takes text, made for it", function(next) {
    const ids = { text: name("kb"), password: name("kb"), area: name("kb"), button: name("kb"), otp: name("kb") };
    const start = window.startTextInput, stop = window.stopTextInput;
    const asked = [];

    mouseCreate(`<ui-input id="${ids.text}"></ui-input><ui-input id="${ids.password}" type="password"></ui-input>
                 <ui-textarea id="${ids.area}"></ui-textarea><ui-button id="${ids.button}">Go</ui-button>
                 <ui-input-otp id="${ids.otp}"></ui-input-otp>`, function(container) {
        const el = function(which) { return find(container, ids[which]); };

        window.startTextInput = function(options) {
            asked.push([options.type, options.multiline === true, options.enterKey, options.autocapitalize,
                        options.autocorrect].join(":"));
        };
        window.stopTextInput = function() { asked.push("stop"); };

        try {
            UI.focus(el("text"));
            // From a field to another : the keyboard changes, and doesn't leave
            UI.focus(el("password"));
            UI.focus(el("area"));
            UI.focus(el("otp"));
            UI.focus(el("button"));
            // Nothing more for what takes no text
            UI.blur();
            el("text").readonly = true;
            UI.focus(el("text"));
            UI.blur();
            el("text").readonly = false;
            UI.focus(el("text"));
            UI.blur();

            Assert.equal(asked.join(" "),
                         "text:false:enter:sentences:true password:false:enter:none:false text:true:enter:sentences:true "
                         + "number:false:done:none:false stop text:false:enter:sentences:true stop",
                         "what the system was asked");
        } finally {
            window.startTextInput = start;
            window.stopTextInput = stop;
            UI.blur();
            done(container, next);
        }
    });
}, 3000);

Tests.registerAsync("UIKit a finger that lifted leaves nothing hovered, the mouse does", function(next) {
    const id = name("tap");

    mouseCreate(`<ui-button id="${id}">Tap</ui-button>`, function(container) {
        const button = find(container, id);
        const b = UI.bounds(button);
        const x = Math.round(b.left + b.width / 2), y = Math.round(b.top + b.height / 2);
        const seen = [];
        let clicks = 0;

        button.on("click", function() { clicks++; });

        MouseSteps([
            function() { window.simulateMouse("move", x, y); },
            function() { window.simulateMouse("click", x, y); },
            function() { seen.push("clicked:" + button.hovered); window.simulateMouse("move", 290, 190); },
            function() { seen.push("away:" + button.hovered); window.touch("start", 1, x, y); },
            function() {},
            function() { seen.push("finger:" + button.hovered); window.touch("end", 1, x, y); },
            function() {}
        ], function() {
            try {
                seen.push("lifted:" + button.hovered);
                Assert.equal(seen.join(" "), "clicked:true away:false finger:true lifted:false",
                             "hovered under the mouse after its click, and under the finger only while it's down");
                Assert.equal(clicks, 2, "a click of the mouse and a tap");
            } finally {
                done(container, next);
            }
        });
    });
}, 4000);

// }}}
// {{{ QR code

// What decoders read back (the ones of macOS, when it was written) : a number per matrix
function modules(text) {
    const m = UI.qrMatrix(text);
    let hash = 0x811c9dc5;
    for (let y = 0; y < m.size; y++) {
        for (let x = 0; x < m.size; x++) {
            hash = Math.imul(hash ^ (m.get(x, y) ? 1 : 0), 0x01000193) >>> 0;
        }
    }
    return m.size + ":" + hash.toString(16);
}

Tests.register("UIKit a QR code has the modules decoders read", function() {
    Assert.equal(modules("nidium"), "21:f7bd8325", "version 1");
    Assert.equal(modules("https://example.com/?q=\u00e9\u20ac"), "29:2bc282f9", "UTF-8");
    Assert.equal(modules("0123456789abcdef".repeat(20)), "69:b215a23b", "with the number of its version, and blocks of two lengths");
    Assert.throws(() => UI.qrMatrix("x".repeat(2332)), "more than a code holds");
});

// }}}

})();
