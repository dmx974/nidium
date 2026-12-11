/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// Native TypeScript execution via Rust oxc (Binding/TypeScript.cpp)

function tsAsyncTest(name, callback, timeout) {
    Tests.registerAsync(name, function(next) {
        callback().then((result) => {
            if (result !== 42) {
                next();
            }
        });
    }, timeout || 3000);
}

Tests.register("Nidium.stripTypes basic & advanced TS", function() {
    Assert.equal(typeof Nidium.stripTypes, "function");

    const basic = Nidium.stripTypes("const x: number = 42; interface Foo { a: string; }");
    Assert(basic.indexOf("42") !== -1, "Preserves value");
    Assert(basic.indexOf("interface Foo") === -1, "Strips interface");

    const advanced = Nidium.stripTypes(`
        enum Color { Red = 1, Blue = 2 }
        const enum Flag { A = 1, B = 4 }
        class Box {
            constructor(public readonly value: number) {}
        }
        const v: number = (new Box(Color.Blue)).value + (Flag.A | Flag.B);
    `, "sample.ts");

    const fn = new Function(advanced + "\nreturn v;");
    Assert.equal(fn(), 7);
});

Tests.register("Nidium.stripTypes reports syntax errors cleanly", function() {
    Assert.throws(() => {
        Nidium.stripTypes("const x: = ;", "broken.ts");
    });
});

Tests.register("require() executes .ts CommonJS modules", function() {
    const cjs = require("../TS/cjs.ts");
    Assert.equal(cjs.Env.Dev, "dev");
    Assert.equal(cjs.Env.Prod, "prod");
    Assert.equal(cjs.formatEndpoint({ host: "localhost", port: 3650 }), "dev://localhost:3650");
    Assert.equal(cjs.formatEndpoint({ host: "nidium.io", port: 443 }, cjs.Env.Prod), "prod://nidium.io:443");

    // Extensionless require() resolves .ts too
    const cjsNoExt = require("../TS/cjs");
    Assert.strictEqual(cjsNoExt, cjs);
});

tsAsyncTest("import() executes .ts ESM modules with full TS features", async function() {
    const math = await import("../TS/math.ts");

    Assert.equal(math.Direction.Up, 1);
    Assert.equal(math.Direction.Right, 4);
    Assert.equal(math.combineMask(), 3);
    Assert.equal(math.identity("nidium"), "nidium");
    Assert.equal(math.ORIGIN.x, 0);
    Assert.equal(math.ORIGIN.y, 0);

    const v = new math.Vec2(3, 4);
    Assert.equal(v.length(), 5);
    const labelled = v.withLabel("vec");
    Assert.equal(labelled.label, "vec");
    Assert.equal(labelled.x, 3);
    Assert.equal(labelled.y, 4);

    // Extensionless ESM resolution finds .ts and returns same module instance
    const mathNoExt = await import("../TS/math");
    Assert.strictEqual(mathNoExt, math);

    // Node-22-style require(esm): require() on an ESM .ts file returns the same module namespace
    const mathSync = require("../TS/math.ts");
    Assert.equal(mathSync.Direction.Right, 4);
    Assert.equal(new mathSync.Vec2(3, 4).length(), 5);
    Assert.strictEqual(mathSync.Vec2, math.Vec2);
});

if (typeof document !== "undefined" && document.canvas && typeof NML !== "undefined") {
    Tests.registerAsync("NML 2 .nts SFC with <script setup lang=\"ts\"> and <style>", function(next) {
        const IMP_EL = require("Elements");
        const box = new IMP_EL.element({});
        document.canvas.add(box);
        NML.CreateTree(
            '<script setup lang="ts">\n' +
            '  import Badge from "./TS/Badge.nts";\n' +
            '  const tag: string = "Nidium";\n' +
            '  window._tsBadgeClass = Badge;\n' +
            '</script>\n' +
            '<badge :label="tag" :initial="5"></badge>',
            box
        );
        setTimeout(function() {
            const kids = box.getChildren();
            const badge = kids.find(c => c.tagName === "badge");
            Assert.ok(badge, "Badge .nts component mounted");
            Assert.equal(window._tsBadgeClass, IMP_EL["badge"], "Badge class registered");
            Assert.equal(badge.count.value, 5, "Typed ref initialized from prop");
            Assert.equal(badge.inc(3), 8, "Exposed typed method works");
            const sec = badge.getChildren().find(c => c.tagName === "section");
            Assert.ok(sec, "Template section rendered");
            Assert.equal(sec.style.height, 28, "<style> block applied as NSS");
            box.removeFromParent();
            delete window._tsBadgeClass;
            next();
        }, 50);
    }, 3000);
}

