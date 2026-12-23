/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* node --test tools/nidium-ts/test/templates.test.js : what the check tells of the templates and of the styles */

"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const CHECK = path.join(__dirname, "..", "check.js");

/* What is told of a project whose files are |files| : "file:line:column code" each, sorted */
function check(files, ...options) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "nidium-ts-"));

    try {
        for (const [name, code] of Object.entries(files)) {
            fs.writeFileSync(path.join(directory, name), code);
        }
        const { stdout } = spawnSync(process.execPath, [CHECK, directory, "--json", ...options], { encoding: "utf8" });
        const report = JSON.parse(stdout);

        assert.notEqual(report.engine, "none", "The compiler of tools/nidium-ts is installed (npm install)");
        report.told = report.diagnostics.map((one) => `${path.basename(one.file)}:${one.line}:${one.col} ${one.code}`).sort();
        return report;
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

const LEVEL = `<template><section :style="{ width: level }"></section></template>
<script setup lang="ts">
    const props = defineProps({ level: { type: Number, required: true }, tone: String });
</script>`;

const component = (template, script, rest = "") => `<template>\n${template}\n</template>\n<script setup lang="ts">\n${script}\n</script>\n${rest}`;

test("what is right isn't told", () => {
    const report = check({
        "level-bar.nts": LEVEL,
        "user-card.nts": component(`
    <!-- {{ nobody.reads }} this -->
    <section n-if="user && size > 2" :style="{ width: size, 'height': open ? 10 : '50%' }" @press="open = !open; name = null">
        <span n-for="(tag, i) in tags" :key="tag" @click.stop="tags = tags.filter((one) => one !== tag)">{{ i + 1 }} {{ tag.length }}</span>
        <level-bar :level="user.name.length" tone="red" @press="greet(user.name)" @change="(value) => { open = value > 1; }"></level-bar>
        <level-bar n-for="n in 3" :level="n" n-if="n &lt; size"></level-bar>
        <span n-for="(value, key) in { a: 1, b: 2 }">{{ key.toUpperCase() }} {{ value.toFixed(1) }}</span>
        <ui-list><section n-slot:row="{ item }">{{ item.anything }}</section></ui-list>
    </section>
    <span n-else-if="name">{{ name.length }}</span>
    <ui-input n-else n-model="text"></ui-input>
    <span>{{ user?.name }} {{ Math.max(1, size) }} {{ \`\${text}!\` }} {{ $slots.row ? 1 : 2 }}</span>`, `
    const props = defineProps({ size: { type: Number, default: 3 } });
    const user = ref<{ name: string } | null>(null), name = ref<string | null>(null);
    const tags = ref<string[]>([]), open = ref(true), text = ref("");
    function greet(who: string): void { text.value = who; }`,
        `<style>\n    ":host": { width: 10 },\n    card: { radius: 3, boxShadow: "0 1px 2px red" }\n</style>`)
    });

    assert.deepEqual(report.told, []);
    assert.equal(report.ok, true);
});

test("what is wrong is told, where it is", () => {
    const report = check({
        "level-bar.nts": LEVEL,
        "user-card.nts": component(`<section n-if="user" :style="{ width: size, backgroundColour: 'red' }">
    <span>{{ user.nmae }}</span>
    <span @press="size = 3; open = false" n-for="(tag, i) in tags">{{ i.length }} {{ tagg }}</span>
    <level-bar :level="user.name"></level-bar>
    <level-bar tone="red"></level-bar>
</section>
<span>{{ user.name }}</span>
<span n-for="tags">x</span>`, `
    const props = defineProps({ size: { type: Number, default: 3 } });
    const user = ref<{ name: string } | null>(null), tags = ref<string[]>([]), open = ref(true);`,
        `<nss>\n    card: { widht: 10 }\n</nss>`)
    });

    assert.deepEqual(report.told, [
        "user-card.nts:17:13 TS2561",       /* widht */
        "user-card.nts:2:45 TS2353",        /* backgroundColour */
        "user-card.nts:3:19 TS2339",        /* nmae */
        "user-card.nts:4:73 TS2339",        /* i is a number */
        "user-card.nts:4:86 TS2304",        /* tagg */
        "user-card.nts:5:24 TS2345",        /* a string for a number */
        "user-card.nts:6:6 NIDIUM",         /* level is required */
        "user-card.nts:8:10 TS18047",       /* user can be null */
        "user-card.nts:9:14 NIDIUM"         /* a n-for that isn't one */
    ].sort());
    assert.equal(report.ok, false);
});

test("the rows of a table have the types of its columns", () => {
    const script = `
    import { defineStore, table } from "Store";
    const useShop = defineStore("shop", {
        state: () => ({ products: table({ title: String, price: Number, stock: "int", sold: Boolean }), search: "" }),
        getters: { found: (state) => state.products.view(() => ({ where: { title: { contains: state.search } }, sort: "-price" })) }
    });
    const shop = useShop();
    shop.products.add({ title: "Lamp", price: 3 }).sold = true;`;
    const template = (row) => component(`<section n-for="p in shop.found" :key="p.$index">{{ ${row} }}</section>`, script);

    assert.deepEqual(check({ "a-b.nts": template("p.title.trim() + p.price.toFixed(2) + shop.products.sum('stock')") }).told, []);
    assert.deepEqual(check({ "a-b.nts": template("p.titel") }).told, ["a-b.nts:2:55 TS2551"]);
    assert.deepEqual(check({ "a-b.nts": template("shop.products.sum('title')") }).told, ["a-b.nts:2:71 TS2345"]);
    assert.deepEqual(check({ "a-b.nts": component("<span>x</span>", script.replace('"-price"', '"-prize"')) }).told.length, 1);
});

test("a script with a mistake is told with or without the templates", () => {
    const files = { "a-b.nts": component("<span>{{ nmae }}</span>", "    const name: number = \"a\";") };

    assert.deepEqual(check(files).told, ["a-b.nts:2:10 TS2304", "a-b.nts:5:11 TS2322"]);
    assert.deepEqual(check(files, "--no-templates").told, ["a-b.nts:5:11 TS2322"]);
});

test("an expression that can't be read is told, and doesn't hide the rest", () => {
    const report = check({ "a-b.nts": component("<span :title=\"a +\">x</span>", "    const a = 1;"), "c-d.nts": component("<span>x</span>", "") });

    assert.equal(report.ok, false);
    assert.match(report.told.join(), /a-b\.nts:2:\d+ TS1\d+/);
});
