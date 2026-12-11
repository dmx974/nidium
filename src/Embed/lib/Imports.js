/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The files of an application imported as values, as Vite does :

        import Card from "./card.nc"        the component, registered (<x-card>) : its class
        import { XCard } from "./cards.nc"  a component of a file that has several, by its class name
        import styles from "./theme.nss"    the NSS object, applied to the component or the
                                            application that imports it
        import data from "./data.json"      the parsed JSON
        import util from "./util.js"        a CommonJS file (what require() gives)

    - In <script setup> : Template.js turns the static imports into Imports.load() calls
      (Imports.rewrite()), the lines stay where they are.
    - In ES modules (static imports and import()) : the loader of nidium (JSModuleLoader) asks
      require.ImportLoader(url) for the files that aren't .js, .mjs, .cjs nor .json, and makes its
      result the default export (once per file). JSON is the engine's own JSON modules.

    A file is loaded once (by its path, relative to the directory of the application) : importing
    it again, from anywhere, gives the same value. Imports.update(path, text) gives a file its new
    text (the hot reload) : the styles of a .nss follow, everywhere they were applied.
*/

const Imports = module.exports = {};

const s_Records = new Map();      /* path -> { path, kind, text, value, exports, roots, sheets } */

/* {{{ Paths */

function slashes(p) {
    return String(p).replace(/\\/g, "/");
}

/* The directory of the application, with a trailing slash */
function appDir() {
    const cwd = typeof process != "undefined" && process.cwd ? slashes(process.cwd()) : "";
    return cwd && cwd[cwd.length - 1] != "/" ? cwd + "/" : cwd;
}

function isAbsolute(p) {
    return /^([a-z][a-z0-9+.-]*:\/\/|\/|[a-z]:\/)/i.test(p);
}

function dirOf(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? "" : path.slice(0, i + 1);
}

/* a/b/../c.js -> a/c.js (a scheme and a drive are kept) */
function normalize(path) {
    const m = /^([a-z][a-z0-9+.-]*:\/\/\/?|\/|[a-z]:\/)/i.exec(path);
    const head = m ? m[1] : "";
    const out = [];
    for (const p of path.slice(head.length).split("/")) {
        if (p == "." || p === "") continue;
        if (p == ".." && out.length && out[out.length - 1] != "..") out.pop();
        else out.push(p);
    }
    return head + out.join("/");
}

/* The key of a file : relative to the directory of the application when it's in it */
Imports.key = function(path) {
    let p = slashes(path);
    if (/^file:\/\//i.test(p)) {
        p = p.replace(/^file:\/\/\/?/i, "");
        if (!/^[a-z]:\//i.test(p)) p = "/" + p;
    }
    p = normalize(p);
    const dir = appDir();
    if (dir && p.toLowerCase().indexOf(dir.toLowerCase()) == 0) {
        p = p.slice(dir.length);
    }
    return p;
};

/* The key of |spec| imported by the file |from| (a key, "" for the application); null for a plain name */
Imports.resolve = function(spec, from = "") {
    spec = slashes(spec);
    if (spec.indexOf("./") == 0 || spec.indexOf("../") == 0) {
        return Imports.key(dirOf(slashes(from)) + spec);
    }
    if (isAbsolute(spec)) {
        return Imports.key(spec);
    }
    return null;
};

/* }}} */
/* {{{ Kinds */

function kindOf(path) {
    const m = /\.([a-z0-9]+)$/i.exec(path);
    const ext = m ? m[1].toLowerCase() : "";
    if (ext == "nts") return "nc";
    return ext == "nc" || ext == "nss" || ext == "json" ? ext : "js";
}

function evalNSS(text, path) {
    try {
        return new Function(`return {${text}\n};`)();
    } catch (e) {
        throw new Error(`Imports : ${path} : ${e}`);
    }
}

/* The exports of a .nc / .nts : its components, registered */
function loadComponents(rec) {
    const Template = require("Template");
    const Elements = require("Elements");
    const raw = NML.parse(rec.text) || [];
    const lst = Template.normalizeComponentNodes ? Template.normalizeComponentNodes(raw, rec.path) : raw;
    const exports = {};
    let first = null, count = 0;
    for (const node of lst) {
        if (node.type != "component" || !node.attributes || !node.attributes.name) continue;
        const name = String(node.attributes.name).toLowerCase();
        /* Already defined from this file (a <component src>, or the same file by another path) */
        const def = Template.definitionOf(name);
        const cls = def && def.file && Imports.key(def.file) == rec.path
            ? Elements[name]
            : Template.defineComponent(node, null, rec.path);
        if (!cls) continue;
        exports[cls.name] = cls;
        first = first || cls;
        count++;
    }
    if (!count) {
        throw new Error(`Imports : ${rec.path} has no <component name="...">`);
    }
    exports.default = count == 1 ? first : Object.assign({}, exports);
    return exports;
}

function build(rec) {
    switch (rec.kind) {
        case "nc":
            rec.exports = loadComponents(rec);
            rec.value = rec.exports.default;
            break;
        case "nss":
            rec.value = evalNSS(rec.text, rec.path);
            rec.exports = { default: rec.value };
            break;
        case "json":
            try {
                rec.value = JSON.parse(rec.text);
            } catch (e) {
                throw new Error(`Imports : ${rec.path} : ${e}`);
            }
            rec.exports = { default: rec.value };
            break;
    }
}

function record(path) {
    let rec = s_Records.get(path);
    if (rec) {
        return rec;
    }
    rec = { path, kind: kindOf(path), text: null, value: undefined, exports: null, roots: new Set(), sheets: [] };
    if (rec.kind == "js") {
        /* An absolute location : "./x" would be relative to this file */
        rec.value = require(isAbsolute(path) ? path : appDir() + path);
        if (rec.value && typeof rec.value == "object" && rec.value[Symbol.toStringTag] == "Module") {
            /* ES module namespace object (e.g. from require(esm) on a .ts/.js file) */
            rec.exports = rec.value;
        } else {
            rec.exports = Object.assign({}, rec.value, { default: rec.value });
        }
    } else {
        try {
            rec.text = File.readSync(path, { encoding: "utf-8" });
        } catch (e) {
            throw new Error(`Imports : cannot read ${path} (${e})`);
        }
        build(rec);
    }
    s_Records.set(path, rec);
    return rec;
}

/* }}} */
/* {{{ Styles */

/* The NSS of |rec| in the shadow root |root| (an application) : an entry of its nssList, as <nss> adds */
function applyToRoot(rec, root) {
    if (!root || rec.roots.has(root)) {
        return;
    }
    rec.roots.add(root);
    const sheet = {
        nss: rec.text,
        filename: rec.path,
        eval() { return evalNSS(this.nss, rec.path); }
    };
    rec.sheets.push({ root, sheet });
    root.addNSS(sheet);
}

/*
    |target| : a component (its definition : def.imports, read by Template.js) or a shadow root
    (the application). The styles of a component apply to its template, after its own <nss>.
*/
function applyStyles(rec, target) {
    if (!target) {
        return;
    }
    if (target.imports instanceof Set) {
        target.imports.add(rec);
    } else if (typeof target.addNSS == "function") {
        applyToRoot(rec, target);
    }
}

/* The styles a component imported, merged (its own <nss> goes over them) */
Imports.stylesOf = function(def) {
    if (!def || !def.imports || !def.imports.size) {
        return def ? def.styles : null;
    }
    const out = {};
    for (const rec of def.imports) {
        Object.assign(out, rec.value);
    }
    return Object.assign(out, def.styles || {});
};

/* }}} */
/* {{{ API */

/*
    The exports of |spec| imported from the file |from|, and its styles applied to |target|.
    A plain name ("Elements", a package) is what require() gives.
*/
Imports.load = function(spec, from = "", target = null) {
    const path = Imports.resolve(spec, from);
    if (path === null) {
        const v = require(spec);
        return Object.assign({}, v, { default: v });
    }
    return Imports.loadPath(path, target);
};

/* The exports of the file |path| (a location, or relative to the directory of the application) */
Imports.loadPath = function(path, target = null) {
    const rec = record(Imports.key(path));
    if (rec.kind == "nss") {
        applyStyles(rec, target);
    }
    return rec.exports;
};

/* The files imported so far : [path] */
Imports.files = () => Array.from(s_Records.keys());

Imports.has = (path) => s_Records.has(Imports.key(path));

/*
    The new text of an imported file (the hot reload) : true if it was imported and the change
    is applied (a .nss : its styles everywhere; a .nc : Template.redefine() does it, not here).
    false : nothing imported it, or what changed needs a reload (.json, .js).
*/
Imports.update = function(path, text) {
    const rec = s_Records.get(Imports.key(path));
    if (!rec || rec.kind != "nss") {
        return false;
    }
    rec.text = text;
    rec.value = evalNSS(text, rec.path);
    rec.exports.default = rec.value;
    for (const { root, sheet } of rec.sheets) {
        sheet.nss = text;
        root.computeNSS();
    }
    return true;
};

/* Forgets the imported files (the tests) */
Imports.reset = function() {
    for (const rec of s_Records.values()) {
        for (const { root, sheet } of rec.sheets) {
            const i = root.nssList.indexOf(sheet);
            if (i >= 0) root.nssList.splice(i, 1);
            root.computeNSS();
        }
    }
    s_Records.clear();
};

/*
    The static imports of |code| as Imports.load() calls of |name| (a function of the scope where
    the code runs). One import gives one line, so the lines of the code don't move :
        import A from "x"                -> const A = $import("x").default;
        import A, { b, c as d } from "x" -> const A = $import("x").default, b = $import("x").b, d = ...
        import * as ns from "x"          -> const ns = $import("x");
        import "x"                       -> $import("x");
    `with { type: "json" }` is accepted (and ignored). import() and import.meta are left alone.
*/
const IMPORT = /^([ \t]*)import\s+(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\}\s*|\*\s*as\s+([\w$]+)\s*)?(?:from\s*)?(["'])([^"'\n]+)\5\s*(?:(?:with|assert)\s*\{[^}]*\}\s*)?;?/gm;

Imports.rewrite = function(code, name = "$import") {
    if (code.indexOf("import") < 0) {
        return code;
    }
    return code.replace(IMPORT, (all, indent, def, named, ns, q, spec) => {
        const call = `${name}(${JSON.stringify(spec)})`;
        const decls = [];
        if (def) decls.push(`${def} = ${call}.default`);
        if (ns) decls.push(`${ns} = ${call}`);
        for (const part of (named || "").split(",")) {
            const m = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
            if (m) decls.push(`${m[2] || m[1]} = ${call}[${JSON.stringify(m[1])}]`);
        }
        const lines = all.split("\n").length - 1;
        const out = decls.length ? `const ${decls.join(", ")};` : `${call};`;
        return indent + out + "\n".repeat(lines);
    });
};

/* The relative files |code| imports statically or with import() (the hot reload watches them) */
Imports.referencesOf = function(code) {
    const out = [];
    const re = /(?:\bimport\s*(?:[\w$*{},\s]+?from\s*)?|\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"'\n]+)\1/g;
    let m;
    while ((m = re.exec(code))) {
        out.push(m[2]);
    }
    return out;
};

/*
    The hook of the loader of ES modules : the default export of a file that isn't JavaScript nor
    JSON (|path| is the location it resolved). Its styles apply to the application.
*/
if (typeof window != "undefined" && window.require && !window.require.ImportLoader) {
    Object.defineProperty(window.require, "ImportLoader", {
        configurable: false,
        writable: false,
        value: function(path) {
            const root = typeof document != "undefined" && document.canvas ? document.canvas.shadowRoot : null;
            return Imports.loadPath(path, root).default;
        }
    });
}

/* }}} */
