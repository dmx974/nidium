/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// NSS and NML of the framework : what an application relies on, kept by the changes of the engine

(function() {

const Elements = require("Elements");

// Each test has its own class names : the NSS of the document is shared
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

    // The caller removes the container (done())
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

function texts(el) {
    var ret = [];
    (function walk(node) {
        if (node.nodeType == Elements.NodeType.TEXT_NODE) {
            ret.push(node.nodeValue);
        }
        for (var child of node.getChildren()) {
            walk(child);
        }
    })(el);
    return ret;
}

Tests.registerAsync("NSS class", function(next) {
    var cls = name("box"), id = name("el");
    create(`<nss>${cls}: { width: 50, height: 30, backgroundColor: "red", radius: 4 }</nss>` +
           `<section id="${id}" class="${cls}"></section>`, function(container) {
        var el = find(container, id), d = el.getDimensions();
        Assert.equal(d.width, 50, "width");
        Assert.equal(d.height, 30, "height");
        Assert.equal(el.style.backgroundColor, "red", "backgroundColor");
        Assert.equal(el.style.radius, 4, "radius");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS classes, the last one wins", function(next) {
    var a = name("a"), b = name("b"), id = name("el");
    create(`<nss>${a}: { width: 10, backgroundColor: "red" }, ${b}: { width: 20 }</nss>` +
           `<section id="${id}" class="${a} ${b}"></section>`, function(container) {
        var el = find(container, id);
        Assert.equal(el.getDimensions().width, 20, "width of the second class");
        Assert.equal(el.style.backgroundColor, "red", "backgroundColor of the first class");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS inline style over the class", function(next) {
    var cls = name("box"), id = name("el");
    create(`<nss>${cls}: { width: 10, height: 10 }</nss>` +
           `<section id="${id}" class="${cls}" style="{width: 40}"></section>`, function(container) {
        var d = find(container, id).getDimensions();
        Assert.equal(d.width, 40, "width of the inline style");
        Assert.equal(d.height, 10, "height of the class");
        done(container, next);
    });
}, 2000);

Tests.register("NSS inherited properties follow the tree", function() {
    const a = Elements.Create("section", {});
    const b = Elements.Create("section", {});
    const mid = Elements.Create("section", {});
    const leaf = Elements.Create("section", {});
    a.style.color = "#112233";
    b.style.color = "#445566";
    a.add(mid);
    mid.add(leaf);
    Assert.equal(leaf.style.color, "#112233", "from the grand parent");
    mid.style.color = "#aabbcc";
    Assert.equal(leaf.style.color, "#aabbcc", "from the closest parent that sets it");
    leaf.style.color = "#010203";
    Assert.equal(leaf.style.color, "#010203", "its own value");
    leaf.style.color = undefined;
    mid.removeFromParent();
    b.add(mid);
    mid.style.color = undefined;
    Assert.equal(leaf.style.color, "#445566", "from the new grand parent once moved");
    b.removeFromParent();
});

Tests.registerAsync("NSS inherited properties", function(next) {
    var cls = name("parent"), id = name("child");
    create(`<nss>${cls}: { color: "#00ff00", fontSize: 21 }</nss>` +
           `<section class="${cls}"><section><span id="${id}">text</span></section></section>`,
           function(container) {
        var el = find(container, id);
        Assert.equal(el.style.color, "#00ff00", "color inherited from the grand parent");
        Assert.equal(el.style.fontSize, 21, "fontSize inherited from the grand parent");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS added later", function(next) {
    var first = name("first"), late = name("late"), id1 = name("el"), id2 = name("el");
    create(`<nss>${first}: { width: 11 }</nss><section id="${id1}" class="${first}"></section>`,
           function(container) {
        // The NSS of the document was computed : a new block is added to it
        NML.CreateTree(`<nss>${late}: { width: 33 }</nss>` +
                       `<section id="${id2}" class="${late} ${first}"></section>`,
                       container, document.canvas.shadowRoot);
        var el = find(container, id2);
        Assert.equal(el.style.width, 11, "the first class applies after the late one");
        Assert.equal(find(container, id1).style.width, 11, "earlier element unchanged");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NML getElementsByTagName and removal", function(next) {
    var shadow = document.canvas.shadowRoot;
    var before = shadow.getElementsByTagName("h1").length;
    var ids = [name("t"), name("t"), name("t")];

    create(ids.map(id => `<h1 id="${id}"></h1>`).join(""), function(container) {
        var list = shadow.getElementsByTagName("h1");
        Assert.equal(list.length, before + 3, "three <h1> registered");

        var second = find(container, ids[1]);
        second.removeFromParent();

        list = shadow.getElementsByTagName("h1");
        Assert.equal(list.length, before + 2, "one <h1> removed");
        Assert(list.indexOf(second) == -1, "the removed <h1> isn't listed");
        Assert(list.indexOf(find(container, ids[2])) != -1, "the last <h1> is still listed");
        done(container, next);
    });
}, 2000);

// element.style knows its element, whatever is done with the object
Tests.register("NSS a style object keeps its element", function() {
    var a = Elements.Create("section", {}), b = Elements.Create("section", {});

    Assert.strictEqual(a.style.elem, a, "style.elem is the element");
    // Ignored, or an exception in strict code (a module, as this file)
    try { a.style.elem = b; } catch (e) { }
    Assert.strictEqual(a.style.elem, a, "it can't be set");
    Assert(Object.keys(a.style).indexOf("elem") == -1, "it isn't listed");

    var listed = [];
    for (var k in a.style) listed.push(k);
    Assert(listed.indexOf("elem") == -1 && listed.indexOf("width") != -1, "a loop lists the styles, not the element");

    // A style copied in another one, or spread in an object given as a style, takes nothing of its element
    Object.assign(a.style, b.style);
    Object.assign(a.style, {...b.style});
    a.style.width = 33;
    a.style.backgroundColor = "#102030";
    Assert.equal(a.width, 33, "a style set after a copy is set on its own element");
    Assert(b.width != 33, "not on the element of the style that was copied : " + b.width);
    Assert.equal(a.style.backgroundColor, "#102030");
    Assert.equal(b.style.backgroundColor, undefined, "nor a style that isn't native");

    // A proxy of a style reads and sets the styles of its element
    var c = Elements.Create("section", {});
    var proxy = new Proxy(c.style, {});
    proxy.height = 44;
    proxy.color = "#ff0000";
    Assert.equal(c.height, 44, "a native style set through a proxy");
    Assert.equal(proxy.height, 44, "and read through it");
    Assert.equal(c.style.color, "#ff0000", "an inherited style set through a proxy");
    Assert.strictEqual(proxy.elem, c, "the element, through a proxy");

    // "auto" is no size, a number is one
    a.style.width = "auto";
    Assert(a.width === undefined || isNaN(a.width), "auto unsets a width : " + a.width);
    a.style.width = 12;
    Assert.equal(a.style.width, 12);
});

// The registries of a shadow root know an element from the time it's created, and don't keep it alive
Tests.registerAsync("NML elements that were never added : listed while something refers to them", function(next) {
    var shadow = document.canvas.shadowRoot;
    var before = shadow.getElementsByTagName("h1").length;
    var kept = [];

    for (var i = 0; i < 40; i++) {
        kept.push(Elements.Create("h1", { id: name("kept") }));
        // Nothing refers to this one
        Elements.Create("h1", { id: name("dropped") });
    }

    var list = shadow.getElementsByTagName("h1");
    Assert(kept.every(el => list.indexOf(el) != -1), "the elements that are kept are listed, as themselves");
    Assert(list.every(el => el && el.tagName == "h1"), "only <h1> are listed");
    Assert(list.length >= before + 40 && list.length <= before + 80, "40 to 80 <h1> more : " + (list.length - before));
    Assert.strictEqual(shadow.getElementById(kept[7].attributes.id), kept[7], "found by its id");
    list = null;

    // Later : an element that was just created waits for its box to be given to nidium
    setTimeout(function() {
        // With NIDIUM_V8_FLAGS=--expose-gc : the others are gone, and nothing is found in their place
        if (typeof gc == "function") {
            gc();
            var left = shadow.getElementsByTagName("h1");
            Assert.equal(left.length, before + 40, "what nothing refers to isn't listed after a collection");
            Assert(kept.every(el => left.indexOf(el) != -1), "the elements that are kept are still listed");
        }

        kept[7].removeFromParent();
        Assert.equal(shadow.getElementById(kept[7].attributes.id), undefined, "not found by its id once removed");
        Assert(shadow.getElementsByTagName("h1").indexOf(kept[7]) == -1, "nor listed");
        next();
    }, 100);
}, 2000);

Tests.registerAsync("NML component slot", function(next) {
    var id = name("button");
    create(`<button id="${id}">Hello</button>`, function(container) {
        var el = find(container, id);
        Assert(el, "the button exists");
        var t = texts(el);
        Assert(t.indexOf("Hello") != -1, "the label given to the slot : " + JSON.stringify(t));
        Assert(t.indexOf("Button") == -1, "not the default content of the slot");
        done(container, next);
    });
}, 2000);

// The layer a <button> shows while it's pressed has a shader, moved by a timer : it stops with the press
Tests.registerAsync("Button pressed and released leaves nothing running", function(next) {
    var id = name("button");
    create(`<button id="${id}">Press</button>`, function(container) {
        var el = find(container, id);
        var d = el.getDimensions();

        Assert(d.width > 0 && d.height > 0, "the button has a box : " + JSON.stringify(d));

        // Down and up at once : a press too short to fade
        window.simulateMouse("click", d.aleft + d.width / 2, d.atop + d.height / 2);

        // The canvases get it at the next frame
        setTimeout(function() {
            try {
                Assert(el.__activelayer__, "the button was pressed");
                Assert.equal(el.__activated__, false, "and released");

                var before = document.getFrameStats();

                setTimeout(function() {
                    var after = document.getFrameStats();
                    var frames = after.frames - before.frames;

                    try {
                        // 60 a second without end, before
                        Assert(frames < 8, frames + " frames ran in 400 ms after the release");
                    } catch (e) {
                        container.removeFromParent();
                        throw e;
                    }
                    held();
                }, 400);
            } catch (e) {
                container.removeFromParent();
                throw e;
            }
        }, 300);

        // A press that lasts fades when it's released, and stops once it faded (800 ms)
        var held = function() {
            var x = d.aleft + d.width / 2, y = d.atop + d.height / 2;

            window.simulateMouse("down", x, y);
            setTimeout(function() {
                window.simulateMouse("up", x, y);
            }, 200);

            setTimeout(function() {
                var before = document.getFrameStats();

                setTimeout(function() {
                    var frames = document.getFrameStats().frames - before.frames;

                    try {
                        Assert.equal(el.__activated__, false, "released");
                        Assert(frames < 8, frames + " frames ran in 400 ms after the fade");
                    } catch (e) {
                        container.removeFromParent();
                        throw e;
                    }
                    done(container, next);
                }, 400);
            }, 200 + 1300);
        };
    });
}, 6000);

Tests.registerAsync("NSS changes that repaint", function(next) {
    var id = name("el");
    create(`<section id="${id}" style="{width: 20, height: 20, backgroundColor: 'red'}"></section>`,
           function(container) {
        var el = find(container, id);
        var painted = 0;
        var paint = el.paint;
        el.paint = function(ctx, w, h) {
            painted++;
            paint.call(this, ctx, w, h);
        };

        var props = [["borderColor", "blue"], ["borderWidth", 3], ["radius", 6], ["shadowBlur", 4],
                     ["backgroundColor", "green"]];
        var check = function(i) {
            if (i == props.length) {
                done(container, next);
                return;
            }
            var count = painted;
            el.style[props[i][0]] = props[i][1];
            setTimeout(function() {
                try {
                    Assert(painted > count, "painted again after a change of " + props[i][0]);
                } catch (e) {
                    done(container, next);
                    throw e;
                }
                check(i + 1);
            }, 50);
        };
        check(0);
    });
}, 3000);

// Native painting (see Elements.nativePaint) : the same pixels as the painting by JS

function readScreen(callback) {
    // The first call only enables the readback
    document.getScreenData();
    setTimeout(function() {
        var screen = document.getScreenData();
        var ratio = screen.width / window.innerWidth;
        callback(function(x, y) {
            var i = (Math.round(y * ratio) * screen.width + Math.round(x * ratio)) * 4;
            return Array.from(screen.data.slice(i, i + 4));
        });
    }, 150);
}

const BOXES = [
    "{backgroundColor: '#3388ee'}",
    "{backgroundColor: '#3388ee', radius: 8}",
    "{backgroundColor: 'rgba(255, 0, 0, 0.5)', borderColor: '#000', borderWidth: 2, radius: 6, coating: 4}",
    "{backgroundColor: '#ffffff', radius: 4, shadowBlur: 6, shadowColor: 'rgba(0, 0, 0, 0.5)', shadowOffsetY: 3, coating: 12}",
    "{borderColor: 'red', borderWidth: 3, coating: 3}",
    "{backgroundColor: '#22aa55', borderColor: '#ffff00', borderWidth: 2, radius: 0, coating: 2}",
    "{backgroundColor: '#ff8800', borderColor: '#0000ff', borderWidth: 3, radius: 5, coating: 3, opacity: 0.5}",
];

/*
    How much a channel can differ between the two. The last box is translucent
    as a whole and has a border around round corners : JS draws it in a layer,
    nidium gives the opacity to its background and to its border, which don't
    overlap (CanvasHandler::drawBox() : a layer is 20 us for each such box).
    They do share the antialiased pixels of the corners, where the two differ
    by opacity * (1 - opacity) * what each covers of the pixel * the
    difference between the background and what is behind : 0.25 * 0.25 * 128.
*/
const BOX_TOLERANCE = [2, 2, 2, 2, 2, 2, 10];

// Graphite works out the edges of what JS paints another way than the boxes nidium draws together : 7 at most
if (document.getFrameStats().renderer == "direct3d12") {
    BOX_TOLERANCE.forEach((tolerance, i) => BOX_TOLERANCE[i] = Math.max(tolerance, 8));
}

Tests.registerAsync("NSS native painting, the same pixels as JS", function(next) {
    var ids = BOXES.map(() => [name("native"), name("js")]);
    // As many in a row as the window has room for (a phone) : what is out of it isn't painted
    var row = Math.max(1, Math.min(BOXES.length, Math.floor((window.innerWidth - 5) / 95)));
    var left = (i) => (i % row) * 95, top = (i) => Math.floor(i / row) * 200;
    var nml = BOXES.map(function(box, i) {
        var style = (y) => box.slice(0, -1) + `, width: 60, height: 40, position: 'relative', top: ${top(i) + y}, left: ${20 + left(i)}`;
        return `<section id="${ids[i][0]}" style="${style(20)}}"></section>` +
               `<section id="${ids[i][1]}" style="${style(120)}, nativePaint: false}"></section>`;
    }).join("");

    create(`<section style="{position: 'relative', left: 0, top: 0, width: ${Math.min(700, window.innerWidth)}, ` +
           `height: ${top(BOXES.length - 1) + 200}, backgroundColor: '#808080'}">${nml}</section>`,
           function(container) {
        readScreen(function(screen) {
            try {
                ids.forEach(function(pair, i) {
                    var native = find(container, pair[0]), js = find(container, pair[1]);
                    Assert(native.__nativeBox && !native.__ctx, "box " + i + " painted by nidium");
                    Assert(!js.__nativeBox && js.__ctx, "box " + i + " painted by JS");
                    var center = screen(50 + left(i), top(i) + 40);
                    Assert(center.join(",") != "128,128,128,255" || i == 4, "box " + i + " drawn : " + center);

                    var differ = 0, first = null;
                    for (var y = top(i) + 5; y < top(i) + 75; y++) {
                        for (var x = 5 + left(i); x < 95 + left(i); x++) {
                            var a = screen(x, y), b = screen(x, y + 100);
                            for (var c = 0; c < 4; c++) {
                                if (Math.abs(a[c] - b[c]) > BOX_TOLERANCE[i]) {
                                    differ++;
                                    first = first || [x, y, a, b];
                                    break;
                                }
                            }
                        }
                    }
                    Assert(differ == 0, "box " + i + " (" + BOXES[i] + ") : " + differ + " pixels differ, first " +
                           JSON.stringify(first));
                });
            } finally {
                done(container, next);
            }
        });
    });
}, 3000);

/* Around the box and inside it, by nidium and by JS, then given as a list, then taken away */
Tests.registerAsync("NSS boxShadow", function(next) {
    boxShadow().then(next, (error) => { setTimeout(() => { throw error; }, 0); });
}, 5000);

async function boxShadow() {
    const ids = [name("native"), name("js")];
    const shadows = "8px 0 0 0 #00ff00, inset 0 10px 0 0 #0000ff";
    const nml = ids.map((id, i) => `<section id="${id}" style="{position: 'relative', left: ${10 + i * 100}, top: 10, width: 50, height: 50, ` +
                                   `backgroundColor: '#ff0000', boxShadow: '${shadows}'${i ? ", nativePaint: false" : ""}}"></section>`).join("");
    const container = await new Promise((made) => create(
        `<section style="{position: 'relative', left: 0, top: 0, width: 200, height: 100, backgroundColor: '#000000'}">${nml}</section>`, made));
    const screenNow = () => new Promise((read) => readScreen(read));
    const elements = ids.map((id) => find(container, id));

    /* The right of the box, its top, its middle, its left */
    const colorsAt = (screen, x) => [[54, 30], [20, 4], [20, 30], [-6, 30]].map(([dx, dy]) => screen(x + dx, 10 + dy).slice(0, 3).join(",")).join(" ");

    try {
        let screen = await screenNow();
        Assert(elements[0].__nativeBox && !elements[1].__nativeBox, "One is painted by nidium, the other by JS");
        elements.forEach((element, i) => Assert.equal(colorsAt(screen, 10 + i * 100), "0,255,0 0,0,255 255,0,0 0,0,0", "Painted by " + ["nidium", "JS"][i]));

        elements.forEach((element) => { element.style.boxShadow = [{ x: -8, y: 0, color: "#ffff00" }]; });
        screen = await screenNow();
        elements.forEach((element, i) => Assert.equal(colorsAt(screen, 10 + i * 100), "0,0,0 255,0,0 255,0,0 255,255,0", "A list, " + ["nidium", "JS"][i]));

        elements.forEach((element) => { element.style.boxShadow = "none"; });
        screen = await screenNow();
        elements.forEach((element, i) => Assert.equal(colorsAt(screen, 10 + i * 100), "0,0,0 255,0,0 255,0,0 0,0,0", "None, " + ["nidium", "JS"][i]));

        /* A context asked for later */
        elements[0].style.boxShadow = shadows;
        await screenNow();
        Assert(elements[0].getContext("2d"), "It still gets a context");
        screen = await screenNow();
        Assert.equal(colorsAt(screen, 10), "0,255,0 0,0,255 255,0,0 0,0,0", "Painted by JS from there");
    } finally {
        done(container, () => {});
    }
}

Tests.registerAsync("NSS native painting follows the style", function(next) {
    var id = name("el");
    create(`<section style="{position: 'relative', left: 0, top: 0, width: 200, height: 100, backgroundColor: '#000000'}">` +
           `<section id="${id}" style="{position: 'relative', left: 10, top: 10, width: 50, height: 50, backgroundColor: 'red'}"></section>` +
           `</section>`, function(container) {
        var el = find(container, id);
        el.style.backgroundColor = "#00ff00";
        el.style.width = 80;
        readScreen(function(screen) {
            try {
                Assert.equal(screen(30, 30).join(","), "0,255,0,255", "new color");
                Assert.equal(screen(80, 30).join(","), "0,255,0,255", "new width");
                Assert.equal(screen(100, 30).join(","), "0,0,0,255", "out of the element");
            } finally {
                done(container, next);
            }
        });
    });
}, 3000);

/*
    The shadow of a box nidium paints is drawn around its canvas, with or without a coating.
    What is drawn again in it (here a round element that changes its color, next to the
    box) must find the shadow again : it's a part of what the box can change in the window.
*/
Tests.registerAsync("NSS native painting, a shadow that something is drawn again in", function(next) {
    var card = name("native"), dot = name("native");
    create(`<section style="{position: 'relative', left: 0, top: 0, width: 400, height: 260, backgroundColor: '#e8eaee'}">` +
           `<section id="${card}" style="{position: 'relative', left: 90, top: 60, width: 200, height: 120, radius: 14, ` +
           `backgroundColor: '#ffffff', shadowBlur: 40, shadowColor: 'rgba(0, 0, 0, 0.5)', shadowOffsetY: 10}"></section>` +
           `<section id="${dot}" style="{position: 'relative', left: 30, top: 90, width: 46, height: 46, radius: 23, ` +
           `backgroundColor: '#ff0000'}"></section>` +
           `</section>`, function(container) {
        var el = find(container, dot);
        // In the box of the round element, out of its shape, 16 pixels from the card
        var corner = [74, 92];

        Assert(find(container, card).__nativeBox && el.__nativeBox, "both painted by nidium");

        readScreen(function(before) {
            var shadow = before(corner[0], corner[1]);

            el.style.backgroundColor = "#00a000";

            readScreen(function(after) {
                try {
                    Assert(shadow[0] < 232 - 8, "the shadow of the card is there : " + shadow);
                    Assert.equal(after(53, 113).join(","), "0,160,0,255", "the round element was drawn again");

                    var now = after(corner[0], corner[1]);
                    for (var c = 0; c < 4; c++) {
                        Assert(Math.abs(now[c] - shadow[c]) <= 1, "the shadow is still there : " + now + ", was " + shadow);
                    }
                } finally {
                    done(container, next);
                }
            });
        });
    });
}, 3000);

Tests.registerAsync("NSS painting by hand", function(next) {
    var a = name("el"), b = name("el"), c = name("el");
    create(`<section id="${a}" style="{width: 20, height: 20, backgroundColor: 'red'}"></section>` +
           `<section id="${b}" style="{width: 20, height: 20, backgroundColor: 'red'}"></section>` +
           `<section id="${c}" style="{width: 20, height: 20, backgroundColor: 'red'}"></section>`,
           function(container) {
        var painted = 0;
        var elA = find(container, a), elB = find(container, b), elC = find(container, c);

        // A paint() given to the element, a context asked for
        elA.paint = function(ctx, w, h) { painted |= 1; };
        elB.getContext("2d");
        // A class with paintAfter()
        class Marked extends Elements.Element {
            paintAfter(ctx, w, h) { painted |= 2; }
        }
        require("ElementsStyles").ElementStyle.Inherit(Marked);
        var marked = new Marked({});
        marked.style.height = 20;
        container.add(marked);

        setTimeout(function() {
            try {
                Assert(!elA.__nativeBox && !elB.__nativeBox && !marked.__nativeBox, "painted by JS");
                Assert(find(container, c).__nativeBox, "the others still painted by nidium");
                Assert.equal(painted, 3, "paint() (1) and paintAfter() (2) called");
            } finally {
                done(container, next);
            }
        }, 100);
    });
}, 3000);

Tests.registerAsync("NSS inherited color repaints the text of the children", function(next) {
    var id = name("el");
    create(`<span id="${id}" style="{width: 200, height: 20, color: 'red'}">Hello</span>`, function(container) {
        var span = find(container, id);
        var text = span.getChildren()[0];
        var painted = 0;
        var requestPaint = text.requestPaint;
        text.requestPaint = function() {
            painted++;
            return requestPaint.apply(this, arguments);
        };

        span.style.color = "blue";

        Assert.equal(text.style.color, "blue", "the text node reads the color of its parent");
        Assert(painted > 0, "the text node paints again");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS padding and margin shorthands", function(next) {
    var cls = name("box"), id = name("el"), id2 = name("el");
    create(`<nss>${cls}: { padding: "4 8", margin: 6, width: 100, height: 50 }</nss>` +
           `<section id="${id}" class="${cls}"></section><span id="${id2}" style="padding: 3, width: 20"></span>`, function(container) {
        var el = find(container, id);
        Assert.equal(JSON.stringify(el.style.padding), "[4,8,4,8]", "padding from two values");
        Assert.equal(JSON.stringify(el.style.margin), "[6,6,6,6]", "margin from one value");
        Assert.equal(el.style.paddingLeft, 8, "paddingLeft");
        Assert.equal(find(container, id2).style.paddingBottom, 3, "inline padding without braces");
        el.style.padding = [1, 2, 3, 4];
        Assert.equal(JSON.stringify(el.style.padding), "[1,2,3,4]", "padding from an array");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS flex and pointerEvents", function(next) {
    var c = name("c"), one = name("one"), two = name("two"), none = name("none");
    create(`<nss>${c}: { width: 300, height: 20, flexDirection: "row" }</nss>` +
           `<section class="${c}"><section id="${one}" style="flex: 1, pointerEvents: false"></section>` +
           `<section id="${two}" style="flex: '2 0 0'"></section>` +
           `<section id="${none}" style="width: 30, flex: 'none'"></section></section>`, function(container) {
        var widths = [one, two, none].map((id) => find(container, id).getDimensions().width);
        Assert.equal(widths.join(), "90,180,30", "the free space is shared");
        Assert.equal(find(container, two).style.flex, 2, "read back");
        Assert.equal(find(container, one).pointerEvents, false, "the mouse goes through");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS several classes", function(next) {
    var a = name("a"), b = name("b"), id = name("el");
    create(`<nss>${a}: { width: 120 }, ${b}: { height: 30, backgroundColor: "red" }</nss>` +
           `<section id="${id}" class="${a} ${b}"></section>`, function(container) {
        var el = find(container, id);
        Assert.equal(el.style.width, 120, "first class");
        Assert.equal(el.style.height, 30, "second class");
        var d = el.getDimensions();
        Assert.equal(d.width + "x" + d.height, "120x30", "laid out with both");
        done(container, next);
    });
}, 2000);

Tests.registerAsync("NSS text shown after display none is broken for its width", function(next) {
    var id = name("box"), tid = name("text");
    create(`<section id="${id}" style='display: "none", width: 300, lineHeight: 20'><span id="${tid}">Hello wide world</span></section>`, function(container) {
        var box = find(container, id);
        setTimeout(function() {
            box.style.display = "flex";
            setTimeout(function() {
                var span = find(container, tid);
                var text = span.getChildren()[0];
                Assert.equal(text.getDimensions(true).height, 20, "one line once shown");
                done(container, next);
            }, 200);
        }, 100);
    });
}, 2000);

/*
    The boxes nidium paints are drawn together (Graphics/BoxBatch), and what isn't one is drawn between
    them : each pixel shows what comes last in the order of the elements, whoever painted it
*/
Tests.registerAsync("NSS boxes and what JS paints keep their order", function(next) {
    const id = name("order"), SIZE = 60, COLORS = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff"];
    /* For each row, who paints an element : one in two, one in three, two in four, one in two */
    const NATIVE = [(i) => i % 2 === 0, (i) => i % 3 === 0, (i) => (i >> 1) % 2 === 0, (i) => i % 2 === 1];

    create(`<section id="${id}" style="{position: 'relative', left: 0, top: 0, width: 200, height: 80}"></section>`, function(container) {
        const box = find(container, id);

        NATIVE.forEach((isNative, row) => COLORS.forEach((color, i) => {
            /* A staircase : each one covers a part of the ones before */
            const element = Elements.Create("span");

            Object.assign(element.style, {
                nativePaint: isNative(i), position: "relative", left: i * 10, top: row * 18, width: SIZE, height: 16, backgroundColor: color
            });
            box.add(element);
        }));

        readScreen(function(screen) {
            try {
                Assert.equal(box.getChildren().filter((element) => element.__nativeBox).length, 12, "One in two is painted by nidium");
                NATIVE.forEach((isNative, row) => COLORS.forEach((color, i) => {
                    const shown = screen(i * 10 + 5, row * 18 + 8).slice(0, 3);

                    Assert.equal("#" + shown.map((v) => v.toString(16).padStart(2, "0")).join(""), color, `Row ${row}, element ${i}`);
                }));
            } finally {
                done(container, next);
            }
        });
    });
}, 2000);

})();
