/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    NML 2 templates (a JS prototype, see obsidian/Nidium/Design/Reactive-Platform.md, "2. Components
    and templates"). NML.CreateTree() comes here when a level of the tree has a directive, and
    stays here for the subtree; an NML 1 tree never does.

    In the attributes of any element :
        :prop="expr"         el[prop] (a prop of a <ui-*> component, a style key or a property)
                             follows expr. :class adds classes, :style takes an object.
        @event[.stop][.once][.prevent]="expr or handler"   el.on(event, ...), with $event
        n-if / n-else-if / n-else, n-show
        n-for="item in list" / "(item, i) in list" / "n in 10", with :key (keyed reconciliation)
        n-model="name"       two-way, on <ui-input>, <ui-textarea>, <ui-select>, <ui-slider>
                             (value), <ui-switch>, <ui-checkbox> (checked)
        ref="name"           sets the ref |name| of the scope (or the variable) to the element
    In the text :           {{ expr }}

    The scope of the expressions : the globals, plus what a <script setup> declares at its top
    level (const, let, var, function, class) : <script setup> anywhere in the tree (usually first
    in <layout>) gives its names to the elements after it and to their children. Refs are
    unwrapped : {{ count }} for const count = ref(0), and count++ in a handler sets it.

    Each element with bindings has an effectScope, stopped when the element is removed (a row of
    n-for, a branch of n-if, or removeFromParent() by the application).
*/

const Elements = require("Elements");
const R = require("Reactive");

const Template = module.exports = {};

/* The scope of the subtree being created (NML.CreateTree() is reentrant through createTree()) */
let s_Current = null;

const DIRECTIVE = /^(:|@|n-)|^ref$/;

/* {{{ Scope */

class Scope {
    constructor(vars, parent = null) {
        this.vars = vars;
        this.parent = parent;
        const self = this;
        this.proxy = new Proxy(Object.create(null), {
            has(t, k) {
                return typeof k == "string" && self.find(k) !== null;
            },
            get(t, k) {
                if (k === Symbol.unscopables) {
                    return undefined;
                }
                const o = self.find(k);
                if (!o) {
                    return undefined;
                }
                const v = o[k];
                return R.isRef(v) ? v.value : v;
            },
            set(t, k, v) {
                const o = self.find(k);
                if (!o) {
                    globalThis[k] = v;
                } else if (R.isRef(o[k])) {
                    o[k].value = v;
                } else {
                    o[k] = v;
                }
                return true;
            }
        });
    }

    find(k) {
        for (let s = this; s; s = s.parent) {
            if (Object.prototype.hasOwnProperty.call(s.vars, k)) {
                return s.vars;
            }
        }
        return null;
    }

    child(vars) {
        return new Scope(vars, this);
    }
}

Template.Scope = Scope;
const s_Root = new Scope({});

/* }}} */
/* {{{ Expressions : compiled once, evaluated against the proxy of a scope */

const s_Compiled = new Map();

function compile(code, kind) {
    const key = kind + "\u0000" + code;
    let fn = s_Compiled.get(key);
    if (fn) {
        return fn;
    }
    /* new Function() is sloppy code : with() is allowed */
    try {
        switch (kind) {
            case "expr":
                fn = new Function("$s", `with ($s) { return (${code}\n); }`);
                break;
            case "handler":
                try {
                    fn = new Function("$s", "$event", `with ($s) { return (${code}\n); }`);
                } catch (e) {
                    /* Statements : count++; save() */
                    fn = new Function("$s", "$event", `with ($s) { ${code}\n }`);
                }
                break;
            case "assign":
                fn = new Function("$s", "$v", `with ($s) { (${code}) = $v; }`);
                break;
        }
    } catch (e) {
        console.error(`Template: can't compile "${code}" : ${e}`);
        fn = () => undefined;
    }
    s_Compiled.set(key, fn);
    return fn;
}

function evaluate(code, scope) {
    try {
        return compile(code, "expr")(scope.proxy);
    } catch (e) {
        console.error(`Template: "${code}" : ${e}`);
        return undefined;
    }
}

Template.evaluate = (code, vars = {}) => evaluate(code, s_Root.child(vars));

/* "Hello {{ name }} !" -> a function of the scope (null without {{ }}) */
function interpolation(text) {
    if (text.indexOf("{{") < 0) {
        return null;
    }
    const parts = [];
    const re = /\{\{([\s\S]+?)\}\}/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
        if (m.index > last) parts.push(JSON.stringify(text.slice(last, m.index)));
        parts.push(`__str(${m[1].trim()})`);
        last = re.lastIndex;
    }
    if (last < text.length) parts.push(JSON.stringify(text.slice(last)));
    return parts.join(" + ");
}

globalThis.__str = function(v) {
    return v === undefined || v === null ? "" : typeof v == "object" ? JSON.stringify(v) : String(v);
};

/* }}} */
/* {{{ <script setup> */

/* The names declared at the top level of |code| (not in blocks nor functions) */
function topLevelNames(code) {
    const names = new Set();
    /* Remove the comments and the strings, then the content of the blocks */
    let s = code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ")
                .replace(/`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, "\"\"");
    let flat = "", depth = 0;
    for (const c of s) {
        if (c == "{" || c == "(" || c == "[") {
            if (depth == 0) flat += c;
            depth++;
        } else if (c == "}" || c == ")" || c == "]") {
            depth--;
            if (depth == 0) flat += c;
        } else if (depth == 0) {
            flat += c;
        }
    }
    /* const a = ..., b = ...; let { x, y } = ... (the braces were emptied : destructuring is skipped) */
    const decl = /\b(const|let|var)\s+([^;]*)/g;
    let m;
    while ((m = decl.exec(flat))) {
        for (const part of m[2].split(",")) {
            const n = /^\s*([A-Za-z_$][\w$]*)/.exec(part);
            if (n) names.add(n[1]);
        }
    }
    const fn = /\b(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g;
    while ((m = fn.exec(flat))) {
        names.add(m[1]);
    }
    return Array.from(names);
}
Template.topLevelNames = topLevelNames;

function runSetup(node, scope) {
    let code = node.attributes && node.attributes.src
        ? Elements.Loader(node.attributes)
        : (node.children && node.children[0] ? node.children[0].text : "");
    const names = topLevelNames(code);
    const body = `${code}\n;return { ${names.join(", ")} };`;
    let vars = {};
    try {
        /* The scope of the enclosing setup is visible to this one */
        vars = new Function("$s", `with ($s) { return (function() {\n${body}\n})(); }`)(scope.proxy);
    } catch (e) {
        console.error(`Template: <script setup> : ${e}\n${e.stack || ""}`);
    }
    return scope.child(vars);
}

/* }}} */
/* {{{ Elements : bindings and their life */

const s_EffectScope = Symbol("TemplateEffectScope");

/* Stops the bindings of |el| and of its subtree (only the elements that have or contain some) */
function dispose(el) {
    if (el[s_EffectScope]) {
        el[s_EffectScope].stop();
        el[s_EffectScope] = null;
    }
    if (el.getChildren) {
        for (const child of el.getChildren()) {
            if (child[s_Template] || child[s_Contains] || child[s_EffectScope]) {
                dispose(child);
            }
        }
    }
}

/* The elements that contain template elements (an NML 1 parent of a template, the box of a test...) */
const s_Contains = Symbol("TemplateContains");
function markAncestors(el) {
    for (let p = el; p && !p[s_Contains]; p = p.getParent && p.getParent()) {
        p[s_Contains] = true;
    }
}
Template.dispose = dispose;

/* The bindings of |el| live in its effect scope */
function own(el, fn) {
    if (!el[s_EffectScope]) {
        el[s_EffectScope] = R.effectScope();
    }
    return el[s_EffectScope].run(fn);
}

/*
    An element created by a template stops the bindings of its subtree when it's removed : the
    rows of n-for, the branches of n-if, and removeFromParent() called by the application.
*/
const s_Template = Symbol("Template");
let s_Patched = false;
function patchRemove() {
    if (s_Patched || !Elements.Node) {
        return;
    }
    s_Patched = true;
    const proto = Elements.Node.prototype;
    const remove = proto.removeFromParent;
    proto.removeFromParent = function(...args) {
        if (this[s_Template] || this[s_Contains] || this[s_EffectScope]) {
            dispose(this);
        }
        return remove.apply(this, args);
    };
}

function camel(name) {
    return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function setProp(el, name, value) {
    if (name == "class") {
        value && el.processClasses && el.processClasses(String(value));
        return;
    }
    if (name == "style" && value && typeof value == "object") {
        Object.assign(el.style, value);
        return;
    }
    if (el._uiValues && name in el._uiValues) {
        el[name] = value;
        return;
    }
    if (el.style && name in el.style && !(name in Object.getPrototypeOf(el))) {
        el.style[name] = value;
        return;
    }
    if (name in el || !el.attributes) {
        el[name] = value;
    } else {
        el.attributes[name] = value;
        el[name] = value;
    }
}

/* n-model : the property and the event of each kind of control */
function modelOf(el) {
    if (el._uiValues && "checked" in el._uiValues) {
        return { prop: "checked", events: ["input"], read: (e) => e.checked };
    }
    return { prop: "value", events: ["input", "select"], read: (e) => e.value };
}

function bind(el, node, scope) {
    const a = node.attributes;
    for (const key in a) {
        const value = a[key];
        if (key[0] == ":") {
            const name = camel(key.slice(1));
            if (name == "key") continue;
            R.watchEffect(() => setProp(el, name, evaluate(value, scope)));
        } else if (key[0] == "@") {
            const [event, ...mods] = key.slice(1).split(".");
            const handler = compile(value, "handler");
            let done = false;
            el.on(event, function(e) {
                if (mods.includes("once")) {
                    if (done) return;
                    done = true;
                }
                if (mods.includes("stop") && e && e.stopPropagation) e.stopPropagation();
                if (mods.includes("prevent") && e && e.preventDefault) e.preventDefault();
                let ret;
                try {
                    ret = handler(scope.proxy, e);
                    if (typeof ret == "function") {
                        ret = ret.call(el, e);
                    }
                } catch (err) {
                    console.error(`Template: @${event}="${value}" : ${err}\n${err.stack || ""}`);
                }
                return ret;
            });
        } else if (key == "n-show") {
            R.watchEffect(() => {
                if (evaluate(value, scope)) {
                    el.show();
                } else {
                    el.hide();
                }
            });
        } else if (key == "n-model") {
            const m = modelOf(el);
            const assign = compile(value, "assign");
            R.watchEffect(() => {
                const v = evaluate(value, scope);
                if (el[m.prop] !== v) el[m.prop] = v;
            });
            for (const event of m.events) {
                el.on(event, (e) => {
                    try {
                        assign(scope.proxy, m.read(e));
                    } catch (err) {
                        console.error(`Template: n-model="${value}" : ${err}`);
                    }
                });
            }
        } else if (key == "ref") {
            const holder = scope.find(value);
            if (holder && R.isRef(holder[value])) {
                holder[value].value = el;
            } else {
                scope.proxy[value] = el;
            }
        }
    }
}

/* Creates the element of |node| with its bindings (the subtree too) */
function create(node, shadowRoot, scope) {
    if (node.type == "textNode") {
        const expr = interpolation(node.text);
        if (!expr) {
            return Elements.Create(node.type, node.text, shadowRoot);
        }
        const el = Elements.Create(node.type, " ", shadowRoot);
        el[s_Template] = true;
        own(el, () => R.watchEffect(() => { el.nodeValue = String(evaluate(expr, scope)); }));
        return el;
    }

    const attributes = {};
    let directives = false;
    const a = node.attributes || {};
    for (const key in a) {
        if (DIRECTIVE.test(key)) {
            directives = true;
        } else {
            attributes[key] = a[key];
        }
    }

    const el = Elements.Create(node.type, attributes, shadowRoot);
    el[s_Template] = true;
    let children = node.children;

    /* <ui-button>{{ label }}</ui-button> : the text prop of a component follows the text */
    const textProp = el.constructor && el.constructor.textProp;
    if (textProp && children && children.some(c => c.type == "textNode" && c.text.indexOf("{{") >= 0)) {
        const text = children.filter(c => c.type == "textNode").map(c => c.text.trim()).join(" ");
        const expr = interpolation(text);
        children = children.filter(c => c.type != "textNode");
        own(el, () => R.watchEffect(() => { el[textProp] = String(evaluate(expr, scope)); }));
    }

    if (directives) {
        own(el, () => bind(el, node, scope));
    }

    el.__tplChildren = children;
    return el;
}

/* The subtree of |el|, with |scope| */
function createChildren(el, scope) {
    const children = el.__tplChildren;
    delete el.__tplChildren;
    const previous = s_Current;
    s_Current = scope;
    try {
        el.createTree(children);
    } finally {
        s_Current = previous;
    }
}

/* An invisible element that keeps the place of a n-if / n-for in its parent */
function anchor(shadowRoot, label) {
    return Elements.Create("comment", label, shadowRoot);
}

/* Puts |el| before |ref| (or at the end of |parent|) */
function place(parent, el, ref) {
    if (ref && ref.getParent() === parent) {
        parent.insertBefore(el, ref);
    } else {
        parent.add(el);
    }
}

/* }}} */
/* {{{ n-if / n-else-if / n-else */

function mountIf(chain, parent, shadowRoot, scope, out) {
    const mark = anchor(shadowRoot, "n-if");
    parent ? parent.add(mark) : out.push(mark);

    const conds = chain.map(n => {
        const a = n.attributes;
        return a["n-if"] !== undefined ? a["n-if"] : a["n-else-if"] !== undefined ? a["n-else-if"] : null;
    });
    const nodes = chain.map(n => {
        const attributes = Object.assign({}, n.attributes);
        delete attributes["n-if"];
        delete attributes["n-else-if"];
        delete attributes["n-else"];
        return Object.assign({}, n, { attributes });
    });

    let shown = -1, el = null;
    const owner = parent || mark;
    own(owner, () => R.watchEffect(() => {
        let which = -1;
        for (let i = 0; i < conds.length; i++) {
            if (conds[i] === null || evaluate(conds[i], scope)) {
                which = i;
                break;
            }
        }
        if (which == shown) {
            return;
        }
        shown = which;
        R.untrack(() => {
            if (el) {
                el.removeFromParent();
                el = null;
            }
            if (which >= 0) {
                el = create(nodes[which], shadowRoot, scope);
                const p = mark.getParent();
                if (p) {
                    place(p, el, mark);
                } else {
                    out.splice(out.indexOf(mark), 0, el);
                }
                createChildren(el, scope);
            }
        });
    }));
}

/* }}} */
/* {{{ n-for */

const FOR = /^\s*(?:\(\s*([\w$]+)\s*(?:,\s*([\w$]+))?\s*(?:,\s*([\w$]+))?\s*\)|([\w$]+))\s+(?:in|of)\s+([\s\S]+)$/;

function mountFor(node, parent, shadowRoot, scope, out) {
    const a = node.attributes;
    const m = FOR.exec(a["n-for"]);
    if (!m) {
        console.error(`Template: n-for="${a["n-for"]}" : expected "item in list" or "(item, index) in list"`);
        return;
    }
    const itemName = m[1] || m[4], indexName = m[2], keyName = m[3];
    const listExpr = m[5];
    const keyExpr = a[":key"];

    const attributes = Object.assign({}, a);
    delete attributes["n-for"];
    delete attributes[":key"];
    const rowNode = Object.assign({}, node, { attributes });

    const mark = anchor(shadowRoot, "n-for");
    parent ? parent.add(mark) : out.push(mark);

    let rows = [];      /* { key, el, item (ref), index (ref) } in order */

    const owner = parent || mark;
    own(owner, () => R.watchEffect(() => {
        let list = evaluate(listExpr, scope);
        let entries;
        if (typeof list == "number") {
            entries = Array.from({ length: list }, (_, i) => [i + 1, i]);
        } else if (Array.isArray(list) || (list && typeof list[Symbol.iterator] == "function")) {
            entries = Array.from(list, (v, i) => [v, i]);
        } else if (list && typeof list == "object") {
            entries = Object.keys(list).map((k, i) => [list[k], k, i]);
        } else {
            entries = [];
        }

        R.untrack(() => reconcile(entries));
    }));

    function keyOf(item, index, rowScope) {
        return keyExpr ? evaluate(keyExpr, rowScope) : index;
    }

    function reconcile(entries) {
        const old = new Map();
        for (const row of rows) {
            old.set(row.key, row);
        }

        const next = [];
        const fresh = [];
        for (const [item, index, objIndex] of entries) {
            const vars = { [itemName]: item };
            if (indexName) vars[indexName] = index;
            if (keyName) vars[keyName] = objIndex;
            const key = keyOf(item, index, scope.child(vars));
            let row = old.get(key);
            if (row) {
                old.delete(key);
                /* Reused : its variables change, its bindings follow */
                if (row.vars[itemName].peek() !== item) row.vars[itemName].value = item;
                if (indexName && row.vars[indexName].peek() !== index) row.vars[indexName].value = index;
            } else {
                const refs = {};
                for (const k in vars) refs[k] = R.ref(vars[k]);
                const rowScope = scope.child(refs);
                row = { key, vars: refs, scope: rowScope, el: create(rowNode, shadowRoot, rowScope) };
                fresh.push(row);
            }
            next.push(row);
        }

        /* What isn't there anymore */
        for (const row of old.values()) {
            row.el.removeFromParent();
        }

        /* In order : from the end, each row before the next one (moves only what is out of place) */
        const p = mark.getParent();
        if (p) {
            let ref = mark;
            for (let i = next.length - 1; i >= 0; i--) {
                const el = next[i].el;
                const placed = el.getParent() === p;
                if (!placed || el.getNextSibling() !== ref) {
                    if (placed) {
                        p.insertBefore(el, ref);
                    } else {
                        place(p, el, ref);
                    }
                }
                ref = el;
            }
        } else {
            const at = out.indexOf(mark);
            out.splice(at, 0, ...next.map(r => r.el));
        }

        for (const row of fresh) {
            createChildren(row.el, row.scope);
        }
        rows = next;
    }
}

/* }}} */
/* {{{ The walk of NML.CreateTree() */

/* Whether |elements| (a level of the tree) needs the templates */
Template.handles = function(elements) {
    if (s_Current) {
        return true;
    }
    for (const node of elements) {
        if (node.type == "textNode") {
            if (node.text && node.text.indexOf("{{") >= 0) return true;
            continue;
        }
        const a = node.attributes;
        if (!a) continue;
        if (node.type == "script" && a.setup !== undefined) return true;
        for (const key in a) {
            if (DIRECTIVE.test(key)) return true;
        }
    }
    return false;
};

Template.walk = function(elements, parent, shadowRoot) {
    patchRemove();
    if (parent) {
        markAncestors(parent);
    }
    let scope = s_Current || s_Root;
    const out = [];

    for (let i = 0; i < elements.length; i++) {
        const node = elements[i];
        const a = node.attributes;

        if (node.type == "script" && a && a.setup !== undefined) {
            scope = runSetup(node, scope);
            continue;
        }

        if (a && a["n-for"] !== undefined) {
            mountFor(node, parent, shadowRoot, scope, out);
            continue;
        }

        if (a && a["n-if"] !== undefined) {
            const chain = [node];
            let j = i + 1;
            while (j < elements.length) {
                const n = elements[j];
                if (n.type == "textNode" && !n.text.trim()) {
                    j++;
                    continue;
                }
                const na = n.attributes;
                if (na && (na["n-else-if"] !== undefined || na["n-else"] !== undefined)) {
                    chain.push(n);
                    i = j;
                    j++;
                    if (na["n-else"] !== undefined) break;
                    continue;
                }
                break;
            }
            mountIf(chain, parent, shadowRoot, scope, out);
            continue;
        }

        const el = create(node, shadowRoot, scope);
        if (parent) {
            parent.add(el);
        } else {
            out.push(el);
        }
        createChildren(el, scope);
    }

    return out;
};

/* The scope of an NML string created from JS : NML.CreateTree(nml, parent, shadow, vars) */
Template.withScope = function(vars, fn) {
    const previous = s_Current;
    s_Current = (s_Current || s_Root).child(vars);
    try {
        return fn();
    } finally {
        s_Current = previous;
    }
};

/* }}} */
