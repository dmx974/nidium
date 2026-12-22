/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The bindings of the templates (lib/Template.js), compiled together. Followed one by one, each binding is an effect
    with its closures, the object its expression makes, the one it made before: ten objects for a light that is on or
    off, a hundred thousand for the ones of a mixing console, which is what a frame then goes through. Here:

    - the :style and the texts of the template of a component are one function for each instance (Gathering). It reads
      the names once, works out each value, compares it with the one before and gives it to its element when it's
      another. All the instances of a component have the same function;
    - the ones of the rows of a n-for are a loop per property for all the rows (RowTable), over the variables of the
      rows, put in lists. A property that only depends on its row is worked out when the row changes, one that
      depends on nothing else when that changes.

    Only for what is known to be right when it's worked out more often than needed : an expression that calls nothing
    (freeNames(): simple), a literal that always has the same properties. Whatever isn't, throws, or reads too many
    things (a list of reactive objects : each row has its own) is left to the effects of lib/Template.js, which
    |Blocks.effectOf| makes. What the application sees is the same either way.
*/

const R = require("Reactive");
const { freeNames, properties } = require("Expressions");

/* What a block can follow */
const MOST_SOURCES = 12;
/* The values one function gives, for a template that has a lot of bindings */
const MOST_VALUES = 24;

const Blocks = module.exports = {
    /* (kind, el, code, scope) => the function of the effect of a binding */
    effectOf: null,
    /* For the tests: how many were compiled, and how many gave up */
    stats: { components: 0, tables: 0, gaveUp: 0 }
};

/* {{{ Compilation */

/* kind + code -> { id, kind, names, parts: [{ member, code, names }] }, null for what has to have its effect */
const s_Plans = new Map();

function planOf(kind, code) {
    const key = kind + "\u0000" + code;
    let plan = s_Plans.get(key);

    if (plan !== undefined) {
        return plan;
    }

    const found = freeNames(code);
    const list = !found || !found.simple || found.names.some((k) => k.startsWith("$$")) ? null
               : kind == "text" ? [{ member: ".nodeValue", code: `$$str(${code})` }]
               : found.literal && properties(code);

    plan = null;
    if (list) {
        const parts = list.map((part) => ({
            member: part.member || `[${JSON.stringify(part.name)}]`,
            code: part.code,
            names: freeNames(kind == "text" ? code : part.code)
        }));

        if (parts.every((part) => part.names)) {
            for (const part of parts) part.names = part.names.names;
            plan = { id: s_Plans.size, kind, names: found.names, parts };
        }
    }
    s_Plans.set(key, plan);

    return plan;
}

const s_Functions = new Map();

function compiled(key, params, source) {
    let fn = s_Functions.get(key);

    if (!fn) {
        s_Functions.set(key, fn = new Function(...params, source()));
    }

    return fn;
}

/* The names, read once from what has them ($$n: see resolve()) */
const reads = (names) => (names.length ? `var ${names.join(", ")};\n` : "") + names.map((k, i) =>
    `$$v = $$n.holders[${i}].${k}; ${k} = $$v === $$n.refs[${i}] ? $$v.value : $$v === $$n.plain[${i}] ? $$v : $$unref($$v);`).join("\n");

/* What is in an object can have changed, but in a frozen one */
const give = (target, last) =>
    `if ($$v !== ${last} || (typeof $$v == "object" && !Object.isFrozen($$v))) ${target} = ${last} = $$v;`;

const isNoRef = Symbol("NoRef");

/* Where |names| are for |scope|, null when one is nowhere */
function resolve(names, scope) {
    const holders = [], refs = [], plain = [];

    for (const k of names) {
        const holder = scope.find(k) || (k in globalThis ? globalThis : null);

        if (!holder) {
            return null;
        }

        const value = holder[k], isRef = R.isRef(value);

        holders.push(holder);
        refs.push(isRef ? value : isNoRef);
        plain.push(isRef ? isNoRef : value);
    }

    return { holders, refs, plain };
}

const targetOf = (kind, el) => kind == "text" ? el : el.style;

/* }}} */
/* {{{ The template of a component */

/* fn(targets, last, names, unref, str) for the bindings |plans|, one after the other */
function compileAll(plans, names) {
    return compiled(plans.map((plan) => plan.id).join(), ["$$t", "$$l", "$$n", "$$unref", "$$str"], () => {
        let at = 0;

        Blocks.stats.components++;
        return "var $$v;\n" + reads(names) + "\n" + plans.map((plan, i) => plan.parts.map((part) =>
            `$$v = (${part.code}\n);\n${give(`$$t[${i}]${part.member}`, `$$l[${at++}]`)}`).join("\n")).join("\n");
    });
}

const namesOf = (plans) => Array.from(new Set(plans.flatMap((plan) => plan.names)));

/* What the binding of an element that is gone gives its values to */
const s_Nowhere = {};

class ComponentBlock {
    constructor(scope) {
        this.scope    = scope;
        this.items    = [];         /* { el, code, plan } */
        this.targets  = [];
        this.last     = [];
        this.bindings = 0;          /* Those that aren't stopped */
        this.sub      = null;
        this.effects  = null;       /* Once it gave up: the effect of each item */
    }

    /* Gives |el| its values, false when that has to be seen by an effect */
    add(el, code, plan) {
        const names = resolve(plan.names, this.scope), target = targetOf(plan.kind, el), last = [];

        if (!names) {
            return false;
        }
        try {
            R.untrack(() => compileAll([plan], plan.names)([target], last, names, R.unref, String));
        } catch (e) {
            return false;
        }

        const at = this.items.length;

        this.items.push({ el, code, plan });
        this.targets.push(target);
        this.last.push(...last);
        this.bindings++;
        R.onScopeDispose(() => this.drop(at));

        return true;
    }

    /* The template is made: from now on its bindings are followed */
    follow() {
        const plans = this.items.map((item) => item.plan), all = namesOf(plans);
        const names = resolve(all, this.scope), fn = compileAll(plans, all);

        if (!this.bindings) {
            return;
        }
        this.sub = new R._Block(() => fn(this.targets, this.last, names, R.unref, String), MOST_SOURCES, () => this.giveUp());
        this.sub.run();
    }

    giveUp() {
        Blocks.stats.gaveUp++;
        this.effects = this.items.map(({ el, code, plan }, at) =>
            this.targets[at] === s_Nowhere ? null : R._followAlone(Blocks.effectOf(plan.kind, el, code, this.scope)));
    }

    drop(at) {
        this.targets[at] = s_Nowhere;
        if (this.effects) {
            if (this.effects[at]) this.effects[at].stop();
        } else if (--this.bindings == 0 && this.sub) {
            this.sub.stop();
        }
    }
}

/* The bindings of a template that is being made, until follow() */
class Gathering {
    constructor() {
        this.blocks = [];
        this.values = 0;        /* Of the last block */
    }

    add(node, kind, el, code, scope) {
        const plan = planOf(kind, code);
        let block  = this.blocks[this.blocks.length - 1];

        if (!plan) {
            return false;
        }
        if (!block || block.scope !== scope || this.values + plan.parts.length > MOST_VALUES) {
            this.blocks.push(block = new ComponentBlock(scope));
            this.values = 0;
        }
        this.values += plan.parts.length;

        return block.add(el, code, plan);
    }

    follow() {
        for (const block of this.blocks) {
            block.follow();
        }
    }
}

/* }}} */
/* {{{ The rows of a n-for */

/* fn(targets, last, columns, some, count, names, unref, str) for one property of the rows; |own| : the names in the columns */
function compileLoop(part, own, shared) {
    const variables = own.filter((k) => part.names.includes(k));

    return compiled(["loop", part.member, part.code, own.join()].join("\u0000"),
        ["$$t", "$$l", "$$c", "$$s", "$$count", "$$n", "$$unref", "$$str"], () => {
            const value = `$$v = (${part.code}\n);`;

            Blocks.stats.tables++;
            return `var $$v, $$k;\n${reads(shared)}
${variables.map((k) => `var ${k}, $$$${k} = $$c[${own.indexOf(k)}];`).join("\n")}
${variables.length ? "" : value}
if ($$s) $$count = $$s.length;
for (var $$i = 0; $$i < $$count; $$i++) {
$$k = $$s ? $$s[$$i] : $$i;
${variables.map((k) => `${k} = $$$${k}[$$k];`).join("\n")}
${variables.length ? value : ""}
${give(`$$t[$$k]${part.member}`, "$$l[$$k]")}
}`;
        });
}

/* One binding of the row of a n-for, for all its rows: what each one has is at the same place in each list */
class RowTable {
    constructor(code, plan, names) {
        this.code    = code;
        this.plan    = plan;
        this.own     = plan.names.filter((k) => names.has(k));
        this.columns = this.own.map(() => []);
        this.targets = [];
        this.cells   = [];
        this.last    = plan.parts.map(() => []);
        this.subs    = null;        /* One per property */
        this.stale   = [];          /* The places whose row changed */
        this.gone    = false;       /* It gave up: each binding has its effect */
    }

    start(scope) {
        this.subs = this.plan.parts.map((part, p) => {
            const shared = part.names.filter((k) => !this.own.includes(k));
            const names = resolve(shared, scope), fn = names && compileLoop(part, this.own, shared), last = this.last[p];

            return fn && new R._Block((some) => fn(this.targets, last, this.columns, some, this.targets.length, names, R.unref, String),
                MOST_SOURCES, () => this.giveUp());
        });
        if (!this.subs.every(Boolean)) {
            this.gone = true;
        }
    }

    add(el, row) {
        if (!this.subs) {
            this.start(row.scope);
        }
        if (this.gone) {
            return false;
        }

        const cell = new RowCell(this, el, row, this.cells.length);

        this.cells.push(cell);
        this.targets.push(targetOf(this.plan.kind, el));
        for (const last of this.last) {
            last.push(isNoRef);
        }
        for (let j = 0; j < this.own.length; j++) {
            this.columns[j].push(row.now[this.own[j]]);
        }
        this.stale.push(cell.at);
        this.follow();
        R.onScopeDispose(cell);
        if (this.own.length) {
            (row.cells || (row.cells = [])).push(cell);
        }

        return true;
    }

    /* The values of the rows that are in |stale| */
    follow() {
        const some = this.stale;

        this.stale = [];
        for (const sub of this.subs) {
            if (this.gone) {
                return;
            }
            sub.some(some);
        }
    }

    giveUp() {
        if (this.gone) {
            return;
        }
        this.gone = true;
        Blocks.stats.gaveUp++;
        for (const sub of this.subs) {
            sub.stop();
        }
        for (const cell of this.cells) {
            cell.effect = R._followAlone(Blocks.effectOf(this.plan.kind, cell.el, this.code, cell.row.scope));
        }
        this.cells = this.targets = this.last = this.columns = null;
    }

    /* The last one takes the place of the one that goes */
    drop(at) {
        const end = this.cells.length - 1, moved = this.cells[end];

        for (const list of [this.cells, this.targets, ...this.last, ...this.columns]) {
            list[at] = list[end];
            list.pop();
        }
        moved.at = at;
        if (end == 0) {
            for (const sub of this.subs) {
                sub.stop();
            }
            this.subs = null;
        }
    }
}

class RowCell {
    constructor(table, el, row, at) {
        this.table  = table;
        this.el     = el;
        this.row    = row;
        this.at     = at;
        this.effect = null;         /* Of a table that gave up */
        this.over   = false;
    }

    stop() {
        if (this.over) {
            return;
        }
        this.over = true;
        if (this.effect) {
            this.effect.stop();
        } else if (!this.table.gone) {
            this.table.drop(this.at);
        }
    }
}

/* The tables of a n-for. The same markup node in each row, and for the branch of a n-if the one it was copied from */
class RowTables {
    constructor(names) {
        this.names = names;         /* A Set : the variables of a row */
        this.nodes = new Map();     /* node -> { kind: its table } */
    }

    add(node, kind, el, code, row) {
        const origin = node.origin || node, plan = planOf(kind, code);
        let tables   = this.nodes.get(origin);

        if (!plan) {
            return false;
        }
        if (!tables) {
            this.nodes.set(origin, tables = { style: null, text: null });
        }

        return (tables[kind] || (tables[kind] = new RowTable(code, plan, this.names))).add(el, row);
    }

    /* The variables of |rows| (row.now) aren't what their bindings were worked out with anymore */
    follow(rows) {
        const tables = [];

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i], cells = row.cells;
            let over = false;

            /* A row is there once per variable that changed, one after the other */
            if (!cells || row === rows[i + 1]) {
                continue;
            }
            for (let c = 0; c < cells.length; c++) {
                const cell = cells[c], table = cell.table;

                if (cell.over || table.gone) {
                    over = over || cell.over;
                    continue;
                }
                for (let j = 0; j < table.own.length; j++) {
                    table.columns[j][cell.at] = row.now[table.own[j]];
                }
                if (table.stale.push(cell.at) == 1) {
                    tables.push(table);
                }
            }
            if (over) {
                row.cells = cells.filter((cell) => !cell.over);
            }
        }
        for (const table of tables) {
            if (!table.gone) table.follow();
        }
    }
}

/* Where the bindings of a row go */
class RowPlace {
    constructor(tables, row) {
        this.tables = tables;
        this.row    = row;
    }

    add(node, kind, el, code, scope) {
        /* The scope of a slot, or of a <script setup> in the row, has other names */
        return scope === this.row.scope && this.tables.add(node, kind, el, code, this.row);
    }
}

/* }}} */

Object.assign(Blocks, { Gathering, RowTables, RowPlace });
