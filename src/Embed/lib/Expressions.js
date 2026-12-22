/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What can be told of the expressions of the templates by reading them (lib/Template.js, lib/Blocks.js) */

/* What a |simple| expression can call */
const PURE_CALLS = /^(?:Math\.\w+|__str|Number|String|Boolean)$/;

const KEYWORDS = new Set(("break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof let new null return super switch this throw true try typeof " +
    "var void while with yield await arguments eval undefined NaN Infinity").split(" "));

/*
    The free names of |code| : { names, soft }, or null when it can't be scanned
    or when it writes (an assignment, ++, --: the write must reach the scope, which
    only the Proxy does). |soft| are the names that are also parameters of an
    arrow function: their body reads them, and a scope doesn't have to. The
    parameters and the keys of an object literal aren't free names. |literal| :
    the code is an object literal and nothing else, a new object each time. |simple| :
    it only reads and computes (it calls nothing), so working it out once more than needed is nothing.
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
    let callee = "";    /* The name before a "(" : Math.max */
    let calls = false;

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
        if (c == "(" && prev == "a" && !PURE_CALLS.test(callee)) calls = true;
        if (c == "(") { parens.push(occurrences.length); kinds.push("("); prev = "("; i++; continue; }
        if (c == "[") { kinds.push("["); prev = "["; i++; continue; }
        if (c == "]") { kinds.pop(); prev = "a"; callee = ""; i++; continue; }
        if (c == ")") {
            kinds.pop();
            const from = parens.pop();
            i++;
            prev = "a";
            callee = "";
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
            callee = isMember ? callee + "." + word : word;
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
    return { names: Array.from(names), soft: params, literal: literal && code.slice(literalEnd).trim() == "",
        simple: !calls && !params.size && !names.has("$el") };
}

/*
    The properties of |code|, an object literal, when it always has the same ones : [{ name, code }]. Null for
    anything else (...others, [computed], a method, a getter).
*/
function properties(code) {
    const parts = [];
    let depth = 0, from = 0, colon = -1;
    const text = code.trim();

    if (text[0] != "{" || text[text.length - 1] != "}") {
        return null;
    }

    const inside = text.slice(1, -1);
    const end = (to) => {
        const part = inside.slice(from, to), key = (colon < 0 ? part : inside.slice(from, colon)).trim();
        const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : /^(["'])[\w$ -]+\1$/.test(key) && colon >= 0 ? key.slice(1, -1) : null;

        from = to + 1;
        if (part.trim() == "" && to == inside.length) {
            return true;    /* { a: 1, } */
        }
        if (name === null) {
            return false;
        }
        parts.push({ name, code: colon < 0 ? name : inside.slice(colon + 1, to).trim() });
        colon = -1;
        return true;
    };

    for (let i = 0; i < inside.length; i++) {
        const c = inside[i];

        if (c == "'" || c == '"') {
            for (i++; i < inside.length && inside[i] != c; i++) {
                if (inside[i] == "\\") i++;
            }
        } else if (c == "`" || (c == "/" && (inside[i + 1] == "/" || inside[i + 1] == "*"))) {
            return null;    /* A template or a comment : not worth the trouble */
        } else if (c == "(" || c == "[" || c == "{") {
            depth++;
        } else if (c == ")" || c == "]" || c == "}") {
            depth--;
        } else if (depth == 0 && c == ":" && colon < 0) {
            colon = i;
        } else if (depth == 0 && c == ",") {
            if (!end(i)) return null;
        }
    }

    if (!end(inside.length)) {
        return null;
    }

    const names = new Set(parts.map((part) => part.name));

    return parts.length && names.size == parts.length && !names.has("__proto__") ? parts : null;
}

module.exports = { freeNames, properties, KEYWORDS };
