#!/usr/bin/env node
// Run from any folder. No downloads or applications are started.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const root = path.join(__dirname, "..", "demos");
let entries = 0, guides = 0, installers = 0;
const skip = new Set(["build", "node_modules", "assets", "models", "vendor"]);
function check(dir) {
    const files = fs.readdirSync(dir, { withFileTypes: true });
    const relative = path.relative(root, dir) || ".";
    const exists = (name) => fs.existsSync(path.resolve(dir, name));
    const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
    function fail(message) {
        process.exitCode = 1;
        console.error(relative + ": " + message);
    }
    const apps = files.filter((f) => f.isFile() && f.name.endsWith(".nml") && /<application[\s>]/.test(read(f.name)));
    entries += apps.length;
    if (apps.length && !exists("README.md")) fail("Missing README");
    if (exists("README.md")) {
        const s = read("README.md");
        guides++;
        if (!/^## Installation\s[\s\S]*?^## Run\s[\s\S]*?Double-click/m.test(s)) fail("Document Installation and Run in order");
        for (const word of ["Windows Command Prompt", "macOS", "Linux"]) {
            if (!s.includes(word)) fail("Missing launch instructions for " + word);
        }
        if (/\bnidium(?:-server|-cli)?\.(?:exe|cmd)\b|\bbin[\\/]nidium|\b[A-Za-z]:[\\/](?!\/)|\bnidium (?:\S+[\\/])+\S+\.nml/i.test(s))
            fail("Use a bare command and a filename relative to the application");
        if (apps.length) {
            for (const [, file] of s.matchAll(/\bnidium ([\w.-]+\.nml)\b/g))
                if (!exists(file)) fail("Unknown local entry " + file);
            const primary = apps.find((f) => f.name === "index.nml");
            if (primary ? !s.includes("nidium index.nml") : !apps.some((f) => s.includes("nidium " + f.name)))
                fail("No runnable command");
        }
        for (const [, href] of s.matchAll(/\[[^\]]+\]\(([^)#\s]+)/g)) {
            if (!/^[\w-]+:/.test(href) && !exists(href)) fail("Broken link " + href);
        }
        const setup = s.split("## Installation")[1]?.split("## Run")[0] || "";
        if (exists("install.bat") || exists("install.sh") || (apps.length && /install\.(bat|sh)/.test(setup))) {
            installers++;
            for (const name of ["install.bat", "install.sh"]) {
                if (!exists(name) || !setup.includes(name)) fail("Missing installer or reference to " + name);
            }
        }
    }
    for (const f of files) {
        if (f.isDirectory() && !f.name.startsWith(".") && !skip.has(f.name)) check(path.join(dir, f.name));
    }
}
check(root);
console.log(entries + " NML apps, " + guides + " guides, " + installers + " pairs of installers");
