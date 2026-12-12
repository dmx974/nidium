// Explicit per-user registration for a Windows source build. No elevation.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const bin = path.resolve(__dirname, "..", "..", "bin");
const runtime = path.join(bin, "nidium.exe");
const classes = "HKCU\\Software\\Classes\\";
const app = "Nidium.Desktop.NML";
const association = classes + ".nml";
const open = classes + app + "\\shell\\open\\command";
const command = '"' + runtime + '" "%1"';
const environment = "HKCU\\Environment";
const choice = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.nml\\UserChoice";
const reg = (...args) => {
    const result = spawnSync("reg.exe", args, { windowsHide: true, encoding: "utf8" });
    if (result.error) throw result.error;
    if (result.status && args[0] !== "query") throw Error(result.stderr.trim() || "Registry write failed");
    return result;
};
function read(key, name) {
    const result = reg("query", key, ...(name ? ["/v", name] : ["/ve"]));
    if (result.status) return null;
    const match = result.stdout.match(/\s+(REG_(?:EXPAND_)?SZ)\s+([^\r\n]*)/);
    if (!match || match[2].includes("\ufffd")) throw Error("Cannot safely read " + key + ". Use Windows Settings.");
    return { type: match[1], data: match[2] };
}
function set(key, data, name, type = "REG_SZ") {
    const value = name ? ["/v", name] : ["/ve"];
    if (data === null) reg("delete", key, ...value, "/f");
    else reg("add", key, ...value, "/t", type, "/d", data, "/f");
}
function main() {
    const mode = process.argv[2] || "--check";
    if (process.platform !== "win32" || !["--enable", "--remove", "--check"].includes(mode))
        throw Error("Use node tools/windows/register.cjs [--check | --enable | --remove] on Windows");
    const previous = read(environment, "Path");
    const entries = previous ? previous.data.split(";") : [];
    const same = (v) => path.normalize(v.replace(/^"|"$/g, "")).replace(/\\+$/, "").toLowerCase() === bin.toLowerCase();
    const listed = entries.some(same);
    const handler = read(association)?.data;
    const selected = read(choice, "ProgId")?.data;
    const existing = read(open)?.data;
    const own = existing === command;
    const marker = classes + app;
    if (mode === "--check") {
        console.log("Runtime built:", fs.existsSync(runtime));
        console.log("Build folder on user PATH:", listed);
        console.log("Registered NML handler:", own && (selected || handler) === app);
        return;
    }
    if (mode === "--enable") {
        if (!fs.existsSync(runtime)) throw Error("Build the Nidium frontend first.");
        if ((handler && handler !== app) || (existing && !own) || (selected && selected !== app))
            throw Error("An existing file association was left in place. Use Open with in Explorer.");
        if (!previous && reg("query", environment).status) throw Error("Cannot read the user environment.");
        if (!listed) {
            set(marker, bin, "AddedToPath");
            set(environment, entries.concat(bin).join(";"), "Path", previous?.type || "REG_EXPAND_SZ");
        }
        set(open, command);
        set(association, app);
    } else {
        if (read(marker, "AddedToPath")?.data === bin) {
            if (listed) {
                entries.splice(entries.findIndex(same), 1);
                set(environment, entries.length ? entries.join(";") : null, "Path", previous.type);
            }
            set(marker, null, "AddedToPath");
        }
        if (own) {
            if (handler === app) set(association, null);
            set(open, null);
        }
    }
    console.log("Updated user settings. Sign out and back in for the new PATH to take effect.");
}
try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
