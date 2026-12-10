/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-data-table selectable="true" filters="true" style="width: 900, height: 480"></ui-data-table>

    table.columns = [
        { key: "name",   label: "Name",   width: 180 },                       // text (default)
        { key: "amount", label: "Amount", type: "number", decimals: 2, prefix: "$" },
        { key: "date",   label: "Date",   type: "date" },                     // a Date, a timestamp or an ISO string
        { key: "status", label: "Status", type: "badge",
          colors: { paid: "#22c55e", failed: "#ef4444" } },                   // default : the primary color
        { key: "trend",  label: "Trend",  type: "custom", width: 120,
          paint: (ctx, value, row, x, y, w, h, theme) => { ... } },
        { key: "email",  label: "Email",  value: (row) => row.user.email }    // a computed value
    ];
    table.rows = [ { name, amount, date, status, ... }, ... ];

    A table of any size : one canvas, and only the cells in view are painted
    (100 000 rows scroll like 20). The header (and the filter row) stays on
    top, the first column (and the checkboxes) on the left.

    Sorting : a click on a header sorts by its column (ascending, descending,
    then none), Shift + click adds the column to the sort (multi-sort, the
    order of the clicks is the order of the keys).
    Filters (filters="true") : a click in the filter row edits the filter of
    a column. Text : the rows that contain it (no case). Number and date :
    also ">10", "<= 5", "10..20", "=3" (dates as 2026-12-31).
    Columns : drag the right edge of a header to resize it, drag a header to
    move the column.
    Selection (selectable="true") : the checkbox of a row, Shift + click on a
    checkbox selects the range from the last one, the checkbox of the header
    selects every filtered row (or none). Space toggles the active row,
    Ctrl+A selects everything.
    Keyboard : the arrows move the active cell, Home/End go to the first/last
    column (Ctrl : row), Page Up/Down, Enter emits "activate". Typing starts
    editing the filter of the active column.

    Props : rowHeight (36), selectable, filters, striped, pinFirst (true)
    Read  : view (the rows shown, filtered and sorted), selected (the rows),
            sort ([{ key, dir }]), active ({ row, column }), paintTime
    Methods : export(options) : CSV text of the rows shown ({ selectedOnly,
            separator, header }), setFilter(key, text), setSort([{ key, dir }]),
            select(rows), selectAll(), clearSelection(), scrollToRow(i),
            refresh() (after changing rows in place)
    Hover : the event hover { row } (null when the mouse leaves) and highlight(row) to show a row as hovered.
    Events : sort { sort }, filter { filters, count }, select { rows },
             activate { row, column }, cell { row, column }, resize { key, width },
             reorder { keys }
*/
(function() {
    const CHECK_W = 40, MIN_W = 48, EDGE = 5, BAR = 6;

    /* The mouse events don't tell the modifiers : Shift is followed here */
    let s_Shift = false;
    window.on("keydown", (e) => { if (e.keyCode == 16) s_Shift = true; });
    window.on("keyup", (e) => { if (e.keyCode == 16) s_Shift = false; });
    window.on("blur", () => { s_Shift = false; });

    function dateOf(v) {
        if (v instanceof Date) return v.getTime();
        if (typeof v == "number") return v;
        if (typeof v == "string" && v) {
            /* A day alone is a local day (Date.parse() would take it in UTC) */
            const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/.exec(v);
            if (m) return new Date(+m[1], m[2] - 1, +m[3]).getTime();
            const t = Date.parse(v);
            return isNaN(t) ? NaN : t;
        }
        return NaN;
    }

    function pad(n) { return n < 10 ? "0" + n : "" + n; }

    function formatDate(v) {
        const t = dateOf(v);
        if (isNaN(t)) return v == null ? "" : String(v);
        const d = new Date(t);
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    function formatNumber(v, col) {
        if (v == null || v === "" || isNaN(v)) return v == null ? "" : String(v);
        let s = Number(v).toFixed(col.decimals || 0);
        /* Thousands separators */
        const dot = s.indexOf(".");
        let int = dot < 0 ? s : s.slice(0, dot);
        const frac = dot < 0 ? "" : s.slice(dot);
        const neg = int[0] == "-";
        if (neg) int = int.slice(1);
        if (col.grouping !== false) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        return (neg ? "-" : "") + (col.prefix || "") + int + frac + (col.suffix || "");
    }

    /* A comparison filter : ">10", "<=5", "10..20", "=3" ; null if |text| isn't one */
    function rangeFilter(text, parse) {
        let m = /^\s*(>=|<=|>|<|=)\s*(.+)$/.exec(text);
        if (m) {
            const n = parse(m[2]);
            if (isNaN(n)) return null;
            switch (m[1]) {
                case ">": return (v) => v > n;
                case "<": return (v) => v < n;
                case ">=": return (v) => v >= n;
                case "<=": return (v) => v <= n;
                default: return (v) => v == n;
            }
        }
        m = /^\s*(.+?)\s*\.\.\s*(.+)$/.exec(text);
        if (m) {
            const a = parse(m[1]), b = parse(m[2]);
            if (isNaN(a) || isNaN(b)) return null;
            return (v) => v >= a && v <= b;
        }
        return null;
    }

    function csvField(s, sep) {
        s = s == null ? "" : String(s);
        return /["\n\r]/.test(s) || s.indexOf(sep) >= 0 ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    class DataTable extends UI.Component {
        static get props() {
            return {
                rowHeight:  { type: Number, default: 36 },
                selectable: { type: Boolean },
                filters:    { type: Boolean },
                striped:    { type: Boolean },
                pinFirst:   { type: Boolean, default: true }
            };
        }

        get focusable() { return !this.disabled; }
        get acceptsText() { return !this.disabled; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.overflow = false;
            this._cols = [];
            this._rows = [];
            this._view = new Int32Array(0);
            this._sort = [];
            this._filters = {};
            this._selected = new Set();
            this._anchor = -1;
            this._sx = 0;
            this._sy = 0;
            this._active = { r: -1, c: 0 };
            this._editing = null;      /* the key of the filter being edited */
            this._hover = -1;
            this._fitCache = new Map();
            this._drag = null;
            this.paintTime = 0;
            this.scrollableX = true;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollLeft = 0;
                this.scrollBy(e.relX || 0, e.relY || 0);
            });
            this.on("mousemove", (e) => {
                if (this._drag) return;
                const x = e.layerX, y = e.layerY;
                const hit = this.hitTest(x, y);
                const row = hit.area == "body" ? hit.row : -1;
                if (row !== this._hover) {
                    this._hover = row;
                    this.requestPaint();
                    this.emit("hover", { row: row >= 0 ? this._rows[this._view[row]] : null });
                }
                const cursor = hit.area == "header" && hit.edge ? "ew-resize" : "default";
                if (this.style.cursor !== cursor) this.style.cursor = cursor;
            });
            this.on("mouseleave", () => {
                if (this._hover >= 0) {
                    this._hover = -1;
                    this.requestPaint();
                    this.emit("hover", { row: null });
                }
            });
        }

        /* Highlights a row (an object of rows) as the mouse would, without an event; null clears it */
        highlight(row) {
            const i = row ? this._view.findIndex((k) => this._rows[k] === row) : -1;
            if (i !== this._hover) {
                this._hover = i;
                this.requestPaint();
            }
        }

        /* A size left out gets a default once the table is in the tree (a script sets its style after creating it), unless it is sized otherwise: a percentage ("100%"), flexGrow, alignSelf: "stretch" */
        onload() {
            super.onload();
            this.applyDefaultSize();
        }
        measure() {}
        applyDefaultSize() {
            const s = this.style, grows = s.flexGrow > 0, stretch = s.alignSelf == "stretch";
            if (s.width === undefined || s.width === null || s.width === 0) {
                if (!grows && !stretch) s.width = 800;
            } else if (typeof s.width == "number" && isNaN(s.width)) {
                s.width = 800;
            }
            if (s.height === undefined || s.height === null || s.height === 0) {
                if (!grows) s.height = 420;
            } else if (typeof s.height == "number" && isNaN(s.height)) {
                s.height = 420;
            }
        }

        propChanged(name) {
            if (name == "selectable" || name == "filters" || name == "pinFirst") this.clampScroll();
            this.requestPaint();
        }

        /* {{{ Data */

        get columns() { return this._cols; }
        set columns(list) {
            this._cols = (Array.isArray(list) ? list : []).map((c) => Object.assign({
                type: "text", width: c.type == "number" || c.type == "date" ? 120 : 160
            }, c, { width: Math.max(MIN_W, c.width || (c.type == "number" || c.type == "date" ? 120 : 160)) }));
            this._sort = this._sort.filter((s) => this.col(s.key));
            this._fitCache.clear();
            this.refresh();
        }

        get rows() { return this._rows; }
        set rows(list) {
            this._rows = Array.isArray(list) ? list : [];
            this._selected.clear();
            this._anchor = -1;
            this._sy = 0;
            this.refresh();
        }

        col(key) {
            return this._cols.find((c) => c.key === key);
        }

        valueOf(row, col) {
            return col.value ? col.value(row) : row[col.key];
        }

        /* The text of a cell */
        textOf(row, col) {
            const v = this.valueOf(row, col);
            if (col.format) return col.format(v, row);
            switch (col.type) {
                case "number": return formatNumber(v, col);
                case "date": return formatDate(v);
                case "boolean": return v ? "Yes" : "No";
            }
            return v == null ? "" : String(v);
        }

        get view() {
            const out = new Array(this._view.length);
            for (let i = 0; i < out.length; i++) out[i] = this._rows[this._view[i]];
            return out;
        }

        get rowCount() { return this._view.length; }
        get selected() { return this._rows.filter((r) => this._selected.has(r)); }
        get sort() { return this._sort.map((s) => ({ key: s.key, dir: s.dir })); }
        get active() {
            const r = this._active.r;
            return { row: r >= 0 && r < this._view.length ? this._rows[this._view[r]] : null,
                     column: this._cols[this._active.c] || null, index: r, columnIndex: this._active.c };
        }

        /* Filters, then sorts : the view */
        refresh() {
            const t0 = Date.now();
            const rows = this._rows;
            const tests = [];
            for (const key in this._filters) {
                const text = this._filters[key];
                const col = this.col(key);
                if (!col || !text) continue;
                let range = null;
                if (col.type == "number") range = rangeFilter(text, parseFloat);
                else if (col.type == "date") range = rangeFilter(text, dateOf);
                if (range) {
                    const num = col.type == "date" ? (row) => dateOf(this.valueOf(row, col)) : (row) => Number(this.valueOf(row, col));
                    tests.push((row) => range(num(row)));
                } else {
                    const q = text.toLowerCase();
                    tests.push((row) => this.textOf(row, col).toLowerCase().indexOf(q) >= 0);
                }
            }
            let idx = [];
            if (tests.length) {
                for (let i = 0; i < rows.length; i++) {
                    let ok = true;
                    for (let k = 0; k < tests.length && ok; k++) ok = tests[k](rows[i]);
                    if (ok) idx.push(i);
                }
            } else {
                idx = new Array(rows.length);
                for (let i = 0; i < rows.length; i++) idx[i] = i;
            }
            if (this._sort.length) {
                /* The keys of each sorted column, computed once */
                const keys = this._sort.map((s) => {
                    const col = this.col(s.key);
                    const k = new Array(rows.length);
                    for (const i of idx) {
                        const v = this.valueOf(rows[i], col);
                        k[i] = col.type == "number" ? (v == null || v === "" ? NaN : Number(v))
                             : col.type == "date" ? dateOf(v)
                             : col.sortValue ? col.sortValue(v, rows[i])
                             : v == null ? "" : String(v).toLowerCase();
                    }
                    return { k, dir: s.dir == "desc" ? -1 : 1 };
                });
                idx.sort((a, b) => {
                    for (const s of keys) {
                        const x = s.k[a], y = s.k[b];
                        /* Empty values last, whatever the direction */
                        const xe = x === "" || (typeof x == "number" && isNaN(x));
                        const ye = y === "" || (typeof y == "number" && isNaN(y));
                        if (xe || ye) {
                            if (xe && ye) continue;
                            return xe ? 1 : -1;
                        }
                        if (x < y) return -s.dir;
                        if (x > y) return s.dir;
                    }
                    return a - b;
                });
            }
            this._view = Int32Array.from(idx);
            this.refreshTime = Date.now() - t0;
            if (this._active.r >= this._view.length) this._active.r = this._view.length - 1;
            this.clampScroll();
            this.requestPaint();
        }

        setFilter(key, text) {
            if (text) this._filters[key] = String(text);
            else delete this._filters[key];
            this._sy = 0;
            this.refresh();
            this.emit("filter", { filters: Object.assign({}, this._filters), count: this._view.length });
        }

        get filterValues() { return Object.assign({}, this._filters); }

        setSort(list) {
            this._sort = (list || []).filter((s) => this.col(s.key)).map((s) => ({ key: s.key, dir: s.dir == "desc" ? "desc" : "asc" }));
            this.refresh();
            this.emit("sort", { sort: this.sort });
        }

        /* A click on a header : asc, desc, none ; |add| (Shift) keeps the other keys */
        toggleSort(key, add) {
            const i = this._sort.findIndex((s) => s.key === key);
            const cur = i >= 0 ? this._sort[i].dir : null;
            const next = cur == null ? "asc" : cur == "asc" ? "desc" : null;
            let list = add ? this._sort.slice() : (i >= 0 ? [this._sort[i]] : []);
            const j = list.findIndex((s) => s.key === key);
            if (next) {
                if (j >= 0) list[j] = { key, dir: next };
                else list.push({ key, dir: next });
            } else if (j >= 0) {
                list.splice(j, 1);
            }
            if (!add) list = next ? [{ key, dir: next }] : [];
            this.setSort(list);
        }

        /* }}} */
        /* {{{ Selection */

        isSelected(row) { return this._selected.has(row); }

        select(rows, on = true) {
            for (const r of rows) on ? this._selected.add(r) : this._selected.delete(r);
            this.requestPaint();
            this.emit("select", { rows: this.selected });
        }

        selectAll() {
            for (let i = 0; i < this._view.length; i++) this._selected.add(this._rows[this._view[i]]);
            this.requestPaint();
            this.emit("select", { rows: this.selected });
        }

        clearSelection() {
            this._selected.clear();
            this.requestPaint();
            this.emit("select", { rows: [] });
        }

        /* The checkbox of the row |i| of the view, Shift : the range from the anchor */
        toggleRow(i, range) {
            if (i < 0 || i >= this._view.length) return;
            const row = this._rows[this._view[i]];
            if (range && this._anchor >= 0 && this._anchor < this._view.length) {
                const on = this._selected.has(this._rows[this._view[this._anchor]]);
                const a = Math.min(this._anchor, i), b = Math.max(this._anchor, i);
                for (let k = a; k <= b; k++) {
                    const r = this._rows[this._view[k]];
                    on ? this._selected.add(r) : this._selected.delete(r);
                }
            } else {
                this._selected.has(row) ? this._selected.delete(row) : this._selected.add(row);
                this._anchor = i;
            }
            this.requestPaint();
            this.emit("select", { rows: this.selected });
        }

        /* All the rows of the view selected : 1, some : 0.5, none : 0 */
        allState() {
            if (!this._selected.size || !this._view.length) return 0;
            let n = 0;
            for (let i = 0; i < this._view.length; i++) if (this._selected.has(this._rows[this._view[i]])) n++;
            return n == this._view.length ? 1 : n ? 0.5 : 0;
        }

        /* }}} */
        /* {{{ Geometry */

        get headerHeight() { return 40; }
        get bodyTop() { return this.headerHeight + (this.filters ? 36 : 0); }
        get checkWidth() { return this.selectable ? CHECK_W : 0; }

        /* The width of the left part that doesn't scroll */
        get pinnedWidth() {
            return this.checkWidth + (this.pinFirst && this._cols.length ? this._cols[0].width : 0);
        }

        size() {
            const d = this.getDimensions();
            return { w: d && d.width > 0 ? d.width : Number(this.style.width) || 800,
                     h: d && d.height > 0 ? d.height : Number(this.style.height) || 420 };
        }

        get contentWidth() {
            let w = this.checkWidth;
            for (const c of this._cols) w += c.width;
            return w;
        }

        get maxScrollX() { return Math.max(0, this.contentWidth - this.size().w); }
        get maxScrollY() { return Math.max(0, this._view.length * this.rowHeight - (this.size().h - this.bodyTop)); }
        get scrollX() { return this._sx; }
        get scrollY() { return this._sy; }

        scrollBy(dx, dy) {
            const x = this._sx, y = this._sy;
            this._sx += dx;
            this._sy += dy;
            this.clampScroll();
            if (x !== this._sx || y !== this._sy) {
                this._barShown = Date.now();
                this.requestPaint();
                clearTimeout(this._barTimer);
                this._barTimer = setTimeout(() => this.requestPaint(), 950);
            }
        }

        scrollTo(x, y) {
            this._sx = x;
            this._sy = y;
            this.clampScroll();
            this.requestPaint();
        }

        scrollToRow(i) {
            const rh = this.rowHeight, h = this.size().h - this.bodyTop;
            if (i * rh < this._sy) this._sy = i * rh;
            else if ((i + 1) * rh > this._sy + h) this._sy = (i + 1) * rh - h;
            this.clampScroll();
            this.requestPaint();
        }

        clampScroll() {
            this._sx = Math.max(0, Math.min(this._sx, this.maxScrollX));
            this._sy = Math.max(0, Math.min(this._sy, this.maxScrollY));
        }

        /* Where the column |c| is drawn : { x, w, pinned } */
        colRect(c) {
            const pinned = this.pinFirst && c == 0;
            let x = this.checkWidth;
            for (let i = 0; i < c; i++) x += this._cols[i].width;
            return { x: pinned ? x : x - this._sx, w: this._cols[c].width, pinned };
        }

        colAt(x) {
            if (x < this.checkWidth) return -1;
            if (this.pinFirst && this._cols.length && x < this.pinnedWidth) return 0;
            for (let c = this.pinFirst ? 1 : 0; c < this._cols.length; c++) {
                const r = this.colRect(c);
                if (x >= r.x && x < r.x + r.w) return c;
            }
            return -2;
        }

        hitTest(x, y) {
            const { w, h } = this.size();
            const vbar = this.maxScrollY > 0 && x >= w - BAR - 6 && y >= this.bodyTop;
            const hbar = this.maxScrollX > 0 && y >= h - BAR - 6 && x >= this.pinnedWidth;
            if (vbar) return { area: "vbar" };
            if (hbar) return { area: "hbar" };
            const c = this.colAt(x);
            if (y < this.headerHeight) {
                /* The right edge of a column resizes it (not one hidden under the pinned part) */
                let edge = -1;
                for (let i = 0; i < this._cols.length; i++) {
                    const r = this.colRect(i);
                    if (!r.pinned && r.x + r.w <= this.pinnedWidth) continue;
                    if (Math.abs(x - (r.x + r.w)) <= EDGE) edge = i;
                }
                return { area: "header", col: c, edge: edge >= 0, edgeCol: edge, check: x < this.checkWidth };
            }
            if (y < this.bodyTop) return { area: "filter", col: c };
            const row = Math.floor((y - this.bodyTop + this._sy) / this.rowHeight);
            if (row < 0 || row >= this._view.length) return { area: "empty", col: c };
            return { area: "body", row, col: c, check: x < this.checkWidth };
        }

        /* }}} */
        /* {{{ Mouse */

        onPress() {}

        onPointerDown(e) {
            const x = e.layerX, y = e.layerY;
            const hit = this.hitTest(x, y);
            const shift = !!(e.shiftKey || s_Shift);
            this._drag = null;
            switch (hit.area) {
                case "vbar": case "hbar": {
                    const { w, h } = this.size();
                    const vertical = hit.area == "vbar";
                    const track = vertical ? h - this.bodyTop : w - this.pinnedWidth;
                    const content = vertical ? this._view.length * this.rowHeight : this.contentWidth - this.pinnedWidth;
                    const thumb = Math.max(24, track * track / Math.max(1, content));
                    const max = vertical ? this.maxScrollY : this.maxScrollX;
                    const pos = vertical ? y - this.bodyTop : x - this.pinnedWidth;
                    const at = (vertical ? this._sy : this._sx) / Math.max(1, max) * (track - thumb);
                    if (pos < at || pos > at + thumb) {
                        const v = (pos - thumb / 2) / Math.max(1, track - thumb) * max;
                        vertical ? this.scrollTo(this._sx, v) : this.scrollTo(v, this._sy);
                    }
                    const from = vertical ? this._sy : this._sx, ratio = max / Math.max(1, track - thumb);
                    this._drag = { kind: "bar", move: (dx, dy) => {
                        this._barShown = Date.now();
                        vertical ? this.scrollTo(this._sx, from + dy * ratio) : this.scrollTo(from + dx * ratio, this._sy);
                    } };
                    return;
                }
                case "header":
                    if (hit.edge) {
                        const col = this._cols[hit.edgeCol], from = col.width;
                        this._drag = { kind: "resize", col, move: (dx) => {
                            col.width = Math.max(MIN_W, Math.round(from + dx));
                            this._fitCache.clear();
                            this.clampScroll();
                            this.requestPaint();
                        } };
                        return;
                    }
                    if (hit.check) {
                        this.allState() == 1 ? this.clearSelection() : this.selectAll();
                        return;
                    }
                    if (hit.col >= 0) {
                        this._drag = { kind: "header", col: hit.col, x, moved: false, shift };
                    }
                    return;
                case "filter":
                    if (hit.col >= 0) this.editFilter(this._cols[hit.col].key);
                    return;
                case "body":
                    this._editing = null;
                    if (hit.check) {
                        this.toggleRow(hit.row, shift);
                    } else {
                        this.setActive(hit.row, hit.col >= 0 ? hit.col : this._active.c);
                        /* A second press on the same cell : activate */
                        const now = Date.now();
                        if (this._lastPress && this._lastPress.r == hit.row && this._lastPress.c == hit.col && now - this._lastPress.t < 400) {
                            this.emit("activate", { row: this._rows[this._view[hit.row]], column: this._cols[hit.col] });
                            this._lastPress = null;
                        } else {
                            this._lastPress = { r: hit.row, c: hit.col, t: now };
                        }
                    }
                    return;
            }
        }

        onPointerMove(dx, dy, e) {
            const d = this._drag;
            if (!d) return;
            if (d.move) return d.move(dx, dy);
            if (d.kind == "header") {
                if (!d.moved && Math.abs(dx) < 5) return;
                d.moved = true;
                d.dx = dx;
                /* Where the column would go */
                const cx = d.x + dx;
                let target = this.colAt(Math.max(this.checkWidth, Math.min(cx, this.size().w - 1)));
                if (target == -2) target = this._cols.length - 1;
                d.target = Math.max(0, target);
                this.requestPaint();
            }
        }

        onPointerUp(dx, dy, e) {
            const d = this._drag;
            this._drag = null;
            if (!d) return;
            if (d.kind == "header") {
                if (!d.moved) {
                    const col = this._cols[d.col];
                    if (col.sortable !== false) this.toggleSort(col.key, d.shift);
                } else if (d.target !== undefined && d.target !== d.col) {
                    this.moveColumn(d.col, d.target);
                }
                this.requestPaint();
            } else if (d.kind == "resize") {
                this.emit("resize", { key: d.col.key, width: d.col.width });
            }
        }

        moveColumn(from, to) {
            const [c] = this._cols.splice(from, 1);
            this._cols.splice(to, 0, c);
            if (this._active.c == from) this._active.c = to;
            this.clampScroll();
            this.requestPaint();
            this.emit("reorder", { keys: this._cols.map((c) => c.key) });
        }

        /* }}} */
        /* {{{ Keyboard */

        editFilter(key) {
            if (!this.filters) return;
            this._editing = key;
            UI.focus(this);
            this._blink = Date.now();
            this.requestPaint();
        }

        setActive(r, c) {
            const n = this._view.length;
            r = Math.max(0, Math.min(n - 1, r));
            c = Math.max(0, Math.min(this._cols.length - 1, c));
            const changed = r !== this._active.r || c !== this._active.c;
            this._active = { r, c };
            if (n) this.scrollToRow(r);
            /* The column in view */
            const rect = this.colRect(c);
            const { w } = this.size();
            const right = w - (this.maxScrollY > 0 ? BAR + 6 : 0);
            if (!rect.pinned) {
                if (rect.x < this.pinnedWidth) this._sx -= this.pinnedWidth - rect.x;
                else if (rect.x + rect.w > right) this._sx += rect.x + rect.w - right;
                this.clampScroll();
            }
            this.requestPaint();
            if (changed && n) this.emit("cell", this.active);
        }

        onText(text) {
            if (!this.filters) return;
            if (!this._editing) {
                if (!text || text == " ") return;
                const col = this._cols[this._active.c];
                if (!col) return;
                this._editing = col.key;
                this.setFilter(col.key, text);
                return;
            }
            this.setFilter(this._editing, (this._filters[this._editing] || "") + text);
            this._blink = Date.now();
        }

        onKeyDown(e) {
            const k = e.keyCode, ctrl = !!(e.ctrlKey || e.metaKey);
            if (this._editing) {
                const cur = this._filters[this._editing] || "";
                switch (k) {
                    case 8: this.setFilter(this._editing, cur.slice(0, -1)); return;
                    case 27: /* Escape : clears it, then leaves */
                        if (cur) this.setFilter(this._editing, "");
                        else this._editing = null;
                        this.requestPaint();
                        return;
                    case 13: case 40: this._editing = null; this.requestPaint(); return;
                    case 37: case 39: {
                        /* The filter of the next column */
                        const i = this._cols.findIndex((c) => c.key === this._editing) + (k == 39 ? 1 : -1);
                        if (i >= 0 && i < this._cols.length) this._editing = this._cols[i].key;
                        this.requestPaint();
                        return;
                    }
                }
                if (k == 32 || (k >= 48 && k <= 90 && !ctrl)) return;
                return super.onKeyDown(e);
            }
            const a = this._active, n = this._view.length;
            const page = Math.max(1, Math.floor((this.size().h - this.bodyTop) / this.rowHeight) - 1);
            const r = a.r < 0 ? 0 : a.r;
            switch (k) {
                case 40: return this.setActive(a.r < 0 ? 0 : r + 1, a.c);
                case 38: return this.setActive(r - 1, a.c);
                case 39: return this.setActive(r, a.c + 1);
                case 37: return this.setActive(r, a.c - 1);
                case 34: return this.setActive(r + page, a.c);
                case 33: return this.setActive(r - page, a.c);
                case 36: return ctrl ? this.setActive(0, a.c) : this.setActive(r, 0);
                case 35: return ctrl ? this.setActive(n - 1, a.c) : this.setActive(r, this._cols.length - 1);
                case 32:
                    if (this.selectable && a.r >= 0) this.toggleRow(a.r, !!e.shiftKey);
                    return;
                case 13:
                    if (a.r >= 0 && n) this.emit("activate", this.active);
                    return;
                case 65:
                    if (ctrl && this.selectable) return this.selectAll();
                    break;
                case 70: /* Ctrl+F : the filter of the active column */
                    if (ctrl && this.filters && this._cols[a.c]) return this.editFilter(this._cols[a.c].key);
                    break;
            }
            super.onKeyDown(e);
        }

        onFocus() { this.requestPaint(); }
        onBlur() {
            this._editing = null;
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Export */

        export(options = {}) {
            const sep = options.separator || ",";
            const cols = this._cols.filter((c) => c.type != "custom" || c.exportValue);
            const lines = [];
            if (options.header !== false) lines.push(cols.map((c) => csvField(c.label || c.key, sep)).join(sep));
            for (let i = 0; i < this._view.length; i++) {
                const row = this._rows[this._view[i]];
                if (options.selectedOnly && !this._selected.has(row)) continue;
                lines.push(cols.map((c) => {
                    if (c.exportValue) return csvField(c.exportValue(this.valueOf(row, c), row), sep);
                    const v = this.valueOf(row, c);
                    /* Raw numbers and ISO dates : what a spreadsheet reads */
                    if (c.type == "number") return csvField(v == null ? "" : v, sep);
                    if (c.type == "date") return csvField(formatDate(v), sep);
                    return csvField(this.textOf(row, c), sep);
                }).join(sep));
            }
            return lines.join("\n") + "\n";
        }

        /* }}} */
        /* {{{ Painting */

        fit(ctx, text, width) {
            if (width <= 0) return "";
            const key = width + "|" + text;
            let s = this._fitCache.get(key);
            if (s !== undefined) return s;
            if (ctx.measureText(text).width <= width) {
                s = text;
            } else {
                let lo = 0, hi = text.length;
                while (lo < hi) {
                    const mid = (lo + hi + 1) >> 1;
                    if (ctx.measureText(text.slice(0, mid) + "…").width <= width) lo = mid;
                    else hi = mid - 1;
                }
                s = text.slice(0, lo) + "…";
            }
            if (this._fitCache.size > 20000) this._fitCache.clear();
            this._fitCache.set(key, s);
            return s;
        }

        paintCheck(ctx, x, y, state, t) {
            const s = 16;
            if (state > 0) {
                ctx.fillStyle = t.primary;
                ctx.fillRect(x, y, s, s, 4);
                ctx.strokeStyle = t.primaryForeground;
                ctx.lineWidth = 2;
                ctx.beginPath();
                if (state == 1) {
                    ctx.moveTo(x + 4, y + 8.5);
                    ctx.lineTo(x + 7, y + 11.5);
                    ctx.lineTo(x + 12.5, y + 5);
                } else {
                    ctx.moveTo(x + 4.5, y + 8);
                    ctx.lineTo(x + 11.5, y + 8);
                }
                ctx.stroke();
            } else {
                ctx.strokeStyle = t.input;
                ctx.lineWidth = 1.5;
                ctx.strokeRect(x + 0.75, y + 0.75, s - 1.5, s - 1.5, 4);
            }
        }

        paintCell(ctx, row, col, x, y, w, h, t) {
            const pad = 12;
            if (col.type == "custom" && col.paint) {
                ctx.save();
                col.paint(ctx, this.valueOf(row, col), row, x, y, w, h, t);
                ctx.restore();
                UI.setFont(ctx, this._font);
                ctx.textBaseline = "middle";
                return;
            }
            const text = this.textOf(row, col);
            if (!text) return;
            const cy = y + h / 2 + 1;
            if (col.type == "badge") {
                const color = (col.colors && col.colors[this.valueOf(row, col)]) || t.primary;
                UI.setFont(ctx, this._small);
                const label = this.fit(ctx, text, w - pad * 2 - 16);
                const tw = ctx.measureText(label).width;
                ctx.fillStyle = UI.mix(color, t.background, 0.8);
                ctx.fillRect(x + pad, cy - 11, tw + 16, 21, 10.5);
                ctx.fillStyle = color;
                ctx.fillText(label, x + pad + 8, cy);
                UI.setFont(ctx, this._font);
                return;
            }
            ctx.fillStyle = t.foreground;
            const right = col.align == "right" || (col.type == "number" && col.align != "left");
            const label = this.fit(ctx, text, w - pad * 2);
            if (right) {
                ctx.fillText(label, x + w - pad - ctx.measureText(label).width, cy);
            } else {
                if (col.type == "date") ctx.fillStyle = t.foreground;
                ctx.fillText(label, x + pad, cy);
            }
        }

        paint(ctx, w, h) {
            const t0 = Date.now();
            const t = UI.theme, rh = this.rowHeight;
            this._font = { fontSize: 13, fontFamily: t.fontFamily };
            this._small = { fontSize: 12, fontFamily: t.fontFamilyStrong };
            const top = this.bodyTop, hh = this.headerHeight;
            const pw = this.pinnedWidth, cw = this.checkWidth;
            const cols = this._cols;
            const n = this._view.length;
            const first = Math.max(0, Math.floor(this._sy / rh));
            const last = Math.min(n - 1, Math.floor((this._sy + h - top) / rh));
            const sel = this._selected;
            const active = this._active;

            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, w, h);
            ctx.clip();
            UI.setFont(ctx, this._font);
            ctx.textBaseline = "middle";

            /* The visible columns (the scrolled ones) */
            const visible = [];
            for (let c = this.pinFirst ? 1 : 0; c < cols.length; c++) {
                const r = this.colRect(c);
                if (r.x + r.w > pw && r.x < w) visible.push([c, r]);
            }
            const pinnedCol = this.pinFirst && cols.length ? [0, this.colRect(0)] : null;

            /* {{{ Rows */
            const rowBg = (i, y) => {
                const row = this._rows[this._view[i]];
                let bg = null;
                if (sel.has(row)) bg = UI.mix(t.primary, t.card, 0.82);
                else if (i === this._hover) bg = UI.mix(t.accent, t.card, 0.4);
                else if (this.striped && i % 2) bg = UI.mix(t.muted, t.card, 0.4);
                return bg;
            };
            ctx.save();
            ctx.beginPath();
            ctx.rect(pw, top, w - pw, h - top);
            ctx.clip();
            for (let i = first; i <= last; i++) {
                const y = top + i * rh - this._sy;
                const bg = rowBg(i, y);
                if (bg) {
                    ctx.fillStyle = bg;
                    ctx.fillRect(pw, y, w - pw, rh);
                }
                const row = this._rows[this._view[i]];
                for (const [c, r] of visible) this.paintCell(ctx, row, cols[c], r.x, y, r.w, rh, t);
                ctx.fillStyle = t.border;
                ctx.fillRect(pw, y + rh - 1, w - pw, 1);
            }
            ctx.restore();

            /* The pinned part : checkboxes and the first column */
            if (pw > 0) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, top, pw, h - top);
                ctx.clip();
                ctx.fillStyle = t.card;
                ctx.fillRect(0, top, pw, h - top);
                for (let i = first; i <= last; i++) {
                    const y = top + i * rh - this._sy;
                    const row = this._rows[this._view[i]];
                    const bg = rowBg(i, y);
                    if (bg) {
                        ctx.fillStyle = bg;
                        ctx.fillRect(0, y, pw, rh);
                    }
                    if (cw) this.paintCheck(ctx, 12, y + (rh - 16) / 2, sel.has(row) ? 1 : 0, t);
                    if (pinnedCol) this.paintCell(ctx, row, cols[0], pinnedCol[1].x, y, pinnedCol[1].w, rh, t);
                    ctx.fillStyle = t.border;
                    ctx.fillRect(0, y + rh - 1, pw, 1);
                }
                ctx.restore();
                if (this._sx > 0) {
                    /* The shadow of the pinned part over the scrolled one */
                    ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
                    ctx.fillRect(pw, 0, 3, h);
                }
                ctx.fillStyle = t.border;
                ctx.fillRect(pw - 1, 0, 1, h);
            }

            /* The active cell */
            if (this.focused && !this._editing && active.r >= first && active.r <= last && cols[active.c]) {
                const r = this.colRect(active.c);
                const y = top + active.r * rh - this._sy;
                ctx.save();
                ctx.beginPath();
                ctx.rect(r.pinned ? 0 : pw, top, w, h - top);
                ctx.clip();
                ctx.strokeStyle = t.ring;
                ctx.lineWidth = 2;
                ctx.strokeRect(r.x + 1, y + 1, r.w - 2, rh - 2, 4);
                ctx.restore();
            }

            if (!n) {
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this._rows.length ? "No row matches the filters" : "No rows", pw + 16, top + rh / 2 + 1);
            }
            /* }}} */
            /* {{{ Header and filters */
            const paintHead = (c, r) => {
                const col = cols[c];
                const s = this._sort.findIndex((x) => x.key === col.key);
                UI.setFont(ctx, this._small);
                ctx.fillStyle = s >= 0 ? t.foreground : t.mutedForeground;
                const right = col.type == "number" && col.align != "left";
                const arrowW = s >= 0 ? (this._sort.length > 1 ? 24 : 14) : 0;
                const label = this.fit(ctx, col.label || col.key, r.w - 24 - arrowW);
                const lw = ctx.measureText(label).width;
                const lx = right ? r.x + r.w - 12 - lw : r.x + 12;
                ctx.fillText(label, lx, hh / 2 + 1);
                if (s >= 0) {
                    /* The arrow of the direction, and the rank of the key */
                    const ax = right ? lx - arrowW + 2 : lx + lw + 6, ay = hh / 2 + 1;
                    ctx.strokeStyle = t.foreground;
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    const up = this._sort[s].dir == "asc";
                    ctx.moveTo(ax, ay + (up ? 2 : -2));
                    ctx.lineTo(ax + 4, ay + (up ? -3 : 3));
                    ctx.lineTo(ax + 8, ay + (up ? 2 : -2));
                    ctx.stroke();
                    if (this._sort.length > 1) {
                        UI.setFont(ctx, { fontSize: 10, fontFamily: t.fontFamilyStrong });
                        ctx.fillStyle = t.mutedForeground;
                        ctx.fillText(String(s + 1), ax + 11, ay);
                    }
                }
                ctx.fillStyle = t.border;
                ctx.fillRect(r.x + r.w - 1, 10, 1, hh - 20);
                if (this.filters) {
                    const fx = r.x + 6, fy = hh + 4, fw = r.w - 12, fh = 28;
                    const editing = this._editing === col.key && this.focused;
                    const text = this._filters[col.key] || "";
                    ctx.fillStyle = t.background;
                    ctx.fillRect(fx, fy, fw, fh, 6);
                    ctx.strokeStyle = editing ? t.ring : t.border;
                    ctx.lineWidth = editing ? 1.5 : 1;
                    ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1, 6);
                    UI.setFont(ctx, this._font);
                    if (text) {
                        ctx.fillStyle = t.foreground;
                        const shown = this.fit(ctx, text, fw - 20);
                        ctx.fillText(shown, fx + 8, fy + fh / 2 + 1);
                        if (editing) this.paintCaret(ctx, fx + 9 + ctx.measureText(shown).width, fy + 7, t);
                    } else {
                        ctx.fillStyle = t.mutedForeground;
                        ctx.globalAlpha = 0.6;
                        ctx.fillText(this.fit(ctx, col.type == "number" || col.type == "date" ? "> < .." : "Filter", fw - 16), fx + 8, fy + fh / 2 + 1);
                        ctx.globalAlpha = 1;
                        if (editing) this.paintCaret(ctx, fx + 8, fy + 7, t);
                    }
                }
            };
            ctx.fillStyle = UI.mix(t.muted, t.card, 0.3);
            ctx.fillRect(0, 0, w, top);
            ctx.save();
            ctx.beginPath();
            ctx.rect(pw, 0, w - pw, top);
            ctx.clip();
            for (const [c, r] of visible) paintHead(c, r);
            ctx.restore();
            if (pw > 0) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, pw, top);
                ctx.clip();
                ctx.fillStyle = UI.mix(t.muted, t.card, 0.3);
                ctx.fillRect(0, 0, pw, top);
                if (cw) this.paintCheck(ctx, 12, (hh - 16) / 2, this.allState(), t);
                if (pinnedCol) paintHead(0, pinnedCol[1]);
                ctx.restore();
                ctx.fillStyle = t.border;
                ctx.fillRect(pw - 1, 0, 1, top);
            }
            ctx.fillStyle = t.border;
            ctx.fillRect(0, top - 1, w, 1);
            if (this.filters) ctx.fillRect(0, hh - 1, w, 1);

            /* The column being moved */
            const d = this._drag;
            if (d && d.kind == "header" && d.moved) {
                const r = this.colRect(d.col);
                const gx = r.x + d.dx;
                ctx.globalAlpha = 0.85;
                ctx.fillStyle = t.popover;
                ctx.fillRect(gx, 2, r.w, h - 4, 6);
                ctx.strokeStyle = t.ring;
                ctx.lineWidth = 1.5;
                ctx.strokeRect(gx, 2, r.w, h - 4, 6);
                UI.setFont(ctx, this._small);
                ctx.fillStyle = t.foreground;
                ctx.fillText(this.fit(ctx, cols[d.col].label || cols[d.col].key, r.w - 24), gx + 12, hh / 2 + 1);
                ctx.globalAlpha = 1;
                if (d.target !== undefined && d.target !== d.col) {
                    const tr = this.colRect(d.target);
                    const lx = d.target > d.col ? tr.x + tr.w : tr.x;
                    ctx.fillStyle = t.primary;
                    ctx.fillRect(lx - 1, 0, 3, h);
                }
            }
            /* }}} */
            /* {{{ Scroll bars */
            const showBars = this.hovered || Date.now() - (this._barShown || 0) < 900 || (d && d.kind == "bar");
            ctx.fillStyle = t.mutedForeground;
            ctx.globalAlpha = showBars ? 0.55 : 0.22;
            if (this.maxScrollY > 0) {
                const track = h - top, content = n * rh;
                const thumb = Math.max(24, track * track / content);
                const y = top + this._sy / this.maxScrollY * (track - thumb);
                ctx.fillRect(w - BAR - 3, y + 2, BAR, thumb - 4, BAR / 2);
            }
            if (this.maxScrollX > 0) {
                const track = w - pw, content = this.contentWidth - pw;
                const thumb = Math.max(24, track * track / content);
                const x = pw + this._sx / this.maxScrollX * (track - thumb);
                ctx.fillRect(x + 2, h - BAR - 3, thumb - 4, BAR, BAR / 2);
            }
            ctx.globalAlpha = 1;
            /* }}} */
            ctx.restore();
            ctx.strokeStyle = this.focused ? t.ring : t.border;
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
            this.paintTime = Date.now() - t0;
            this.paintedRows = Math.max(0, last - first + 1);
            this.paintedColumns = visible.length + (pinnedCol ? 1 : 0);
        }

        paintCaret(ctx, x, y, t) {
            const on = Math.floor((Date.now() - (this._blink || 0)) / 530) % 2 == 0;
            clearTimeout(this._caretTimer);
            this._caretTimer = setTimeout(() => this.requestPaint(), 530 - (Date.now() - (this._blink || 0)) % 530 + 5);
            if (!on) return;
            ctx.fillStyle = t.foreground;
            ctx.fillRect(x, y, 1.5, 14);
        }

        /* }}} */
    }

    UI.define("data-table", DataTable);
})();
