/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The template and the styles of a component as TypeScript, for the type checker: what a template says is
    code the compiler of TypeScript never saw, and a name that is wrong there was only told when it's displayed.

        <section n-if="user" :style="{ width: size }"><span>{{ user.name }}</span></section>

    is, in the scope of its script:

        if (user) { __nidiumStyle({ width: size }); (user.name); }

    so a n-if narrows what it holds, a n-for declares its variables, and a prop has the type its component gives it.
    Each expression is on lines of its own, and |lines| tells which line of the source each one is.
*/

"use strict";

const path = require("node:path");

const { freeNames, properties, KEYWORDS } = require(path.resolve(__dirname, "../../src/Embed/lib/Expressions.js"));

const FOR = /^\s*(?:\(\s*([\w$]+)\s*(?:,\s*([\w$]+))?\s*(?:,\s*([\w$]+))?\s*\)|([\w$]+))\s+(?:in|of)\s+([\s\S]+)$/;
const NAME = /^[A-Za-z_$][\w$]*$/;
/* What a template has without declaring it (the runtime gives them, types/nidium.d.ts declares them) */
const GIVEN = new Set(["$el", "$emit", "emit", "$slots", "$props", "$event"]);
/* Not a part of the template they are in */
const OTHERS = new Set(["script", "nss", "style", "component"]);
const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" };

const decode = (text) => text.replace(/&(lt|gt|amp|quot|apos);/g, (all, name) => ENTITIES[name]);
const camel = (name) => name.replace(/-([a-z])/g, (all, letter) => letter.toUpperCase());

// ---------------------------------------------------------------------------
// The markup, with where each thing is
// ---------------------------------------------------------------------------

/* The nodes of |source| from |from| to |to|: { tag, attributes: [{ name, value, at }], children, at } or { text, at } */
function parseMarkup(source, from, to) {
    const root = { tag: "", attributes: [], children: [], at: from };
    const open = [root];
    const attribute = /\s*([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
    let i = from;

    while (i < to) {
        const next = source.indexOf("<", i), end = next < 0 || next > to ? to : next;
        const parent = open[open.length - 1];

        if (end > i) {
            parent.children.push({ text: source.slice(i, end), at: i });
        }
        if (end >= to) break;
        i = end;

        if (source.startsWith("<!--", i)) {
            i = source.indexOf("-->", i) + 3;
            if (i < 3) return null;
        } else if (source.startsWith("<![CDATA[", i)) {
            const close = source.indexOf("]]>", i);
            if (close < 0) return null;
            parent.children.push({ text: source.slice(i + 9, close), at: i + 9, raw: true });
            i = close + 3;
        } else if (source[i + 1] == "/") {
            const close = source.indexOf(">", i), tag = source.slice(i + 2, close).trim();
            /* What isn't well formed is told by the parser of nidium */
            if (close < 0 || open.length < 2 || open.pop().tag != tag) return null;
            i = close + 1;
        } else {
            const tag = /^<([^\s/>]+)/.exec(source.slice(i, i + 100));
            if (!tag) return null;

            const node = { tag: tag[1], attributes: [], children: [], at: i };
            let m;

            attribute.lastIndex = i + tag[0].length;
            while ((m = attribute.exec(source))) {
                const value = m[2] !== undefined ? m[2] : m[3];
                node.attributes.push({
                    name: m[1], value: value === undefined ? "" : value,
                    at: value === undefined ? m.index : attribute.lastIndex - 1 - value.length
                });
                i = attribute.lastIndex;
            }
            i = Math.max(i, node.at + tag[0].length);
            while (/\s/.test(source[i])) i++;
            parent.children.push(node);
            if (source.startsWith("/>", i)) {
                i += 2;
            } else if (source[i] == ">") {
                i++;
                if (OTHERS.has(node.tag)) {
                    const close = source.indexOf(`</${node.tag}`, i);
                    if (close < 0) return null;
                    node.children.push({ text: source.slice(i, close), at: i, raw: true });
                    i = close;
                }
                open.push(node);
            } else {
                return null;
            }
        }
    }

    return open.length == 1 ? root : null;
}

const attributeOf = (node, name) => node.attributes.find((one) => one.name == name);

// ---------------------------------------------------------------------------
// The props of a component
// ---------------------------------------------------------------------------

/* What is between the parentheses of the first |name|(...) of |code|, comments left out */
function argumentOf(code, name) {
    const m = new RegExp("(?:^|[^\\w$.])" + name + "\\s*\\(").exec(code);
    if (!m) return null;

    let depth = 1, i = m.index + m[0].length, out = "";
    for (; i < code.length; i++) {
        const c = code[i];

        if (c == "/" && (code[i + 1] == "/" || code[i + 1] == "*")) {
            const end = code[i + 1] == "/" ? code.indexOf("\n", i) : code.indexOf("*/", i) + 1;
            if (end <= 0) return null;
            i = end;
            out += " ";
            continue;
        }
        if (c == "\"" || c == "'" || c == "`") {
            const start = i;
            for (i++; i < code.length && code[i] != c; i++) {
                if (code[i] == "\\") i++;
            }
            out += code.slice(start, i + 1);
            continue;
        }
        if (c == "(" || c == "{" || c == "[") depth++;
        else if ((c == ")" || c == "}" || c == "]") && --depth == 0) break;
        out += c;
    }
    return out.trim();
}

/* { names, required, code } of the defineProps() of a script; |names| is null when they can't be told by reading it */
function propsOf(script) {
    const code = argumentOf(script, "defineProps");

    if (!code) {
        return /\bdefineProps\s*</.test(script) ? { names: null, required: [], code: null } : { names: new Set(), required: [], code: null };
    }
    if (code[0] == "[") {
        return { names: new Set(Array.from(code.matchAll(/["']([^"']+)["']/g), (m) => m[1])), required: [], code };
    }

    const found = properties(code);

    return !found ? { names: code.replace(/\s/g, "") == "{}" ? new Set() : null, required: [], code } : {
        names: new Set(found.map((one) => one.name)),
        required: found.filter((one) => /\brequired\s*:\s*true\b/.test(one.code)).map((one) => one.name),
        code
    };
}

// ---------------------------------------------------------------------------
// The code
// ---------------------------------------------------------------------------

/* Lines of code, and the line and the column of the source each one is */
class Code {
    constructor(source) {
        this.lines  = [];
        this.places = [];       /* { line, col } from 1, or null for what is only here */
        this.starts = [0];
        for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) {
            this.starts.push(i + 1);
        }
    }

    placeOf(at) {
        let low = 0, high = this.starts.length - 1;

        while (low < high) {
            const middle = (low + high + 1) >> 1;
            if (this.starts[middle] <= at) low = middle; else high = middle - 1;
        }
        return { line: low + 1, col: at - this.starts[low] + 1 };
    }

    add(code) {
        for (const line of code.split("\n")) {
            this.lines.push(line);
            this.places.push(null);
        }
    }

    /* |code|, which is at |at| in the source, between |before| and |after| */
    put(before, code, at, after) {
        const { line, col } = this.placeOf(at);

        this.add(before);
        code.split("\n").forEach((text, i) => {
            this.lines.push(text);
            this.places.push({ line: line + i, col: i ? 1 : col });
        });
        this.add(after);
    }
}

/* The names of a code that writes (statements, too), without the ones it declares: parameters of arrows, variables */
function namesOf(code) {
    const text  = code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "\"\"");
    const words = (part) => part.match(/[A-Za-z_$][\w$]*/g) || [];
    const own   = new Set();

    for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*=>|\(([^()]*)\)\s*=>|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*|[[{][^=]*[\]}])/g)) {
        words(m[1] || m[2] || m[3] || "").forEach((name) => own.add(name));
    }

    return Array.from(text.matchAll(/(^|[^\w$.]|\.\.\.)([A-Za-z_$][\w$]*)(?!\s*:(?!:))(?![\w$])/g), (m) => m[2]).filter((name) => !own.has(name));
}

class TemplateWriter {
    /* |components|: the tag of each component of the project, to { from, props } (what its props are, where it's from) */
    constructor(source, { props, components, unknown }) {
        this.code       = new Code(source);
        this.props      = props;
        this.components = components;
        this.unknown    = unknown;      /* Tells whether a name nothing declares can be a global of the application */
        this.names      = new Map();    /* What the template reads of its scope, to where it reads it first */
        this.problems   = [];
    }

    /* The names |code| reads: the ones a writing expression has too (count++), which freeNames() leaves alone */
    note(code, at, own) {
        const found = freeNames(code);
        const names = found ? found.names : namesOf(code);

        for (const name of names) {
            if (!own.has(name) && !GIVEN.has(name) && !KEYWORDS.has(name) && !this.names.has(name)) {
                const where = new RegExp("(^|[^\\w$.])" + name.replace(/\$/g, "\\$") + "(?![\\w$])").exec(code);
                this.names.set(name, at + (where ? where.index + where[1].length : 0));
            }
        }
    }

    expression(before, { value, at }, after, own) {
        /* A line of the source is a line here, whatever its end is */
        const code = decode(value).replace(/\r\n?/g, "\n");

        if (code.trim() == "") return;
        this.note(code, at, own);
        this.code.put(before, code, at, after);
    }

    text(node, own) {
        if (node.raw) return;
        for (const m of node.text.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
            this.expression(";(", { value: m[1], at: node.at + m.index + 2 }, ");", own);
        }
    }

    children(nodes, own) {
        for (const node of nodes) {
            if (node.tag === undefined) {
                this.text(node, own);
            } else if (!OTHERS.has(node.tag)) {
                this.element(node, own);
            }
        }
    }

    element(node, own) {
        const each = attributeOf(node, "n-for");
        let closes = 0;

        if (each) {
            const m = FOR.exec(decode(each.value));
            if (!m) {
                this.problems.push({ at: each.at, message: `n-for="${each.value}" : expected "item in list" or "(item, index) in list"` });
                return;
            }
            const names = [m[1] || m[4], m[2], m[3]].filter(Boolean);
            const list = each.value.length - m[5].length;
            this.expression(`for (let [${names.join(", ")}] of __nidiumEach(`, { value: m[5], at: each.at + Math.max(0, list) }, ")) {", own);
            own = new Set([...own, ...names]);
            closes++;
        }

        const test = attributeOf(node, "n-if") || attributeOf(node, "n-else-if");
        if (test) {
            this.expression(test.name == "n-if" ? "if (" : "else if (", test, ") {", own);
            closes++;
        } else if (attributeOf(node, "n-else")) {
            this.code.add("else {");
            closes++;
        }

        /* What the slot of a component gives to what is put in it */
        for (const { name, value } of node.attributes) {
            if (/^n-slot(:|$)/.test(name) && value.trim()) {
                const names = Array.from(value.replace(/[\w$]+\s*:/g, "").matchAll(/[A-Za-z_$][\w$]*/g), (m) => m[0]);
                this.code.add(`{ let ${names.map((one) => one + ": any").join(", ")};`);
                own = new Set([...own, ...names]);
                closes++;
            }
        }

        this.bindings(node, own);
        this.children(node.children, own);
        this.code.add("}".repeat(closes));
    }

    bindings(node, own) {
        const component = this.components.get(node.tag.toLowerCase());
        const props     = component && component.props.names ? component.props : null;
        const given     = new Set();

        for (const one of node.attributes) {
            const { name } = one;

            if (name[0] == ":") {
                const prop = camel(name.slice(1));

                given.add(prop);
                if (props && props.names.has(prop)) {
                    this.expression(`__nidiumProp<import(${JSON.stringify(component.from)}).__NidiumProps, ${JSON.stringify(prop)}>(`, one, ");", own);
                } else {
                    this.expression(prop == "style" ? "__nidiumStyle(" : ";(", one, ");", own);
                }
            } else if (name[0] == "@") {
                /*
                    What a n-if told is still true in a handler. A function would forget it (story.next can be null
                    again when it runs, for the compiler), so only a handler that writes is one: what it writes is
                    not what the template after it reads
                */
                const writes = freeNames(decode(one.value)) === null;
                this.expression(writes ? "(($event: any) => {" : "if (__nidiumAny) { let $event: any = __nidiumAny;", one, writes ? "\n});" : "\n}", own);
            } else if (name == "n-model") {
                this.expression(";(", one, ") = __nidiumAny;", own);
                given.add("value").add("checked").add("modelValue");
            } else if (name == "n-show") {
                this.expression(";(", one, ");", own);
            } else {
                given.add(camel(name));
            }
        }

        for (const name of props ? props.required : []) {
            if (!given.has(name)) {
                this.problems.push({ at: node.at + 1, message: `<${node.tag}> : the prop "${name}" is required` });
            }
        }
    }

    /* The whole of it: the names of the scope as a template has them (a ref is its value), then what was written */
    result() {
        const { code } = this, body = code.lines, places = code.places;

        code.lines  = [];
        code.places = [];
        code.add("(() => {");
        code.add("const __scope = {");
        for (const [name, at] of this.names) {
            if (this.props.names && this.props.names.has(name)) {
                code.add(`${name}: unref(__nidiumProps.${name}),`);
            } else if (this.unknown(name)) {
                code.add(`${name}: __nidiumAny,`);
            } else {
                code.put(`${name}: unref(`, name, at, "),");
            }
        }
        code.add("};");
        code.add("{");
        if (this.names.size) {
            code.add(`let { ${Array.from(this.names.keys()).join(", ")} } = __scope;`);
        }
        body.forEach((line, i) => { code.lines.push(line); code.places.push(places[i]); });
        code.add("}");
        code.add("});");
        return code;
    }
}

/*
    What is checked of |source| next to its script (|script|, what was extracted of it): { lines, places, problems }.
    |components| is componentsOf() of the project for this file.
*/
function writeTemplate(source, ext, script, components) {
    const props = propsOf(script);
    const parts = [];
    const problems = [];
    const code = new Code(source);
    /* An application can have globals its classic scripts made, a component is what it imports and declares */
    const declared = (name) => new RegExp("(^|[^\\w$.])" + name.replace(/\$/g, "\\$") + "(?![\\w$])").test(script);
    const unknown  = ext == ".nml" || props.names === null ? (name) => !declared(name) : () => false;

    if (ext == ".nts") {
        code.add(`const __nidiumProps = defineProps(${props.code || "{}"});`);
        code.add("export type __NidiumProps = typeof __nidiumProps;");
    }

    const whole = parseMarkup(source, 0, source.length);
    const find = (nodes, tag) => nodes.flatMap((node) => node.tag == tag ? [node] : node.children ? find(node.children, tag) : []);

    if (whole) {
        const roots = ext == ".nts" ? whole.children.filter((node) => node.tag == "template") : find(whole.children, "layout");
        /* Several components in a file have a scope each */
        const several = find(whole.children, "component").some((node) => node.children.length) || (source.match(/<script\b[^>]*\bsetup\b/g) || []).length > 1;

        for (const root of several ? [] : roots) {
            const writer = new TemplateWriter(source, { props: ext == ".nts" ? props : { names: new Set() }, components, unknown });

            writer.children(root.children, new Set());
            parts.push(writer.result());
            problems.push(...writer.problems);
        }
        for (const node of [...find(whole.children, "nss"), ...find(whole.children, "style")]) {
            for (const text of node.children) {
                const styles = new Code(source);

                styles.put("__nidiumStyles({", text.text.replace(/\r\n?/g, "\n"), text.at, "});");
                parts.push(styles);
            }
        }
    }

    for (const part of parts) {
        part.lines.forEach((line, i) => { code.lines.push(line); code.places.push(part.places[i]); });
    }
    return { lines: code.lines, places: code.places, problems: problems.map(({ at, message }) => ({ ...code.placeOf(at), message })) };
}

module.exports = { writeTemplate, propsOf, parseMarkup, NAME };
