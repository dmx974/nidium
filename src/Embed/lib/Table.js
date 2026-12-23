/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Tables : what an application has a lot of (products, tracks, messages), kept by columns in native memory. They are
    filtered, searched, sorted and summed in C++ on several threads (Core/DataTable.h), and are reactive as a ref is.

        const { defineStore, table } = require("Store");

        const useShop = defineStore("shop", {
            state: () => ({
                products: table({ title: String, price: Number, stock: "int", sold: Boolean }),
                search: ""
            }),
            getters: {
                found: (state) => state.products.view(() => ({
                    where: { title: { contains: state.search }, price: { max: 100 } },
                    sort: "-price"
                }))
            }
        });

        <section n-for="product in store.found.slice(0, 50)" :key="product.$index">{{ product.title }}</section>

    The types : Number (a double), String, Boolean, "float", "int" (32 bits). A cell that isn't given is 0, "" or false.

    A table
        add(row) / add([row...])     the row that was made / the table ; load(rows) replaces them all.
                                     Columns are taken too, faster : add({ title: [...], price: aFloat64Array })
        length, at(i), for..of       a row is an object : row.price, row.price = 3, row.$index, row.remove()
        remove(row, [row...], view)  the ones after move down : a row that was removed has $index -1
        clear()
        view(options or function)    see below
        sum(c), min(c), max(c), average(c)
        column(c), changed(c)        the typed array of a column of numbers, for a loop over all of it : read and write
                                     it, then say it changed. Ask for it again after rows were added

    A view : the rows that match, in order. It's worked out when it's read, again only when a column it asks something
    of changed (or a ref its function read), and never when another one did.
        where : { column: value } or { column: { is, not, min, max, above, below, contains, startsWith } }, all true.
                contains and startsWith don't look at the case. undefined, null, and an empty text to look for, ask
                nothing : where: { title: { contains: search.value } } shows all while the field is empty
        sort  : "price", or "-price" from the greatest. Equal rows keep the order of the table. Texts by their code
                points, whatever the case
        length, at(i), for..of, slice(from, to), rows (their $index, a Uint32Array), sum(c)...

    What follows what : who reads row.price runs again when a cell of that row changes, who reads view.length or goes
    through a view when its rows change, who reads table.sum("price") when the column does.
*/

const R = require("Reactive");

const TYPES = new Map([
    [Number, 0], ["number", 0], ["double", 0], ["float", 1], ["int", 2], [Boolean, 3], ["boolean", 3], ["bool", 3],
    [String, 4], ["string", 4], ["text", 4]
]);
const ARRAYS = [Float64Array, Float32Array, Int32Array, Uint8Array];
const BOOL = 3, TEXT = 4;
const TESTS = { is: 0, not: 1, below: 2, max: 3, above: 4, min: 5, contains: 6, startsWith: 7 };

/* What a table and its views share : rows that are read by their place */
class Rows {
    /* It isn't an object to follow key by key : see reactive() */
    get [R._IS_REACTIVE]() { return true; }

    *[Symbol.iterator]() {
        const rows = this.rows, table = this.table;

        for (let i = 0; i < rows.length; i++) yield table._row(rows[i]);
    }

    slice(from = 0, to = this.length) {
        const rows = this.rows.subarray(from, to), list = new Array(rows.length);

        for (let i = 0; i < rows.length; i++) list[i] = this.table._row(rows[i]);
        return list;
    }

    map(fn) { return Array.from(this, fn); }
    sum(column) { return this._summary(column)[1]; }
    min(column) { return this._summary(column)[2]; }
    max(column) { return this._summary(column)[3]; }

    average(column) {
        const [count, sum] = this._summary(column);
        return count ? sum / count : 0;
    }

    _summary(name) {
        let one = this._sums.get(name);

        if (!one) {
            const column = this.table._column(name);

            this._sums.set(name, one = R.computed(() => {
                this.table._read(column);
                return this.table._native.summary(column.index, this._selected());
            }));
        }
        return one.value;
    }
}

/* What isn't an own property isn't one of the state : nothing goes through it, but R._FOLLOW */
const hide = (object, values) => {
    for (const key of Object.keys(values)) Object.defineProperty(object, key, { value: values[key], writable: true });
};

class Table extends Rows {
    constructor(types) {
        super();

        const columns = Object.keys(types).map((name, index) => {
            const type = TYPES.get(types[name]);

            if (type === undefined) throw new TypeError(`table() : the type of "${name}" is Number, String, Boolean, "float" or "int"`);
            if (/^[_$]/.test(name)) throw new TypeError(`table() : the name of a column doesn't start with ${name[0]} ("${name}")`);
            /* |version| is read by who depends on the column, |stale| : its array was written and C++ doesn't know */
            return { name, index, type, data: type === TEXT ? null : new ARRAYS[type](0), version: R.ref(0), stale: false };
        });

        hide(this, {
            _columns: columns,
            _names: new Map(columns.map((column) => [column.name, column])),
            _native: new DataTable(columns.map((column) => column.type)),
            _length: R.ref(0),
            _room: 0,
            /* The rows that were read, by their place */
            _made: new Map(),
            _sums: new Map(),
            _Row: rowClass(this, columns)
        });
    }

    get table() { return this; }
    get length() { return this._length.value; }

    /* The numbers of all the rows */
    get rows() {
        const rows = new Uint32Array(this.length);
        for (let i = 0; i < rows.length; i++) rows[i] = i;
        return rows;
    }

    *[Symbol.iterator]() {
        for (let i = 0; i < this.length; i++) yield this._row(i);
    }

    at(index) {
        const length = this.length;

        if (index < 0) index += length;
        return index >= 0 && index < length ? this._row(index) : undefined;
    }

    add(rows) {
        const from = this._length.peek();
        const list = Array.isArray(rows) ? rows : null;
        /* Columns are arrays, by their names */
        const lists = !list && this._columns.some(({ name }) => Array.isArray(rows[name]) || ArrayBuffer.isView(rows[name]));
        let count = list ? list.length : 1;

        if (lists) {
            count = 0;
            for (const { name } of this._columns) if (rows[name]) count = Math.max(count, rows[name].length);
        }
        this._resize(from + count);

        for (const column of this._columns) {
            const { name, type, data } = column;

            if (type === TEXT) {
                const texts = lists ? Array.from(rows[name] || []) : (list || [rows]).map((row) => row[name]);

                for (let i = 0; i < texts.length; i++) if (typeof texts[i] != "string") texts[i] = texts[i] == null ? "" : String(texts[i]);
                this._native.setTexts(column.index, from, texts);
            } else if (lists) {
                if (rows[name]) data.set(rows[name], from);
            } else {
                for (let i = 0; i < count; i++) {
                    const value = (list ? list[i] : rows)[name];
                    data[from + i] = type === BOOL ? (value ? 1 : 0) : value === undefined || value === null ? 0 : value;
                }
            }
        }
        this._tellAll();

        return list || lists ? this : this._row(from);
    }

    load(rows) {
        R.batch(() => {
            this.clear();
            this.add(rows);
        });
        return this;
    }

    clear() {
        for (const row of this._made.values()) row._gone();
        this._made.clear();
        this._resize(0);
        this._tellAll();
    }

    remove(rows) {
        const list = rows instanceof Rows ? rows.rows : Array.from(Array.isArray(rows) ? rows : [rows], (row) => row.$index);
        const gone = new Uint8Array(this._length.peek());

        for (const index of list) if (index >= 0) gone[index] = 1;

        const kept = new Uint32Array(gone.reduce((count, one) => count - one, gone.length));

        if (kept.length === gone.length) return;

        /* Where each row that stays goes */
        const to = new Uint32Array(gone.length);
        for (let i = 0, at = 0; i < gone.length; i++) if (!gone[i]) { to[i] = at; kept[at++] = i; }

        this._sync();
        this._native.keep(kept);

        const made = Array.from(this._made);
        this._made.clear();
        for (const [index, row] of made) {
            if (gone[index]) {
                row._gone();
            } else {
                row._move(to[index]);
                this._made.set(to[index], row);
            }
        }
        this._length.value = kept.length;
        this._tellAll();
    }

    column(name) {
        const column = this._column(name);

        if (column.type === TEXT) throw new TypeError(`"${name}" is a column of texts : they are read by the rows`);
        this._read(column);
        this._length.value;
        return column.data.subarray(0, this._length.peek());
    }

    /* Any of the cells of a column that was written through its array */
    changed(name) {
        this._write(this._column(name));
        for (const row of this._made.values()) row._tell();
    }

    view(options = {}) { return new View(this, options); }

    toJSON() {
        const columns = {};
        for (const { name, type, index, data } of this._columns) {
            columns[name] = Array.from({ length: this.length }, type === TEXT ? (_, i) => this._native.text(index, i)
                                                              : type === BOOL ? (_, i) => data[i] === 1 : (_, i) => data[i]);
        }
        return columns;
    }

    /* A deep watch, and what saves a store */
    [R._FOLLOW]() {
        this._length.value;
        for (const column of this._columns) this._read(column);
    }

    _column(name) {
        const column = this._names.get(name);
        if (!column) throw new TypeError(`The table has no column "${name}"`);
        return column;
    }

    _row(index) {
        let row = this._made.get(index);
        if (!row) this._made.set(index, row = new this._Row(index));
        return row;
    }

    _read(column) { column.version.value; }

    _write(column) {
        column.stale = column.type !== TEXT;
        column.version.trigger();
    }

    _tellAll() {
        for (const column of this._columns) this._write(column);
    }

    /* C++ is told once of a column, before it's asked something */
    _sync() {
        for (const column of this._columns) {
            if (column.stale) {
                column.stale = false;
                this._native.changed(column.index);
            }
        }
        return this._native;
    }

    _selected() { this._length.value; this._sync(); return null; }

    _resize(length) {
        if (length > this._room) {
            this._room = Math.max(length, Math.min(this._room * 2, this._room + 1048576), 16);
            for (const column of this._columns) {
                if (column.type !== TEXT) {
                    const data = new ARRAYS[column.type](this._room);
                    data.set(column.data);
                    column.data = data;
                }
            }
        }
        this._native.setLength(length, this._columns.map((column) => column.data));
        this._length.value = length;
    }
}

/* The class of the rows of a table : an accessor per column, over its array */
function rowClass(table, columns) {
    class Row {
        constructor(index) { hide(this, { _index: index, _ref: null }); }

        get [R._IS_REACTIVE]() { return true; }
        get table() { return table; }
        get $index() { this._read(); return this._index; }

        remove() { table.remove(this); }

        toJSON() {
            const row = {};
            for (const { name } of columns) row[name] = this[name];
            return row;
        }

        [R._FOLLOW]() { this._read(); }

        /* One source for the row, made for the first who follows it */
        _read() {
            if (R._isFollowing()) (this._ref || (this._ref = R.ref(0))).value;
        }
        _tell() { if (this._ref) this._ref.trigger(); }
        _move(index) {
            if (index !== this._index) {
                this._index = index;
                this._tell();
            }
        }
        _gone() { this._move(-1); }
    }

    for (const column of columns) {
        const { index, name, type } = column;
        const get = type === TEXT ? function() {
            this._read();
            return this._index < 0 ? "" : table._native.text(index, this._index);
        } : type === BOOL ? function() {
            this._read();
            return column.data[this._index] === 1;
        } : function() {
            this._read();
            return this._index < 0 ? 0 : column.data[this._index];
        };
        const set = type === TEXT ? function(value) {
            value = value === undefined || value === null ? "" : String(value);
            if (this._index < 0 || table._native.text(index, this._index) === value) return;
            table._native.setText(index, this._index, value);
            table._write(column);
            this._tell();
        } : function(value) {
            const data = column.data, at = this._index;
            if (at < 0) return;
            const old = data[at];
            data[at] = type === BOOL ? (value ? 1 : 0) : value;
            if (Object.is(old, data[at])) return;
            table._write(column);
            this._tell();
        };
        Object.defineProperty(Row.prototype, name, { enumerable: true, configurable: true, get, set });
    }

    return Row;
}

class View extends Rows {
    constructor(table, options) {
        super();
        hide(this, {
            table, _sums: new Map(),
            _rows: R.computed(() => this._ask(typeof options == "function" ? options() : R.toValue(options)))
        });
    }

    get rows() { return this._rows.value; }
    get length() { return this._rows.value.length; }

    at(index) {
        const rows = this._rows.value, row = rows[index < 0 ? index + rows.length : index];
        return row === undefined ? undefined : this.table._row(row);
    }

    toJSON() { return this.slice(); }

    [R._FOLLOW]() { this._rows.value; }

    _selected() { return this._rows.value; }

    _ask({ where, sort }) {
        const table = this.table, filters = [];

        table._length.value;
        for (const name of Object.keys(where || {})) {
            const column = table._column(name), asked = R.toValue(where[name]);
            const tests = asked && typeof asked == "object" ? asked : { is: asked };

            for (const key of Object.keys(tests)) {
                const value = R.toValue(tests[key]);

                if (!(key in TESTS)) throw new TypeError(`view() : "${key}" isn't one of ${Object.keys(TESTS).join(", ")}`);
                if (value === undefined || value === null || TESTS[key] >= TESTS.contains && value === "") continue;
                filters.push(column.index, TESTS[key], value);
                table._read(column);
            }
        }

        sort = R.toValue(sort);
        const descending = !!sort && sort[0] === "-";
        const by = sort ? table._column(descending ? sort.slice(1) : sort) : null;
        if (by) table._read(by);

        return table._sync().query(filters, by ? by.index : -1, descending);
    }
}

module.exports = {
    table: (types, rows) => {
        const made = new Table(types);
        if (rows) made.add(rows);
        return made;
    },
    Table
};
