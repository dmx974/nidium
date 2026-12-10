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
    { id: "starters", label: "Starters", color: "#facc15", blurb: "Complete apps to copy: mail, notes, calendar, video call" }
];

const ROOT = process.cwd().replace(/\\/g, "/").replace(/\/+$/, "");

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

/* Plain text of a line of markdown */
function plain(s) {
    return s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, "").replace(/\s+/g, " ").trim();
}

function clip(s, n) {
    return s.length > n ? s.slice(0, n - 1).replace(/[\s,.;:]+\S*$/, "") + "..." : s;
}

/* The title and the first paragraph of a README */
function readme(text) {
    const lines = text.split("\n");
    let title = "", para = [], fence = false;
    for (const raw of lines) {
        const line = raw.trim();
        if (line.startsWith("```")) { fence = !fence; continue; }
        if (fence) continue;
        if (!title && line.startsWith("# ")) { title = plain(line.slice(2)); continue; }
        if (line.startsWith("#") || line.startsWith("-") || line.startsWith("|")) {
            if (para.length) break;
            continue;
        }
        if (!line) { if (para.length) break; continue; }
        if (title) para.push(line);
    }
    return { title, text: plain(para.join(" ")) };
}

/* The <title>, a leading comment and the components of a .nml file */
function nmlInfo(text) {
    const t = /<title>([^<]*)<\/title>/.exec(text);
    let comment = "";
    const c = /^\s*<!--\s*([\s\S]*?)-->/.exec(text);
    if (c) comment = c[1].replace(/^[\w.-]+\.nml\s*:\s*/, "").replace(/\s+/g, " ").trim();
    const tags = [], seen = {};
    for (const m of text.matchAll(/<(ui-[a-z0-9-]+)/g)) {
        if (!seen[m[1]]) { seen[m[1]] = 1; tags.push(m[1]); }
    }
    return { title: t ? t[1].trim() : "", comment, tags };
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const humanize = (s) => cap(s.replace(/\.[a-z]+$/, "").replace(/[-_]/g, " "));

async function entryOf(cat, name, isDir) {
    const rel = cat.id + "/" + name;
    let main = rel, server = false, files = [], lines = 0, rd = null;

    if (isDir) {
        const list = await listDir("./" + rel);
        files = list.filter((e) => e.type == "file").map((e) => e.name).sort();
        if (!files.includes("index.nml")) return null;
        main = rel + "/index.nml";
        const rt = files.includes("README.md") ? readText("./" + rel + "/README.md") : "";
        if (rt) rd = readme(rt);
        for (const f of files) {
            if (!/\.(nml|js|mjs)$/.test(f)) continue;
            await breathe();
            lines += countLines(readText("./" + rel + "/" + f));
        }
    } else {
        server = /\.(js|mjs)$/.test(name) && !name.endsWith("-lib.mjs");
        /* A loose script is a demo when it starts with "// <its name>: what it does", else a library of its folder (control-rooms-gl.js) */
        if (server && !new RegExp("^//\\s*" + name.replace(/[.\-]/g, "\\$&") + "\\s*:").test(readText("./" + rel))) return null;
        files = [name];
        lines = countLines(readText("./" + rel));
    }

    const src = readText("./" + main);
    const info = main.endsWith(".nml") ? nmlInfo(src) : { title: "", comment: (/^\/\/\s*[\w.-]+\.\w+:\s*(.*)$/m.exec(src) || [])[1] || "", tags: [] };
    let title = (rd && rd.title) || info.title || humanize(name);
    let tagline = "";
    const split = rd ? /[,:]/.exec(rd.title) : null;
    if (split) {
        title = rd.title.slice(0, split.index).trim();
        tagline = cap(rd.title.slice(split.index + 1).trim());
    }
    let desc = (rd && rd.text) || info.comment;
    if (!desc && info.tags.length) {
        desc = "Uses " + info.tags.slice(0, 7).join(", ") + (info.tags.length > 7 ? " and " + (info.tags.length - 7) + " more" : "") + ".";
    }
    desc = cap(desc || cat.blurb);

    return {
        id: main, cat: cat.id, color: cat.color, name, title, tagline,
        desc: clip(desc, 400), short: clip(desc, 92), path: "demos/" + main,
        rel: main, lines, files, server, isDir, runnable: !server
    };
}

/* Every demo of every category, in a stable order */
async function loadCatalog() {
    const out = [];
    for (const cat of CATEGORIES) {
        const items = (await listDir("./" + cat.id)).filter((e) => !e.name.startsWith(".") && !e.name.startsWith("_"));
        items.sort((a, b) => a.name.localeCompare(b.name));
        /* One after the other, so that breathe() can split the work */
        for (const e of items) {
            await breathe();
            const entry = e.type == "dir" ? await entryOf(cat, e.name, true)
                : /\.(nml|js|mjs)$/.test(e.name) && !/-lib\.mjs$/.test(e.name) ? await entryOf(cat, e.name, false) : null;
            entry && out.push(entry);
        }
    }
    return out;
}

/* Windows path of a demo, and the commands that open it */
const winPath = (rel) => (ROOT + "/" + rel).replace(/\//g, "\\");
function exePath(server) {
    const exe = String(process.argv[0] || "").replace(/\//g, "\\");
    return server ? exe.replace(/nidiumw?\.exe$/i, "nidium-server.exe") : exe;
}
