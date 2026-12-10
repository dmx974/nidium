/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* The dev mode (lib/HotReload.js) : the tests write the files, then poll them once (check()) */

var HOT = require("HotReload");
var HOT_TPL = require("Template");

function HotWrite(path, text) {
    var f = new File(path, { encoding: "utf8" });
    f.openSync("w+");
    f.writeSync(text);
    f.closeSync();
}

function HotRemove(paths) {
    for (var i = 0; i < paths.length; i++) {
        try {
            var f = new File(paths[i]);
            f.openSync("r");
            f.closeSync();
            f.rm();
        } catch (e) {}
    }
}

function HotMount(nml) {
    var box = new (require("Elements").element)({});
    document.canvas.add(box);
    HOT_TPL.withScope({}, function() { NML.CreateTree(nml, box); });
    return box;
}

function HotText(el) {
    var out = [];
    (function walk(n) {
        if (typeof n.nodeValue == "string" && !(n instanceof require("Elements").comment)) out.push(n.nodeValue);
        var kids = n.getChildren ? n.getChildren() : [];
        for (var i = 0; i < kids.length; i++) walk(kids[i]);
    })(el);
    return out.join(" ").replace(/\s+/g, " ").trim();
}

function HotNC(version, template, nss, setupTail) {
    return '<component name="x-hot-a">\n' +
        '    <nss>' + nss + '</nss>\n' +
        '    <template><span class="tag">' + template + '</span><slot></slot></template>\n' +
        '    <script setup>\n' +
        '        defineProps({ label: String });\n' +
        '        const count = ref(0);\n' +
        '        const store = reactive({ n: 1 });\n' +
        (setupTail || '') +
        '        defineExpose({ bump() { count.value++; store.n++; } });\n' +
        '    </script>\n' +
        '</component>\n';
}

Tests.registerAsync("HotReload .nc : swaps the live instances, keeps props, refs, reactive and slots", function(next) {
    var path = "Template/_hot_a.nc";
    HotWrite(path, HotNC(1, "v1 {{ count }} {{ label }}", "tag: { height: 20 }"));
    var box = HotMount('<component src="' + path + '"></component><x-hot-a label="L"><span>slot</span></x-hot-a>');
    var host = box.getChildren().filter(function(c) { return c.tagName == "x-hot-a"; })[0];
    for (var i = 0; i < 5; i++) host.bump();
    var reloads = 0;
    HOT.reload = function() { reloads++; };
    HOT.start({ files: [path], interval: 0 });
    var st = File.statSync(path);
    Assert.ok(st && st.mtime > 0 && st.size > 0, "File.statSync() of a path relative to the application");

    setTimeout(function() {
        Assert.equal(HotText(host), "v1 5 L slot");

        /* The template and the setup change : the instance is created again, its state stays */
        HotWrite(path, HotNC(2, "v2 {{ count }} {{ label }} {{ store.n }}", "tag: { height: 20 }"));
        var r = HOT.check();
        Assert.equal(r.length, 1);
        Assert.equal(r[0].what, "components");
        Assert.equal(HOT.last[0].kind, "remount");
        Assert.equal(HOT.last[0].instances, 1);
        Assert.equal(HotText(host), "v2 5 L 6 slot", "count, store and the slot kept");
        Assert.equal(host.getParent(), box, "the same element");
        var span = host.getChildren()[0];
        Assert.equal(span.style.height, 20);

        /* Only the <nss> : restyled, nothing created again */
        HotWrite(path, HotNC(3, "v2 {{ count }} {{ label }} {{ store.n }}", "tag: { height: 40 }"));
        HOT.check();
        Assert.equal(HOT.last[0].kind, "style");
        Assert.equal(host.getChildren()[0], span, "the same span");
        Assert.equal(span.style.height, 40);

        /* A syntax error : the overlay, with the line; nothing applied */
        HotWrite(path, HotNC(4, "v4 {{ count }}", "tag: { height: 40 }", '        const broken = (1 + ;\n'));
        r = HOT.check();
        Assert.equal(r[0].what, "error");
        var errors = HOT.errors();
        Assert.equal(errors.length, 1);
        Assert.equal(errors[0].path, path);
        Assert.equal(errors[0].line, 8, "the line in the .nc file");
        Assert.ok(/SyntaxError/.test(errors[0].message), errors[0].message);
        Assert.ok(HOT.overlay() && HOT.overlay().getParent(), "the overlay is shown");
        Assert.equal(HotText(host), "v2 5 L 6 slot", "the old version still runs");

        /* Fixed : the overlay goes, the change is applied */
        HotWrite(path, HotNC(5, "v5 {{ count }} {{ label }}", "tag: { height: 40 }"));
        r = HOT.check();
        Assert.equal(r[0].what, "components");
        Assert.equal(HOT.errors().length, 0);
        Assert.equal(HOT.overlay(), null, "the overlay is gone");
        Assert.equal(HotText(host), "v5 5 L slot");
        Assert.equal(reloads, 0, "no full reload");

        HOT.stop();
        box.removeFromParent();
        HotRemove([path]);
        next();
    }, 50);
}, 5000);

Tests.registerAsync("HotReload <nss> of the NML : restyled; the rest of the NML : reload", function(next) {
    var path = "Template/_hot_app.nml";
    var app = function(h, title) {
        return '<application>\n    <meta><title>' + title + '</title></meta>\n' +
               '    <nss>hotcls: { height: ' + h + ' }</nss>\n    <layout></layout>\n</application>\n';
    };
    HotWrite(path, app(11, "a"));
    var box = HotMount('<nss>hotcls: { height: 11 }</nss><section class="hotcls"></section>');
    var section = box.getChildren().filter(function(c) { return c.tagName == "section"; })[0];
    Assert.equal(section.style.height, 11);
    var reloads = 0;
    HOT.reload = function() { reloads++; };
    HOT.start({ files: [path], interval: 0 });

    HotWrite(path, app(22, "a"));
    var r = HOT.check();
    Assert.equal(r[0].what, "styles");
    Assert.equal(section.style.height, 22, "the live element got the new style");
    Assert.equal(reloads, 0);

    HotWrite(path, app(22, "b"));
    r = HOT.check();
    Assert.equal(r[0].what, "reload");
    Assert.equal(reloads, 1, "a change outside <nss> reloads");

    HOT.stop();
    box.removeFromParent();
    HotRemove([path]);
    next();
}, 5000);

Tests.registerAsync("HotReload .js : reload, or the overlay for a syntax error; references are followed", function(next) {
    var nml = "Template/_hot_refs.nml", js = "Template/_hot_x.js", dep = "Template/_hot_y.js";
    HotWrite(dep, "module.exports = 1;\n");
    HotWrite(js, "var a = require('./_hot_y');\n");
    HotWrite(nml, '<application><meta><title>t</title></meta><layout></layout><assets><script src="_hot_x.js"></script></assets></application>\n');
    var reloads = 0;
    HOT.reload = function() { reloads++; };
    HOT.start({ files: [nml], interval: 0 });
    Assert.equal(HOT.files().join(","), [nml, js, dep].join(","), "the NML, its script, what the script requires");

    HotWrite(js, "var a = require('./_hot_y');\nvar b = ;\n");
    var r = HOT.check();
    Assert.equal(r[0].what, "error");
    Assert.equal(HOT.errors()[0].line, 2);
    Assert.equal(reloads, 0, "no reload while the file is broken");
    Assert.ok(HOT.overlay(), "overlay");

    HotWrite(js, "var a = require('./_hot_y');\nvar b = 2;\n");
    r = HOT.check();
    Assert.equal(r[0].what, "reload");
    Assert.equal(reloads, 1);
    Assert.equal(HOT.overlay(), null);

    HotWrite(dep, "module.exports = 2;\n");
    r = HOT.check();
    Assert.equal(r[0].what, "reload", "a required module");
    Assert.equal(reloads, 2);

    /* A markup error : the line comes from NML.parse(text, error) */
    HotWrite(nml, '<application>\n<meta><title>t</title></meta>\n<layout a="1>\n</layout>\n</application>\n');
    r = HOT.check();
    Assert.equal(r[0].what, "error");
    Assert.ok(HOT.errors()[0].line >= 3, "the line of a markup error: " + HOT.errors()[0].line);
    Assert.equal(reloads, 2);

    HOT.stop();
    HotRemove([nml, js, dep]);
    next();
}, 5000);
