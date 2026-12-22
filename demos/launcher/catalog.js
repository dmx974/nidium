/*
 * Catalog: reads the folders of demos/ at run time and builds one entry per demo.
 * A File can only reach the folder of the application, so the launcher is demos/index.nml.
 */

const CATEGORIES = [
    { id: "hello",    label: "Hello",    color: "#38bdf8", blurb: "Tiny single-file examples of one feature each" },
    { id: "basics",   label: "Basics",   color: "#4ade80", blurb: "Small commented demos for learning the framework" },
    { id: "kit",      label: "UI kit",   color: "#a78bfa", blurb: "The ui-* components, family by family" },
    { id: "perf",     label: "Perf",     color: "#fb923c", blurb: "Benchmarks that run requestAnimationFrame non-stop" },
    { id: "audio",    label: "Audio",    color: "#2dd4bf", blurb: "Instruments, effects and a tracker on the audio graph of nidium" },
    { id: "showcase", label: "Showcase", color: "#f472b6", blurb: "Bigger demos: shaders, WebGL, physics, a desktop" },
    { id: "mobile",   label: "Mobile",   color: "#fb7185", blurb: "Seven apps made for a phone, and the home screen that opens them" },
    { id: "starters", label: "Starters", color: "#facc15", blurb: "Complete apps to copy: mail, notes, calendar, video call" }
];

/* Text helpers */

const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const isSpace = (c) => " \t\r\n".includes(c);

/* The text between two markers, or "" when one is missing */
function between(text, open, close) {
    const start = text.indexOf(open);
    if (start < 0) return "";
    const end = text.indexOf(close, start + open.length);
    return end < 0 ? "" : text.slice(start + open.length, end);
}

/* Any run of spaces and line breaks becomes one space */
function squeeze(text) {
    let out = "", pendingSpace = false;
    for (const c of text) {
        if (isSpace(c)) { pendingSpace = out.length > 0; continue; }
        if (pendingSpace) out += " ";
        pendingSpace = false;
        out += c;
    }
    return out;
}

/* A line of markdown as plain text: [label](url) keeps the label, `*_ marks go */
function plainText(markdown) {
    let out = "", i = 0;
    while (i < markdown.length) {
        if (markdown[i] === "[") {
            const labelEnd = markdown.indexOf("](", i);
            const urlEnd = labelEnd < 0 ? -1 : markdown.indexOf(")", labelEnd);
            if (urlEnd >= 0) {
                out += markdown.slice(i + 1, labelEnd);
                i = urlEnd + 1;
                continue;
            }
        }
        if (!"`*_".includes(markdown[i])) out += markdown[i];
        i++;
    }
    return squeeze(out);
}

/* The text cut to at most |max| characters, at the end of a word, with "..." when something was cut */
function clip(text, max) {
    if (text.length <= max) return text;
    const cut = text.slice(0, max - 1);
    const lastSpace = cut.lastIndexOf(" ");
    let kept = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
    while (kept.length && ",.;: ".includes(kept[kept.length - 1])) kept = kept.slice(0, -1);
    return kept + "...";
}

/* "name.ext: what it does" gives "what it does"; any other text is returned as it is */
function afterFileLabel(text) {
    const colon = text.indexOf(":");
    const label = colon < 0 ? "" : text.slice(0, colon).trim();
    const looksLikeFile = label.includes(".") && !label.includes(" ");
    return looksLikeFile ? text.slice(colon + 1).trim() : text;
}

/* The position of the first of |chars| in |text|, or -1 */
function firstOf(text, chars) {
    for (let i = 0; i < text.length; i++) {
        if (chars.includes(text[i])) return i;
    }
    return -1;
}

const isTagChar = (c) => (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c === "-";

/* The names of the ui-* elements a source uses, each once, in order of appearance */
function uiTags(source) {
    const names = [];
    let from = 0;
    for (;;) {
        const start = source.indexOf("<ui-", from);
        if (start < 0) break;
        let end = start + 1;
        while (end < source.length && isTagChar(source[end])) end++;
        const name = source.slice(start + 1, end);
        if (!names.includes(name)) names.push(name);
        from = end;
    }
    return names;
}

/* Files */

const SOURCE_EXTENSIONS = [".nml", ".js", ".mjs"];
const isSource = (name) => SOURCE_EXTENSIONS.some((ext) => name.endsWith(ext));

/* The folder of the process, with forward slashes and no trailing one */
let ROOT = process.cwd().split("\\").join("/");
while (ROOT.endsWith("/")) ROOT = ROOT.slice(0, -1);

function listDir(path) {
    return new Promise((resolve) => {
        try {
            const f = new File(path);
            f.listFiles((err, entries) => resolve(err ? [] : (entries || []).slice()));
        } catch (e) {
            resolve([]);
        }
    });
}

function readText(path) {
    try {
        const f = new File(path, { encoding: "utf8" });
        f.openSync("r");
        const text = String(f.readSync());
        f.closeSync();
        return text;
    } catch (e) {
        return "";
    }
}

const countLines = (text) => (text ? text.split("\n").length : 0);

/*
 * The catalog is read while the intro of the launcher plays: reading every source file at once took 60 ms in one
 * frame. The work gives the loop a turn (a frame) once it has run for 4 ms.
 */
let sliceStart = 0;
async function breathe() {
    const now = performance.now();
    if (!sliceStart) sliceStart = now;
    if (now - sliceStart < 4) return;
    await new Promise((r) => setTimeout(r, 0));
    sliceStart = performance.now();
}

/* What a demo says about itself */

/* The title and the first paragraph of a README */
function parseReadme(text) {
    let title = "", paragraph = [], inCode = false;
    for (const raw of text.split("\n")) {
        const line = raw.trim();
        if (line.startsWith("```")) { inCode = !inCode; continue; }
        if (inCode) continue;
        if (!title && line.startsWith("# ")) { title = plainText(line.slice(2)); continue; }
        const isHeadingOrList = line.startsWith("#") || line.startsWith("-") || line.startsWith("|");
        if (isHeadingOrList || !line) {
            if (paragraph.length) break;
            continue;
        }
        if (title) paragraph.push(line);
    }
    return { title, text: plainText(paragraph.join(" ")) };
}

/* The <title>, the leading <!-- comment --> and the ui-* elements of an .nml file */
function parseNml(source) {
    const title = between(source, "<title>", "</title>").trim();
    const hasLeadingComment = source.trimStart().startsWith("<!--");
    const comment = hasLeadingComment ? afterFileLabel(squeeze(between(source, "<!--", "-->"))) : "";
    return { title, comment, tags: uiTags(source) };
}

/* The first "// name.js: what it does" line of a script */
function parseScript(source) {
    for (const line of source.split("\n")) {
        if (!line.startsWith("//")) continue;
        const text = line.slice(2).trim();
        if (afterFileLabel(text) !== text) return { title: "", comment: afterFileLabel(text), tags: [] };
    }
    return { title: "", comment: "", tags: [] };
}

/* "Water, a river of particles" gives the title "Water" and the tagline "A river of particles" */
function splitTitle(readmeTitle) {
    const at = firstOf(readmeTitle, ",:");
    if (at < 0) return { title: readmeTitle, tagline: "" };
    return { title: readmeTitle.slice(0, at).trim(), tagline: capitalize(readmeTitle.slice(at + 1).trim()) };
}

/* "ripple-tank.nml" gives "Ripple tank" */
function humanize(fileName) {
    const dot = fileName.lastIndexOf(".");
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    return capitalize(stem.split("-").join(" ").split("_").join(" "));
}

function describeUsage(tags) {
    const shown = tags.slice(0, 7).join(", ");
    const more = tags.length > 7 ? " and " + (tags.length - 7) + " more" : "";
    return "Uses " + shown + more + ".";
}

/* One demo: a folder with an index.nml, or a single .nml/.js/.mjs file. null when it isn't one */
async function readDemo(category, name, isDir, rel = category.id + "/" + name) {
    let main = rel, files = [name], lines = 0, readme = null;
    const server = !isDir && !name.endsWith(".nml");

    if (isDir) {
        const entries = await listDir("./" + rel);
        files = entries.filter((e) => e.type == "file").map((e) => e.name).sort();
        if (!files.includes("index.nml")) return null;
        main = rel + "/index.nml";
        if (files.includes("README.md")) readme = parseReadme(readText("./" + rel + "/README.md"));
        for (const file of files.filter(isSource)) {
            await breathe();
            lines += countLines(readText("./" + rel + "/" + file));
        }
    } else {
        lines = countLines(readText("./" + rel));
    }

    const source = readText("./" + main);
    const info = main.endsWith(".nml") ? parseNml(source) : parseScript(source);
    const named = splitTitle((readme && readme.title) || "");
    const title = named.title || info.title || humanize(name);
    let desc = (readme && readme.text) || info.comment;
    if (!desc && info.tags.length) desc = describeUsage(info.tags);
    desc = capitalize(desc || category.blurb);

    return {
        id: main, cat: category.id, color: category.color, name, title, tagline: named.tagline,
        desc: clip(desc, 400), short: clip(desc, 92), path: "demos/" + main,
        rel: main, lines, files, server, isDir, runnable: !server,
        /* what the search looks in */
        search: [title, desc, "demos/" + main, category.id, named.tagline].join(" ").toLowerCase()
    };
}

/* Every demo of every category, in a stable order */
async function loadCatalog() {
    const demos = [];
    for (const category of CATEGORIES) {
        const entries = (await listDir("./" + category.id)).filter((e) => !e.name.startsWith(".") && !e.name.startsWith("_"));
        entries.sort((a, b) => a.name.localeCompare(b.name));
        /* One after the other, so that breathe() can split the work */
        for (const e of entries) {
            await breathe();
            const isDemoFile = isSource(e.name) && !e.name.endsWith("-lib.mjs");
            const demo = e.type == "dir" ? await readDemo(category, e.name, true) : isDemoFile ? await readDemo(category, e.name, false) : null;
            if (demo) demos.push(demo);
        }
    }
    const icons = await readDemo(CATEGORIES.find(c => c.id === "kit"), "icones", true, "icones");
    if (icons) demos.push(icons);
    const piano = await readDemo(CATEGORIES.find(c => c.id === "showcase"), "openpiano", true, "openpiano");
    if (piano) demos.push(piano);
    return demos;
}

/* Clipboard commands always run beside the selected entry file. */
const entryName = (demo) => demo.rel.split("/").pop();
const commandOf = (demo) => (demo.server ? "nidium-server " : "nidium ") + entryName(demo);
const appPath = (rel) => ROOT + "/" + rel;

function consoleCommandOf(demo) {
    // Only catalog paths with simple components are safe as shell input.
    if (!/^(?:[\w-]+\/)+[\w.-]+\.m?js$/.test(demo.rel)) return null;
    const directory = demo.rel.slice(0, demo.rel.lastIndexOf("/"));
    const platform = require("OS").platform;
    if (/^win/i.test(platform)) {
        if (/[%!"]/.test(ROOT)) return null;
        const cwd = appPath(directory).replace(/\//g, "\\");
        return 'start "" /D "' + cwd + '" cmd /k "' + commandOf(demo) + '" >nul';
    }
    if (/darwin|osx|mac/i.test(platform)) {
        if (!/^[\w./ -]+$/.test(ROOT)) return null;
        return 'osascript -e \'tell application "Terminal" to do script ("cd " & quoted form of "' +
            appPath(directory) + '" & " && ' + commandOf(demo) + '")\'';
    }
    const cwd = appPath(directory).replace(/'/g, "'\\''");
    return "cd '" + cwd + "' && x-terminal-emulator -e sh -c '" + commandOf(demo) + " && read line' >/dev/null 2>&1 &";
}

module.exports = { CATEGORIES, loadCatalog, commandOf, consoleCommandOf, appPath };
