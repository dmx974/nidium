/*
    Ledger, a spreadsheet: the model (sparse cells, formulas, dependency graph),
    the store and the grid, one canvas that paints only the visible cells.
*/
{
    const Elements = require("Elements");

    const ROWS = 100000, COLS = 26;
    const RH = 26, HH = 28, RW = 60, DEFW = 104;
    const colName = (c) => String.fromCharCode(65 + c);
    const addr = (r, c) => colName(c) + (r + 1);
    const KEY = (r, c) => r * 32 + c;
    const KR = (k) => k >> 5, KC = (k) => k & 31;
    const ERRORS = new Set(["#CYCLE", "#ERROR", "#DIV/0!", "#VALUE!", "#NAME?"]);
    const isErr = (v) => typeof v == "string" && ERRORS.has(v);

    /* ------------------------------------------------------------ parser */

    function tokenize(src) {
        const out = [];
        const re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|(\$?[A-Za-z]+\$?\d+|[A-Za-z_][A-Za-z0-9_.]*)|(<>|<=|>=|[-+*\/^&%=<>(),:]))/y;
        let pos = 0;
        while (pos < src.length) {
            re.lastIndex = pos;
            const m = re.exec(src);
            if (!m) {
                if (/^\s*$/.test(src.slice(pos))) break;
                throw new Error("token");
            }
            pos = re.lastIndex;
            if (m[1] !== undefined) out.push({ t: "num", v: parseFloat(m[1]) });
            else if (m[2] !== undefined) out.push({ t: "str", v: m[2].replace(/""/g, '"') });
            else if (m[3] !== undefined) out.push({ t: "name", v: m[3].replace(/\$/g, "").toUpperCase() });
            else out.push({ t: "op", v: m[4] });
        }
        return out;
    }

    const parseRef = (s) => {
        const m = /^([A-Z]{1,2})(\d+)$/.exec(s);
        if (!m) return null;
        let c = 0;
        for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
        c -= 1;
        const r = parseInt(m[2], 10) - 1;
        return c < COLS && r >= 0 && r < ROWS ? { r, c } : null;
    };

    const toNum = (v) => {
        if (typeof v == "number") return v;
        if (v === "" || v === undefined || v === null) return 0;
        if (isErr(v)) return v;
        if (typeof v == "boolean") return v ? 1 : 0;
        const n = Number(v);
        return isNaN(n) ? "#VALUE!" : n;
    };

    /* Compiles a formula (without the =) to { fn(model), refs: [keys], ranges: [[r1, c1, r2, c2]] } */
    function compile(src) {
        const tk = tokenize(src);
        let i = 0;
        const refs = [], ranges = [];
        const peek = () => tk[i], next = () => tk[i++];
        const isOp = (v) => tk[i] && tk[i].t == "op" && tk[i].v == v;

        const binary = (sub, ops) => () => {
            let left = sub();
            while (tk[i] && tk[i].t == "op" && ops[tk[i].v]) {
                const f = ops[next().v], l = left, r = sub();
                left = (m) => f(l(m), r(m));
            }
            return left;
        };
        const arith = (f) => (a, b) => {
            a = toNum(a); b = toNum(b);
            if (isErr(a)) return a;
            if (isErr(b)) return b;
            return f(a, b);
        };
        const cmpv = (f) => (a, b) => {
            if (isErr(a)) return a;
            if (isErr(b)) return b;
            if (typeof a == "string" || typeof b == "string") { a = String(a).toLowerCase(); b = String(b).toLowerCase(); }
            return f(a, b) ? 1 : 0;
        };

        function primary() {
            const t = next();
            if (!t) throw new Error("end");
            if (t.t == "num") return () => t.v;
            if (t.t == "str") return () => t.v;
            if (t.t == "op" && t.v == "(") {
                const e = expr();
                if (!isOp(")")) throw new Error(")");
                next();
                return e;
            }
            if (t.t == "name") {
                if (isOp("(")) {
                    next();
                    const args = [];
                    if (!isOp(")")) {
                        for (;;) {
                            args.push(expr());
                            if (isOp(",")) { next(); continue; }
                            break;
                        }
                    }
                    if (!isOp(")")) throw new Error(")");
                    next();
                    const f = FUNCS[t.v];
                    if (!f) return () => "#NAME?";
                    return (m) => f(args, m);
                }
                const a = parseRef(t.v);
                if (!a) return () => "#NAME?";
                if (isOp(":")) {
                    next();
                    const n = next();
                    const b = n && n.t == "name" ? parseRef(n.v) : null;
                    if (!b) throw new Error("range");
                    const rg = [Math.min(a.r, b.r), Math.min(a.c, b.c), Math.max(a.r, b.r), Math.max(a.c, b.c)];
                    ranges.push(rg);
                    return (m) => ({ range: rg });
                }
                const k = KEY(a.r, a.c);
                refs.push(k);
                return (m) => m.value(k);
            }
            throw new Error("unexpected");
        }
        const postfix = () => {
            let e = primary();
            while (isOp("%")) { next(); const p = e; e = (m) => { const v = toNum(p(m)); return isErr(v) ? v : v / 100; }; }
            return e;
        };
        const unary = () => {
            if (isOp("-")) { next(); const e = unary(); return (m) => { const v = toNum(e(m)); return isErr(v) ? v : -v; }; }
            if (isOp("+")) { next(); return unary(); }
            return postfix();
        };
        const pow = binary(unary, { "^": arith((a, b) => Math.pow(a, b)) });
        const mul = binary(pow, { "*": arith((a, b) => a * b), "/": arith((a, b) => (b === 0 ? "#DIV/0!" : a / b)) });
        const add = binary(mul, { "+": arith((a, b) => a + b), "-": arith((a, b) => a - b) });
        const cat = binary(add, { "&": (a, b) => (isErr(a) ? a : isErr(b) ? b : String(a === undefined ? "" : a) + String(b === undefined ? "" : b)) });
        const expr = binary(cat, {
            "=": cmpv((a, b) => a == b), "<>": cmpv((a, b) => a != b), "<": cmpv((a, b) => a < b),
            ">": cmpv((a, b) => a > b), "<=": cmpv((a, b) => a <= b), ">=": cmpv((a, b) => a >= b)
        });

        const fn = expr();
        if (i < tk.length) throw new Error("trailing");
        return { fn, refs, ranges };
    }

    /* The values of the arguments, flattened: a range gives the cells that exist */
    function collect(args, m) {
        const out = [];
        for (const a of args) {
            const v = a(m);
            if (v && v.range) m.eachInRange(v.range, (x) => out.push(x)); else out.push(v);
        }
        return out;
    }
    const numbers = (list) => list.filter((v) => typeof v == "number");
    const firstErr = (list) => list.find(isErr);
    const aggregate = (f) => (args, m) => {
        const list = collect(args, m);
        return firstErr(list) || f(numbers(list), list);
    };
    const FUNCS = {
        SUM: aggregate((n) => n.reduce((a, b) => a + b, 0)),
        AVG: aggregate((n) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : "#DIV/0!")),
        AVERAGE: null,
        MIN: aggregate((n) => (n.length ? Math.min(...n) : 0)),
        MAX: aggregate((n) => (n.length ? Math.max(...n) : 0)),
        COUNT: aggregate((n) => n.length),
        ABS: (args, m) => { const v = toNum(args[0](m)); return isErr(v) ? v : Math.abs(v); },
        SQRT: (args, m) => { const v = toNum(args[0](m)); return isErr(v) ? v : v < 0 ? "#VALUE!" : Math.sqrt(v); },
        ROUND: (args, m) => {
            const v = toNum(args[0](m)), d = args[1] ? toNum(args[1](m)) : 0;
            if (isErr(v)) return v;
            const p = Math.pow(10, d);
            return Math.round(v * p) / p;
        },
        IF: (args, m) => {
            const c = args[0](m);
            if (isErr(c)) return c;
            return c && c !== "0" ? (args[1] ? args[1](m) : 1) : (args[2] ? args[2](m) : 0);
        }
    };
    FUNCS.AVERAGE = FUNCS.AVG;

    /* A formula pasted somewhere else: its relative references move */
    function shiftFormula(raw, dr, dc) {
        return raw.replace(/(\$?)([A-Z]{1,2})(\$?)(\d+)/g, (all, d1, col, d2, row) => {
            let c = 0;
            for (const ch of col) c = c * 26 + (ch.charCodeAt(0) - 64);
            c -= 1;
            const nc = d1 ? c : c + dc, nr = d2 ? parseInt(row, 10) - 1 : parseInt(row, 10) - 1 + dr;
            if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) return "#REF!";
            return d1 + colName(nc) + d2 + (nr + 1);
        });
    }

    /* ------------------------------------------------------------- model */

    const CONST_NUM = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i;
    const parseConst = (raw) => {
        if (raw === "") return "";
        if (CONST_NUM.test(raw)) return raw.endsWith("%") ? parseFloat(raw) / 100 : parseFloat(raw);
        return raw;
    };

    class Model {
        constructor() {
            this.cells = new Map();
            this.rdeps = new Map();
            this.rangeCells = new Set();
            this.colW = new Array(COLS).fill(DEFW);
            this.recording = null;
        }

        get(r, c) { return this.cells.get(KEY(r, c)); }

        /* Sets the content of a cell (or one of its attributes through `attrs`) */
        set(r, c, raw, attrs) {
            const key = KEY(r, c);
            let cell = this.cells.get(key);
            if (this.recording) {
                this.recording.push([r, c, cell ? { raw: cell.raw, fmt: cell.fmt, bold: cell.bold, fill: cell.fill } : null]);
            }
            if (!cell) { cell = { raw: "", fmt: "", bold: false, fill: "", fn: null, v: "", refs: null, ranges: null }; this.cells.set(key, cell); }
            if (attrs) Object.assign(cell, attrs);
            if (raw !== null && raw !== undefined) {
                this.unlink(key, cell);
                cell.raw = raw;
                cell.fn = null;
                if (raw.startsWith("=") && raw.length > 1) {
                    try {
                        const c2 = compile(raw.slice(1));
                        cell.fn = c2.fn; cell.refs = c2.refs; cell.ranges = c2.ranges;
                        for (const k of c2.refs) {
                            let s = this.rdeps.get(k);
                            if (!s) this.rdeps.set(k, s = new Set());
                            s.add(key);
                        }
                        if (c2.ranges.length) this.rangeCells.add(key);
                    } catch (e) {
                        cell.fn = () => "#ERROR";
                        cell.refs = cell.ranges = null;
                    }
                    cell.v = undefined;
                } else {
                    cell.v = parseConst(raw);
                }
            }
            this.invalidate(key);
            if (!cell.raw && !cell.fmt && !cell.bold && !cell.fill) this.cells.delete(key);
        }

        unlink(key, cell) {
            if (cell.refs) for (const k of cell.refs) { const s = this.rdeps.get(k); if (s) s.delete(key); }
            this.rangeCells.delete(key);
            cell.refs = cell.ranges = null;
        }

        /* Forgets the value of a cell and of everything that depends on it */
        invalidate(start) {
            const todo = [start], seen = new Set();
            while (todo.length) {
                const k = todo.pop();
                if (seen.has(k)) continue;
                seen.add(k);
                const cell = this.cells.get(k);
                if (cell && cell.fn) cell.v = undefined;
                const s = this.rdeps.get(k);
                if (s) for (const d of s) todo.push(d);
                if (this.rangeCells.size) {
                    const r = KR(k), c = KC(k);
                    for (const d of this.rangeCells) {
                        const cd = this.cells.get(d);
                        if (cd && cd.ranges && cd.ranges.some((g) => r >= g[0] && c >= g[1] && r <= g[2] && c <= g[3])) todo.push(d);
                    }
                }
            }
        }

        /* The value of a cell: a number, a string or an error */
        value(k) {
            const cell = this.cells.get(k);
            if (!cell) return "";
            if (cell.v !== undefined) return cell.v;
            if (cell.busy) return "#CYCLE";
            cell.busy = true;
            let v;
            try { v = cell.fn(this); } catch (e) { v = "#ERROR"; }
            cell.busy = false;
            if (v && v.range) v = "#VALUE!";
            if (v === undefined) v = "";
            cell.v = v;
            return v;
        }

        eachInRange(g, cb) {
            const area = (g[2] - g[0] + 1) * (g[3] - g[1] + 1);
            if (area > this.cells.size) {
                for (const k of this.cells.keys()) {
                    const r = KR(k), c = KC(k);
                    if (r >= g[0] && r <= g[2] && c >= g[1] && c <= g[3]) { const v = this.value(k); if (v !== "") cb(v); }
                }
            } else {
                for (let r = g[0]; r <= g[2]; r++) for (let c = g[1]; c <= g[3]; c++) {
                    if (this.cells.has(KEY(r, c))) { const v = this.value(KEY(r, c)); if (v !== "") cb(v); }
                }
            }
        }

        /* What a cell shows */
        display(cell, key) {
            const v = cell.fn ? this.value(key) : cell.v;
            if (typeof v != "number") return v === undefined ? "" : String(v);
            switch (cell.fmt) {
                case "num": return group(v.toFixed(2));
                case "cur": return (v < 0 ? "-$" : "$") + group(Math.abs(v).toFixed(2));
                case "pct": return (v * 100).toFixed(1) + "%";
                default: return Number.isInteger(v) ? String(v) : String(parseFloat(v.toPrecision(10)));
            }
        }

        serialize() {
            const cells = [];
            for (const [k, c] of this.cells) cells.push([k, c.raw, c.fmt, c.bold ? 1 : 0, c.fill]);
            return { cells, colW: this.colW };
        }
        load(data) {
            this.cells.clear(); this.rdeps.clear(); this.rangeCells.clear();
            if (data.colW) this.colW = data.colW;
            for (const [k, raw, fmt, bold, fill] of data.cells) this.set(KR(k), KC(k), raw, { fmt, bold: !!bold, fill });
        }
    }

    function group(s) {
        const [i, f] = s.split(".");
        return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
    }

    /* -------------------------------------------------------------- store */

    const model = new Model();
    const store = reactive({ rev: 0, active: "A1", raw: "", count: 0, stats: "" });

    let db = null;
    try { const DB = require("DB"); db = new DB(window.LEDGER_DB || "ledger"); } catch (e) { db = null; }

    function seed() {
        const rows = [
            ["Rent", 1450, 1450, 1450], ["Groceries", 412.5, 389.2, 431.8], ["Transport", 96, 88.5, 104], ["Utilities", 138.4, 151.9, 127.3],
            ["Software", 59, 59, 79], ["Travel", 0, 220, 640], ["Health", 45, 120, 45], ["Fun", 180, 95, 210]
        ];
        const hdr = ["Category", "Jan", "Feb", "Mar", "Q1 total", "Share"];
        hdr.forEach((h, c) => model.set(0, c, h, { bold: true, fill: "#1e3a8a" }));
        rows.forEach((row, i) => {
            const r = i + 1;
            row.forEach((v, c) => model.set(r, c, String(v), c ? { fmt: "cur" } : {}));
            model.set(r, 4, "=SUM(B" + (r + 1) + ":D" + (r + 1) + ")", { fmt: "cur" });
            model.set(r, 5, "=E" + (r + 1) + "/E$10", { fmt: "pct" });
        });
        model.set(9, 0, "Total", { bold: true });
        for (let c = 1; c <= 4; c++) model.set(9, c, "=SUM(" + colName(c) + "2:" + colName(c) + "9)", { fmt: "cur", bold: true });
        model.set(10, 0, "Average", {});
        for (let c = 1; c <= 4; c++) model.set(10, c, "=AVG(" + colName(c) + "2:" + colName(c) + "9)", { fmt: "cur" });
        model.set(11, 0, "Largest", {});
        model.set(11, 4, "=MAX(E2:E9)", { fmt: "cur" });
        /* A long table to scroll */
        ["Order", "Qty", "Price", "Amount"].forEach((h, c) => model.set(0, 7 + c, h, { bold: true, fill: "#14532d" }));
        let seedN = 7;
        const rnd = () => { seedN = (seedN * 1664525 + 1013904223) >>> 0; return seedN / 4294967296; };
        for (let r = 1; r <= 3000; r++) {
            model.set(r, 7, "Order " + (1000 + r));
            model.set(r, 8, String(1 + Math.floor(rnd() * 20)));
            model.set(r, 9, (5 + rnd() * 95).toFixed(2), { fmt: "cur" });
            model.set(r, 10, "=I" + (r + 1) + "*J" + (r + 1), { fmt: "cur" });
        }
        model.set(0, 12, "Orders", { bold: true });
        const stat = (i, label, f, fmt) => { model.set(i, 12, label, {}); model.set(i, 13, f, { fmt: fmt || "" }); };
        stat(1, "Total", "=SUM(K2:K3001)", "cur");
        stat(2, "Average", "=AVG(K2:K3001)", "cur");
        stat(3, "Largest", "=MAX(K2:K3001)", "cur");
        stat(4, "Count", "=COUNT(K2:K3001)");
        model.set(12, 0, "Type a formula, for example =SUM(B2:B9) or =B2*2. The two cells below refer to each other:", {});
        model.set(13, 0, "Cycle", {});
        model.set(13, 1, "=B15", {});
        model.set(14, 0, "Cycle", {});
        model.set(14, 1, "=B14", {});
    }

    function load() {
        let raw = null;
        try { raw = db && db.get("sheet"); } catch (e) { raw = null; }
        if (raw) {
            try { model.load(JSON.parse(raw)); return; } catch (e) { model.cells.clear(); }
        }
        seed();
    }
    load();

    let saveTimer = null;
    function scheduleSave() {
        if (!db) return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            try { db.set("sheet", JSON.stringify(model.serialize())); } catch (e) { /* in memory only */ }
        }, 500);
    }

    window.Ledger = { model, store, ROWS, COLS, addr, KEY, scheduleSave, colName };

    /* ------------------------------------------------------------- grid */

    const SWATCHES = ["", "#7f1d1d", "#78350f", "#14532d", "#1e3a8a", "#581c87", "#3f3f46"];

    class Grid extends UI.Component {
        get interactive() { return true; }
        get focusable() { return true; }
        get acceptsText() { return true; }
        get wantsTab() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 0;
            this.style.flexGrow = 1;
            this.style.flexShrink = 1;
            this.style.flexBasis = 0;
            this.sx = 0; this.sy = 0;
            this.ar = 0; this.ac = 0; this.cr = 0; this.cc = 0;
            this.edit = null;
            this.clip = null;
            this.undo = [];
            this._w = 800; this._h = 600;
            this._blurAt = 0;
            this.colX = [];
            this.layoutCols();
            this.scrollableY = true;
            this.scrollableX = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0; this.scrollLeft = 0;
                let dx = e.relX || 0, dy = e.relY || 0;
                this.scrollBy(dx, dy);
            });
            this.selectionChanged();
        }

        onBlur() { this._blurAt = Date.now(); }

        layoutCols() {
            let x = 0;
            this.colX = [];
            for (let c = 0; c < COLS; c++) { this.colX.push(x); x += model.colW[c]; }
            this.totalW = x;
        }

        maxX() { return Math.max(0, this.totalW + RW - this._w + 20); }
        maxY() { return Math.max(0, ROWS * RH + HH - this._h + 20); }

        scrollBy(dx, dy) {
            this.sx = Math.max(0, Math.min(this.maxX(), this.sx + dx));
            this.sy = Math.max(0, Math.min(this.maxY(), this.sy + dy));
            this._barShown = Date.now();
            this.requestPaint();
        }

        range() {
            return [Math.min(this.ar, this.cr), Math.min(this.ac, this.cc), Math.max(this.ar, this.cr), Math.max(this.ac, this.cc)];
        }

        colAt(x) {
            const px = x - RW + this.sx;
            for (let c = COLS - 1; c >= 0; c--) if (px >= this.colX[c]) return Math.min(c, COLS - 1);
            return 0;
        }
        rowAt(y) { return Math.max(0, Math.min(ROWS - 1, Math.floor((y - HH + this.sy) / RH))); }

        ensureVisible(r, c) {
            const x0 = this.colX[c], x1 = x0 + model.colW[c], y0 = r * RH, y1 = y0 + RH;
            const vw = this._w - RW, vh = this._h - HH;
            if (x0 < this.sx) this.sx = x0; else if (x1 > this.sx + vw) this.sx = x1 - vw;
            if (y0 < this.sy) this.sy = y0; else if (y1 > this.sy + vh) this.sy = y1 - vh;
            this.sx = Math.max(0, this.sx); this.sy = Math.max(0, this.sy);
        }

        select(r, c, extend) {
            r = Math.max(0, Math.min(ROWS - 1, r)); c = Math.max(0, Math.min(COLS - 1, c));
            if (extend) { this.cr = r; this.cc = c; } else { this.ar = this.cr = r; this.ac = this.cc = c; }
            this.ensureVisible(this.cr, this.cc);
            this.selectionChanged();
            this.requestPaint();
        }

        selectionChanged() {
            const cell = model.get(this.ar, this.ac);
            store.active = addr(this.ar, this.ac);
            store.raw = cell ? cell.raw : "";
            const g = this.range();
            let n = 0, sum = 0, cnt = 0;
            model.eachInRange(g, (v) => { n++; if (typeof v == "number") { sum += v; cnt++; } });
            const multi = g[0] != g[2] || g[1] != g[3];
            store.stats = multi ? (cnt ? "Sum " + parseFloat(sum.toPrecision(10)) + "    Average " + parseFloat((sum / cnt).toPrecision(8)) + "    Count " + cnt : "Count " + n) : "";
            this.emit("select", {});
        }

        /* Changes the cells of a range (all the changes of one gesture are one undo step) */
        batch(fn) {
            model.recording = [];
            fn();
            if (model.recording.length) { this.undo.push(model.recording); if (this.undo.length > 100) this.undo.shift(); }
            model.recording = null;
            store.rev++;
            window.Ledger.scheduleSave();
            this.selectionChanged();
            this.requestPaint();
        }

        doUndo() {
            const step = this.undo.pop();
            if (!step) return;
            model.recording = null;
            for (let i = step.length - 1; i >= 0; i--) {
                const [r, c, before] = step[i];
                if (before) model.set(r, c, before.raw, before);
                else { model.set(r, c, "", { fmt: "", bold: false, fill: "" }); }
            }
            store.rev++;
            window.Ledger.scheduleSave();
            this.selectionChanged();
            this.requestPaint();
        }

        forRange(fn) {
            const g = this.range();
            /* Whole columns or rows only touch the cells that exist, plus a limit for attributes */
            const area = (g[2] - g[0] + 1) * (g[3] - g[1] + 1);
            if (area > 20000) {
                for (const k of [...model.cells.keys()]) {
                    const r = KR(k), c = KC(k);
                    if (r >= g[0] && r <= g[2] && c >= g[1] && c <= g[3]) fn(r, c);
                }
                return;
            }
            for (let r = g[0]; r <= g[2]; r++) for (let c = g[1]; c <= g[3]; c++) fn(r, c);
        }

        setFormat(fmt) { this.batch(() => this.forRange((r, c) => model.set(r, c, null, { fmt }))); }
        toggleBold() {
            const cell = model.get(this.ar, this.ac);
            const bold = !(cell && cell.bold);
            this.batch(() => this.forRange((r, c) => model.set(r, c, null, { bold })));
            return bold;
        }
        setFill(fill) { this.batch(() => this.forRange((r, c) => model.set(r, c, null, { fill }))); }

        /* Content typed in the cell (or in the formula bar) */
        commit(text, dr, dc) {
            this.batch(() => model.set(this.ar, this.ac, text));
            this.edit = null;
            this.emit("edit", { text: null });
            if (dr || dc) this.select(this.ar + dr, this.ac + dc, false);
        }

        beginEdit(text) {
            const cell = model.get(this.ar, this.ac);
            const t = text !== undefined ? text : (cell ? cell.raw : "");
            this.edit = { text: t, caret: t.length, typed: text !== undefined };
            this.ensureVisible(this.ar, this.ac);
            this.emit("edit", { text: t });
            this.requestPaint();
            this._uiRepaintSoon && this._uiRepaintSoon();
        }

        copy(cut) {
            const g = this.range();
            if ((g[2] - g[0] + 1) * (g[3] - g[1] + 1) > 50000) return;
            const rows = [];
            for (let r = g[0]; r <= g[2]; r++) {
                const row = [];
                for (let c = g[1]; c <= g[3]; c++) {
                    const cell = model.get(r, c);
                    row.push(cell ? { raw: cell.raw, fmt: cell.fmt, bold: cell.bold, fill: cell.fill } : null);
                }
                rows.push(row);
            }
            /* Tab separated text, one line per row, on the system clipboard */
            const text = rows.map((row, i) => row.map((cell, j) => (cell ? model.display(model.get(g[0] + i, g[1] + j), KEY(g[0] + i, g[1] + j)) : "")).join("\t")).join("\n");
            this.clip = { rows, r: g[0], c: g[1], text };
            try { document.setPasteBuffer(text); } catch (e) { /* no clipboard */ }
            if (cut) this.batch(() => this.forRange((r, c) => model.set(r, c, "", { fmt: "", bold: false, fill: "" })));
            this.requestPaint();
        }

        paste() {
            let text = null;
            try { text = document.getPasteBuffer(); } catch (e) { text = null; }
            if (text !== null && text !== undefined && (!this.clip || text !== this.clip.text)) return this.pasteText(String(text));
            if (!this.clip) return;
            const { rows, r: r0, c: c0 } = this.clip;
            const dr = this.ar - r0, dc = this.ac - c0;
            this.batch(() => {
                rows.forEach((row, i) => row.forEach((cell, j) => {
                    const r = this.ar + i, c = this.ac + j;
                    if (r >= ROWS || c >= COLS) return;
                    if (!cell) { model.set(r, c, "", { fmt: "", bold: false, fill: "" }); return; }
                    const raw = cell.raw.startsWith("=") ? shiftFormula(cell.raw, dr, dc) : cell.raw;
                    model.set(r, c, raw, { fmt: cell.fmt, bold: cell.bold, fill: cell.fill });
                }));
            });
            this.cr = Math.min(ROWS - 1, this.ar + rows.length - 1);
            this.cc = Math.min(COLS - 1, this.ac + rows[0].length - 1);
            this.selectionChanged();
        }

        /* Text from another application: tab separated columns, one line per row */
        pasteText(text) {
            const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
            if (lines.length * 26 > 20000) return;
            this.batch(() => {
                lines.forEach((line, i) => line.split("\t").forEach((raw, j) => {
                    const r = this.ar + i, c = this.ac + j;
                    if (r < ROWS && c < COLS) model.set(r, c, raw);
                }));
            });
            const w = Math.max(...lines.map((l) => l.split("\t").length));
            this.cr = Math.min(ROWS - 1, this.ar + lines.length - 1);
            this.cc = Math.min(COLS - 1, this.ac + w - 1);
            this.selectionChanged();
        }

        /* ---- input */

        onText(text) {
            if (this.edit) {
                const e = this.edit;
                e.text = e.text.slice(0, e.caret) + text + e.text.slice(e.caret);
                e.caret += text.length;
                this.emit("edit", { text: e.text });
                this.requestPaint();
                return;
            }
            if (text >= " ") this.beginEdit(text);
        }

        onKeyDown(e) {
            const k = e.keyCode, shift = !!e.shiftKey, ctrl = !!(e.ctrlKey || e.metaKey);
            const ed = this.edit;
            if (ctrl && !ed) {
                if (k == 67) return this.copy(false);
                if (k == 88) return this.copy(true);
                if (k == 86) return this.paste();
                if (k == 90) return this.doUndo();
                if (k == 65) { this.ar = 0; this.ac = 0; this.cr = ROWS - 1; this.cc = COLS - 1; this.selectionChanged(); this.requestPaint(); return; }
            }
            if (ed) {
                if (k == 13) return this.commit(ed.text, shift ? -1 : 1, 0);
                if (k == 9) return this.commit(ed.text, 0, shift ? -1 : 1);
                if (k == 27) { this.edit = null; this.emit("edit", { text: null }); this.selectionChanged(); this.requestPaint(); return; }
                if (k == 38 || k == 40) return this.commit(ed.text, k == 38 ? -1 : 1, 0);
                if (k == 37 && ed.caret > 0) ed.caret--;
                else if (k == 39 && ed.caret < ed.text.length) ed.caret++;
                else if (k == 36) ed.caret = 0;
                else if (k == 35) ed.caret = ed.text.length;
                else if (k == 8 && ed.caret > 0) { ed.text = ed.text.slice(0, ed.caret - 1) + ed.text.slice(ed.caret); ed.caret--; }
                else if (k == 46) ed.text = ed.text.slice(0, ed.caret) + ed.text.slice(ed.caret + 1);
                else return;
                this.emit("edit", { text: ed.text });
                this.requestPaint();
                return;
            }
            const g = this.range();
            const pageRows = Math.max(1, Math.floor((this._h - HH) / RH) - 1);
            switch (k) {
                case 37: this.select((shift ? this.cr : this.ar), (shift ? this.cc : this.ac) - 1, shift); break;
                case 39: this.select((shift ? this.cr : this.ar), (shift ? this.cc : this.ac) + 1, shift); break;
                case 38: this.select((shift ? this.cr : this.ar) - 1, shift ? this.cc : this.ac, shift); break;
                case 40: this.select((shift ? this.cr : this.ar) + 1, shift ? this.cc : this.ac, shift); break;
                case 13: this.select(this.ar + (shift ? -1 : 1), this.ac, false); break;
                case 9: this.select(this.ar, this.ac + (shift ? -1 : 1), false); break;
                case 33: this.select(this.cr - pageRows, this.cc, shift); break;
                case 34: this.select(this.cr + pageRows, this.cc, shift); break;
                case 36: this.select(ctrl ? 0 : this.cr, 0, shift); break;
                case 35: this.select(this.cr, COLS - 1, shift); break;
                case 113: this.beginEdit(); break;
                case 46: case 8: this.batch(() => this.forRange((r, c) => model.set(r, c, ""))); break;
            }
        }

        hit(x, y) {
            if (x < RW && y < HH) return { zone: "corner" };
            if (y < HH) {
                const c = this.colAt(x);
                const edge = this.colX[c] + model.colW[c] - this.sx + RW;
                if (Math.abs(x - edge) <= 4 && x > RW) return { zone: "edge", c };
                const prev = c > 0 ? this.colX[c] - this.sx + RW : -99;
                if (Math.abs(x - prev) <= 4 && c > 0 && x > RW) return { zone: "edge", c: c - 1 };
                return x < RW ? { zone: "corner" } : { zone: "colhead", c };
            }
            if (x < RW) return { zone: "rowhead", r: this.rowAt(y) };
            return { zone: "cell", r: this.rowAt(y), c: this.colAt(x) };
        }

        onPointerDown(e) {
            const x = e.layerX, y = e.layerY, shift = !!e.shiftKey;
            this._px = x; this._py = y;
            this._mode = null;
            /* Scroll bars */
            if (x > this._w - 14 && y > HH && this._vbar) {
                const b = this._vbar;
                if (y >= b[0] && y <= b[0] + b[1]) { this._mode = "vbar"; this._s0 = this.sy; return; }
            }
            if (y > this._h - 14 && x > RW && this._hbar) {
                const b = this._hbar;
                if (x >= b[0] && x <= b[0] + b[1]) { this._mode = "hbar"; this._s0 = this.sx; return; }
            }
            if (this.edit) {
                /* Clicking elsewhere ends the edit */
                this.commit(this.edit.text, 0, 0);
            }
            const h = this.hit(x, y);
            if (h.zone == "edge") { this._mode = "resize"; this._rc = h.c; this._w0 = model.colW[h.c]; return; }
            const now = Date.now();
            const dbl = this._lastDown && now - this._lastDown < 400 && this._lastCell == h.r + "," + h.c;
            this._lastDown = now; this._lastCell = h.r + "," + h.c;
            if (h.zone == "corner") { this.ar = 0; this.ac = 0; this.cr = ROWS - 1; this.cc = COLS - 1; this.selectionChanged(); this.requestPaint(); return; }
            if (h.zone == "colhead") {
                this._mode = "cols";
                if (shift) { this.cr = ROWS - 1; this.cc = h.c; } else { this.ar = 0; this.cr = ROWS - 1; this.ac = this.cc = h.c; }
                this._anchorCol = this.ac;
                this.selectionChanged(); this.requestPaint(); return;
            }
            if (h.zone == "rowhead") {
                this._mode = "rows";
                if (shift) { this.cr = h.r; this.cc = COLS - 1; } else { this.ac = 0; this.cc = COLS - 1; this.ar = this.cr = h.r; }
                this.selectionChanged(); this.requestPaint(); return;
            }
            this._mode = "cells";
            this.select(h.r, h.c, shift);
            if (dbl) this.beginEdit();
        }

        onPointerMove(dx, dy, e) {
            const x = this._px + dx, y = this._py + dy;
            if (this._mode == "vbar") {
                const track = this._h - HH - 14, thumb = this._vbar[1];
                this.sy = Math.max(0, Math.min(this.maxY(), this._s0 + dy * this.maxY() / Math.max(1, track - thumb)));
                this.requestPaint();
            } else if (this._mode == "hbar") {
                const track = this._w - RW - 14, thumb = this._hbar[1];
                this.sx = Math.max(0, Math.min(this.maxX(), this._s0 + dx * this.maxX() / Math.max(1, track - thumb)));
                this.requestPaint();
            } else if (this._mode == "resize") {
                model.colW[this._rc] = Math.max(32, Math.round(this._w0 + dx));
                this.layoutCols();
                this.requestPaint();
            } else if (this._mode == "cells") {
                const h = this.hit(Math.max(RW + 1, x), Math.max(HH + 1, y));
                if (h.zone == "cell") this.select(h.r, h.c, true);
            } else if (this._mode == "cols") {
                this.cc = this.colAt(Math.max(RW + 1, x)); this.ac = this._anchorCol;
                this.selectionChanged(); this.requestPaint();
            } else if (this._mode == "rows") {
                this.cr = this.rowAt(Math.max(HH + 1, y));
                this.selectionChanged(); this.requestPaint();
            }
        }

        onPointerUp() {
            if (this._mode == "resize") { window.Ledger.scheduleSave(); }
            this._mode = null;
        }

        /* ---- painting */

        paint(ctx, w, h) {
            this._w = w; this._h = h;
            const t = UI.theme;
            const sx = this.sx, sy = this.sy;
            const BG = "#0c0c0e", LINE = "#26262b", HEAD = "#141416", TXT = "#e4e4e7", MUTED = "#a1a1aa";
            ctx.fillStyle = BG;
            ctx.fillRect(0, 0, w, h);

            const r0 = Math.floor(sy / RH), r1 = Math.min(ROWS - 1, Math.floor((sy + h - HH) / RH));
            let c0 = 0, c1 = COLS - 1;
            while (c0 < COLS - 1 && this.colX[c0] + model.colW[c0] <= sx) c0++;
            while (c1 > c0 && this.colX[c1] >= sx + w - RW) c1--;
            const X = (c) => this.colX[c] - sx + RW;
            const Y = (r) => r * RH - sy + HH;

            ctx.save();
            ctx.beginPath();
            ctx.rect(RW, HH, w - RW, h - HH);
            ctx.clip();

            /* Fills */
            for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
                const cell = model.cells.get(KEY(r, c));
                if (cell && cell.fill) { ctx.fillStyle = cell.fill; ctx.fillRect(X(c), Y(r), model.colW[c], RH); }
            }
            /* Grid lines */
            ctx.strokeStyle = LINE;
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let c = c0; c <= c1 + 1 && c <= COLS; c++) {
                const x = Math.round(c < COLS ? X(c) : X(COLS - 1) + model.colW[COLS - 1]) + 0.5;
                ctx.moveTo(x, HH); ctx.lineTo(x, h);
            }
            for (let r = r0; r <= r1 + 1; r++) {
                const y = Math.round(Y(r)) + 0.5;
                ctx.moveTo(RW, y); ctx.lineTo(w, y);
            }
            ctx.stroke();

            /* Text */
            ctx.textBaseline = "middle";
            let boldNow = null;
            for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
                const key = KEY(r, c);
                const cell = model.cells.get(key);
                if (!cell || (!cell.raw && !cell.fn)) continue;
                if (this.edit && r == this.ar && c == this.ac) continue;
                if (boldNow !== cell.bold) {
                    boldNow = cell.bold;
                    UI.setFont(ctx, { fontSize: 13, fontFamily: boldNow ? t.fontFamilyStrong : t.fontFamily });
                }
                let s = model.display(cell, key);
                const v = cell.fn ? model.value(key) : cell.v;
                let cw = model.colW[c] - 12;
                if (typeof v == "string" && !isErr(v)) { for (let n = c + 1; n < COLS && n <= c + 8 && !model.cells.has(KEY(r, n)); n++) cw += model.colW[n]; }
                const num = typeof v == "number";
                let tw = ctx.measureText(s).width;
                if (tw > cw) {
                    if (num) { s = "###"; tw = ctx.measureText(s).width; }
                    else {
                        let lo = 0, hi = s.length;
                        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(s.slice(0, mid)).width <= cw) lo = mid; else hi = mid - 1; }
                        s = s.slice(0, lo); tw = ctx.measureText(s).width;
                    }
                }
                ctx.fillStyle = isErr(v) ? "#f87171" : TXT;
                ctx.fillText(s, num || isErr(v) ? X(c) + model.colW[c] - 6 - tw : X(c) + 6, Y(r) + RH / 2 + 0.5);
            }

            /* Selection */
            const g = this.range();
            const sx0 = X(g[1]), sy0 = Y(g[0]);
            const sw = X(g[3]) + model.colW[g[3]] - sx0, sh = (g[2] - g[0] + 1) * RH;
            const multi = g[0] != g[2] || g[1] != g[3];
            if (multi) { ctx.fillStyle = UI.alpha(t.primary, 0.14); ctx.fillRect(sx0, sy0, sw, sh); }
            ctx.strokeStyle = t.primary;
            ctx.lineWidth = 2;
            ctx.strokeRect(X(this.ac) + 1, Y(this.ar) + 1, model.colW[this.ac] - 2, RH - 2);
            if (multi) { ctx.lineWidth = 1; ctx.strokeRect(sx0 + 0.5, sy0 + 0.5, sw - 1, sh - 1); }
            /* Copied range */
            if (this.clip) {
                const k = this.clip;
                const cx = X(k.c), cy = Y(k.r);
                ctx.strokeStyle = UI.alpha(t.primary, 0.8);
                ctx.lineWidth = 1;
                ctx.strokeRect(cx + 0.5, cy + 0.5, X(k.c + k.rows[0].length - 1) + model.colW[Math.min(COLS - 1, k.c + k.rows[0].length - 1)] - cx - 1, k.rows.length * RH - 1);
            }

            /* The cell being edited */
            if (this.edit) {
                const e = this.edit;
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
                const tw = ctx.measureText(e.text).width;
                const bw = Math.max(model.colW[this.ac], tw + 20);
                ctx.fillStyle = "#18181b";
                ctx.fillRect(X(this.ac), Y(this.ar), bw, RH);
                ctx.strokeStyle = t.primary;
                ctx.lineWidth = 2;
                ctx.strokeRect(X(this.ac) + 1, Y(this.ar) + 1, bw - 2, RH - 2);
                ctx.fillStyle = TXT;
                ctx.fillText(e.text, X(this.ac) + 6, Y(this.ar) + RH / 2 + 0.5);
                if (Math.floor(Date.now() / 500) % 2 == 0) {
                    const cx = X(this.ac) + 6 + ctx.measureText(e.text.slice(0, e.caret)).width;
                    ctx.fillRect(cx, Y(this.ar) + 5, 1.5, RH - 10);
                }
                this._uiRepaintSoon && this._uiRepaintSoon();
            }
            ctx.restore();

            /* Headers */
            ctx.fillStyle = HEAD;
            ctx.fillRect(RW, 0, w - RW, HH);
            ctx.fillRect(0, HH, RW, h - HH);
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            ctx.textBaseline = "middle";
            for (let c = c0; c <= c1; c++) {
                const on = c >= g[1] && c <= g[3];
                if (on) { ctx.fillStyle = UI.alpha(t.primary, 0.22); ctx.fillRect(X(c), 0, model.colW[c], HH); }
                ctx.fillStyle = on ? t.foreground : MUTED;
                const s = colName(c);
                ctx.fillText(s, X(c) + model.colW[c] / 2 - ctx.measureText(s).width / 2, HH / 2 + 0.5);
                ctx.fillStyle = LINE;
                ctx.fillRect(Math.round(X(c) + model.colW[c]) - 1, 0, 1, HH);
            }
            for (let r = r0; r <= r1; r++) {
                const on = r >= g[0] && r <= g[2];
                if (on) { ctx.fillStyle = UI.alpha(t.primary, 0.22); ctx.fillRect(0, Y(r), RW, RH); }
                ctx.fillStyle = on ? t.foreground : MUTED;
                const s = String(r + 1);
                ctx.fillText(s, RW - 10 - ctx.measureText(s).width, Y(r) + RH / 2 + 0.5);
                ctx.fillStyle = LINE;
                ctx.fillRect(0, Math.round(Y(r) + RH) - 1, RW, 1);
            }
            ctx.fillStyle = LINE;
            ctx.fillRect(0, HH - 1, w, 1);
            ctx.fillRect(RW - 1, 0, 1, h);
            ctx.fillStyle = HEAD;
            ctx.fillRect(0, 0, RW - 1, HH - 1);

            /* Scroll bars */
            const maxY = this.maxY(), maxX = this.maxX();
            this._vbar = this._hbar = null;
            const active = Date.now() - (this._barShown || 0) < 900 || this._mode == "vbar" || this._mode == "hbar";
            ctx.fillStyle = UI.alpha("#ffffff", active ? 0.32 : 0.16);
            if (maxY > 0) {
                const track = h - HH - 14, th = Math.max(30, track * (h - HH) / (ROWS * RH + HH));
                const ty = HH + (track - th) * (sy / maxY);
                this._vbar = [ty, th];
                ctx.fillRect(w - 9, ty, 6, th, 3);
            }
            if (maxX > 0) {
                const track = w - RW - 14, tw = Math.max(30, track * (w - RW) / (this.totalW + RW));
                const tx = RW + (track - tw) * (sx / maxX);
                this._hbar = [tx, tw];
                ctx.fillRect(tx, h - 9, tw, 6, 3);
            }
        }
    }

    /* The fill colors of the toolbar */
    class Swatches extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.width = SWATCHES.length * 26 + 4;
            this.style.height = 30;
            this.style.flexShrink = 0;
        }
        onPointerDown(e) {
            const i = Math.floor((e.layerX - 2) / 26);
            if (i >= 0 && i < SWATCHES.length) this.emit("pick", { color: SWATCHES[i] });
        }
        paint(ctx, w, h) {
            SWATCHES.forEach((c, i) => {
                const x = 4 + i * 26;
                if (c) { ctx.fillStyle = c; ctx.fillRect(x, 5, 20, 20, 5); }
                else {
                    ctx.strokeStyle = UI.alpha(UI.theme.mutedForeground, 0.7);
                    ctx.lineWidth = 1.5;
                    ctx.strokeRect(x + 0.5, 5.5, 19, 19, 5);
                    ctx.beginPath(); ctx.moveTo(x + 4, 21); ctx.lineTo(x + 16, 9); ctx.stroke();
                }
            });
        }
    }

    UI.define("ledger-grid", Grid);
    UI.define("ledger-swatches", Swatches);
}
