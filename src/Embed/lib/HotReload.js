/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The dev mode : the files of the application are watched, and what changed is applied to the
    running application, as Vite does for the web.

    On with <dev>true</dev> in the <meta> of the NML, or the --dev argument
    (nidium.exe app.nml --dev). The files : the NML, what its <script src>, <component src>
    and <nss src> name, and what these scripts require() or import with a relative path.

    - a .nc file : its components are defined again and every live instance is swapped (props,
      refs and reactive objects of the setup of the same name, slots kept); when only its <nss>
      changed, the instances are restyled and nothing is created again (lib/Template.js,
      Template.redefine());
    - an <nss> of the NML, or a .nss file : the styles are given again to the live elements;
    - a script, or anything else in the NML : the application is loaded again
      (document.run());
    - a syntax error in a changed file : an overlay (in UI.layer()) gives the file, the line and
      the message, and nothing is applied until the file is fixed.

    The files are polled (every 250 ms) with File.statSync() : a file is only read when its
    modification time or its size changed (or in the 2 s after it changed), and applied when its
    content did.
*/

const Elements = require("Elements");
const Template = require("Template");
const Imports = require("Imports");

const HotReload = module.exports = {};

HotReload.interval = 250;
/* What a full reload does (the tests replace it) */
HotReload.reload = function() {
    if (s_App) {
        console.log(`[hot] reloading ${s_App}`);
        document.run(s_App);
    }
};

let s_App = null;           /* The NML as given to nidium (document.run()) */
let s_Files = new Map();    /* path -> { kind, text, mtime } */
let s_Timer = null;
let s_Errors = new Map();   /* path -> { line, message } */
let s_Overlay = null;

/* {{{ Files */

function read(path) {
    try {
        return File.readSync(path, { encoding: "utf-8" });
    } catch (e) {
        return null;
    }
}

function mtime(path) {
    if (typeof File.statSync != "function") {
        return null;
    }
    try {
        const st = File.statSync(path);
        return st && st.mtime !== undefined ? st.mtime + ":" + st.size : null;
    } catch (e) {
        return null;
    }
}

function kindOf(path) {
    const m = /\.([a-z0-9]+)$/i.exec(path);
    const ext = m ? m[1].toLowerCase() : "";
    return ext == "nml" ? "nml" : ext == "nc" ? "nc" : ext == "nss" ? "nss" : "js";
}

function dirOf(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? "" : path.slice(0, i + 1);
}

/* a/b/../c.js -> a/c.js */
function join(dir, rel) {
    const parts = (dir + rel).replace(/\\/g, "/").split("/");
    const out = [];
    for (const p of parts) {
        if (p == "." || p === "") continue;
        if (p == ".." && out.length && out[out.length - 1] != "..") out.pop();
        else out.push(p);
    }
    return out.join("/");
}

/* The files |text| (of |path|) loads */
function referencesOf(path, text, kind) {
    const dir = dirOf(path);
    const refs = [];
    let m;
    if (kind == "nml" || kind == "nc") {
        const re = /<(script|component|nss|style)\b[^>]*?\bsrc\s*=\s*"([^"]+)"/g;
        while ((m = re.exec(text))) refs.push(join(dir, m[2]));
    }
    if (kind == "js" || kind == "nml" || kind == "nc") {
        const re = /\brequire\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
        while ((m = re.exec(text))) {
            let p = join(dir, m[1]);
            if (!/\.[a-z0-9]+$/i.test(p)) p += ".js";
            refs.push(p);
        }
        /* import x from "./card.nc", import("./a.js") (lib/Imports.js, ES modules) */
        for (const spec of Imports.referencesOf(text)) {
            let p = join(dir, spec);
            if (!/\.[a-z0-9]+$/i.test(p)) p += ".js";
            refs.push(p);
        }
    }
    return refs;
}

/* Watches |path| (relative to the directory of the application) and what it loads */
HotReload.watch = function(path, text) {
    path = join("", path);
    if (s_Files.has(path)) {
        return;
    }
    if (text === undefined) text = read(path);
    if (text === null) {
        return;
    }
    const kind = kindOf(path);
    s_Files.set(path, { kind, text, mtime: mtime(path), seen: Date.now() });
    for (const ref of referencesOf(path, text, kind)) {
        HotReload.watch(ref);
    }
};

HotReload.files = () => Array.from(s_Files.keys());

/* }}} */
/* {{{ Syntax checks : { line, message } or null */

/* The line of |index| in |text| (from 1) */
function lineAt(text, index) {
    let line = 1;
    for (let i = 0; i < index && i < text.length; i++) {
        if (text.charCodeAt(i) == 10) line++;
    }
    return line;
}

/* Where a SyntaxError was found : SpiderMonkey says it (lineNumber), V8 only when its stack has a location, else 0 */
function errorLine(e) {
    if (e.lineNumber) return e.lineNumber;
    const m = typeof e.stack == "string" && /<anonymous>:(\d+):\d+/.exec(e.stack);
    return m ? parseInt(m[1]) : 0;
}

/* new Function() puts its body after 2 lines ("function anonymous(\n) {\n") */
let s_FunctionLine = null;
function functionLineOffset() {
    if (s_FunctionLine === null) {
        try {
            new Function("\n)");
        } catch (e) {
            s_FunctionLine = (errorLine(e) || 4) - 2;
        }
    }
    return s_FunctionLine;
}

/* The JS |code|, found at |index| of the file |text| */
function checkJS(code, text, index) {
    if (/^\s*(import|export)\b/m.test(code)) {
        return null;        /* A module : the engine tells when it's loaded */
    }
    try {
        new Function(code);
        return null;
    } catch (e) {
        if (!(e instanceof SyntaxError)) return null;
        const line = (errorLine(e) || functionLineOffset()) - functionLineOffset() + lineAt(text, index) - 1;
        return { line: Math.max(line, 1), message: `SyntaxError: ${e.message}` };
    }
}

function checkNSS(code, text, index) {
    try {
        new Function(`return {${code}\n};`);
        return null;
    } catch (e) {
        const line = (errorLine(e) || functionLineOffset()) - functionLineOffset() + lineAt(text, index) - 1;
        return { line: Math.max(line, 1), message: `<nss> ${e.name}: ${e.message}` };
    }
}

/* The blocks <tag ...>content</tag> of |text| : { attrs, content, index } */
function blocks(text, tag) {
    const out = [];
    const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "g");
    let m;
    while ((m = re.exec(text))) {
        out.push({ attrs: m[1], content: m[2], index: m.index + m[0].indexOf(">") + 1 });
    }
    return out;
}

function checkMarkup(text) {
    for (const b of blocks(text, "script")) {
        if (/\bsrc\s*=/.test(b.attrs) || /type\s*=\s*"module"/.test(b.attrs)) continue;
        /* The imports of a <script setup> are declarations (lib/Imports.js) : the rest is checked */
        const code = /\bsetup\b/.test(b.attrs) ? Imports.rewrite(b.content) : b.content;
        const err = checkJS(code, text, b.index);
        if (err) return err;
    }
    for (const b of blocks(text, "nss")) {
        const err = checkNSS(b.content, text, b.index);
        if (err) return err;
    }
    /* NML.parse(text, error) fills |error| with { line, message } */
    const error = {};
    if (!NML.parse(text, error)) {
        return { line: error.line || 0, message: error.message || "NML parse error (the line is printed in the console)" };
    }
    return null;
}

/* }}} */
/* {{{ What a change does */

/* The text of |text| without the content of its <nss> blocks */
function withoutNSS(text) {
    return text.replace(/(<nss\b[^>]*>)[\s\S]*?(<\/nss>)/g, "$1$2");
}

/* The shadow roots that have NSS */
function shadowRoots() {
    const roots = new Set();
    (function walk(el) {
        if (el.shadowRoot && el.shadowRoot.nssList) roots.add(el.shadowRoot);
        for (const c of el.getChildren ? el.getChildren() : []) walk(c);
    })(document.canvas);
    if (document.canvas.shadowRoot) roots.add(document.canvas.shadowRoot);
    return roots;
}

/* The NSS whose text was |before| gets |after| : true if one was found */
function replaceNSS(before, after) {
    let found = false;
    for (const root of shadowRoots()) {
        let changed = false;
        for (const nss of root.nssList) {
            if (typeof nss.nss == "string" && nss.nss.trim() == before.trim()) {
                nss.nss = after;
                changed = true;
            }
        }
        if (changed) {
            root.computeNSS();
            found = true;
        }
    }
    return found;
}

function restyleAll() {
    Template.restyleTree(document.canvas);
}

/* The changes of an NML : its <nss> alone, or a reload */
function applyNML(path, before, after) {
    if (withoutNSS(before) != withoutNSS(after)) {
        return "reload";
    }
    const a = blocks(before, "nss"), b = blocks(after, "nss");
    let all = true;
    for (let i = 0; i < b.length; i++) {
        if (a[i] && a[i].content != b[i].content && !replaceNSS(a[i].content, b[i].content)) {
            all = false;
        }
    }
    if (!all) {
        return "reload";
    }
    restyleAll();
    console.log(`[hot] ${path} : styles applied`);
    return "styles";
}

function applyNC(path, text) {
    const lst = NML.parse(text) || [];
    const done = [];
    for (const node of lst) {
        if (node.type != "component") continue;
        let ret = Template.redefine(node);
        if (!ret) {
            /* A new component of the file */
            Template.defineComponent(node);
            ret = { name: node.attributes.name, kind: "new", instances: 0 };
        }
        done.push(ret);
        console.log(`[hot] ${path} : <${ret.name}> ${ret.kind}, ${ret.instances} instance(s)`);
    }
    HotReload.last = done;
    return done.length ? "components" : "reload";
}

/* A changed file : what it does ("reload", "styles", "components", "error") */
function changed(path, entry, text) {
    const before = entry.text;
    entry.text = text;

    let err = null;
    switch (entry.kind) {
        case "js":
            err = /\.json$/i.test(path) ? null : checkJS(text, text, 0);
            break;
        case "nss":
            err = checkNSS(text, text, 0);
            break;
        default:
            err = checkMarkup(text);
    }
    if (err) {
        s_Errors.set(path, err);
        console.error(`[hot] ${path}:${err.line} ${err.message}`);
        updateOverlay();
        return "error";
    }
    const hadError = s_Errors.delete(path);
    updateOverlay();

    for (const ref of referencesOf(path, text, entry.kind)) {
        HotReload.watch(ref);
    }

    let what;
    switch (entry.kind) {
        case "nml":
            what = applyNML(path, before, text);
            break;
        case "nc":
            what = applyNC(path, text);
            break;
        case "nss":
        {
            /* Imported (lib/Imports.js) and/or the text of an <nss src> */
            const imported = Imports.update(path, text);
            const replaced = replaceNSS(before, text);
            what = imported || replaced ? (restyleAll(), "styles") : "reload";
            if (what == "styles") console.log(`[hot] ${path} : styles applied`);
            break;
        }
        default:
            what = "reload";
    }
    if (what == "reload" || (hadError && entry.kind == "nml")) {
        HotReload.reload();
        return "reload";
    }
    return what;
}

/* Polls the files once : [{ path, what }] */
HotReload.check = function() {
    const out = [];
    for (const [path, entry] of s_Files) {
        /* Two writes in the same tick of the clock of the file system have the same time : the
           content of a file that changed in the last 2 s is compared anyway */
        const t = mtime(path);
        const now = Date.now();
        if (t !== null && t === entry.mtime && now - entry.seen > 2000) continue;
        if (t !== entry.mtime) entry.seen = now;
        entry.mtime = t;
        const text = read(path);
        if (text === null || text === entry.text) continue;
        out.push({ path, what: changed(path, entry, text) });
    }
    return out;
};

/* }}} */
/* {{{ The overlay of the errors */

let s_OverlayClass = null;
function overlayClass() {
    if (!s_OverlayClass) {
        const { ElementStyle } = require("ElementsStyles");
        s_OverlayClass = class extends Elements.Element {
            paint(ctx, w, h) {
                ctx.fillStyle = "rgba(15, 23, 42, 0.94)";
                ctx.fillRect(0, 0, w, h);
                ctx.fillStyle = "#ef4444";
                ctx.fillRect(0, 0, 4, h);
                let y = 24;
                for (const [path, err] of s_Errors) {
                    ctx.fontSize = 14;
                    ctx.fontFamily = "Roboto";
                    ctx.fillStyle = "#fca5a5";
                    ctx.fillText(`${path}${err.line ? ":" + err.line : ""}`, 18, y);
                    y += 22;
                    ctx.fillStyle = "#f8fafc";
                    ctx.fontSize = 13;
                    for (const line of wrap(ctx, err.message, w - 36)) {
                        ctx.fillText(line, 18, y);
                        y += 18;
                    }
                    y += 12;
                }
                ctx.fillStyle = "#94a3b8";
                ctx.fontSize = 12;
                ctx.fillText("Fix the file : the overlay goes away, and the change is applied.", 18, h - 14);
            }
        };
        ElementStyle.Inherit(s_OverlayClass);
    }
    return s_OverlayClass;
}

function wrap(ctx, text, width) {
    const lines = [];
    for (const paragraph of String(text).split("\n")) {
        let line = "";
        for (const word of paragraph.split(/(\s+)/)) {
            const candidate = line + word;
            if (line && ctx.measureText(candidate).width > width) {
                lines.push(line.trimEnd());
                line = word.trimStart();
            } else {
                line = candidate;
            }
        }
        lines.push(line);
    }
    return lines;
}

function updateOverlay() {
    if (s_Errors.size == 0) {
        if (s_Overlay) {
            s_Overlay.removeFromParent();
            s_Overlay = null;
        }
        return;
    }
    if (!s_Overlay || !s_Overlay.getParent()) {
        const cls = overlayClass();
        s_Overlay = new cls({});
        const s = s_Overlay.style;
        s.position = "absolute";
        s.left = 0;
        s.top = 0;
        s.width = "100%";
        s.height = 60 + 70 * s_Errors.size;
        const layer = typeof UI != "undefined" && UI.layer ? UI.layer() : document.canvas;
        layer.add(s_Overlay);
    }
    s_Overlay.style.height = 60 + 70 * s_Errors.size;
    s_Overlay.requestPaint();
}

/* The errors shown : [{ path, line, message }] */
HotReload.errors = () => Array.from(s_Errors, ([path, e]) => ({ path, line: e.line, message: e.message }));
HotReload.overlay = () => s_Overlay;

/* }}} */
/* {{{ Start */

/* options : { nml (the path given to document.run()), files: [...], interval } */
HotReload.start = function(options = {}) {
    HotReload.stop();
    s_App = options.nml || null;
    if (s_App) {
        /* The files are relative to the directory of the application : the NML is its name */
        const name = s_App.replace(/\\/g, "/").split("/").pop();
        HotReload.watch(name);
    }
    for (const f of options.files || []) {
        HotReload.watch(f);
    }
    const interval = options.interval !== undefined ? options.interval : HotReload.interval;
    if (interval > 0) {
        s_Timer = setInterval(HotReload.check, interval);
    }
    console.log(`[hot] dev mode : watching ${s_Files.size} file(s)${typeof File.statSync == "function" ? "" : " (by content)"}`);
};

HotReload.stop = function() {
    if (s_Timer) {
        clearInterval(s_Timer);
        s_Timer = null;
    }
    s_Files = new Map();
    s_Errors = new Map();
    updateOverlay();
};

/* From framework/index.js : --dev, or <dev>true</dev> in the <meta> of the NML */
HotReload.autoStart = function() {
    const argv = typeof process != "undefined" && process.argv ? process.argv : [];
    const nml = argv.slice(1).find(a => /\.nml$/i.test(a));
    if (!nml) {
        return;
    }
    let dev = argv.indexOf("--dev") >= 0;
    if (!dev) {
        const text = read(nml.replace(/\\/g, "/").split("/").pop()) || "";
        const meta = /<meta\b[^>]*>([\s\S]*?)<\/meta>/i.exec(text);
        dev = !!(meta && /<dev>\s*true\s*<\/dev>/i.test(meta[1]));
    }
    if (dev) {
        window.addEventListener("ready", () => HotReload.start({ nml }));
    }
};

/* }}} */
