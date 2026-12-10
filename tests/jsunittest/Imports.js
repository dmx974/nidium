/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* lib/Imports.js : import of .nc, .nss, .json (and CommonJS .js) from <script setup> and ES modules */

var IMP = require("Imports");
var IMP_EL = require("Elements");

function ImpMount(nml) {
    var box = new IMP_EL.element({});
    document.canvas.add(box);
    NML.CreateTree(nml, box);
    return box;
}

function ImpFind(root, tag) {
    var found = [];
    (function walk(n) {
        if (n.tagName == tag) found.push(n);
        var kids = n.getChildren ? n.getChildren() : [];
        for (var i = 0; i < kids.length; i++) walk(kids[i]);
    })(root);
    return found;
}

function ImpText(root) {
    var out = [];
    (function walk(n) {
        if (typeof n.nodeValue == "string" && !(n instanceof IMP_EL.comment)) out.push(n.nodeValue);
        var kids = n.getChildren ? n.getChildren() : [];
        for (var i = 0; i < kids.length; i++) walk(kids[i]);
    })(root);
    return out.join("|");
}

Tests.register("Imports.rewrite() : static imports become Imports.load() calls, on the same lines", function() {
    var code = 'import Card from "./card.nc";\n' +
               'import A, { b, c as d } from "./x.js";\n' +
               'import * as ns from "./y.json" with { type: "json" };\n' +
               'import "./z.nss";\n' +
               'import {\n  e,\n  f\n} from "./w.js";\n' +
               'const later = import("./dyn.js"); const u = import.meta;\n';
    var out = IMP.rewrite(code);
    var lines = out.split("\n");
    Assert.equal(lines.length, code.split("\n").length, "the lines don't move");
    Assert.equal(lines[0], 'const Card = $import("./card.nc").default;');
    Assert.equal(lines[1], 'const A = $import("./x.js").default, b = $import("./x.js")["b"], d = $import("./x.js")["c"];');
    Assert.equal(lines[2], 'const ns = $import("./y.json");');
    Assert.equal(lines[3], '$import("./z.nss");');
    Assert.equal(lines[4], 'const e = $import("./w.js")["e"], f = $import("./w.js")["f"];');
    Assert.equal(lines[8], 'const later = import("./dyn.js"); const u = import.meta;', "import() and import.meta stay");
    Assert.equal(IMP.referencesOf(code).join(","), "./card.nc,./x.js,./y.json,./z.nss,./w.js,./dyn.js");
});

Tests.register("Imports : paths, relative to the importing file and to the application", function() {
    Assert.equal(IMP.resolve("./a.nc", ""), "a.nc");
    Assert.equal(IMP.resolve("../b.nss", "Imports/card.nc"), "b.nss");
    Assert.equal(IMP.resolve("./c.json", "Imports/sub/x.nc"), "Imports/sub/c.json");
    Assert.equal(IMP.resolve("Elements", ""), null, "a plain name is require()'s");
    Assert.equal(IMP.key(process.cwd() + "Imports/card.nc"), "Imports/card.nc", "a location in the application");
    Assert.equal(IMP.key("file:///" + process.cwd().replace(/^\//, "") + "Imports/x.nss"), "Imports/x.nss");
});

Tests.registerAsync("Imports from <script setup> : a component, its own .nss, a .nss of the application, JSON, CommonJS", function(next) {
    var box = ImpMount(
        '<script setup>\n' +
        '    import Card from "./Imports/card.nc";\n' +
        '    import theme from "./Imports/theme.nss";\n' +
        '    import data from "./Imports/data.json";\n' +
        '    import { twice } from "./Imports/util.js";\n' +
        '    window._impSetup = { Card, theme, data, twice };\n' +
        '</script>\n' +
        '<x-imp-card :title="data.title"></x-imp-card>\n' +
        '<section class="impbig"></section>\n' +
        '<span>{{ twice(data.items.length) }}</span>');
    var got = window._impSetup;
    Assert.equal(got.Card, IMP_EL["x-imp-card"], "the class of the component, registered");
    Assert.equal(got.theme.impbig.height, 17, "the NSS object");
    Assert.equal(got.data.items.length, 3, "the JSON");
    Assert.equal(got.twice(4), 8, "a CommonJS file");

    setTimeout(function() {
        var card = ImpFind(box, "x-imp-card")[0];
        Assert.ok(card, "the component is used");
        Assert.equal(ImpText(card), "From JSON");
        var frame = card.getChildren().filter(function(c) { return c.tagName == "section"; })[0];
        Assert.equal(frame.style.height, 31, "the .nss the component imported styles its template");
        var plain = box.getChildren().filter(function(c) { return c.tagName == "section"; })[0];
        Assert.equal(plain.style.height, 17, "the .nss of the application styles its elements");
        Assert.ok(ImpText(box).indexOf("6") >= 0, "the setup's imports are in the scope of the template");

        /* Imported again (setup, Imports.load(), the hook of the ES modules) : the same value */
        Assert.equal(IMP.load("./Imports/card.nc").default, got.Card);
        Assert.equal(IMP.load("./card.nc", "Imports/x.nc").default, got.Card, "the same file by another path");
        Assert.equal(require.ImportLoader(process.cwd() + "Imports/card.nc"), got.Card, "require.ImportLoader (ES modules)");
        Assert.equal(require.ImportLoader(process.cwd() + "Imports/data.json"), got.data);
        Assert.equal(IMP.files().indexOf("Imports/card.nss") >= 0, true, "the .nss of the .nc is known");
        box.removeFromParent();
        delete window._impSetup;
        next();
    }, 50);
}, 3000);

Tests.registerAsync("Imports : a .nc with several components, by name; a .nss updated (hot reload) restyles", function(next) {
    var all = IMP.load("./Imports/cards.nc");
    Assert.equal(all.XImpA, IMP_EL["x-imp-a"]);
    Assert.equal(all.XImpB, IMP_EL["x-imp-b"]);
    Assert.equal(all.default.XImpB, IMP_EL["x-imp-b"], "the default export has them all");

    var box = ImpMount('<script setup>import "./Imports/theme.nss";</script><section class="impbig"></section>');
    var sec = box.getChildren().filter(function(c) { return c.tagName == "section"; })[0];
    Assert.equal(sec.style.height, 17);
    Assert.ok(IMP.update("Imports/theme.nss", "impbig: { height: 23 }"), "an imported .nss is updated");
    require("Template").restyleTree(box);
    setTimeout(function() {
        Assert.equal(sec.style.height, 23, "restyled with the new text");
        Assert.equal(IMP.load("./Imports/theme.nss").default.impbig.height, 23);
        Assert.equal(IMP.update("Imports/nothing.nss", "a: {}"), false, "a file nobody imported");
        IMP.update("Imports/theme.nss", "impbig: { height: 17 }\n");
        box.removeFromParent();
        next();
    }, 50);
}, 3000);

Tests.registerAsync("Imports : the hot reload watches what <script setup> imports, and still checks the setup", function(next) {
    var HOT = require("HotReload");
    var path = "Imports/_hot_app.nml";
    var write = function(text) {
        var f = new File(path, { encoding: "utf8" });
        f.openSync("w+");
        f.writeSync(text);
        f.closeSync();
    };
    write('<application><meta><title>t</title></meta><layout><script setup>\n' +
          'import Card from "./card.nc";\nimport data from "./data.json";\n</script></layout></application>\n');
    HOT.reload = function() {};
    HOT.start({ files: [path], interval: 0 });
    var files = HOT.files().slice();

    /* An error after the imports : found, with its line (the imports are declarations, the lines don't move) */
    write('<application><meta><title>t</title></meta><layout><script setup>\n' +
          'import Card from "./card.nc";\nconst x = ;\n</script></layout></application>\n');
    var r = HOT.check();
    var errors = HOT.errors();
    HOT.stop();
    var g = new File(path); g.openSync("r"); g.closeSync(); g.rm();

    Assert.equal(files.sort().join(","), [path, "Imports/card.nc", "Imports/card.nss", "Imports/data.json"].sort().join(","),
                 "the NML, what it imports, what the .nc imports");
    Assert.equal(r.length ? r[0].what : "none", "error");
    Assert.equal(errors.length ? errors[0].line : 0, 3, "the line of the error in the setup");
    next();
}, 3000);

Tests.registerAsync("Imports in ES modules : import() of a .nc, a .nss and a .json; twice gives the same value", function(next) {
    Promise.all([
        import("./Imports/cards.nc"),
        import("./Imports/cards.nc"),
        import("./Imports/theme.nss"),
        import("./Imports/data.json"),
        import("./Imports/data.json")
    ]).then(function(m) {
        Assert.equal(m[0], m[1], "the same module");
        Assert.equal(m[0].default.XImpA, IMP_EL["x-imp-a"], "the components of the .nc, registered");
        Assert.equal(m[0].default, IMP.load("./Imports/cards.nc").default, "the value <script setup> gets");
        Assert.equal(m[2].default.impbig.height >= 17, true, "the NSS object");
        Assert.equal(m[2].default, IMP.load("./Imports/theme.nss").default);
        Assert.equal(m[3].default.title, "From JSON");
        Assert.equal(m[3], m[4]);
        return import("./Imports/module.mjs");
    }).then(function(mod) {
        Assert.equal(mod.Card, IMP_EL["x-imp-card"], "a static import of a .nc in a module");
        Assert.equal(mod.Card, IMP.load("./Imports/card.nc").default, "the same class as from <script setup>");
        Assert.equal(mod.styles, IMP.load("./Imports/theme.nss").default, "a static import of a .nss");
        Assert.equal(mod.data.items.length, 3, "a static import of a .json");
        next();
    }).catch(function(e) {
        Assert.ok(false, "import failed : " + e);
        next();
    });
}, 3000);
