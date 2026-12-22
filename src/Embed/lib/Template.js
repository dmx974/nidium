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
        n-for="item in list" / "(item, i) in list" / "n in 10", with :key (keyed : the rows are
                             reused, and only the ones out of the longest increasing run move)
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

    Single-file components : a <component name="x-foo"> block (in an NML, or alone in a .nc file
    loaded by <component src="foo.nc">, or require("./foo.nc")) with a <template>, a
    <script setup> and an optional <nss> scoped to its template, registers <x-foo> (Elements["x-foo"],
    an Elements.Element). Each instance runs the setup with its own scope, which has :
        defineProps({ title: String, count: { type: Number, default: 0 } })   (or ["a", "b"])
            the props, reactive : from the attributes (converted to the type) and from the :prop
            bindings of the parent. They are also properties of the element (el.count = 2).
        defineEmits([...]) / emit(name, payload)  el.emit() : @name="..." of the parent gets the
                                                  payload in $event
        onMounted(fn), onUnmounted(fn), defineExpose({ ... }) (properties of the element), $el
    Slots : <slot> and <slot name="x"> in the template (their children are the fallback); the
    parent gives <template n-slot:x> or any element with n-slot:x (the element itself goes in
    the slot), the rest is the default slot. <slot name="row" :item="item"> passes values to
    n-slot:row="{ item }" (or n-slot:row="props"). $slots tells which slots were given.
    The <nss> of a component applies to the classes of its template (after the global ones),
    ":host" to the element of the component.
*/

const Elements = require("Elements");
const R = require("Reactive");
const { ElementStyle } = require("ElementsStyles");
const Imports = require("Imports");

const Template = module.exports = {};

/*
    nextRender(fn) : resolves once the changes made until now are in the tree: the effects ran
    (n-if, n-for, :props) and the elements created by them are built (a component sets its props
    in a microtask). nextTick() only waits for the effects. Also a global.
*/
Template.nextRender = function(fn) {
    const p = R.nextTick().then(() => new Promise((resolve) => setTimeout(resolve, 0)));
    return fn ? p.then(fn) : p;
};
globalThis.nextRender = Template.nextRender;

/* The scope of the subtree being created (NML.CreateTree() is reentrant through createTree()) */
let s_Current = null;

const DIRECTIVE = /^(:|@|n-)|^ref$/;

/* {{{ Scope */

const s_ScopeOf = Symbol("TemplateScopeOf");   /* Asked to the raw proxy of a scope : the scope */

class Scope {
    constructor(vars, parent = null) {
        this.vars = vars;
        this.parent = parent;
        this._raw = null;
        this._proxy = null;
    }

    /* What with() sees : handlers and assignments (expressions are compiled, see compile()) */
    get proxy() {
        if (!this._proxy) {
            this._proxy = this.makeProxy();
        }
        return this._proxy;
    }

    makeProxy() {
        const self = this;
        return new Proxy(Object.create(null), {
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
                    o[k].value = o[s_IsProps] ? R._wrap(v) : v;
                } else {
                    o[k] = v;
                }
                return true;
            }
        });
    }

    /* For the code of a <script setup> : JS, the refs aren't unwrapped (count.value) */
    get raw() {
        if (!this._raw) {
            const self = this;
            this._raw = new Proxy(Object.create(null), {
                has(t, k) {
                    return typeof k == "string" && self.find(k) !== null;
                },
                get(t, k) {
                    if (k === Symbol.unscopables) return undefined;
                    if (k === s_ScopeOf) return self;
                    const o = self.find(k);
                    return o ? rawOf(o, k) : undefined;
                },
                set(t, k, v) {
                    const o = self.find(k);
                    if (o && o[s_IsProps]) o[k].value = R._wrap(v);
                    else (o || globalThis)[k] = v;
                    return true;
                }
            });
        }
        return this._raw;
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

/*
    The props of a component are refs in the scope of its template, which follows each one. A script reads
    a prop by its name as what it is, not as a ref.
*/
const s_IsProps = Symbol("TemplateProps");
const rawOf = (vars, k) => vars[s_IsProps] ? vars[k].value : vars[k];

/* }}} */
/* {{{ Expressions : compiled once, evaluated against the proxy of a scope */

const s_Compiled = new Map();

/*
    An expression is a function of the scope that reads its free names once
    (the identifiers that aren't a property, a keyword nor a literal) as variables
    of the function, from the scopes, then runs. with (proxy) did the same
    through the traps of a Proxy at each name, 10 to 100 times slower. A name
    that no scope has is the global of that name, as it was.

    The names are all read before the expression runs, not as it reaches
    them (a known difference: a computed that a condition guards is evaluated
    though the condition is false). One that throws would throw for nothing
    (ready ? data : 0): a read that throws is then recorded, and the expression
    runs again with the Proxy, which reads as it
    goes. A code the scan doesn't understand (a regular expression, a string it
    can't close) runs with the Proxy only.
*/
const KEYWORDS = new Set(("break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof let new null return super switch this throw true try typeof " +
    "var void while with yield await arguments eval undefined NaN Infinity").split(" "));

/*
    The free names of |code| : { names, soft }, or null when it can't be scanned
    or when it writes (an assignment, ++, --: the write must reach the scope, which
    only the Proxy does). |soft| are the names that are also parameters of an
    arrow function: their body reads them, and a scope doesn't have to. The
    parameters and the keys of an object literal aren't free names. |literal| :
    the code is an object literal and nothing else, a new object each time.
*/
function freeNames(code) {
    const occurrences = [];
    const params = new Set();
    /* What is open : "{", "(", "[" or "$" for a ${ } */
    const kinds = [];
    const parens = [];
    const n = code.length;
    /* The ends of the `${ }` we are in */
    const stack = [];
    let i = 0;
    let depth = 0;
    let prev = "";      /* The last significant character */
    let literal = false;
    let literalEnd = -1;

    const template = () => {
        /* Inside the text of a template literal, from after the quote or the } of a ${ } */
        while (i < n) {
            const c = code[i];
            if (c == "\\") { i += 2; continue; }
            if (c == "`") { i++; return true; }
            if (c == "$" && code[i + 1] == "{") {
                i += 2;
                kinds.push("$");
                stack.push(depth);
                depth = 0;
                return false;
            }
            i++;
        }
        return null;
    };

    while (i < n) {
        const c = code[i];

        if (c == "'" || c == '"') {
            i++;
            while (i < n && code[i] != c) {
                if (code[i] == "\\") i++;
                if (code[i] == "\n") return null;
                i++;
            }
            if (i >= n) return null;
            i++;
            prev = "a";
            continue;
        }
        if (c == "`") {
            i++;
            const r = template();
            if (r === null) return null;
            prev = r ? "a" : "{";
            continue;
        }
        if (c == "/") {
            const d = code[i + 1];
            if (d == "/") { while (i < n && code[i] != "\n") i++; continue; }
            if (d == "*") {
                const e = code.indexOf("*/", i + 2);
                if (e < 0) return null;
                i = e + 2;
                continue;
            }
            /* A division follows a value, a regular expression does not */
            if (prev == "" || "(,=:[!&|?{};+-*%<>~^".indexOf(prev) >= 0) {
                return null;
            }
            prev = "/";
            i++;
            continue;
        }
        if (c == "{") {
            if (prev == "") literal = true;
            depth++;
            kinds.push("{");
            prev = "{";
            i++;
            continue;
        }
        if (c == "}") {
            if (depth == 0 && stack.length) {
                kinds.pop();
                depth = stack.pop();
                i++;
                const r = template();
                if (r === null) return null;
                prev = r ? "a" : "{";
                continue;
            }
            depth--;
            kinds.pop();
            prev = "}";
            i++;
            if (!kinds.length && literalEnd < 0) literalEnd = i;
            continue;
        }
        if (c == "(") { parens.push(occurrences.length); kinds.push("("); prev = "("; i++; continue; }
        if (c == "[") { kinds.push("["); prev = "["; i++; continue; }
        if (c == "]") { kinds.pop(); prev = "a"; i++; continue; }
        if (c == ")") {
            kinds.pop();
            const from = parens.pop();
            i++;
            prev = "a";
            /* (a, b) => : what was read inside is the parameters */
            const m = /^\s*=>/.exec(code.slice(i, i + 40));
            if (m && from !== undefined) {
                for (let k = from; k < occurrences.length; k++) {
                    occurrences[k].param = true;
                    params.add(occurrences[k].word);
                }
            }
            continue;
        }
        if (c == "=") {
            /* ==, === and => are not writes, nor <= >= != */
            const next = code[i + 1];
            if (next == "=") { i += 2; if (code[i] == "=") i++; prev = "="; continue; }
            if (next == ">") { i += 2; prev = "="; continue; }
            const before = code[i - 1];
            let run = 0;
            if (before == "<" || before == ">") {
                while (code[i - 1 - run] == before) run++;
            }
            if (before == "!" || run == 1) {
                i++; prev = "="; continue;
            }
            return null;
        }
        if ((c == "+" || c == "-") && code[i + 1] == c) {
            return null;
        }
        if (c >= "0" && c <= "9") {
            /* 12, 1.5e3, 0xff, 10n (a . followed by a digit is a decimal point) */
            i++;
            while (i < n && /[\w.]/.test(code[i])) i++;
            prev = "a";
            continue;
        }
        if (/[A-Za-z_$]/.test(c)) {
            let j = i + 1;
            while (j < n && /[\w$]/.test(code[j])) j++;
            const word = code.slice(i, j);
            const isMember = prev == ".";
            if (word == "$g" || word == "$s") {
                return null;
            }
            if (!isMember && !KEYWORDS.has(word)) {
                const rest = code.slice(j, j + 40);
                if (/^\s*=>/.test(rest)) {
                    params.add(word);
                } else if (/^\s*:/.test(rest) && (prev == "{" || prev == ",") && kinds[kinds.length - 1] == "{") {
                    /* { key: value } */
                } else {
                    occurrences.push({ word, param: false });
                }
            }
            i = j;
            prev = "a";
            continue;
        }
        if (c == ".") {
            /* ... (spread) is not a member access */
            if (code[i + 1] == "." && code[i + 2] == ".") {
                i += 3;
                prev = "(";
                continue;
            }
            prev = ".";
            i++;
            continue;
        }
        if (c == " " || c == "\t" || c == "\n" || c == "\r") { i++; continue; }
        prev = c;
        i++;
    }

    if (stack.length || depth) {
        return null;
    }
    const names = new Set();
    for (const o of occurrences) {
        if (!o.param) names.add(o.word);
    }
    return { names: Array.from(names), soft: params, literal: literal && code.slice(literalEnd).trim() == "" };
}

const s_Own = Object.prototype.hasOwnProperty;
let s_ReadFailed = false;

/* The value of |k| in |scope| (refs unwrapped), or the global of that name */
function lookup(scope, k, soft) {
    for (let s = scope; s; s = s.parent) {
        if (s_Own.call(s.vars, k)) {
            const v = s.vars[k];
            if (R.isRef(v)) {
                try {
                    return v.value;
                } catch (e) {
                    s_ReadFailed = true;
                    return undefined;
                }
            }
            return v;
        }
    }
    /* A name nobody has is a ReferenceError, which is how a typo is found: the Proxy throws it */
    if (!soft && !(k in globalThis)) {
        s_ReadFailed = true;
    }
    return globalThis[k];
}

/* What a bound expression has of its own (compileExpression()) : a scope that has one of these names is asked */
const BOUND_NAMES = new Set(["$h", "$r", "$p", "$v", "$e", "$unref", "$failed"]);

/* Which path the expressions and the setups took, for the tests */
Template._stats = { fast: 0, slow: 0, setupFast: 0, setupSlow: 0 };

function compileExpression(code) {
    const slow = new Function("$s", `with ($s) { return (${code}\n); }`);
    const found = freeNames(code);
    const stats = Template._stats;
    if (found === null) {
        return (scope) => { stats.slow++; return slow(scope.proxy); };
    }

    /* Compiled apart, so that a syntax error is the one of the slow function */
    const decl = found.names.map((k) =>
        `var ${k} = $g($s, ${JSON.stringify(k)}${found.soft.has(k) ? ", true" : ""});`).join("\n");
    let fast;
    try {
        fast = new Function("$g", "$s", `${decl}\nreturn (${code}\n);`);
    } catch (e) {
        return (scope) => { stats.slow++; return slow(scope.proxy); };
    }

    const run = (scope) => {
        const failed = s_ReadFailed;
        s_ReadFailed = false;
        let result, error = null;
        try {
            result = fast(lookup, scope);
        } catch (e) {
            error = e;
        }
        if (s_ReadFailed) {
            s_ReadFailed = failed;
            stats.slow++;
            return slow(scope.proxy);
        }
        s_ReadFailed = failed;
        stats.fast++;
        if (error) {
            throw error;
        }
        return result;
    };

    /*
        The same, for who evaluates it again and again in one scope (follow()) : $h[i] is what has the
        i-th name there, $r[i] the ref it was when it was looked for, $p[i] the value it was when that isn't a ref.
        A read that throws gives $failed.
    */
    const reads = found.names.map((k, i) =>
        `$v = $h[${i}].${k}; ${k} = $v === $r[${i}] ? $v.value : $v === $p[${i}] ? $v : $unref($v);`).join("\n");
    run.names  = found.names;
    run.soft   = found.soft;
    run.slow   = slow;
    run.bound  = found.names.some((k) => BOUND_NAMES.has(k)) ? null : new Function("$h", "$r", "$p", "$unref", "$failed",
        `var $v${found.names.map((k) => ", " + k).join("")};\ntry {\n${reads}\n} catch ($e) { return $failed; }\nreturn (${code}\n);`);
    /* :style : an object made again each time, whose properties are the same each time */
    run.literal = found.literal;
    run.fixed   = found.literal && code.indexOf("...") < 0 && !/[{,]\s*\[/.test(code);
    return run;
}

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
                fn = compileExpression(code);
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
        return compile(code, "expr")(scope);
    } catch (e) {
        console.error(`Template: "${code}" : ${e}`);
        return undefined;
    }
}

Template.evaluate = (code, vars = {}) => evaluate(code, s_Root.child(vars));

const s_Failed = Symbol("TemplateReadFailed");
const NOTHING = Object.freeze({});

/*
    evaluate() for a binding, which reads the same expression in the same scope each time : a function that
    gives its value. The scopes that have its names are looked for once (a scope has its names when it's made,
    and keeps them).
*/
function follow(code, scope) {
    const run = compile(code, "expr");
    const stats = Template._stats;
    let holders = null, refs = null, plain = null;

    const resolve = () => {
        const found = [];
        for (const k of run.names) {
            const holder = scope.find(k) || (k in globalThis ? globalThis : run.soft.has(k) ? NOTHING : null);
            if (!holder) {
                return;     /* Not a name of anything yet : evaluate() says so */
            }
            found.push(holder);
        }
        const values = R.untrack(() => run.names.map((k, i) => found[i][k]));
        refs  = values.map((v) => R.isRef(v) ? v : s_Failed);
        plain = values.map((v) => R.isRef(v) ? s_Failed : v);
        holders = found;
    };

    return () => {
        if (run.bound && !holders) {
            resolve();
        }
        if (!holders) {
            return evaluate(code, scope);
        }
        try {
            const result = run.bound(holders, refs, plain, R.unref, s_Failed);
            if (result !== s_Failed) {
                stats.fast++;
                return result;
            }
            stats.slow++;
            return run.slow(scope.proxy);
        } catch (e) {
            console.error(`Template: "${code}" : ${e}`);
            return undefined;
        }
    };
}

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

/* The names a pattern declares, in |names| : { a, b: c, d = 1, ...rest }, [a, , b], one in another */
function patternNames(pattern, names) {
    const inside = pattern.slice(1, -1), isObject = pattern[0] == "{";
    let depth = 0, from = 0;

    const add = (text) => {
        let part = text.trim().replace(/^\.\.\./, "").trim();
        if (isObject) {
            /* key: target, where the key can be a string or [computed] */
            const key = /^(?:[\w$]+|"[^"]*"|\[[^\]]*\])\s*:\s*/.exec(part);
            if (key) part = part.slice(key[0].length);
        }
        if (part[0] == "{" || part[0] == "[") {
            let end = 0, open = 0;
            do {
                if ("{[(".includes(part[end])) open++;
                else if ("}])".includes(part[end])) open--;
                end++;
            } while (open > 0 && end < part.length);
            patternNames(part.slice(0, end), names);
            return;
        }
        const name = /^[A-Za-z_$][\w$]*/.exec(part);
        if (name) names.add(name[0]);
    };

    for (let i = 0; i < inside.length; i++) {
        if ("{[(".includes(inside[i])) depth++;
        else if ("}])".includes(inside[i])) depth--;
        else if (inside[i] == "," && depth == 0) {
            add(inside.slice(from, i));
            from = i + 1;
        }
    }
    add(inside.slice(from));
}

/* The names declared at the top level of |code| (not in blocks nor functions) */
function topLevelNames(code) {
    const names = new Set();
    /* Remove strings and comments in a single pass so "//" inside strings (e.g. URLs) isn't treated as a comment */
    let s = code.replace(
        /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
        (m) => (m[0] == "/" ? " " : "\"\"")
    );
    let flat = "", depth = 0, pattern = -1;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c == "{" || c == "(" || c == "[") {
            if (depth == 0) {
                /* const { a, b } = ..., or the one after a comma */
                if (c != "(" && /\b(?:const|let|var)\s+(?:[^;=]*=[^;]*,\s*)?$/.test(flat)) pattern = i;
                flat += c;
            }
            depth++;
        } else if (c == "}" || c == ")" || c == "]") {
            depth--;
            if (depth == 0) {
                flat += c;
                if (pattern >= 0) patternNames(s.slice(pattern, i + 1), names);
                pattern = -1;
            }
        } else if (depth == 0) {
            flat += c;
        }
    }
    /* const a = ..., b = ...; (the braces were emptied : what a destructuring declares is there already) */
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

function stripTSIfNeeded(code, lang, file) {
    if (!code || !code.trim()) return code;
    const isTS = (lang && /^(ts|typescript)$/i.test(String(lang)))
        || (file && /\.(nts|tsx?|mts|cts)$/i.test(String(file)));
    if (isTS && typeof Nidium !== "undefined" && typeof Nidium.stripTypes === "function") {
        /* "?setup" : the imports only the template uses are kept (third-party/nidium-ts) */
        return Nidium.stripTypes(code, `${file || "inline.ts"}?setup`);
    }
    return code;
}

/*
    The code of a setup runs inside with (proxy) : each name it uses that isn't
    its own (Math, console, a name of an enclosing scope, a macro) calls the traps of a
    Proxy, for as long as its functions live (340 times a plain call). Where the
    names the setup can see are known, they are variables of a function around it
    instead: those the scopes and the macros have, by value as the setup starts.
    A setup that assigns one of them (count++, name = 1 : the write must reach the
    scope) keeps with.

    |visible| : a Map of the names to read, |slow| : the function with with(), called
    as slow(raw, macros) ; the result is a function of the same arguments.
*/
function assignsTo(code, name) {
    const n = name.replace(/\$/g, "\\$");
    return new RegExp("(^|[^\\w$.])" + n + "\\s*(\\+\\+|--|(\\*\\*|<<|>>>?|[-+*/%&|^])?=(?!=))|(\\+\\+|--)\\s*" + n + "(?![\\w$])").test(code);
}

/*
    The names a setup writes without declaring them, which assignsTo() doesn't see:
    a destructuring assignment ([a, b] = [b, a], ({ a } = o)) and a for (name of ...)
    with no declaration. Conservative: a name found in one is a name to keep with() for.
*/
function writtenByPattern(code) {
    const written = new Set();
    const words = (text) => { for (const w of text.match(/[A-Za-z_$][\w$]*/g) || []) written.add(w); };
    const re = /[\]}]\s*=(?![=>])/g;
    let m;
    while ((m = re.exec(code))) {
        /* Back to the opener of this pattern */
        const close = m.index;
        let depth = 0, j = close;
        for (; j >= 0; j--) {
            const c = code[j];
            if (c == "]" || c == "}" || c == ")") depth++;
            else if (c == "[" || c == "{" || c == "(") { if (--depth == 0) break; }
        }
        if (j < 0) { continue; }
        const before = code.slice(0, j).replace(/\s+$/, "");
        /* x[n] = 1 and f()[n] = 1 are not patterns, const [a] = x declares */
        if (/[\w$)\]]$/.test(before) && !/(^|[^\w$.])(return|typeof|void|in|of|case|else|do|yield|await)$/.test(before)) {
            if (!/(^|[^\w$.])(const|let|var)$/.test(before)) continue;
        }
        if (/(^|[^\w$.])(const|let|var)$/.test(before)) continue;
        words(code.slice(j, close + 1));
    }
    const loop = /\bfor\s*(?:await\s*)?\(\s*([^;)]*?)\s+(?:of|in)\s/g;
    while ((m = loop.exec(code))) {
        if (!/^(const|let|var)\b/.test(m[1])) words(m[1]);
    }
    return written;
}

function fastSetup(code, scope, macros, cache, sourceURL) {
    let sig = null;
    if (cache) {
        const keys = [];
        for (let s = scope; s; s = s.parent) {
            keys.push(Reflect.ownKeys(s.vars).join(","));
        }
        for (const k in macros) keys.push(k);
        sig = keys.join("|");
        if (cache.has(sig)) {
            return cache.get(sig);
        }
    }

    const found = buildSetup(code, scope, macros, sourceURL);
    if (cache) {
        cache.set(sig, found);
    }
    return found;
}

function buildSetup(code, scope, macros, sourceURL) {
    const names = [];
    const seen = new Set();
    const add = (k) => {
        if (typeof k == "string" && !seen.has(k) && /^[A-Za-z_$][\w$]*$/.test(k) && !KEYWORDS.has(k)
            && new RegExp("(^|[^\\w$])" + k.replace(/\$/g, "\\$") + "(?![\\w$])").test(code)) {
            seen.add(k);
            names.push(k);
        }
    };
    for (let s = scope; s; s = s.parent) {
        for (const k of Reflect.ownKeys(s.vars)) add(k);
    }
    for (const k in macros) add(k);

    const patterns = writtenByPattern(code);
    if (names.some((k) => assignsTo(code, k) || patterns.has(k))) {
        return null;
    }

    const body = names.map((k, i) => `var ${k} = $v[${i}];`).join("\n");
    let fn;
    try {
        fn = new Function("$v", `${body}\nreturn (function() {\n${code}\n})();${sourceURL ? "\n//# sourceURL=" + sourceURL : ""}`);
    } catch (e) {
        return null;
    }

    return { names, fn };
}

/*
    What the fast setup is given, or null when it must keep with(): with() reads the
    scope each time a function of the setup runs, the fast one once. An object, a ref
    or a function is the same later; a primitive that a handler or an n-model replaces
    is stale for what the setup defined.
*/
function setupValues(names, scope, macros) {
    const values = [];
    for (const k of names) {
        if (macros && k in macros) {
            values.push(macros[k]);
            continue;
        }
        const o = scope.find(k);
        const v = o ? rawOf(o, k) : undefined;
        if (o && (o[s_IsProps] || v === null || (typeof v != "object" && typeof v != "function"))) {
            return null;
        }
        values.push(v);
    }
    return values;
}

function runSetup(node, scope, shadowRoot) {
    const src = node.attributes && node.attributes.src;
    const lang = node.attributes && node.attributes.lang;
    let code = src
        ? Elements.Loader(node.attributes)
        : (node.children && node.children[0] ? node.children[0].text : "");
    code = stripTSIfNeeded(code, lang, src);
    /* import ... from "./x.nc" : lib/Imports.js, relative to the file of the setup; .nss apply to the application */
    code = Imports.rewrite(code);
    const root = shadowRoot || (typeof document != "undefined" && document.canvas ? document.canvas.shadowRoot : null);
    const $import = (spec) => Imports.load(spec, src || "", root);
    const names = topLevelNames(code);
    const body = `${code}\n;return { ${names.join(", ")} };`;
    let vars = {};
    try {
        /* The scope of the enclosing setup is visible to this one */
        const macros = { $import };
        const fast = fastSetup(body, scope, macros, null, "");
        const values = fast ? setupValues(fast.names, scope, macros) : null;
        if (values) {
            Template._stats.setupFast++;
            vars = fast.fn(values);
        } else {
            Template._stats.setupSlow++;
            vars = new Function("$s", "$import", `with ($s) { return (function() {\n${body}\n})(); }`)(scope.raw, $import);
        }
    } catch (e) {
        console.error(`Template: <script setup> : ${e}\n${e.stack || ""}`);
    }
    return scope.child(vars);
}

/* }}} */
/* {{{ Elements : bindings and their life */

const s_EffectScope = Symbol("TemplateEffectScope");
const s_Instance = Symbol("TemplateInstance");      /* The instance of a component, on its element */
const s_Emit = Symbol("TemplateEmit");              /* Marks the events of emit() */
const s_Owner = Symbol("TemplateOwner");            /* The component whose template has the element */

/* Stops the bindings of |el| and of its subtree (only the elements that have or contain some) */
function dispose(el) {
    const inst = el[s_Instance];
    if (inst && !inst.unmounted) {
        inst.unmounted = true;
        inst.def.instances.delete(inst);
        callHooks(inst, inst.onUnmounted, "onUnmounted");
        if (inst.effects) {
            inst.effects.stop();
            inst.effects = null;
        }
    }
    if (el[s_EffectScope]) {
        el[s_EffectScope].stop();
        el[s_EffectScope] = null;
    }
    if (el.getChildren) {
        for (const child of allChildren(el)) {
            if (!child._bodyOf && (child[s_Template] || child[s_Contains] || child[s_EffectScope])) {
                dispose(child);
            }
        }
    }
    /* What an overlay of the UI kit shows is a part of its tag, wherever it is (UI.bodyOf()) */
    if (el._keptBody) {
        dispose(el._keptBody);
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
        if (!this._bodyOf && (this[s_Template] || this[s_Contains] || this[s_EffectScope])) {
            dispose(this);
        }
        return remove.apply(this, args);
    };
}

function camel(name) {
    return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

/*
    :style : the properties of an object. One the object before had and this one hasn't goes back
    to what it is without it : the class, the style attribute, else the default of the element.
    Only what changed since is set : what a script gave the element meanwhile (an animation of its
    opacity) stays when another property of the object changes.
*/
const s_Styled = Symbol("TemplateStyle");
const UNSET = new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight", "flexBasis",
    "left", "top", "right", "bottom"]);
let s_Plain = null;            /* An element nothing was given to */

function setStyle(el, value, isNew) {
    const before = el[s_Styled] || NOTHING, now = isNew ? value : { ...value };
    let gone = null;

    for (const name in before) {
        if (!(name in now)) (gone || (gone = [])).push(name);
    }

    el[s_Styled] = now;
    if (gone) {
        s_Plain = s_Plain || Elements.Create("section");
        for (const name of gone) {
            el.style[name] = UNSET.has(name) ? undefined : s_Plain.style[name];
        }
        /* The class is applied again, over what the object gives */
        restyle(el);
        Object.assign(el.style, now);
        return;
    }
    for (const name in now) {
        /* An object (a list of margins) can have changed inside */
        if (!(name in before) || before[name] !== now[name] || typeof now[name] == "object") {
            el.style[name] = now[name];
        }
    }
}

/* The setters of setStyle() for the literals that always have the same properties, by their names */
const s_StyleSetters = new Map();

function styleSetter(names) {
    const key = names.join("|");
    let set = s_StyleSetters.get(key);

    if (!set) {
        /* A property written by its name costs ten times less than style[name] */
        set = new Function("style", "now", "before", names.map((name) => {
            const k = "[" + JSON.stringify(name) + "]";
            return `if (now${k} !== before${k} || typeof now${k} == "object") style${k} = now${k};`;
        }).join("\n"));
        s_StyleSetters.set(key, set);
    }

    return set;
}

/* The effect of :style="code" */
function followStyle(el, code, scope) {
    const value = follow(code, scope), { literal, fixed } = compile(code, "expr");
    let last = null, set = null;

    return () => {
        const now = value();

        if (set && now && last === el[s_Styled]) {
            el[s_Styled] = now;
            set(el.style, now, last);
            last = now;
            return;
        }
        if (now && typeof now != "object") {
            setProp(el, "style", now);
            return;
        }
        setStyle(el, now || {}, literal || !now);
        if (fixed && now) {
            last = now;
            set  = styleSetter(Object.keys(now));
        }
    };
}

function setProp(el, name, value) {
    const inst = el[s_Instance];
    if (inst && Object.prototype.hasOwnProperty.call(inst.def.props, name)) {
        el[name] = value;
        return;
    }
    if (name == "class") {
        if (el.attributes) el.attributes.class = String(value || "");
        value && el.processClasses && el.processClasses(String(value));
        return;
    }
    if (name == "style" && el.style && (value === null || value === undefined || typeof value == "object")) {
        setStyle(el, value || {});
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
    if (typeof el.nModel == "function") {
        return el.nModel();
    }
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
            const inst = el[s_Instance];
            if (name == "style" && el.style && !(inst && s_Own.call(inst.def.props, name))) {
                R._follow(followStyle(el, value, scope));
                continue;
            }
            const get = follow(value, scope);
            const give = inst && s_Own.call(inst.def.props, name) ? propSetter(inst, name) : null;
            R._follow(give ? () => give(get()) : () => setProp(el, name, get()));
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
                /* emit(name, payload) of a component : $event is the payload */
                const arg = e && e[s_Emit] ? e.detail : e;
                try {
                    ret = handler(scope.proxy, arg);
                    if (typeof ret == "function") {
                        ret = ret.call(el, arg);
                    }
                } catch (err) {
                    console.error(`Template: @${event}="${value}" : ${err}\n${err.stack || ""}`);
                }
                return ret;
            });
        } else if (key == "n-show") {
            /* style.display, not hide(): a hidden element keeps its place in the layout */
            const get = follow(value, scope);
            let shown;
            R._follow(() => {
                const on = !!get();
                if (on === shown) {
                    return;
                }
                if (shown === undefined) {
                    el._nShowDisplay = el.style.display;
                }
                shown = on;
                el.style.display = on ? (el._nShowDisplay || "flex") : "none";
            });
        } else if (key == "n-model") {
            const m = modelOf(el);
            const assign = compile(value, "assign");
            const get = follow(value, scope);
            R._follow(() => {
                const v = get();
                if (el[m.prop] !== v) el[m.prop] = v;
            });
            for (const event of m.events) {
                el.on(event, (e) => {
                    try {
                        /* emit("input", { value }) of a component */
                        assign(scope.proxy, m.read(e && e[s_Emit] ? e.detail : e));
                    } catch (err) {
                        console.error(`Template: n-model="${value}" : ${err}`);
                    }
                });
            }
        } else if (key == "ref") {
            const holder = scope.find(value);
            if (holder && R.isRef(holder[value]) && Array.isArray(holder[value].peek())) {
                collectRef(holder[value], el);
            } else if (holder && R.isRef(holder[value])) {
                holder[value].value = el;
            } else {
                scope.proxy[value] = el;
            }
        }
    }
}

/* ref([]) : the elements that have this ref (the rows of a n-for), without the ones that are removed */
function collectRef(list, el) {
    list.value = list.peek().concat(el);
    R.onScopeDispose(() => { list.value = list.peek().filter((other) => other !== el); });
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
        const text = follow(expr, scope);
        own(el, () => R._follow(() => { el.nodeValue = String(text()); }));
        return el;
    }

    const attributes = {};
    let directives = false;
    let nodeType = node.type;
    let children = node.children;
    const a = node.attributes || {};

    if (node.type == "import" && (a.file || a.src)) {
        nodeType = "section";
        children = loadImportChildren(a.file || a.src);
    }

    for (const key in a) {
        if (node.type == "import" && (key == "file" || key == "src")) continue;
        if (DIRECTIVE.test(key)) {
            directives = true;
        } else {
            attributes[key] = a[key];
        }
    }

    const el = Elements.Create(nodeType, attributes, shadowRoot);
    el[s_Template] = true;

    /* The <nss> of the component whose template has this element */
    if (attributes.class && el._mergeStyle) {
        const owner = ownerOf(scope);
        el[s_Owner] = owner;
        const styles = owner && Imports.stylesOf(owner.def);
        if (styles) {
            el._mergeStyle(String(attributes.class).split(/\s+/).map(c => styles[c]).filter(Boolean));
        }
    }

    /* <ui-button>{{ label }}</ui-button> : the text prop of a component follows the text */
    const textProp = el.constructor && el.constructor.textProp;
    if (textProp && children && children.some(c => c.type == "textNode" && c.text.indexOf("{{") >= 0)) {
        const text = children.filter(c => c.type == "textNode").map(c => c.text.trim()).join(" ");
        const expr = interpolation(text);
        children = children.filter(c => c.type != "textNode");
        const label = follow(expr, scope);
        own(el, () => R._follow(() => { el[textProp] = String(label()); }));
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
    /* Not |delete| : the engine then keeps the properties of the element in a table, slower to read for good */
    el.__tplChildren = undefined;
    if (!(children && children.length) && el.createTree === Elements.Node.prototype.createTree) {
        return;
    }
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
    const mark = Elements.Create("comment", label, shadowRoot);
    /* Out of the flow : a hidden canvas still counts in the gap of its parent */
    mark.position = "relative";
    mark._templateAnchor = true;
    return mark;
}

/* The anchors are the business of the templates: getChildren() doesn't list them */
const s_GetChildren = Canvas.prototype.getChildren;
Canvas.prototype.getChildren = function() {
    return s_GetChildren.call(this).filter((c) => !c._templateAnchor);
};
/* Every child, the anchors included (what the templates themselves tear down) */
const allChildren = (el) => s_GetChildren.call(el);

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

/* The elements of |nodes| with |scope|, for who puts them in a parent */
function walkIn(scope, nodes, shadowRoot) {
    const previous = s_Current;
    s_Current = scope;
    try {
        return Template.walk(nodes, null, shadowRoot);
    } finally {
        s_Current = previous;
    }
}

/* What a <template> of the markup groups : nodes, without an element around them */
function grouped(node) {
    return (NML.parse(textOf(node)) || []).filter((n) => n.type != "comment" && (n.type != "textNode" || n.text.trim()));
}

function mountIf(chain, parent, shadowRoot, scope, out) {
    const mark = anchor(shadowRoot, "n-if");
    parent ? parent.add(mark) : out.push(mark);

    const conds = chain.map(n => {
        const a = n.attributes;
        const code = a["n-if"] !== undefined ? a["n-if"] : a["n-else-if"];
        return code !== undefined ? follow(code, scope) : null;
    });
    const nodes = chain.map(n => {
        const attributes = Object.assign({}, n.attributes);
        delete attributes["n-if"];
        delete attributes["n-else-if"];
        delete attributes["n-else"];
        return Object.assign({}, n, { attributes });
    });

    let shown = -1, el = null, group = null;     /* The anchor before a group */
    const owner = parent || mark;
    own(owner, () => R._follow(() => {
        let which = -1;
        for (let i = 0; i < conds.length; i++) {
            if (conds[i] === null || conds[i]()) {
                which = i;
                break;
            }
        }
        if (which == shown) {
            return;
        }
        shown = which;
        R.untrack(() => {
            const p = mark.getParent();
            if (el) {
                el.removeFromParent();
                el = null;
            }
            if (group) {
                /* All there is up to the mark : its own n-if and n-for made some of it since */
                if (p) {
                    for (let c = group, next; c && c !== mark; c = next) {
                        next = c.getNextSibling();
                        c.removeFromParent();
                    }
                } else {
                    out.splice(out.indexOf(group), out.indexOf(mark) - out.indexOf(group));
                }
                group = null;
            }
            if (which < 0) {
                return;
            }
            if (nodes[which].type == "template") {
                group = anchor(shadowRoot, "group");
                const made = [group, ...walkIn(scope, grouped(nodes[which]), shadowRoot)];
                p ? made.forEach((c) => place(p, c, mark)) : out.splice(out.indexOf(mark), 0, ...made);
                return;
            }
            el = create(nodes[which], shadowRoot, scope);
            if (p) {
                place(p, el, mark);
            } else {
                out.splice(out.indexOf(mark), 0, el);
            }
            createChildren(el, scope);
        });
    }));
}

/* }}} */
/* {{{ n-for */

const FOR = /^\s*(?:\(\s*([\w$]+)\s*(?:,\s*([\w$]+))?\s*(?:,\s*([\w$]+))?\s*\)|([\w$]+))\s+(?:in|of)\s+([\s\S]+)$/;

/* The key of a row as a function of its variables, when it reads nothing else */
const s_RowKeys = new Map();

function rowKey(code, item, index, name) {
    const id = [code, item, index, name].join("\u0000");
    let fn = s_RowKeys.get(id);

    if (fn === undefined) {
        const params = [item, index || "$1", name || "$2"], found = freeNames(code);

        fn = null;
        if (found && found.names.every((k) => k === item || k === index || k === name)) {
            try {
                fn = new Function(...params, `return (${code}\n);`);
            } catch (e) {
                fn = null;
            }
        }
        s_RowKeys.set(id, fn);
    }

    return fn;
}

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
    let rowNode = Object.assign({}, node, { attributes });

    if (node.type == "template") {
        const inside = grouped(node);
        if (inside.length != 1 || inside[0].type == "textNode") {
            console.error(`Template: <template n-for="${a["n-for"]}"> : a row is one element, put them in a <section>`);
            return;
        }
        rowNode = inside[0];
    }

    const mark = anchor(shadowRoot, "n-for");
    parent ? parent.add(mark) : out.push(mark);

    let rows = [];      /* { key, el, item (ref), index (ref) } in order */

    const owner = parent || mark;
    const listed = follow(listExpr, scope);
    const compiled = keyExpr ? rowKey(keyExpr, itemName, indexName, keyName) : null;
    own(owner, () => R._follow(() => {
        const list = listed();
        /* |items|, with the index of each one, or its key when they are the values of an object */
        let items, names = null;
        if (typeof list == "number") {
            items = Array.from({ length: list }, (_, i) => i + 1);
        } else if (Array.isArray(list)) {
            /* A reactive list is followed as a whole, not item by item */
            items = R.toRaw(list);
            if (items !== list) {
                R._trackAll(list);
                items = R.untrack(() => items.map(R._wrap));
            }
        } else if (list && typeof list[Symbol.iterator] == "function") {
            items = Array.from(list);
        } else if (list && typeof list == "object") {
            names = Object.keys(list);
            items = names.map((k) => list[k]);
        } else {
            items = [];
        }

        R.untrack(() => reconcile(items, names));
    }));

    function keyOf(item, index, objIndex) {
        if (!keyExpr) {
            return index;
        }
        if (compiled) {
            try {
                return compiled(R.unref(item), index, objIndex);
            } catch (e) {
                /* evaluate() says what is wrong */
            }
        }
        const vars = { [itemName]: item };
        if (indexName) vars[indexName] = index;
        if (keyName) vars[keyName] = objIndex;
        return evaluate(keyExpr, scope.child(vars));
    }

    /* A row that stays : its variables change, its bindings follow */
    function update(row, item, index, objIndex) {
        if (!row.follows) {
            row.item.value = item;
        } else if (row.follows.peek().ref !== item) {
            row.follows.value = { ref: R.ref(item) };
        }
        if (row.index) row.index.value = index;
        if (row.name) row.name.value = objIndex;
    }

    function make(key, item, index, objIndex) {
        const vars = {};
        const row = { key, pos: -1, item: null, follows: null, index: null, name: null, scope: null, el: null };
        if (R.isRef(item)) {
            /* A list of refs : the row reads the one that is there now */
            const follows = row.follows = R.ref({ ref: item });
            row.item = R.computed({ get: () => follows.value.ref.value, set: (v) => { follows.peek().ref.value = v; } });
        } else {
            row.item = R.ref(item);
        }
        vars[itemName] = row.item;
        if (indexName) vars[indexName] = row.index = R.ref(index);
        if (keyName) vars[keyName] = row.name = R.ref(objIndex);
        row.scope = scope.child(vars);
        row.el    = create(rowNode, shadowRoot, row.scope);
        return row;
    }

    function reconcile(items, names) {
        const count = items.length, before = rows.length;
        const indexOf = (i) => names ? names[i] : i, nameOf = (i) => names ? i : undefined;
        const keys = new Array(count);

        for (let i = 0; i < count; i++) {
            keys[i] = keyOf(items[i], indexOf(i), nameOf(i));
        }

        /* What is the same at the start, which is the whole list when only what the rows show changed... */
        let start = 0;
        while (start < count && start < before && rows[start].key === keys[start]) {
            update(rows[start], items[start], indexOf(start), nameOf(start));
            start++;
        }
        if (start == count && start == before) {
            return;
        }

        /* ... and at the end : what is left was added, removed or moved */
        let end = 0;
        while (end < count - start && end < before - start && rows[before - 1 - end].key === keys[count - 1 - end]) {
            const i = count - 1 - end;
            update(rows[before - 1 - end], items[i], indexOf(i), nameOf(i));
            end++;
        }

        const old = new Map();
        for (let i = start; i < before - end; i++) {
            const row = rows[i], twin = old.get(row.key);
            row.pos = i;
            /* Two rows had this key : the last one keeps it */
            if (twin) twin.el.removeFromParent();
            old.set(row.key, row);
        }

        const next = [];
        const fresh = [];
        for (let i = start; i < count - end; i++) {
            let row = old.get(keys[i]);
            if (row) {
                old.delete(keys[i]);
                update(row, items[i], indexOf(i), nameOf(i));
            } else {
                row = make(keys[i], items[i], indexOf(i), nameOf(i));
                fresh.push(row);
            }
            next.push(row);
        }

        /* What isn't there anymore */
        for (const row of old.values()) {
            row.el.removeFromParent();
        }
        const after = end ? rows[before - end].el : mark;

        const p = mark.getParent();
        if (p) {
            /*
                The rows that stay where they are : the longest run of reused rows whose old
                positions increase. The others (and the new ones) are put before the row that
                follows them, from the end : a reverse moves n - 1 rows, a row moved elsewhere
                moves only this one.
            */
            const stay = fresh.length == next.length ? null : longestIncreasing(next);
            let ref = after;
            for (let i = next.length - 1; i >= 0; i--) {
                if (stay && stay.has(next[i])) {
                    ref = next[i].el;
                    continue;
                }
                /* The rows in a row that go before |ref|, in their order : each one is then put at the same place */
                let first = i;
                while (first > 0 && !(stay && stay.has(next[first - 1]))) first--;
                for (let j = first; j <= i; j++) {
                    if (next[j].pos >= 0) {
                        Template.stats.moves++;
                        p.insertBefore(next[j].el, ref);
                    } else {
                        Template.stats.inserts++;
                        place(p, next[j].el, ref);
                    }
                }
                ref = next[first].el;
                i   = first;
            }
            markAncestors(p);
        } else {
            out.splice(out.indexOf(after), 0, ...next.map(r => r.el));
        }

        rows = start || end ? rows.slice(0, start).concat(next, rows.slice(before - end)) : next;
        for (const row of fresh) {
            createChildren(row.el, row.scope);
        }
    }
}

/* What n-for did since the start : rows moved and inserted (tests, measures) */
Template.stats = { moves: 0, inserts: 0 };

/* The rows of |rows| (reused : pos >= 0) in the longest subsequence of increasing old positions */
function longestIncreasing(rows) {
    const tails = [];       /* index in |rows| of the last row of the best run of each length */
    const prev = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
        const pos = rows[i].pos;
        if (pos < 0) continue;
        let lo = 0, hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (rows[tails[mid]].pos < pos) lo = mid + 1; else hi = mid;
        }
        prev[i] = lo > 0 ? tails[lo - 1] : -1;
        tails[lo] = i;
    }
    const stay = new Set();
    for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) {
        stay.add(rows[i]);
    }
    return stay;
}

/* }}} */
/* {{{ Components : <component name="x-foo"> with <template>, <script setup>, <nss> */

/* The instance of the component whose template |scope| belongs to */
function ownerOf(scope) {
    for (let s = scope; s; s = s.parent) {
        if (s.component) return s.component;
    }
    return null;
}

function textOf(node) {
    if (node.attributes && node.attributes.src) {
        return Elements.Loader(node.attributes) || "";
    }
    return node.children && node.children[0] && node.children[0].text || "";
}

/* The text between the parentheses of the first |name|(...) of |code| */
function macroArgument(code, name) {
    const m = new RegExp("\\b" + name + "\\s*\\(").exec(code);
    if (!m) return null;
    let depth = 1, i = m.index + m[0].length, quote = null;
    const start = i;
    for (; i < code.length && depth; i++) {
        const c = code[i];
        if (quote) {
            if (c == "\\") i++;
            else if (c == quote) quote = null;
        } else if (c == "/" && code[i + 1] == "/") {
            /* A comment : "isn't" in it isn't a string */
            const end = code.indexOf("\n", i);
            i = end < 0 ? code.length : end;
        } else if (c == "/" && code[i + 1] == "*") {
            const end = code.indexOf("*/", i + 2);
            i = end < 0 ? code.length : end + 1;
        } else if (c == "\"" || c == "'" || c == "`") {
            quote = c;
        } else if (c == "(" || c == "{" || c == "[") {
            depth++;
        } else if (c == ")" || c == "}" || c == "]") {
            depth--;
        }
    }
    return code.slice(start, i - 1).trim();
}

/* { name: { type, default, required } } from defineProps([...]) or defineProps({...}) */
function normalizeProps(spec) {
    const props = Object.create(null);
    if (Array.isArray(spec)) {
        for (const k of spec) props[k] = {};
    } else if (spec && typeof spec == "object") {
        for (const k in spec) {
            const v = spec[k];
            props[k] = typeof v == "function" ? { type: v }
                     : Array.isArray(v) ? { type: v[0] }
                     : v && typeof v == "object" ? v : {};
        }
    }
    return props;
}

function defaultOf(p) {
    if (p.default !== undefined) {
        return typeof p.default == "function" && p.type !== Function ? p.default() : p.default;
    }
    return p.type === Boolean ? false : undefined;
}

/* An attribute (a string) to the type of its prop */
function fromAttribute(v, type) {
    if (typeof v != "string" || !type || type === String) return v;
    if (type === Number) return v.trim() === "" ? undefined : Number(v);
    if (type === Boolean) return v !== "false" && v !== "0";
    if (type === Array || type === Object) {
        try {
            return JSON.parse(v);
        } catch (e) {
            return type === Array ? v.split(",").map(x => x.trim()) : v;
        }
    }
    return v;
}

function typeMatches(v, type) {
    if (v === undefined || v === null || !type) return true;
    switch (type) {
        case Number: return typeof v == "number";
        case String: return typeof v == "string";
        case Boolean: return typeof v == "boolean";
        case Array: return Array.isArray(v);
        case Function: return typeof v == "function";
        case Object: return typeof v == "object";
        default: return v instanceof type;
    }
}

/* Names an element must keep (its layout, its tree) : not a prop of the element */
const RESERVED = new Set(["width", "height", "left", "top", "right", "bottom", "id", "text", "style",
    "attributes", "opacity", "visible", "position", "children", "parent", "show", "hide", "clear",
    "shader", "paint", "class", "emit", "on"]);

/*
    The setup of a component, run by each instance : the names it declares at its top level are
    the scope of its template. |$s| is the scope where the component was declared, |$m| has the
    macros (defineProps...) of the instance.
*/
function compileSetup(code, name, file) {
    code = Imports.rewrite(code);
    const names = topLevelNames(code);
    // Components are compiled at the same new Function site. Give the
    // generated script a stable, single-line name for the source explorer.
    const url = encodeURI(file || name + ".nc").replace(/#/g, "%23");
    try {
        const slow = new Function("$s", "$m",
            `with ($s) { with ($m) { return (function() {\n${code}\n;return { ${names.join(", ")} };\n})(); } }\n//# sourceURL=nidium-sfc:///${url}`);
        const body = `${code}\n;return { ${names.join(", ")} };`;
        const cache = new Map();
        return function(raw, macros) {
            const scope = raw[s_ScopeOf];
            const fast = scope ? fastSetup(body, scope, macros, cache, "nidium-sfc:///" + url) : null;
            const values = fast ? setupValues(fast.names, scope, macros) : null;
            Template._stats[values ? "setupFast" : "setupSlow"]++;
            return values ? fast.fn(values) : slow(raw, macros);
        };
    } catch (e) {
        console.error(`Template: <script setup> of <${name}> : ${e}`);
        return () => ({});
    }
}

/* The parts of a <component> node : its texts (compared by the hot reload) and what they give */
function parseComponent(node, scope, file) {
    const name = String((node.attributes || {}).name || "").toLowerCase();
    const source = { template: "", setup: "", nss: "" };
    let isTS = !!(file && /\.nts$/i.test(file));
    for (const c of node.children || []) {
        if (c.type == "template") source.template += textOf(c);
        else if (c.type == "script") {
            const lang = c.attributes && c.attributes.lang;
            if (lang && /^(ts|typescript)$/i.test(String(lang))) isTS = true;
            source.setup += textOf(c) + "\n";
        }
        else if (c.type == "nss" || c.type == "style") source.nss += textOf(c) + "\n";
    }
    if (isTS && source.setup.trim()) {
        source.setup = stripTSIfNeeded(source.setup, "ts", file || (name + ".nts"));
    }

    let styles = null;
    if (source.nss.trim()) {
        try {
            styles = new Function(`return {${source.nss}\n};`)();
        } catch (e) {
            console.error(`Template: <nss> of <${name}> : ${e}`);
        }
    }

    /* defineProps() is read once (like the compiler of Vue does) : the props exist before the
       bindings of the parent are given, and before the setup runs */
    const arg = macroArgument(source.setup, "defineProps");
    return {
        name, source, styles, scope,
        template: source.template.trim() ? (NML.parse(source.template) || []) : [],
        props: normalizeProps(arg ? evaluate(arg, scope) : null),
        setup: compileSetup(source.setup, name, file)
    };
}

/* Defines the component of a <component name="..."> node; returns its class */
function defineComponent(node, scope, file) {
    const def = parseComponent(node, scope, file);
    if (!def.name) {
        console.error("Template: <component> needs a name");
        return null;
    }
    def.file = file || null;
    def.instances = new Set();      /* The live instances (the hot reload swaps them) */
    def.imports = new Set();        /* The .nss its setup imported (lib/Imports.js) */

    const cls = class extends Elements.Element {
        constructor(attributes = {}) {
            super(attributes);
            initInstance(this, def, attributes);
        }

        createTree(children) {
            renderInstance(this, children);
        }
    };
    Object.defineProperty(cls, "name", { value: def.name.replace(/(^|-)([a-z])/g, (_, d, c) => c.toUpperCase()) });
    cls.definition = def;
    defineProps(def, cls);
    Elements[def.name] = cls;
    ElementStyle.Inherit(cls);
    return cls;
}
Template.defineComponent = (node, vars, file) => defineComponent(node, vars ? s_Root.child(vars) : (s_Current || s_Root), file);

/* The definition of the component |name|, if it is one of NML 2 */
Template.definitionOf = function(name) {
    const cls = Elements[String(name).toLowerCase()];
    return cls && Object.prototype.hasOwnProperty.call(cls, "definition") ? cls.definition : null;
};

function componentOwner(el) {
    let inst;
    for (let p = el; p && !inst; p = p.getParent && p.getParent()) {
        inst = p[s_Instance] || p[s_Owner];
    }
    return inst && !inst.unmounted ? inst : null;
}

// Inspector access is on demand. Don't run a lazy computed or subscribe a
// watcher just to display it. Only scalar refs can be changed from the UI.
Template.inspectComponent = function(el, edit) {
    const inst = componentOwner(el);
    if (!inst) return null;
    let written = false;
    const signals = [];
    for (const [key, ref] of Object.entries(inst.vars)) {
        if (!R.isRef(ref)) continue;
        const computed = typeof ref._getter === "function";
        const kind = typeof ref._value;
        const editable = !computed && ["number", "string", "boolean"].includes(kind);
        if (editable && edit && key === edit.key) {
            const value = kind === "string" ? String(edit.value) : JSON.parse(edit.value);
            if (typeof value !== kind || (kind === "number" && !Number.isFinite(value))) throw Error("Expected " + kind);
            ref.value = value;
            written = true;
        }
        const v = ref._value;
        const value = computed && ref._dirty ? "(lazy)" : Array.isArray(v) ? "Array(" + v.length + ")"
            : v && typeof v === "object" ? "(object)" : String(v).slice(0, 120);
        // Never allow an edit (including Escape) to write a truncated string.
        signals.push({ key, kind, value, computed, editable: editable && value.length === String(v).length,
            version: ref._version, subscribers: R._subscribers(ref) });
    }
    if (edit && !written) return null;
    return { element: inst.el, file: inst.def.file, name: inst.def.name, signals };
};

// A one-shot data breakpoint on *one* ref. No instrumentation on normal
// writes. Restore the inherited accessor before stopping so that inspection,
// stepping or disconnecting during the pause cannot re-enter this trap.
Template.breakOnWrite = function(el, key) {
    const inst = componentOwner(el);
    const ref = inst && inst.vars[key];
    if (!R.isRef(ref) || ref._getter || Object.hasOwn(ref, "value") || !Object.isExtensible(ref)) return null;
    const accessor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ref), "value");
    if (!accessor || !accessor.get || !accessor.set) return null;
    const weak = new WeakRef(ref);
    function pauseOnSignalChange(next) {
        const previous = this._value;
        if (Object.is(previous, next)) return;
        delete this.value;
        debugger;
        accessor.set.call(this, next);
    }
    Object.defineProperty(ref, "value", { configurable: true, get: accessor.get, set: pauseOnSignalChange });
    return function disarm(cancel) {
        const r = weak.deref();
        if (!r || Object.getOwnPropertyDescriptor(r, "value")?.set !== pauseOnSignalChange) return false;
        if (cancel) delete r.value;
        return true;
    };
};

/*
    The props of the elements of |def| : accessors of its class, over the refs of the instance (inst.refs), and the
    class of the object defineProps() gives, over the same refs. Again after a hot reload that changed them.
*/
function defineProps(def, cls) {
    for (const key in def.props) {
        if (RESERVED.has(key)) {
            console.error(`Template: <${def.name}> : the prop "${key}" is a property of the elements, rename it`);
            continue;
        }
        Object.defineProperty(cls.prototype, key, {
            configurable: true,
            enumerable: true,
            get() {
                const inst = this[s_Instance], ref = inst && inst.refs[key];
                return ref ? ref.value : undefined;
            },
            set(v) {
                /* Before the instance is made it's an attribute, which initInstance() reads */
                const inst = this[s_Instance];
                if (inst && inst.refs[key]) setProperty(inst, key, v);
            }
        });
    }
    def.cls    = cls;
    def.Props  = R._recordClass(Object.keys(def.props));
}

function setProperty(inst, key, v) {
    const p = inst.def.props[key], type = p && p.type;
    inst.refs[key].value = R._wrap(typeMatches(v, type) ? v : fromAttribute(String(v), type));
}

/* What a binding of the parent gives |key| through : the ref, and the type the prop has */
function propSetter(inst, key) {
    if (RESERVED.has(key)) {
        return null;
    }
    let def = null, ref = null, type;
    return (v) => {
        if (def !== inst.def.Props) {
            /* The first time, and after a hot reload */
            def  = inst.def.Props;
            ref  = inst.refs[key];
            type = inst.def.props[key] && inst.def.props[key].type;
        }
        if (ref) {
            ref.value = typeMatches(v, type) ? (typeof v == "object" ? R._wrap(v) : v) : R._wrap(fromAttribute(String(v), type));
        }
    };
}

/* The refs of the props of |inst|, those it has already keep their value */
function makeProps(inst) {
    const def = inst.def, refs = {};
    for (const key in def.props) {
        refs[key] = inst.refs && inst.refs[key] || new R._Ref(R._wrap(propValue(def, key, inst.attributes)));
    }
    Object.defineProperty(refs, s_IsProps, { value: true });
    inst.refs  = refs;
    inst.props = new def.Props(refs);
}

function propValue(def, key, attributes) {
    const p = def.props[key];
    const kebab = key.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
    const v = attributes[key] !== undefined ? attributes[key] : attributes[kebab];
    return v === undefined ? defaultOf(p) : fromAttribute(v, p.type);
}

function initInstance(el, def, attributes) {
    const inst = {
        def, el, attributes,
        refs: null,
        props: null,
        slots: {},
        onMounted: [],
        onUnmounted: [],
        effects: null,
        vars: {},
        rendered: false,
        unmounted: false
    };
    makeProps(inst);
    el[s_Instance] = inst;
    el[s_Template] = true;
    def.instances.add(inst);

    /* ":host" : the style of the element of the component, before the class and the style of the parent */
    applyHostStyle(inst);

    /* Created from JS (Elements.Create()) : nobody calls createTree() */
    Promise.resolve().then(() => {
        if (!inst.rendered && !inst.unmounted) {
            renderInstance(el, null);
        }
    });
}

function applyHostStyle(inst) {
    const def = inst.def, el = inst.el, attributes = inst.attributes;
    const styles = Imports.stylesOf(def);
    if (styles && styles[":host"]) {
        el._mergeStyle([styles[":host"]]);
        attributes.class && el.processClasses(attributes.class);
        attributes.style && el.processInlineStyle(attributes.style);
    }
}

/* The children given to the element of a component : its slots */
function collectSlots(children, scope) {
    const slots = {};
    for (const n of children || []) {
        if (n.type == "textNode" && !(n.text || "").trim()) continue;
        if (n.type == "comment") continue;
        const at = n.attributes || {};
        const key = Object.keys(at).find(k => k == "n-slot" || k.indexOf("n-slot:") == 0 || k == "slot");
        let name = "default", param = null, nodes = [n];
        if (key) {
            name = key == "slot" ? at.slot : (key.slice(7) || "default");
            const v = key == "slot" ? "" : String(at[key]).trim();
            param = v && v != "true" ? v : null;
            if (n.type == "template") {
                const text = textOf(n);
                nodes = text.trim() ? (NML.parse(text) || []) : [];
            } else {
                const attributes = Object.assign({}, at);
                delete attributes[key];
                nodes = [Object.assign({}, n, { attributes })];
            }
        }
        const slot = slots[name] || (slots[name] = { nodes: [], scope, param: null });
        slot.nodes.push(...nodes);
        if (param) slot.param = param;
    }
    return slots;
}

function renderInstance(el, children) {
    const inst = el[s_Instance];
    if (!inst || inst.rendered) {
        return;
    }
    inst.rendered = true;
    inst.slots = collectSlots(children, s_Current || s_Root);
    mountInstance(inst, null);
}

function callHooks(inst, hooks, what) {
    for (const fn of hooks) {
        try {
            fn.call(inst.el);
        } catch (e) {
            console.error(`Template: ${what}() of <${inst.def.name}> : ${e}\n${e.stack || ""}`);
        }
    }
}

/*
    Runs the setup of |inst| and creates its template. |previous| : the variables of the setup
    it replaces (hot reload) : the refs of the same name keep their value, the reactive objects
    are kept.
*/
function mountInstance(inst, previous) {
    const el = inst.el, def = inst.def;
    const emit = (name, ...args) => {
        const ev = { detail: args[0], args };
        ev[s_Emit] = true;
        el.emit(name, ev);
    };
    inst.onMounted = [];
    inst.onUnmounted = [];
    const macros = Object.create(null);
    Object.assign(macros, {
        defineProps: () => inst.props,
        defineEmits: () => emit,
        emit,
        onMounted: (fn) => inst.onMounted.push(fn),
        onUnmounted: (fn) => inst.onUnmounted.push(fn),
        defineExpose: (o) => {
            for (const k of Object.keys(o || {})) {
                Object.defineProperty(el, k, Object.assign({ configurable: true }, Object.getOwnPropertyDescriptor(o, k)));
            }
        },
        $el: el,
        /* import ... from "./x" (lib/Imports.js) : relative to the .nc, .nss apply to the component */
        $import: (spec) => Imports.load(spec, def.file || "", def)
    });

    for (const key in def.props) {
        if (def.props[key].required && inst.props[key] === undefined) {
            console.warn(`Template: <${def.name}> : the prop "${key}" is required`);
        }
    }

    /* The effects of the setup : stopped when the element is removed, or by a hot reload */
    let vars = {};
    inst.effects = R.effectScope();
    inst.effects.run(() => {
        try {
            vars = def.setup(def.scope.raw, macros) || {};
        } catch (e) {
            console.error(`Template: <script setup> of <${def.name}> : ${e}\n${e.stack || ""}`);
        }
    });
    if (previous) {
        for (const k in vars) {
            const old = previous[k];
            if (old === undefined) continue;
            if (R.isRef(vars[k]) && R.isRef(old)) {
                try {
                    vars[k].value = old.peek ? old.peek() : old.value;
                } catch (e) {
                    /* A computed : it follows what it reads */
                }
            } else if (R.isReactive && R.isReactive(vars[k]) && R.isReactive(old)) {
                vars[k] = old;
            }
        }
    }
    inst.vars = vars;

    const $slots = {};
    for (const k in inst.slots) $slots[k] = true;
    const base = def.scope.child({ $props: inst.props, $slots, $el: el, $emit: emit, emit });
    base.component = inst;
    const scope = base.child(inst.refs).child(vars);
    scope.component = inst;
    inst.scope = scope;

    const current = s_Current;
    s_Current = scope;
    try {
        Template.walk(def.template, el, undefined);
    } finally {
        s_Current = current;
    }

    Promise.resolve().then(() => {
        if (!inst.unmounted) callHooks(inst, inst.onMounted, "onMounted");
    });
}

/* Removes what the setup and the template of |inst| made (the element and its props stay) */
function unmountTemplate(inst) {
    callHooks(inst, inst.onUnmounted, "onUnmounted");
    if (inst.effects) {
        inst.effects.stop();
        inst.effects = null;
    }
    for (const child of allChildren(inst.el)) {
        child.removeFromParent();
    }
}

/* {{{ Hot reload (lib/HotReload.js) */

/*
    A new version of a component : the definition is updated in place (the class, so
    Elements[name] and instanceof, stay), then each live instance is :
    - restyled, when only its <nss> changed : nothing is created again;
    - created again otherwise : its props stay (the new ones get their attribute or default), its
      setup runs again (refs and reactive objects of the same name keep their value), its
      template is created again with the same slots.
    Returns { name, instances, kind : "style" | "remount" | "none" }, or null if |node| isn't
    a known component.
*/
Template.redefine = function(node) {
    const name = String((node.attributes || {}).name || "").toLowerCase();
    const def = Template.definitionOf(name);
    if (!def) {
        return null;
    }
    const next = parseComponent(node, def.scope, def.file);
    const same = (k) => next.source[k].trim() == def.source[k].trim();
    const kind = same("template") && same("setup") ? (same("nss") ? "none" : "style") : "remount";
    const instances = Array.from(def.instances);

    def.source = next.source;
    def.styles = next.styles;
    if (kind == "remount") {
        def.template = next.template;
        def.setup = next.setup;
        def.props = next.props;
        defineProps(def, def.cls);
    }

    for (const inst of instances) {
        if (inst.unmounted) {
            continue;
        }
        applyHostStyle(inst);
        if (kind == "style") {
            restyleTree(inst.el);
        } else if (kind == "remount" && inst.rendered) {
            makeProps(inst);
            const previous = inst.vars;
            unmountTemplate(inst);
            mountInstance(inst, previous);
        }
    }
    return { name, kind, instances: instances.length };
};

/* The classes of |el| again, from the NSS of its shadow root and the one of its component */
function restyle(el) {
    const a = el.attributes;
    if (!a || !el._mergeStyle) {
        return;
    }
    if (a.class && el.processClasses) {
        el.processClasses(String(a.class));
        const owner = el[s_Owner];
        const styles = owner && Imports.stylesOf(owner.def);
        if (styles) {
            el._mergeStyle(String(a.class).split(/\s+/).map(c => styles[c]).filter(Boolean));
        }
    }
    if (el[s_Instance]) {
        applyHostStyle(el[s_Instance]);
    } else if (a.style && el.processInlineStyle && typeof a.style == "string") {
        el.processInlineStyle(a.style);
    }
}

function restyleTree(root) {
    (function walk(el) {
        restyle(el);
        for (const child of el.getChildren ? el.getChildren() : []) {
            walk(child);
        }
    })(root);
}
Template.restyleTree = restyleTree;

/* The components a .nc file defined (its path as given to <component src>) */
Template.componentsOf = function(file) {
    const out = [];
    for (const k in Elements) {
        const def = Template.definitionOf(k);
        if (def && def.file == file) out.push(def);
    }
    return out;
};

/* }}} */

/* <slot name="x"> in the template of a component : what the parent gave, or its children */
function mountSlot(node, parent, shadowRoot, scope, out) {
    const inst = ownerOf(scope);
    if (!inst) {
        return false;
    }
    const a = node.attributes || {};
    const content = inst.slots[a.name || "default"];
    let nodes = node.children || [], slotScope = scope;
    if (content) {
        nodes = content.nodes;
        slotScope = content.scope;
        if (content.param) {
            /* <slot :item="item"> -> n-slot:x="{ item }" or n-slot:x="props" */
            const values = () => {
                const o = {};
                for (const k in a) {
                    if (k[0] == ":") o[camel(k.slice(1))] = evaluate(a[k], scope);
                    else if (k != "name") o[k] = a[k];
                }
                return o;
            };
            const vars = {};
            const param = content.param;
            if (param[0] == "{") {
                for (const part of param.slice(1, -1).split(",")) {
                    const n = part.trim();
                    if (n) vars[n] = R.computed(() => values()[n]);
                }
            } else {
                vars[param] = R.computed(values);
            }
            slotScope = slotScope.child(vars);
        }
    }
    const previous = s_Current;
    s_Current = slotScope;
    try {
        const els = Template.walk(nodes, parent, shadowRoot);
        if (!parent) out.push(...els);
    } finally {
        s_Current = previous;
    }
    return true;
}

/* A <component> node that is a component of NML 2 (and not of lib/Component.js) */
function isComponent(node) {
    return node.type == "component" && node.children && node.children.some(c =>
        c.type == "template" || (c.type == "script" && c.attributes && c.attributes.setup !== undefined));
}

/* Normalize a Vue-3 style .nts file (<template> + <script> + <style> at top level) into <component name="..."> */
function normalizeComponentNodes(lst, file) {
    if (!lst || !lst.length) return [];
    if (lst.some(n => n.type == "component")) return lst;
    if (!lst.some(n => n.type == "template" || n.type == "script" || n.type == "style" || n.type == "nss")) {
        return lst;
    }
    const base = String(file || "component")
        .replace(/\\/g, "/").split("/").pop()
        .replace(/\.(nts|nc)$/i, "").toLowerCase();
    return [{ type: "component", attributes: { name: base }, children: lst }];
}
Template.normalizeComponentNodes = normalizeComponentNodes;

/* The components of <component src="x.nc"> or <component src="x.nts"> : defined here */
function loadComponents(node, scope) {
    const text = Elements.Loader(node.attributes);
    const lst = normalizeComponentNodes(text ? NML.parse(text) : null, node.attributes.src);
    const classes = [];
    for (const n of lst || []) {
        if (isComponent(n)) classes.push(defineComponent(n, scope, node.attributes.src));
    }
    return classes;
}

/* Cache of parsed sub-NML files loaded by <import file="..." /> */
const s_ImportCache = new Map();

function loadImportChildren(filePath) {
    const key = Imports.key(filePath);
    if (s_ImportCache.has(key)) {
        return s_ImportCache.get(key);
    }
    const text = Elements.Loader({ src: filePath });
    if (!text) {
        console.error(`Template: <import file="${filePath}"> : file not found or empty`);
        return [];
    }
    const ast = NML.parse(text) || [];
    let bodyNodes = ast;
    if (ast.length === 1 && (ast[0].type === "application" || ast[0].type === "layout" || ast[0].type === "fragment")) {
        const root = ast[0];
        if (root.type === "application") {
            const collected = [];
            for (const c of root.children || []) {
                if (c.type === "nss" || c.type === "component" || (c.type === "script" && c.attributes && c.attributes.setup !== undefined)) {
                    collected.push(c);
                } else if (c.type === "layout") {
                    for (const lc of c.children || []) collected.push(lc);
                }
            }
            bodyNodes = collected;
        } else {
            bodyNodes = root.children || [];
        }
    }
    s_ImportCache.set(key, bodyNodes);
    return bodyNodes;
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
        // A standalone .nts import needs SFC normalization even if the host
        // NML has no setup script or reactive directives of its own.
        if (node.type == "component" && /\.nts$/i.test(a.src || "")) return true;
        if (node.type == "import" && (a.file || a.src)) return true;
        if (isComponent(node)) return true;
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

    /*
        First the <script setup> of this level (wherever they are : before or after <layout> in
        <application>), then the components, which see their names.
    */
    for (const node of elements) {
        if (node.type == "script" && node.attributes && node.attributes.setup !== undefined) {
            scope = runSetup(node, scope, shadowRoot);
        }
    }
    const defined = new Map();
    for (const node of elements) {
        if (isComponent(node)) {
            defined.set(node, [defineComponent(node, scope, node._file)]);
        } else if (node.type == "component" && node.attributes && node.attributes.src && !(node.children || []).length) {
            defined.set(node, loadComponents(node, scope));
        }
    }

    for (let i = 0; i < elements.length; i++) {
        const node = elements[i];
        const a = node.attributes;

        if (node.type == "script" && a && a.setup !== undefined) {
            continue;
        }

        if (defined.has(node)) {
            /* require("x.nc") (require.ComponentLoader) asks the class to what NML.CreateTree() returns */
            if (!parent) {
                const classes = defined.get(node);
                const mark = anchor(shadowRoot, "component");
                mark.getComponentClass = () => classes[0];
                out.push(mark);
            }
            continue;
        }

        if (node.type == "slot" && mountSlot(node, parent, shadowRoot, scope, out)) {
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
