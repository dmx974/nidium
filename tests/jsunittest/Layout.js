/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// Flexbox layout (Yoga) : check the position and the size of the children of a container

(function() {

// |style| : properties of the container, |children| : properties of each child
function layout(style, children, callback) {
    var container = new Canvas(200, 100);
    container.position = "absolute";
    container.left = 0;
    container.top = 0;
    Object.assign(container, style);

    var canvases = children.map(function(props) {
        var canvas = new Canvas(40, 20);
        Object.assign(canvas, props);
        container.add(canvas);
        return canvas;
    });

    document.canvas.add(container);

    // The layout is computed with the next frame
    setTimeout(function() {
        var boxes = canvases.map(function(canvas) {
            var d = canvas.getDimensions();
            return [d.left, d.top, d.width, d.height].map(Math.round).join(",");
        });
        container.removeFromParent();
        callback(boxes);
    }, 80);
}

function check(name, style, children, expected) {
    Tests.registerAsync("Layout " + name, function(next) {
        layout(style, children, function(boxes) {
            Assert.equal(boxes.join(" "), expected.join(" "), "Unexpected layout");
            next();
        });
    }, 2000);
}

check("row", {flexDirection: "row"}, [{}, {}, {flexGrow: 1}],
      ["0,0,40,20", "40,0,40,20", "80,0,120,20"]);

check("column", {flexDirection: "column", alignItems: "center"}, [{}, {}],
      ["80,0,40,20", "80,20,40,20"]);

check("justifyContent", {flexDirection: "row", justifyContent: "space-between"}, [{}, {}, {}],
      ["0,0,40,20", "80,0,40,20", "160,0,40,20"]);

check("justifyContent space-evenly", {flexDirection: "row", justifyContent: "space-evenly"}, [{}, {}, {}],
      ["20,0,40,20", "80,0,40,20", "140,0,40,20"]);

check("gap", {flexDirection: "row", gap: 10}, [{}, {}, {flexGrow: 1}],
      ["0,0,40,20", "50,0,40,20", "100,0,100,20"]);

check("gap in percents", {flexDirection: "row", gap: "10%"}, [{}, {}],
      ["0,0,40,20", "60,0,40,20"]);

check("rowGap & columnGap", {flexDirection: "row", flexWrap: "wrap", rowGap: 6, columnGap: 20},
      [{width: 90}, {width: 90}, {width: 90}],
      ["0,0,90,20", "110,0,90,20", "0,26,90,20"]);

/*
    The second one can only shrink to nothing, and the third one takes the rest of what is
    missing. Yoga worked out what the third one would lose from what the second one had left
    (nothing): it froze it at its minimum too, found space to spare, and shrank nothing
    (patch/yoga_flex_items.patch, as the four after it).
*/
check("flexShrink, when an item is at its minimum", {flexDirection: "row"},
      [{width: 120, flexShrink: 0}, {width: 40, flexShrink: 20, minWidth: 0}, {width: 100, flexShrink: 1, minWidth: 50}],
      ["0,0,120,20", "120,0,0,20", "120,0,80,20"]);

// The minimums only count for the items that would be narrower: the space isn't what is left once each has its own
check("flexGrow, with minimums that are smaller", {flexDirection: "row"},
      [{flexGrow: 1, flexBasis: 0, minWidth: 60}, {flexGrow: 1, flexBasis: 0, minWidth: 10}],
      ["0,0,100,20", "100,0,100,20"]);

check("flexGrow, with a minimum that is larger", {flexDirection: "row"},
      [{flexGrow: 1, flexBasis: 0, minWidth: 120}, {flexGrow: 1, flexBasis: 0, minWidth: 10}],
      ["0,0,120,20", "120,0,80,20"]);

// The second one is only stopped once the first one is
check("flexShrink, when an item stops another one", {flexDirection: "row"},
      [{width: 200, flexShrink: 1, minWidth: 150}, {width: 60, flexShrink: 1, minWidth: 40}, {width: 100, flexShrink: 1, minWidth: 0}],
      ["0,0,150,20", "150,0,40,20", "190,0,10,20"]);

check("minWidth over maxWidth", {flexDirection: "row"}, [{width: 100, maxWidth: 50, minWidth: 80}],
      ["0,0,80,20"]);

// A ratio only gives a size the style doesn't: a width of 100% stays the one of the column, not its flexed
// height times the ratio
check("aspectRatio of an item whose width is given", {flexDirection: "column"},
      [{width: 40, height: 20, flexShrink: 0}, {width: "100%", height: "auto", flexGrow: 1, flexShrink: 1, minHeight: 0, aspectRatio: 2}],
      ["0,0,40,20", "0,20,200,80"]);

/*
    flex: 1 (a basis of 0%) in a column as high as what it has: the percentage is of a size the column
    doesn't have, so the basis is what the item has (CSS). Yoga took it of the space available, and the
    item got 0.
*/
Tests.registerAsync("Layout flexBasis in percents, in a container of no size", function(next) {
    var make = function(style) {
        var canvas = new Canvas(0, 0);
        canvas.setLayout(style);
        return canvas;
    };
    var row = make({position: "absolute", left: 0, top: 0, width: 200, height: 100, flexDirection: "row", alignItems: "center"});
    var column = make({flexDirection: "column", flexGrow: 1});
    var item = make({flexGrow: 1, flexBasis: "0%", minHeight: 0});

    item.add(make({width: 40, height: 20, flexShrink: 0}));
    column.add(item);
    column.add(make({width: 40, height: 14}));
    row.add(column);
    document.canvas.add(row);

    setTimeout(function() {
        var d = item.getDimensions(), c = column.getDimensions();
        row.removeFromParent();
        Assert.equal(Math.round(d.height) + " " + Math.round(c.height), "20 34", "Unexpected layout");
        next();
    }, 80);
}, 2000);

// The same for the elements : the flex-1 class and style.flex are flex: 1 of CSS, and a card keeps its height
["class", "style"].forEach(function(way) {
    Tests.registerAsync("Layout flex: 1 in a card as high as its content, by its " + way, function(next) {
        var section = function(parent, style, attributes) {
            var element = require("Elements").Create("section", attributes || {});
            Object.assign(element.style, style);
            parent.add(element);
            return element;
        };
        var column = section(document.canvas, {position: "absolute", left: 0, top: 0, width: 200, flexDirection: "column"});
        var card = section(column, {flexDirection: "column", padding: 8});
        var body = section(card, {flexDirection: "column"}, way == "class" ? {"class": "flex-1"} : null);

        if (way == "style") {
            body.style.flex = 1;
        }
        section(body, {height: 30, flexShrink: 0});
        section(body, {height: 20, flexShrink: 0});

        setTimeout(function() {
            var heights = [card.getDimensions().height, body.getDimensions().height].join(" ");
            column.removeFromParent();
            Assert.equal(heights, "66 50", "Unexpected layout");
            Assert.equal(body.style.flexBasis, "0%", "flex: 1 is a basis of 0%");
            next();
        }, 80);
    }, 2000);
});

// The <layout> of an application is the size of the window: what is flex: 1 in it isn't as high as a long list it has
Tests.registerAsync("Layout flex: 1 in a <layout>, with more than it can show", function(next) {
    const { Create } = require("Elements");
    const add = function(parent, name, attributes, style) {
        const element = Create(name, attributes);
        Object.assign(element.style, style);
        parent.add(element);
        return element;
    };
    const root = add(document.canvas, "section", {}, {position: "absolute", left: 0, top: 0, width: 200, height: 100, flexDirection: "column"});
    const app = add(add(root, "layout", {}, {}), "section", {}, {flexDirection: "column", width: "100%", height: "100%"});

    add(app, "section", {}, {height: 20, flexShrink: 0});
    const list = add(app, "section", {"class": "flex-1"}, {flexDirection: "column"});
    add(list, "section", {}, {height: 1000, flexShrink: 0});

    setTimeout(function() {
        const heights = [app.getDimensions().height, list.getDimensions().height].join(" ");
        root.removeFromParent();
        Assert.equal(heights, "100 80", "Unexpected layout");
        next();
    }, 80);
}, 2000);

// The names CSS has now, the same as flex-start and flex-end
check("alignItems and justifyContent end", {flexDirection: "row", alignItems: "end", justifyContent: "end"}, [{}, {alignSelf: "start"}],
      ["120,80,40,20", "160,0,40,20"]);

check("flexWrap", {flexDirection: "row", flexWrap: "wrap"}, [{width: 120}, {width: 120}],
      ["0,0,120,20", "0,20,120,20"]);

check("flexWrap nowrap", {flexDirection: "row", flexWrap: "nowrap"}, [{width: 120}, {width: 120}],
      ["0,0,120,20", "120,0,120,20"]);

check("alignContent", {flexDirection: "row", flexWrap: "wrap", alignContent: "flex-end"},
      [{width: 120}, {width: 120}],
      ["0,60,120,20", "0,80,120,20"]);

check("alignContent space-between", {flexDirection: "row", flexWrap: "wrap", alignContent: "space-between"},
      [{width: 120}, {width: 120}],
      ["0,0,120,20", "0,80,120,20"]);

// A gap set from JS after the creation of the container (the layout has to take it into account)
Tests.registerAsync("Layout gap set after creation (canvas)", function(next) {
    var container = new Canvas(200, 100);
    container.position = "absolute";
    container.left = 0;
    container.top = 0;
    container.flexDirection = "row";
    document.canvas.add(container);

    var canvases = [];
    for (var i = 0; i < 3; i++) {
        var child = new Canvas(20, 20);
        child.width = 20;
        container.add(child);
        canvases.push(child);
    }

    container.gap = 10;

    setTimeout(function() {
        var left = canvases[2].getDimensions().left;
        container.removeFromParent();
        Assert.equal(Math.round(left), 60, "third child left, gap 10 set from JS");
        next();
    }, 50);
}, 2000);

Tests.registerAsync("Layout gap set after creation (element style)", function(next) {
    var container = document.createElement("section");
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 200;
    container.style.height = 100;
    container.style.flexDirection = "row";
    document.canvas.add(container);

    var children = [];
    for (var i = 0; i < 3; i++) {
        var child = document.createElement("section");
        child.style.width = 20;
        child.style.height = 20;
        container.add(child);
        children.push(child);
    }

    container.style.gap = 10;

    setTimeout(function() {
        var left = children[2].getDimensions().left;
        container.removeFromParent();
        Assert.equal(Math.round(left), 60, "third child left, gap 10 set from JS on style");
        next();
    }, 50);
}, 2000);

// The percentages of a child out of the flow are relative to the padding box of its parent, like in CSS
check("absolute child in percents", {paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10},
      [{position: "absolute", left: 0, top: 0, width: "100%", height: "50%"}, {}],
      ["0,0,200,50", "10,10,40,20"]);

// Without left nor top, a child out of the flow starts at the edge of its parent, not after its padding
check("child out of the flow without position", {paddingLeft: 10, paddingTop: 6, paddingRight: 10, paddingBottom: 6},
      [{position: "relative"}, {}, {position: "relative", width: "100%", height: "100%"}],
      ["0,0,40,20", "10,6,40,20", "0,0,200,100"]);

// A canvas inserted before another is laid out before it too (it was laid out last)
Tests.registerAsync("Layout insertBefore", function(next) {
    var container = new Canvas(200, 100);
    var first = new Canvas(40, 20), second = new Canvas(40, 20), third = new Canvas(40, 20);

    container.position = "absolute";
    container.left = 0;
    container.top = 0;
    container.flexDirection = "row";
    container.add(second);
    container.insertBefore(first, second);
    container.add(third);
    document.canvas.add(container);

    setTimeout(function() {
        var lefts = [first, second, third].map(function(canvas) {
            return Math.round(canvas.getDimensions().left);
        });

        container.removeFromParent();
        Assert.equal(lefts.join(","), "0,40,80", "The canvases should be laid out in their order");
        next();
    }, 80);
}, 1000);

// The style Yoga gets with the names and the meanings of CSS : what the boxes of the DOM use
Tests.registerAsync("Layout setLayout", function(next) {
    var container = new Canvas();
    var child = new Canvas(), copy = new Canvas(), absolute = new Canvas();

    container.setLayout({
        position: "absolute", left: 0, top: 0, width: 200, height: 100, boxSizing: "border-box",
        paddingLeft: 10, paddingTop: 10, borderLeftWidth: 5, borderTopWidth: 5
    });
    child.setLayout({ width: "40%", height: 20, marginLeft: "auto", boxSizing: "border-box" });
    // The style of another canvas
    copy.setLayout(child);
    // Without left nor top : after the padding of its parent, as CSS says
    absolute.setLayout({ position: "absolute", width: 10, height: 10 });
    container.add(child);
    container.add(copy);
    container.add(absolute);
    document.canvas.add(container);

    setTimeout(function() {
        var boxes = [child, copy, absolute].map(function(canvas) {
            var d = canvas.getDimensions();
            return [d.left, d.top, d.width, d.height].map(Math.round).join(",");
        });

        container.removeFromParent();
        Assert.equal(boxes.join(" "), "126,15,74,20 126,35,74,20 15,15,10,10",
                     "The borders, the automatic margin and the copied style should be applied");
        next();
    }, 80);
}, 1000);

// An item of setLayout() isn't made smaller than what it has, as in CSS. A canvas of an application is.
Tests.registerAsync("Layout setLayout, automatic minimum sizes", function(next) {
    var row = new Canvas(), item = new Canvas(), least = new Canvas(), shown = new Canvas(), copy = new Canvas();
    var brick = new Canvas(), other = new Canvas();
    var plain = new Canvas(100, 10), flexible = new Canvas();

    row.setLayout({ position: "absolute", left: 0, top: 0, width: 100, height: 10, flexDirection: "row" });
    item.setLayout({ width: 90, flexShrink: 1 });
    least.setLayout({ width: 90, flexShrink: 1, minWidth: 0 });
    // What a canvas without child has to show, which isn't a part of the style that is copied
    shown.setLayout({ width: 90, flexShrink: 1, minContentWidth: 40 });
    copy.setLayout(shown);
    brick.setLayout({ width: 70, height: 10 });
    other.setLayout({ width: 70, height: 10 });
    item.add(brick);
    least.add(other);
    [item, least, shown, copy].forEach(function(canvas) { row.add(canvas); });
    document.canvas.add(row);

    plain.position = "absolute";
    plain.flexDirection = "row";
    flexible.width = 200;
    flexible.flexShrink = 1;
    flexible.add(new Canvas(150, 10));
    plain.add(flexible);
    document.canvas.add(plain);

    setTimeout(function() {
        var widths = [item, least, shown, copy, flexible].map(function(canvas) { return Math.round(canvas.getDimensions().width); });

        row.removeFromParent();
        plain.removeFromParent();
        Assert.equal(widths.join(","), "70,0,40,0,100", "Only the boxes of CSS keep what they have");
        next();
    }, 80);
}, 1000);

Tests.register("Layout properties", function() {
    var canvas = new Canvas(10, 10);

    Assert.equal(canvas.gap, undefined, "gap isn't set by default");
    Assert.equal(canvas.justifyContent, "flex-start", "justifyContent by default");
    Assert.equal(canvas.alignContent, "flex-start", "alignContent by default");

    canvas.gap = 4;
    canvas.rowGap = 6;
    Assert.equal(canvas.gap, 4);
    Assert.equal(canvas.rowGap, 6);
    Assert.equal(canvas.columnGap, undefined);

    canvas.gap = "12.5%";
    canvas.rowGap = "10%";
    Assert.strictEqual(canvas.gap, "12.5%", "a percentage is read back as one");
    Assert.strictEqual(canvas.rowGap, "10%");

    canvas.gap = undefined;
    Assert.equal(canvas.gap, undefined, "gap can be unset");

    Assert.equal(canvas.flexBasis, "auto", "flexBasis by default");
    canvas.flexBasis = 12;
    Assert.equal(canvas.flexBasis, 12);
    canvas.flexBasis = "50%";
    Assert.equal(canvas.flexBasis, "50%", "a basis in percents");
    canvas.flexBasis = "auto";
    Assert.equal(canvas.flexBasis, "auto");
    canvas.flexBasis = "7";
    Assert.equal(canvas.flexBasis, 7, "a number as a text");
    canvas.flexBasis = undefined;
    Assert.equal(canvas.flexBasis, "auto", "flexBasis can be unset");

    canvas.gap = "5%";
    Assert.equal(canvas.gap, "5%", "a gap in percents");

    canvas.alignContent = "space-around";
    Assert.equal(canvas.alignContent, "space-around");
    Assert.equal(canvas.alignItems, "stretch", "alignContent doesn't change alignItems");

    canvas.justifyContent = "space-evenly";
    Assert.equal(canvas.justifyContent, "space-evenly");

    canvas.flexWrap = "wrap-reverse";
    Assert.equal(canvas.flexWrap, "wrap-reverse");
});

// The framework only asks for frames while an animation runs
Tests.registerAsync("setAnimation (one after the other)", function(next) {
    var canvas = new Canvas(40, 20);

    canvas.position = "absolute";
    canvas.left = 0;
    canvas.top = 0;
    document.canvas.add(canvas);

    var first = setAnimation(function(c) { c.left = 100; }, 100, Easing.Exponential.Out, canvas);

    first.onFinish = function() {
        Assert.equal(canvas.left, 100);

        // Nothing is animated for a while : the next one starts the loop again
        setTimeout(function() {
            var second = setAnimation(function(c) { c.left = 20; }, 100, Easing.Exponential.Out, canvas);

            second.onFinish = function() {
                Assert.equal(canvas.left, 20);
                canvas.removeFromParent();
                next();
            };
        }, 150);
    };
}, 3000);

// "auto" is CSS : no size of its own (unset), not the number 0
Tests.registerAsync("Layout : auto sizes are unset", function(next) {
    var box = document.createElement("section");
    var child = document.createElement("section");
    box.style.position = "absolute";
    box.style.left = 0;
    box.style.top = 0;
    box.style.width = 90;
    box.style.height = 80;
    child.style.width = 40;
    child.style.height = 30;
    box.add(child);
    document.canvas.add(box);

    setTimeout(function() {
        Assert.equal(Math.round(box.getDimensions().height), 80, "the height that was set");

        box.style.height = "auto";
        box.style.width = "auto";
        Assert.equal(box.style.height, undefined, "style.height = auto is unset, not 0");
        Assert.equal(box.style.width, undefined, "style.width = auto is unset, not 0");
        Assert.equal(box.height, undefined, "the height of the canvas is unset");

        setTimeout(function() {
            var d = box.getDimensions();
            Assert.equal(Math.round(d.height), 30, "auto height : the height of its children (" + d.height + ")");
            Assert.ok(d.width > 0, "auto width is not 0 (" + d.width + ")");
            box.removeFromParent();
            next();
        }, 100);
    }, 100);
}, 3000);

// A framework element only has a 2D context (a surface on the GPU) once it has something to paint
Tests.registerAsync("Element context (created when there is something to paint)", function(next) {
    var plain = document.createElement("section");
    var painted = document.createElement("section");

    for (var el of [plain, painted]) {
        el.style.position = "absolute";
        el.style.left = 0;
        el.style.top = 0;
        el.style.width = 50;
        el.style.height = 50;
        // Painted by JS : the native painting has no context (see NSS.js)
        el.style.nativePaint = false;
    }

    painted.style.backgroundColor = "#ff0000";

    document.canvas.add(plain);
    document.canvas.add(painted);

    // They are loaded and painted with the next frame
    setTimeout(function() {
        Assert.equal(plain.__ctx, undefined, "An element without anything to paint shouldn't have a context");
        Assert.notEqual(painted.__ctx, undefined, "An element with a background should have a context");

        var data = painted.__ctx.getImageData(10, 10, 1, 1).data;
        Assert.equal(Array.from(data).join(","), "255,0,0,255", "The background should be painted");

        // Something to paint : it gets its context with the next frame
        plain.style.backgroundColor = "#0000ff";

        setTimeout(function() {
            Assert.notEqual(plain.__ctx, undefined, "The element now has a background, it should have a context");

            data = plain.__ctx.getImageData(10, 10, 1, 1).data;
            Assert.equal(Array.from(data).join(","), "0,0,255,255", "The new background should be painted");

            plain.removeFromParent();
            painted.removeFromParent();
            next();
        }, 80);
    }, 80);
}, 3000);

// An attribute without value (<script setup>, disabled) is present : its value is "true"
Tests.register("NML attributes without value", function() {
    var tree = NML.parse('<section id="a" loading><ui-button disabled variant="x">Hi</ui-button></section>');
    Assert.equal(tree[0].attributes.loading, "true", "bare attribute before >");
    Assert.equal(tree[0].attributes.id, "a", "attribute with a value");
    var button = tree[0].children[0];
    Assert.equal(button.attributes.disabled, "true", "bare attribute followed by another");
    Assert.equal(button.attributes.variant, "x", "the next attribute");
});

// The code of a <script> with attributes is read as it is (not as XML), and a <script/> has no content
Tests.register("NML script with attributes", function() {
    var tree = NML.parse('<section><script setup>var x = 1 < 2 && true;</script><script src="a.js"/><span>after</span></section>');
    var children = tree[0].children;
    Assert.equal(children.length, 3, "three children");
    Assert.equal(children[0].attributes.setup, "true", "bare attribute of the script");
    Assert.ok(JSON.stringify(children[0]).indexOf("1 < 2 && true") >= 0, "code kept as it is");
    Assert.equal(children[1].attributes.src, "a.js", "self-closing script");
    Assert.equal(children[2].type, "span", "what follows it");
});

// The ends of lines are the ones of XML, "\n", whatever the text has : a file written on Windows has "\r\n"
Tests.register("NML line ends", function() {
    var text = JSON.stringify(NML.parse("<section>\r\n<span>one\r\ntwo\rthree\nfour</span>\r\n</section>"));
    Assert.ok(text.indexOf("one\\ntwo\\nthree\\nfour") >= 0, "one line feed for each : " + text);
    Assert.equal(text.indexOf("\\r"), -1, "no carriage return is left");

    var error = {};
    Assert.strictEqual(NML.parse("<section>\r<span>a</span>\r<span>b</section>", error), null, "null");
    Assert.equal(error.line, 3, "the lines of an error are counted the same way");
});

// An NML that can't be parsed : null, and the line and message of the error
Tests.register("NML parse error line", function() {
    var error = {};
    Assert.strictEqual(NML.parse("<section>\n<span>a</span>\n<span>b</section>", error), null, "null");
    Assert.equal(error.line, 3, "line");
    Assert.ok(error.message.length > 0, "message");
    Assert.strictEqual(NML.parse("<section>"), null, "without the error object");
});

// requestAnimationFrame() : an id, the order of the calls, cancelAnimationFrame()
Tests.registerAsync("requestAnimationFrame order and cancel", function(next) {
    var calls = [];
    var a = requestAnimationFrame(function() { calls.push("a"); cancelAnimationFrame(c); });
    var b = requestAnimationFrame(function() { calls.push("b"); });
    var c = requestAnimationFrame(function() { calls.push("c"); });
    var d = requestAnimationFrame(function() { calls.push("d"); });
    cancelAnimationFrame(b);
    Assert.ok(a > 0 && b > a && c > b, "ids");
    setTimeout(function() {
        Assert.equal(calls.join(","), "a,d", "a and d, in order");
        next();
    }, 300);
}, 2000);

})();

Tests.registerAsync("Layout insertBefore puts the child at its place in the flow", function(next) {
    var row = new Canvas(300, 20);
    row.flexDirection = "row";
    document.canvas.add(row);

    var a = new Canvas(10, 10), b = new Canvas(20, 10), c = new Canvas(30, 10);
    row.add(a);
    row.add(b);
    row.insertBefore(c, a);

    setTimeout(function() {
        Assert.equal(c.getDimensions().left, 0, "the inserted canvas is first");
        Assert.equal(a.getDimensions().left, 30, "then the one it was inserted before");
        Assert.equal(b.getDimensions().left, 40, "then the last one");
        row.removeFromParent();
        next();
    }, 50);
}, 2000);

/* What scrolls clips what it has and isn't a closed box: columns had the height that is seen, and their padding was lost */
Tests.registerAsync("Columns in what scrolls have their own height", function(next) {
    const heights = [];

    for (const order of ["overflow first", "scrollable first"]) {
        const view = new Canvas(200, 100), row = new Canvas(), column = new Canvas(), box = new Canvas(50, 300);
        view.flexDirection = "column";
        if (order == "overflow first") {
            view.overflow = false;
            view.scrollableY = true;
        } else {
            view.scrollableY = true;
            view.overflow = false;
        }
        row.flexDirection = "row";
        row.flexShrink = 0;
        row.paddingBottom = 28;
        column.flexDirection = "column";
        box.flexShrink = 0;
        column.add(box);
        row.add(column);
        view.add(row);
        document.canvas.add(view);
        heights.push([order, view, row]);
    }

    requestAnimationFrame(() => setTimeout(() => {
        try {
            for (const [order, view, row] of heights) {
                Assert.equal(row.getDimensions().height, 328, "the row, " + order);
                Assert.equal(view.getDimensions().height, 100, "what scrolls keeps its height, " + order);
            }
        } finally {
            heights.forEach(([, view]) => view.removeFromParent());
            next();
        }
    }, 60));
}, 3000);

Tests.registerAsync("document.getFrameRecords() gives the steps and the damage of each frame", function(next) {
    Assert.equal(typeof document.getFrameRecords, "function", "document.getFrameRecords exists");
    var all = document.getFrameRecords();
    var since = all.length ? all[all.length - 1].frame : -1;
    var box = new Canvas(40, 30);
    var ctx = box.getContext("2d");
    box.position = "absolute";
    box.left = 10;
    box.top = 10;
    document.canvas.add(box);
    var n = 0;
    var step = function() {
        ctx.fillStyle = n % 2 ? "red" : "blue";
        ctx.fillRect(0, 0, 40, 30);
        if (++n < 6) {
            requestAnimationFrame(step);
            return;
        }
        setTimeout(function() {
            var list = document.getFrameRecords(since);
            Assert.ok(list.length >= 3, "the new frames are recorded (" + list.length + ")");
            var last = -1, drawn = null;
            list.forEach(function(r) {
                Assert.ok(r.frame > since && r.frame > last, "after |since|, in order");
                last = r.frame;
                ["js", "layout", "layerize", "comp", "draw", "flush", "events", "wait"].forEach(function(k) {
                    Assert.ok(typeof r[k] == "number" && r[k] >= 0, "the step " + k);
                });
                Assert.ok(r.composed >= 1 && r.changed <= r.composed, "composed / changed");
                Assert.ok(r.heap > 0, "the size of the JS heap");
                Assert.ok(r.now <= performance.now() && r.now > performance.now() - 5000, "now : the clock of performance.now()");
                if (r.drawn) drawn = r;
            });
            Assert.ok(drawn !== null, "a frame was drawn");
            Assert.ok(drawn.pixels > 0 && drawn.damage.length >= 4 && drawn.damage.length % 4 == 0,
                      "a drawn frame has its damage rectangles");
            var none = document.getFrameRecords(last);
            Assert.equal(none.length, 0, "nothing after the last frame");
            box.removeFromParent();
            next();
        }, 100);
    };
    requestAnimationFrame(step);
}, 3000);

// It read the size that was asked (NaN, or the number of a percentage) and the place that was asked
Tests.registerAsync("Canvas.getVisibleRect()", function(next) {
    var rect = function(canvas) {
        var r = canvas.getVisibleRect();
        return [r.left, r.top, r.width, r.height].join();
    };
    var clip = new Canvas(200, 100), half = new Canvas(10, 50), over = new Canvas(50, 50), out = new Canvas(20, 20);

    Assert.equal(rect(clip), "0,0,0,0", "not in the window");

    clip.position = "relative";
    clip.left = 30;
    clip.top = 40;
    clip.overflow = false;
    clip.flexDirection = "row";
    half.width = "50%";
    [over, out].forEach(function(canvas) { canvas.position = "relative"; clip.add(canvas); });
    over.left = 180;
    over.top = 10;
    out.left = 500;
    clip.add(half);
    document.canvas.add(clip);
    Assert.equal(rect(half), "0,0,0,0", "not placed yet");

    setTimeout(function() {
        // What it asks says nothing of where it is, nor changes it
        Assert.equal(over.__outofbound, false);
        var rects = [clip, half, over].map(rect), gone = out.getVisibleRect(), root = document.canvas.getVisibleRect();
        clip.removeFromParent();

        Assert.equal(rects[0], "30,40,200,100");
        Assert.equal(rects[1], "30,40,100,50", "placed by the layout, with a size in percents");
        Assert.equal(rects[2], "210,50,20,50", "clipped by its parent");
        Assert.equal(gone.width, 0, "out of its parent");
        Assert.equal(root.width, window.innerWidth, "the canvas of the window");
        Assert.equal(rect(clip), "0,0,0,0", "taken out of the window");
        next();
    }, 80);
}, 1000);

// It only wrote what |left| and |top| answer : the canvas stayed where it was
Tests.registerAsync("Canvas.setCoordinates() moves the canvas", function(next) {
    var canvas = new Canvas(20, 20), place = function() {
        var d = canvas.getDimensions();
        return [d.left, d.top].join();
    };

    canvas.position = "relative";
    canvas.left = "50%";
    document.canvas.add(canvas);

    setTimeout(function() {
        canvas.setCoordinates(70, 30);
        Assert.equal([canvas.left, canvas.top].join(), "70,30", "no percentage anymore");

        setTimeout(function() {
            var moved = place();
            canvas.removeFromParent();
            Assert.equal(moved, "70,30");
            next();
        }, 80);
    }, 80);
}, 1000);
