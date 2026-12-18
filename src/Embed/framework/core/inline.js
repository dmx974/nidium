/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What the attributes of an element that hold code cost to compile once per
    element (style="...", on:click="..."): a compile and a run each, 7 to 18 us.
    Equal text gives an equal result here.
*/

const VM = require("VM");

const NUM = "-?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";
const STR = "(?:\"[^\"\\\\]*\"|'[^'\\\\]*')";
const VAL = "(?:" + NUM + "|" + STR + "|true|false|null)";
const PAIR = "[A-Za-z_$][\\w$]*\\s*:\\s*" + VAL;
const LITERAL = new RegExp("^\\{\\s*(?:" + PAIR + "(?:\\s*,\\s*" + PAIR + ")*\\s*,?\\s*)?\\}$");

const styles = new Map();
const handlers = new WeakMap();
const orphanHandlers = new Map();

module.exports = {
    /*
        The object of a style that is only literals ("{width: 10, color: 'red'}"),
        or null when it may depend on the scope it's evaluated in: the caller
        evaluates it. The object is shared, it must only be read.
    */
    literalStyle(text) {
        let cached = styles.get(text);

        if (cached === undefined) {
            cached = null;
            if (LITERAL.test(text)) {
                try {
                    cached = VM.run("(" + text + ")");
                } catch (e) {
                    cached = null;
                }
            }
            if (styles.size > 4096) styles.clear();
            styles.set(text, cached);
        }

        return cached;
    },

    /*
        The function that "function(){...}" of an on: attribute makes in a scope:
        the same one for the same text in the same scope.
    */
    handler(scope, source) {
        let map;

        if (scope && (typeof scope == "object" || typeof scope == "function")) {
            map = handlers.get(scope);
            if (!map) handlers.set(scope, map = new Map());
        } else {
            map = orphanHandlers;
        }

        let fn = map.get(source);
        if (fn === undefined) {
            fn = scope ? VM.run(source, { scope }) : VM.run(source);
            if (map.size > 4096) map.clear();
            map.set(source, fn);
        }

        return fn;
    }
};
