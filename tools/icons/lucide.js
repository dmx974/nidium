/*
 * Regenerate the embedded paths from @iconify-json/lucide@1.2.165.
 *   node tools/icons/lucide.js path/to/package/icons.json
 * The shipped catalogue needs neither an XML parser nor a network connection.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const set = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const paths = {}, fills = {}, aliases = {};

function shape(tag, a) {
    if (tag === "path") {
        // Reset the current point before a relative move in a new SVG child.
        return a.d.startsWith("m") ? "M0 0" + a.d : a.d;
    }
    const rx = +(a.r || a.rx || 0), ry = +(a.r || a.ry || rx);
    if (tag === "circle" || tag === "ellipse") {
        return "M" + (+a.cx - rx) + " " + a.cy + "a" + rx + " " + ry + " 0 1 0 " + 2 * rx +
               " 0a" + rx + " " + ry + " 0 1 0 " + -2 * rx + " 0Z";
    }
    if (tag === "rect") {
        const x = +a.x || 0, y = +a.y || 0, w = +a.width, h = +a.height;
        const u = Math.min(w / 2, rx), v = Math.min(h / 2, ry);
        const corner = (dx, dy) => "a" + u + " " + v + " 0 0 1 " + dx + " " + dy;
        return "M" + (x + u) + " " + y + "H" + (x + w - u) + corner(u, v) +
               "V" + (y + h - v) + corner(-u, v) + "H" + (x + u) + corner(-u, -v) +
               "V" + (y + v) + corner(u, -v) + "Z";
    }
    throw Error("Unsupported Lucide primitive " + tag);
}

for (const [name, icon] of Object.entries(set.icons)) {
    if (icon.hidden) continue;
    if ((icon.width || set.width) !== 24 || (icon.height || set.height) !== 24 ||
        !icon.body.includes('stroke-width="2"') || icon.body.includes("transform=")) throw Error(name);
    let stroke = "", fill = "";
    for (const [, tag, attrs] of icon.body.matchAll(/<(\w+)([^>]*)\/>/g)) {
        const a = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
        const d = shape(tag, a);
        stroke += d;
        if (a.fill === "currentColor") fill += d;
    }
    if (!stroke) throw Error(name);
    paths[name] = stroke;
    if (fill) fills[name] = fill;
}
for (const [name, v] of Object.entries(set.aliases)) {
    if (paths[v.parent] && Object.keys(v).length === 1) aliases[name] = v.parent;
}

const dest = path.resolve(__dirname, "../../src/Embed/framework/icons/lucide.json");
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify({ paths, fills, aliases }, null, 2) + "\n");
console.log(Object.keys(paths).length + " icons, " + Object.keys(aliases).length + " aliases");
