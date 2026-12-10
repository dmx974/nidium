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

})();
