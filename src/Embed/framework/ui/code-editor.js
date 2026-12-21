/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-code-editor language="js" style="flexGrow: 1">const x = 1;</ui-code-editor>

    An editable code editor, painted on one canvas : only the visible lines are
    drawn, so a file of 10 000 lines scrolls at the refresh rate.

    code        : the initial source (the text of the element, or code="...")
    language    : js, json, css, html, cpp, sh (colors of UI.highlight())
    lineNumbers : the gutter with the numbers of the lines (default true)
    readOnly    : no editing (selection, find and copy still work)

    el.value                 the text (get / set : setting it resets the history)
    el.cursor                { line, column } (1-based)
    el.setCursor(line, col)  (1-based) moves the caret there and shows it
    el.select(l1, c1, l2, c2), el.insert(text), el.undo(), el.redo(), el.find(query)
    el.paintTime             the time the last paint took (ms)

    Keys : arrows (Ctrl : words), Shift extends the selection, Home (first
    character, then the start), End, Page Up / Down, Ctrl+Home / End, Tab /
    Shift+Tab (indent, outdent the lines of a selection), Enter (keeps the
    indentation, one more after an opening bracket), brackets and quotes go by
    pairs, Backspace between a pair removes both, Ctrl+Backspace / Delete (word),
    Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z), Ctrl+A, Ctrl+C / X / V (the clipboard of
    the system : document.setPasteBuffer() / getPasteBuffer(), without a selection
    the line), Ctrl+D (duplicate the line),
    Ctrl+F (find : Enter / Shift+Enter, F3 / Shift+F3, Escape), Ctrl+G (next match).
    Mouse : click, drag, Shift+click, double click (word), triple click (line),
    a click in the gutter selects the line, the wheel scrolls (Shift : sideways),
    the scroll bar drags.

    Events : input { lines } after each change (nidium already fires "change"
    on layout changes), cursor { line, column } when the caret moves.
*/
(function() {
    const FONT = 13, LH = 20, PADX = 14, PADY = 8, TAB = 4, BLINK = 530;
    const PAIRS = { "(": ")", "[": "]", "{": "}", "\"": "\"", "'": "'", "`": "`" };
    const CLOSERS = { ")": "(", "]": "[", "}": "{" };
    const WORD = /[\w$]/;
    const STATEFUL = { js: true, css: true, cpp: true };
    const now = () => (typeof performance != "undefined" && performance.now) ? performance.now() : Date.now();

    /* The clipboard of the system (a variable when the document has none : the server) */
    let s_Clipboard = "";
    function setClipboard(text) {
        s_Clipboard = text;
        if (typeof document != "undefined" && document.setPasteBuffer) {
            document.setPasteBuffer(text);
        }
    }
    function getClipboard() {
        if (typeof document != "undefined" && document.getPasteBuffer) {
            const text = document.getPasteBuffer();
            return text == null ? "" : String(text);
        }
        return s_Clipboard;
    }
    const s_Keys = { shift: false, ctrl: false };

    function palette() {
        const t = UI.theme;
        return t.name == "light" ? {
            keyword: "#7c3aed", string: "#15803d", number: "#c2410c", comment: t.mutedForeground,
            function: "#0369a1", type: "#0f766e", property: "#1d4ed8", key: "#1d4ed8", variable: "#be123c",
            tag: "#be123c", attr: "#a16207", punct: "#52525b", plain: t.foreground,
            bg: "#fafafa", gutter: "#f4f4f5", line: "rgba(0,0,0,0.04)", guide: "rgba(0,0,0,0.08)",
            sel: "rgba(59,130,246,0.25)", match: "rgba(234,179,8,0.35)", current: "rgba(234,88,12,0.45)"
        } : {
            keyword: "#c084fc", string: "#86efac", number: "#fdba74", comment: t.mutedForeground,
            function: "#7dd3fc", type: "#5eead4", property: "#93c5fd", key: "#93c5fd", variable: "#fda4af",
            tag: "#fda4af", attr: "#fcd34d", punct: "#a1a1aa", plain: t.foreground,
            bg: "#0d0d10", gutter: "#0d0d10", line: "rgba(255,255,255,0.045)", guide: "rgba(255,255,255,0.07)",
            sel: "rgba(96,165,250,0.30)", match: "rgba(250,204,21,0.25)", current: "rgba(251,146,60,0.55)"
        };
    }

    const cmp = (a, b) => a.line - b.line || a.col - b.col;
    const pos = (line, col) => ({ line, col });
    const leading = (s) => { let i = 0; while (s.charCodeAt(i) == 32) i++; return i; };

    /* Where |text| inserted at |a| ends */
    function endOf(a, text) {
        const parts = text.split("\n");
        return parts.length == 1 ? pos(a.line, a.col + text.length)
            : pos(a.line + parts.length - 1, parts[parts.length - 1].length);
    }

    class CodeEditor extends UI.Component {
        static get props() {
            return {
                code:        { type: String },
                language:    { type: String, default: "js" },
                lineNumbers: { type: Boolean, default: true },
                readOnly:    { type: Boolean }
            };
        }
        static get textProp() { return "code"; }

        get focusable() { return true; }
        get acceptsText() { return !this.readOnly; }
        /* The keyboard of a screen : code is typed as it is */
        textInputOptions() {
            return { multiline: true, autocapitalize: "none", autocorrect: false };
        }
        /* Tab indents (base.js doesn't move the focus) */
        get wantsTab() { return !this.readOnly; }
        cursorStyle() { return "text"; }

        constructor(attributes) {
            super(attributes);
            this.style.overflow = false;
            this._lines = [""];
            this._caret = pos(0, 0);
            this._anchor = pos(0, 0);
            this._goal = -1;
            this._sx = 0;
            this._sy = 0;
            this._undo = [];
            this._redo = [];
            this._tok = [];
            this._st = [0];
            this._stValid = 1;
            this._maxLen = -1;
            this._find = { open: false, focus: false, query: "", count: 0, dirty: true };
            this._blinkStart = 0;
            this._blinkTimer = null;
            this._clicks = 0;
            this._lastDown = 0;
            this._lastScroll = 0;
            this._emitted = "";
            this._version = 0;
            this.paintTime = 0;
            this._cw = UI.measureText("0", { fontSize: FONT, fontFamily: UI.theme.fontFamilyMono });

            this.scrollableY = true;
            this.scrollableX = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollLeft = 0;
                let dx = e.relX || 0, dy = e.relY || 0;
                if (s_Keys.shift && !dx) {
                    dx = dy;
                    dy = 0;
                }
                this.scrollTo(this._sx + dx, this._sy + dy);
                this._lastScroll = Date.now();
                clearTimeout(this._barTimer);
                this._barTimer = setTimeout(() => this.requestPaint(), 1300);
            });
        }

        /* {{{ Text */

        propChanged(name, value) {
            if (name == "code") {
                this.value = value || "";
            } else {
                this._tok = [];
                this._stValid = 1;
                this.requestPaint();
            }
        }

        get value() {
            return this._lines.join("\n");
        }

        set value(text) {
            this._lines = String(text).replace(/\r\n?/g, "\n").replace(/\t/g, " ".repeat(TAB)).split("\n");
            this._tok = [];
            this._st = [0];
            this._stValid = 1;
            this._maxLen = -1;
            this._undo = [];
            this._redo = [];
            this._caret = pos(0, 0);
            this._anchor = pos(0, 0);
            this._sx = this._sy = 0;
            this._find.dirty = true;
            this.requestPaint();
            this._emitCursor();
        }

        get lineCount() { return this._lines.length; }
        line(i) { return this._lines[i]; }

        get cursor() {
            return { line: this._caret.line + 1, column: this._caret.col + 1 };
        }

        get hasSelection() { return cmp(this._caret, this._anchor) != 0; }

        /* [start, end] of the selection */
        selection() {
            return cmp(this._caret, this._anchor) < 0 ? [this._caret, this._anchor] : [this._anchor, this._caret];
        }

        textIn(a, b) {
            if (a.line == b.line) {
                return this._lines[a.line].slice(a.col, b.col);
            }
            const out = [this._lines[a.line].slice(a.col)];
            for (let i = a.line + 1; i < b.line; i++) out.push(this._lines[i]);
            out.push(this._lines[b.line].slice(0, b.col));
            return out.join("\n");
        }

        get selectedText() {
            const [a, b] = this.selection();
            return this.textIn(a, b);
        }

        clamp(p) {
            const line = Math.max(0, Math.min(this._lines.length - 1, p.line));
            return pos(line, Math.max(0, Math.min(this._lines[line].length, p.col)));
        }

        /* Replaces [a, b] by |text|, returns where it ends (the low level edit, recorded) */
        _replace(a, b, text, record = true) {
            const removed = this.textIn(a, b);
            const parts = text.split("\n");
            const before = this._lines[a.line].slice(0, a.col);
            const after = this._lines[b.line].slice(b.col);
            const end = endOf(a, text);
            parts[0] = before + parts[0];
            parts[parts.length - 1] += after;
            const count = b.line - a.line + 1;
            if (parts.length < 5000) {
                this._lines.splice(a.line, count, ...parts);
                this._tok.splice(a.line, count, ...new Array(parts.length));
            } else {
                this._lines = this._lines.slice(0, a.line).concat(parts, this._lines.slice(b.line + 1));
                this._tok = [];
            }
            /* The start states after the line are known again once computed */
            this._stValid = Math.min(this._stValid, a.line + 1);
            this._st.length = Math.min(this._st.length, a.line + 1);
            this._maxLen = -1;
            this._find.dirty = true;
            this._version++;
            if (record && this._entry) {
                this._entry.ops.push({ a, rem: removed, ins: text });
            }
            return end;
        }

        /* Runs |fn| as one step of the history (merged with the previous one for typing) */
        _edit(kind, fn) {
            if (this.readOnly) {
                return;
            }
            const entry = { kind, ops: [], before: [this._caret, this._anchor], time: Date.now() };
            this._entry = entry;
            fn();
            this._entry = null;
            if (!entry.ops.length) {
                return;
            }
            entry.after = [this._caret, this._anchor];
            const last = this._undo[this._undo.length - 1];
            if (kind == "type" && last && last.kind == "type" && entry.time - last.time < 1200 &&
                cmp(last.after[0], entry.before[0]) == 0 && !/\s/.test(last.ops[last.ops.length - 1].ins.slice(-1))) {
                last.ops.push(...entry.ops);
                last.after = entry.after;
                last.time = entry.time;
            } else {
                this._undo.push(entry);
                if (this._undo.length > 500) this._undo.shift();
            }
            this._redo = [];
            this._changed();
        }

        _changed() {
            this._goal = -1;
            this.reveal();
            this.emit("input", { lines: this._lines.length });
        }

        undo() {
            const e = this._undo.pop();
            if (!e) return;
            for (let i = e.ops.length - 1; i >= 0; i--) {
                const op = e.ops[i];
                this._replace(op.a, endOf(op.a, op.ins), op.rem, false);
            }
            [this._caret, this._anchor] = e.before;
            this._redo.push(e);
            this._changed();
        }

        redo() {
            const e = this._redo.pop();
            if (!e) return;
            for (const op of e.ops) {
                this._replace(op.a, endOf(op.a, op.rem), op.ins, false);
            }
            [this._caret, this._anchor] = e.after;
            this._undo.push(e);
            this._changed();
        }

        /* Replaces the selection by |text| (the caret after it) */
        insert(text, kind = "paste") {
            this._edit(kind, () => {
                const [a, b] = this.selection();
                this._caret = this._anchor = this._replace(a, b, String(text).replace(/\r\n?/g, "\n").replace(/\t/g, "    "));
            });
        }

        /* }}} */
        /* {{{ Caret */

        moveTo(p, extend = false, keepGoal = false) {
            this._caret = this.clamp(p);
            if (!extend) {
                this._anchor = this._caret;
            }
            if (!keepGoal) {
                this._goal = -1;
            }
            this.reveal();
        }

        setCursor(line, column = 1) {
            this.moveTo(pos(line - 1, column - 1));
            this.center();
        }

        select(l1, c1, l2, c2) {
            this._anchor = this.clamp(pos(l1 - 1, c1 - 1));
            this._caret = this.clamp(pos(l2 - 1, c2 - 1));
            this.reveal();
        }

        selectAll() {
            this._anchor = pos(0, 0);
            const n = this._lines.length - 1;
            this._caret = pos(n, this._lines[n].length);
            this.reveal();
        }

        wordLeft(p) {
            if (p.col == 0) {
                return p.line > 0 ? pos(p.line - 1, this._lines[p.line - 1].length) : p;
            }
            const s = this._lines[p.line];
            let i = p.col;
            while (i > 0 && s[i - 1] == " ") i--;
            if (i > 0 && WORD.test(s[i - 1])) {
                while (i > 0 && WORD.test(s[i - 1])) i--;
            } else {
                while (i > 0 && s[i - 1] != " " && !WORD.test(s[i - 1])) i--;
            }
            return pos(p.line, i);
        }

        wordRight(p) {
            const s = this._lines[p.line];
            if (p.col >= s.length) {
                return p.line < this._lines.length - 1 ? pos(p.line + 1, 0) : p;
            }
            let i = p.col;
            while (i < s.length && s[i] == " ") i++;
            if (i < s.length && WORD.test(s[i])) {
                while (i < s.length && WORD.test(s[i])) i++;
            } else {
                while (i < s.length && s[i] != " " && !WORD.test(s[i])) i++;
            }
            return pos(p.line, i);
        }

        wordAt(p) {
            const s = this._lines[p.line];
            let a = p.col, b = p.col;
            const test = (c) => c !== undefined && (WORD.test(s[p.col] || s[p.col - 1] || "") ? WORD.test(c) : c == " ");
            while (a > 0 && test(s[a - 1])) a--;
            while (b < s.length && test(s[b])) b++;
            return [pos(p.line, a), pos(p.line, b)];
        }

        vertical(lines, extend) {
            if (this._goal < 0) {
                this._goal = this._caret.col;
            }
            const line = this._caret.line + lines;
            if (line < 0) {
                return this.moveTo(pos(0, 0), extend);
            }
            if (line >= this._lines.length) {
                const n = this._lines.length - 1;
                return this.moveTo(pos(n, this._lines[n].length), extend);
            }
            this.moveTo(pos(line, this._goal), extend, true);
        }

        /* }}} */
        /* {{{ Scroll */

        _size() {
            const d = this.getDimensions();
            return { w: d.width || 0, h: d.height || 0 };
        }

        gutterWidth() {
            return this.lineNumbers ? Math.max(3, String(this._lines.length).length) * this._cw + 30 : 4;
        }

        maxLen() {
            if (this._maxLen < 0) {
                let m = 0;
                for (const l of this._lines) if (l.length > m) m = l.length;
                this._maxLen = m;
            }
            return this._maxLen;
        }

        scrollTo(x, y) {
            const { w, h } = this._size();
            const maxY = Math.max(0, this._lines.length * LH + PADY * 2 - h);
            const maxX = Math.max(0, this.maxLen() * this._cw + PADX * 2 + 40 - (w - this.gutterWidth()));
            x = Math.max(0, Math.min(maxX, x));
            y = Math.max(0, Math.min(maxY, y));
            if (x != this._sx || y != this._sy) {
                this._sx = x;
                this._sy = y;
                this.requestPaint();
            }
        }

        /* The caret in view */
        reveal() {
            this._blinkStart = Date.now();
            const { w, h } = this._size();
            if (h > 0) {
                const top = PADY + this._caret.line * LH;
                let y = this._sy, x = this._sx;
                if (top < y + LH) y = top - LH;
                if (top + LH * 2 > y + h) y = top + LH * 2 - h;
                const cx = this._caret.col * this._cw;
                const tw = w - this.gutterWidth() - PADX * 2;
                if (cx < x) x = cx - 40;
                if (cx > x + tw) x = cx - tw + 40;
                this.scrollTo(x, y);
            }
            this.requestPaint();
            this._emitCursor();
        }

        center() {
            const { h } = this._size();
            this.scrollTo(this._sx, PADY + this._caret.line * LH - h / 2 + LH);
        }

        _emitCursor() {
            const c = this.cursor;
            const key = c.line + ":" + c.column;
            if (key != this._emitted) {
                this._emitted = key;
                this.emit("cursor", c);
            }
        }

        /* }}} */
        /* {{{ Keyboard */

        onText(text) {
            if (this._find.open && this._find.focus) {
                this._find.query += text;
                this._find.dirty = true;
                this.findNext(0);
                return;
            }
            if (this.readOnly) return;
            text = String(text).replace(/\t/g, " ".repeat(TAB));
            if (text.length != 1) {
                return this.insert(text, "type");
            }
            const c = this._caret, line = this._lines[c.line];
            const next = line[c.col], prev = line[c.col - 1];
            this._edit("type", () => {
                if (this.hasSelection && PAIRS[text]) {
                    /* Wraps the selection */
                    const [a, b] = this.selection();
                    const inner = this.textIn(a, b);
                    const s = this._replace(a, b, text + inner + PAIRS[text]);
                    this._anchor = pos(a.line, a.col + 1);
                    this._caret = a.line == s.line ? pos(s.line, s.col - 1) : pos(s.line, s.col - 1);
                    return;
                }
                if (!this.hasSelection && next === text && (CLOSERS[text] || text == "\"" || text == "'" || text == "`")) {
                    /* Over the closing character */
                    this._caret = this._anchor = pos(c.line, c.col + 1);
                    this._entry.ops.push({ a: c, rem: "", ins: "" });
                    return;
                }
                if (CLOSERS[text] && !this.hasSelection && line.slice(0, c.col).trim() == "" && c.col >= TAB) {
                    /* A closing bracket alone on its line : one level less */
                    const to = c.col - TAB;
                    this._caret = this._anchor = this._replace(pos(c.line, to), c, text);
                    return;
                }
                const quote = text == "\"" || text == "'" || text == "`";
                const free = next === undefined || /[\s)\]};,:]/.test(next);
                if (PAIRS[text] && free && !(quote && prev !== undefined && (WORD.test(prev) || prev == text))) {
                    const [a, b] = this.selection();
                    const e = this._replace(a, b, text + PAIRS[text]);
                    this._caret = this._anchor = pos(e.line, e.col - 1);
                    return;
                }
                const [a, b] = this.selection();
                this._caret = this._anchor = this._replace(a, b, text);
            });
        }

        onKeyDown(e) {
            const shift = !!(e.shiftKey || (e.shiftKey === undefined && s_Keys.shift));
            const ctrl = !!(e.ctrlKey || e.metaKey);
            const k = e.keyCode;
            const f = this._find;

            if (k == 114 || (ctrl && k == 71)) { /* F3, Ctrl+G */
                return this.findNext(shift ? -1 : 1);
            }
            if (ctrl && k == 70) { /* Ctrl+F */
                return this.openFind();
            }
            if (f.open && f.focus) {
                switch (k) {
                    case 13: return this.findNext(shift ? -1 : 1);
                    case 40: return this.findNext(1);
                    case 38: return this.findNext(-1);
                    case 27: return this.closeFind();
                    case 9:
                        f.focus = false;
                        return this.requestPaint();
                    case 8:
                        f.query = ctrl ? f.query.replace(/\w*\W?$/, "") : f.query.slice(0, -1);
                        f.dirty = true;
                        return this.findNext(0);
                    case 65: if (ctrl) return;
                }
                if (k >= 33 && k <= 40) {
                    f.focus = false;
                } else {
                    return;
                }
            }

            const c = this._caret;
            switch (k) {
                case 37: /* left */
                    if (this.hasSelection && !shift) return this.moveTo(this.selection()[0]);
                    if (ctrl) return this.moveTo(this.wordLeft(c), shift);
                    return this.moveTo(c.col > 0 ? pos(c.line, c.col - 1)
                        : c.line > 0 ? pos(c.line - 1, this._lines[c.line - 1].length) : c, shift);
                case 39: /* right */
                    if (this.hasSelection && !shift) return this.moveTo(this.selection()[1]);
                    if (ctrl) return this.moveTo(this.wordRight(c), shift);
                    return this.moveTo(c.col < this._lines[c.line].length ? pos(c.line, c.col + 1)
                        : c.line < this._lines.length - 1 ? pos(c.line + 1, 0) : c, shift);
                case 38: /* up */
                    if (ctrl) return this.scrollTo(this._sx, this._sy - LH);
                    return this.vertical(-1, shift);
                case 40: /* down */
                    if (ctrl) return this.scrollTo(this._sx, this._sy + LH);
                    return this.vertical(1, shift);
                case 33: /* page up */
                case 34: { /* page down */
                    const n = Math.max(1, Math.floor(this._size().h / LH) - 2) * (k == 33 ? -1 : 1);
                    this.scrollTo(this._sx, this._sy + n * LH);
                    return this.vertical(n, shift);
                }
                case 36: { /* home */
                    if (ctrl) return this.moveTo(pos(0, 0), shift);
                    const first = leading(this._lines[c.line]);
                    return this.moveTo(pos(c.line, c.col == first ? 0 : first), shift);
                }
                case 35: /* end */
                    if (ctrl) {
                        const n = this._lines.length - 1;
                        return this.moveTo(pos(n, this._lines[n].length), shift);
                    }
                    return this.moveTo(pos(c.line, this._lines[c.line].length), shift);
                case 8: return this.backspace(ctrl);
                case 46: return this.deleteForward(ctrl);
                case 13: return this.newline();
                case 9: return this.tab(shift);
                case 27:
                    if (f.open) return this.closeFind();
                    if (this.hasSelection) return this.moveTo(c);
                    return;
            }
            if (!ctrl) {
                return;
            }
            switch (k) {
                case 90: return shift ? this.redo() : this.undo(); /* Z */
                case 89: return this.redo(); /* Y */
                case 65: return this.selectAll(); /* A */
                case 67: return this.copy(); /* C */
                case 88: return this.cut(); /* X */
                case 86: return this.paste(); /* V */
                case 68: return this.duplicate(); /* D */
            }
        }

        backspace(word) {
            this._edit("delete", () => {
                if (this.hasSelection) {
                    const [a, b] = this.selection();
                    this._caret = this._anchor = this._replace(a, b, "");
                    return;
                }
                const c = this._caret, line = this._lines[c.line];
                let from;
                if (word) {
                    from = this.wordLeft(c);
                } else if (c.col == 0) {
                    if (c.line == 0) return;
                    from = pos(c.line - 1, this._lines[c.line - 1].length);
                } else if (c.col <= leading(line) && c.col % TAB == 0) {
                    from = pos(c.line, c.col - TAB); /* One level of indentation */
                } else {
                    from = pos(c.line, c.col - 1);
                    const o = line[c.col - 1];
                    if (PAIRS[o] && line[c.col] == PAIRS[o]) {
                        this._caret = this._anchor = this._replace(from, pos(c.line, c.col + 1), "");
                        return;
                    }
                }
                this._caret = this._anchor = this._replace(from, c, "");
            });
        }

        deleteForward(word) {
            this._edit("delete", () => {
                if (this.hasSelection) {
                    const [a, b] = this.selection();
                    this._caret = this._anchor = this._replace(a, b, "");
                    return;
                }
                const c = this._caret;
                let to = word ? this.wordRight(c) : c.col < this._lines[c.line].length ? pos(c.line, c.col + 1)
                    : c.line < this._lines.length - 1 ? pos(c.line + 1, 0) : c;
                if (cmp(to, c) == 0) return;
                this._caret = this._anchor = this._replace(c, to, "");
            });
        }

        /* Enter : the indentation of the line, one more level after an opening bracket */
        newline() {
            this._edit("enter", () => {
                const [a, b] = this.selection();
                const line = this._lines[a.line];
                const indent = " ".repeat(Math.min(leading(line), a.col));
                const before = line.slice(0, a.col).trimEnd();
                const open = before[before.length - 1];
                const after = this._lines[b.line][b.col];
                if (CLOSERS[after] == open && open) {
                    const e = this._replace(a, b, "\n" + indent + " ".repeat(TAB) + "\n" + indent);
                    this._caret = this._anchor = pos(e.line - 1, indent.length + TAB);
                } else if (open == "{" || open == "[" || open == "(" || open == ":" && this.language == "py") {
                    this._caret = this._anchor = this._replace(a, b, "\n" + indent + " ".repeat(TAB));
                } else {
                    this._caret = this._anchor = this._replace(a, b, "\n" + indent);
                }
            });
        }

        /* Tab / Shift+Tab : indent or outdent the lines of the selection, or a tab stop */
        tab(outdent) {
            const [a, b] = this.selection();
            if (!outdent && a.line == b.line) {
                this._edit("type", () => {
                    const n = TAB - (a.col % TAB);
                    this._caret = this._anchor = this._replace(a, b, " ".repeat(n));
                });
                return;
            }
            const last = b.col == 0 && b.line > a.line ? b.line - 1 : b.line;
            this._edit("indent", () => {
                const shift = {};
                for (let i = a.line; i <= last; i++) {
                    const s = this._lines[i];
                    if (outdent) {
                        const n = Math.min(TAB, leading(s));
                        if (n) this._replace(pos(i, 0), pos(i, n), "");
                        shift[i] = -n;
                    } else if (s.length) {
                        this._replace(pos(i, 0), pos(i, 0), " ".repeat(TAB));
                        shift[i] = TAB;
                    }
                }
                const move = (p) => {
                    const d = shift[p.line] || 0;
                    return pos(p.line, p.col == 0 && d > 0 ? 0 : Math.max(0, p.col + d));
                };
                this._caret = this.clamp(move(this._caret));
                this._anchor = this.clamp(move(this._anchor));
            });
        }

        copy() {
            setClipboard(this.hasSelection ? this.selectedText : this._lines[this._caret.line] + "\n");
        }

        paste() {
            const text = getClipboard();
            if (text) {
                this.insert(text);
            }
        }

        cut() {
            this.copy();
            if (this.hasSelection) {
                return this.insert("", "cut");
            }
            const c = this._caret, n = this._lines.length;
            this._edit("cut", () => {
                const a = c.line < n - 1 ? pos(c.line, 0) : pos(Math.max(0, c.line - 1), c.line > 0 ? this._lines[c.line - 1].length : 0);
                const b = c.line < n - 1 ? pos(c.line + 1, 0) : pos(c.line, this._lines[c.line].length);
                this._replace(a, b, "");
                this._caret = this._anchor = this.clamp(pos(c.line, c.col));
            });
        }

        duplicate() {
            this._edit("duplicate", () => {
                const c = this._caret, a = this._anchor;
                const s = this._lines[c.line];
                this._replace(pos(c.line, s.length), pos(c.line, s.length), "\n" + s);
                this._caret = pos(c.line + 1, c.col);
                this._anchor = pos(a.line + 1, a.col);
            });
        }

        /* }}} */
        /* {{{ Find */

        openFind(query) {
            const f = this._find;
            f.open = true;
            f.focus = true;
            const [a, b] = this.selection();
            if (query !== undefined) {
                f.query = query;
            } else if (this.hasSelection && a.line == b.line) {
                f.query = this.selectedText;
            }
            f.dirty = true;
            this.findNext(0);
            this.requestPaint();
        }

        closeFind() {
            this._find.open = false;
            this._find.focus = false;
            this.requestPaint();
        }

        find(query) {
            this.openFind(query);
            return this._find.count;
        }

        /* All the matches : [line, col] pairs (case insensitive) */
        matches() {
            const f = this._find;
            if (f.dirty) {
                f.dirty = false;
                f.list = [];
                const q = f.query.toLowerCase();
                if (q) {
                    for (let i = 0; i < this._lines.length; i++) {
                        const s = this._lines[i];
                        let j = s.toLowerCase().indexOf(q);
                        while (j >= 0) {
                            f.list.push(i, j);
                            j = s.toLowerCase().indexOf(q, j + q.length);
                        }
                    }
                }
                f.count = f.list.length / 2;
            }
            return f.list;
        }

        /* Selects the next match (direction 1, -1, or 0 : the first one from the start of the selection) */
        findNext(direction = 1) {
            const f = this._find;
            if (!f.open) {
                f.open = true;
            }
            const list = this.matches();
            const q = f.query;
            this.requestPaint();
            if (!list.length) {
                f.index = -1;
                return false;
            }
            const [a, b] = this.selection();
            const from = direction < 0 ? a : direction > 0 ? b : a;
            let k = -1;
            if (direction < 0) {
                for (let i = list.length - 2; i >= 0; i -= 2) {
                    if (cmp(pos(list[i], list[i + 1]), from) < 0) { k = i; break; }
                }
                if (k < 0) k = list.length - 2;
            } else {
                for (let i = 0; i < list.length; i += 2) {
                    if (cmp(pos(list[i], list[i + 1]), from) >= 0) { k = i; break; }
                }
                if (k < 0) k = 0;
            }
            f.index = k / 2;
            this._anchor = pos(list[k], list[k + 1]);
            this._caret = pos(list[k], list[k + 1] + q.length);
            this.reveal();
            return true;
        }

        _findRect(w) {
            return { x: w - 330, y: 8, w: 310, h: 34 };
        }

        /* }}} */
        /* {{{ Mouse */

        hitTest(x, y) {
            const line = Math.floor((y - PADY + this._sy) / LH);
            if (line < 0) return pos(0, 0);
            if (line >= this._lines.length) {
                const n = this._lines.length - 1;
                return pos(n, this._lines[n].length);
            }
            const col = Math.round((x - this.gutterWidth() - PADX + this._sx) / this._cw);
            return this.clamp(pos(line, col));
        }

        onPointerDown(e) {
            const x = e.layerX, y = e.layerY;
            const { w, h } = this._size();
            this._drag = null;
            /* The find bar */
            const f = this._find;
            if (f.open) {
                const r = this._findRect(w);
                if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
                    const bx = x - r.x;
                    if (bx > r.w - 30) this.closeFind();
                    else if (bx > r.w - 58) this.findNext(1);
                    else if (bx > r.w - 86) this.findNext(-1);
                    else f.focus = true;
                    this.requestPaint();
                    this._drag = "none";
                    return;
                }
                f.focus = false;
            }
            /* The scroll bar */
            const total = this._lines.length * LH + PADY * 2;
            if (x > w - 12 && total > h) {
                this._drag = "bar";
                this._barStart = this._sy;
                const thumb = Math.max(30, h * h / total);
                const ty = this._sy / (total - h) * (h - thumb);
                if (y < ty || y > ty + thumb) {
                    this.scrollTo(this._sx, (y - thumb / 2) / (h - thumb) * (total - h));
                    this._barStart = this._sy;
                }
                return;
            }
            const p = this.hitTest(x, y);
            const t = Date.now();
            this._clicks = t - this._lastDown < 400 && this._lastLine == p.line ? this._clicks % 3 + 1 : 1;
            this._lastDown = t;
            this._lastLine = p.line;
            this._down = { x, y };
            if (x < this.gutterWidth()) {
                this._drag = "lines";
                this._lineAnchor = p.line;
                this._selectLines(p.line, p.line);
                return;
            }
            this._drag = "text";
            if (this._clicks == 2) {
                this._wordAnchor = this.wordAt(p);
                [this._anchor, this._caret] = this._wordAnchor;
                this.reveal();
            } else if (this._clicks == 3) {
                this._lineAnchor = p.line;
                this._drag = "lines";
                this._selectLines(p.line, p.line);
            } else {
                this._wordAnchor = null;
                this.moveTo(p, !!(e.shiftKey || s_Keys.shift));
            }
        }

        _selectLines(l1, l2) {
            const a = Math.min(l1, l2), b = Math.max(l1, l2);
            this._anchor = pos(a, 0);
            this._caret = b < this._lines.length - 1 ? pos(b + 1, 0) : pos(b, this._lines[b].length);
            this.reveal();
        }

        onPointerMove(dx, dy, e) {
            if (!this._drag || this._drag == "none") return;
            const { h } = this._size();
            if (this._drag == "bar") {
                const total = this._lines.length * LH + PADY * 2;
                const thumb = Math.max(30, h * h / total);
                this.scrollTo(this._sx, this._barStart + dy / (h - thumb) * (total - h));
                return;
            }
            const x = this._down.x + dx, y = this._down.y + dy;
            /* Out of the editor : it scrolls */
            if (y < 0) this.scrollTo(this._sx, this._sy + y / 2);
            if (y > h) this.scrollTo(this._sx, this._sy + (y - h) / 2);
            const p = this.hitTest(x, y);
            if (this._drag == "lines") {
                return this._selectLines(this._lineAnchor, p.line);
            }
            if (this._wordAnchor) {
                const [ws, we] = this.wordAt(p);
                if (cmp(p, this._wordAnchor[0]) < 0) {
                    this._anchor = this._wordAnchor[1];
                    this._caret = ws;
                } else {
                    this._anchor = this._wordAnchor[0];
                    this._caret = we;
                }
                return this.reveal();
            }
            this._caret = p;
            this.reveal();
        }

        onPointerUp() {
            this._drag = null;
        }

        onFocus() {
            this._blinkStart = Date.now();
            this.requestPaint();
        }

        onBlur() {
            clearTimeout(this._blinkTimer);
            this._blinkTimer = null;
            this.requestPaint();
        }

        caretVisible() {
            if (!this.focused) return false;
            const t = Date.now() - this._blinkStart;
            if (!this._blinkTimer) {
                this._blinkTimer = setTimeout(() => {
                    this._blinkTimer = null;
                    if (this.focused) this.requestPaint();
                }, BLINK - (t % BLINK) + 5);
            }
            return Math.floor(t / BLINK) % 2 == 0;
        }

        /* }}} */
        /* {{{ Colors : the tokens of a line, with the state at its start (in a comment, a template) */

        _tokens(i) {
            const s = this._st[i] || 0, text = this._lines[i];
            const c = this._tok[i];
            if (c && c.s === s && c.t === text) {
                return c;
            }
            const lang = this.language;
            const prefix = s == 1 ? "/*" : s == 2 ? "`" : "";
            const raw = text.length > 2000 ? [["plain", text]] : (UI.highlight(prefix + text, lang)[0] || []);
            let end = 0;
            if (STATEFUL[lang] && raw.length) {
                const [type, last] = raw[raw.length - 1];
                if (type == "comment" && last.startsWith("/*") && !(last.length >= 4 && last.endsWith("*/"))) {
                    end = 1;
                } else if (lang == "js" && type == "string" && last[0] == "`" &&
                    !(last.length >= 2 && last.endsWith("`") && !/(^|[^\\])(\\\\)*\\`$/.test(last))) {
                    end = 2;
                }
            }
            /* Removes the prefix from the tokens */
            let cut = prefix.length;
            const toks = [];
            for (const [type, t] of raw) {
                if (cut >= t.length) { cut -= t.length; continue; }
                toks.push([type, cut ? t.slice(cut) : t]);
                cut = 0;
            }
            return (this._tok[i] = { s, t: text, k: toks, end });
        }

        /* The states of the lines up to |last| */
        _states(last) {
            for (let i = this._stValid - 1; i < last && i < this._lines.length - 1; i++) {
                const s = this._st[i] || 0, text = this._lines[i];
                /* Only a comment or a template opens a state : most lines need no tokens */
                this._st[i + 1] = s == 0 && text.indexOf("/*") < 0 && text.indexOf("`") < 0 ? 0 : this._tokens(i).end;
                this._stValid = i + 2;
            }
        }

        /* The bracket that matches the one at the caret : [p, q] or null */
        _brackets() {
            const c = this._caret, s = this._lines[c.line];
            let at = -1;
            if (PAIRS[s[c.col]] && "([{".includes(s[c.col]) || CLOSERS[s[c.col]]) at = c.col;
            else if ("([{".includes(s[c.col - 1] || "x") || CLOSERS[s[c.col - 1]]) at = c.col - 1;
            if (at < 0) return null;
            const ch = s[at], forward = !CLOSERS[ch];
            const other = forward ? PAIRS[ch] : CLOSERS[ch];
            let depth = 0;
            for (let l = c.line, n = 0; l >= 0 && l < this._lines.length && n < 400; l += forward ? 1 : -1, n++) {
                const t = this._lines[l];
                let i = l == c.line ? at : forward ? 0 : t.length - 1;
                for (; i >= 0 && i < t.length; i += forward ? 1 : -1) {
                    if (t[i] == ch) depth++;
                    else if (t[i] == other && --depth == 0) return [pos(c.line, at), pos(l, i)];
                }
            }
            return null;
        }

        /* }}} */
        /* {{{ Paint */

        paint(ctx, w, h) {
            const t0 = now();
            const t = UI.theme, pal = palette();
            const cw = this._cw, lines = this._lines, n = lines.length;
            const gw = this.gutterWidth();
            const x0 = gw + PADX - this._sx;
            const first = Math.max(0, Math.floor((this._sy - PADY) / LH));
            const last = Math.min(n - 1, Math.floor((this._sy + h - PADY) / LH));
            const yOf = (i) => PADY + i * LH - this._sy;
            const font = { fontSize: FONT, fontFamily: t.fontFamilyMono };
            const [sa, sb] = this.selection();
            const c = this._caret;

            ctx.fillStyle = pal.bg;
            ctx.fillRect(0, 0, w, h);

            ctx.save();
            ctx.beginPath();
            ctx.rect(gw, 0, w - gw, h);
            ctx.clip();

            /* The current line */
            if (!this.hasSelection && c.line >= first && c.line <= last) {
                ctx.fillStyle = pal.line;
                ctx.fillRect(gw, yOf(c.line), w - gw, LH);
            }

            /* Indent guides */
            ctx.fillStyle = pal.guide;
            let lastIndent = 0;
            for (let i = first; i <= last; i++) {
                const s = lines[i];
                const ind = s.trim() ? leading(s) : lastIndent;
                lastIndent = s.trim() ? ind : lastIndent;
                for (let k = TAB; k < ind; k += TAB) {
                    ctx.fillRect(Math.round(x0 + k * cw), yOf(i), 1, LH);
                }
            }

            /* The selection */
            if (this.hasSelection) {
                ctx.fillStyle = pal.sel;
                for (let i = Math.max(first, sa.line); i <= Math.min(last, sb.line); i++) {
                    const a = i == sa.line ? sa.col : 0;
                    const b = i == sb.line ? sb.col : lines[i].length + 1;
                    ctx.fillRect(x0 + a * cw, yOf(i), Math.max(cw / 2, (b - a) * cw), LH);
                }
            }

            /* Matches of the find bar */
            const f = this._find;
            if (f.open && f.query) {
                const q = f.query.toLowerCase();
                for (let i = first; i <= last; i++) {
                    const s = lines[i].toLowerCase();
                    for (let j = s.indexOf(q); j >= 0; j = s.indexOf(q, j + q.length)) {
                        const cur = i == sa.line && j == sa.col && sb.line == i && sb.col == j + q.length;
                        ctx.fillStyle = cur ? pal.current : pal.match;
                        ctx.fillRect(x0 + j * cw, yOf(i) + 1, q.length * cw, LH - 2, 3);
                    }
                }
            }

            /* The matching brackets */
            const br = this.focused ? this._brackets() : null;
            if (br) {
                ctx.strokeStyle = t.mutedForeground;
                ctx.lineWidth = 1;
                for (const p of br) {
                    if (p.line >= first && p.line <= last) {
                        ctx.strokeRect(x0 + p.col * cw + 0.5, yOf(p.line) + 2.5, cw - 1, LH - 5, 2);
                    }
                }
            }

            /* The text */
            this._states(last);
            UI.setFont(ctx, font);
            ctx.textBaseline = "middle";
            const right = w + cw;
            for (let i = first; i <= last; i++) {
                const y = yOf(i) + LH / 2 + 0.5;
                let x = x0;
                for (const [type, text] of this._tokens(i).k) {
                    const tw = text.length * cw;
                    if (x + tw >= gw) {
                        ctx.fillStyle = pal[type] || pal.plain;
                        ctx.fillText(text, x, y);
                    }
                    x += tw;
                    if (x > right) break;
                }
            }

            /* The caret */
            if (this.caretVisible() && !(f.open && f.focus)) {
                ctx.fillStyle = t.foreground;
                ctx.fillRect(Math.round(x0 + c.col * cw) - 1, yOf(c.line) + 2, 2, LH - 4);
            }
            ctx.restore();

            /* The gutter */
            if (this.lineNumbers) {
                ctx.fillStyle = pal.gutter;
                ctx.fillRect(0, 0, gw, h);
                ctx.fillStyle = t.border;
                ctx.fillRect(gw - 1, 0, 1, h);
                UI.setFont(ctx, font);
                for (let i = first; i <= last; i++) {
                    const s = String(i + 1);
                    ctx.fillStyle = i == c.line ? t.foreground : t.mutedForeground;
                    ctx.globalAlpha = i == c.line ? 1 : 0.6;
                    ctx.fillText(s, gw - 14 - s.length * cw, yOf(i) + LH / 2 + 0.5);
                }
                ctx.globalAlpha = 1;
            }

            /* The scroll bar */
            const total = n * LH + PADY * 2;
            if (total > h) {
                const active = this.hovered || this._drag == "bar" || Date.now() - this._lastScroll < 1200;
                const a = this.tween("bar", active ? 1 : 0.35, 200);
                const thumb = Math.max(30, h * h / total);
                const ty = this._sy / (total - h) * (h - thumb);
                ctx.globalAlpha = a;
                ctx.fillStyle = t.mutedForeground;
                ctx.globalAlpha = a * 0.5;
                ctx.fillRect(w - 9, ty + 2, 6, thumb - 4, 3);
                /* The matches on the track */
                if (f.open && f.count) {
                    ctx.fillStyle = "#facc15";
                    const list = this.matches();
                    for (let i = 0; i < list.length && i < 4000; i += 2) {
                        ctx.fillRect(w - 10, list[i] / n * h, 8, 2);
                    }
                }
                ctx.globalAlpha = 1;
            }

            if (f.open) {
                this._paintFind(ctx, w);
            }
            this.paintTime = now() - t0;
        }

        _paintFind(ctx, w) {
            const t = UI.theme, f = this._find, r = this._findRect(w);
            this.matches();
            ctx.save();
            ctx.shadowBlur = 16;
            ctx.shadowColor = "rgba(0,0,0,0.35)";
            ctx.shadowOffsetY = 4;
            ctx.fillStyle = t.popover || t.card || t.background;
            ctx.fillRect(r.x, r.y, r.w, r.h, 8);
            ctx.restore();
            ctx.lineWidth = 1;
            ctx.strokeStyle = f.focus ? t.ring || t.primary : t.border;
            ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 8);

            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyMono });
            ctx.textBaseline = "middle";
            const ty = r.y + r.h / 2 + 0.5;
            const q = f.query;
            const qw = q ? ctx.measureText(q).width : 0;
            ctx.save();
            ctx.beginPath();
            ctx.rect(r.x + 10, r.y, 150, r.h);
            ctx.clip();
            const qx = r.x + 12 - Math.max(0, qw - 140);
            ctx.fillStyle = q ? t.foreground : t.mutedForeground;
            ctx.fillText(q || "Find", qx, ty);
            if (f.focus && this.focused && Math.floor((Date.now() - this._blinkStart) / BLINK) % 2 == 0) {
                ctx.fillStyle = t.foreground;
                ctx.fillRect(qx + qw + 1, r.y + 9, 2, r.h - 18);
                this.caretVisible();
            }
            ctx.restore();

            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
            const label = !q ? "" : f.count ? `${(f.index >= 0 ? f.index : 0) + 1} of ${f.count}` : "No results";
            ctx.fillStyle = f.count || !q ? t.mutedForeground : t.destructive || "#f87171";
            ctx.fillText(label, r.x + 168, ty);

            /* Previous, next, close */
            ctx.strokeStyle = t.foreground;
            ctx.lineWidth = 1.5;
            const cx = r.x + r.w;
            const chevron = (x, up) => {
                ctx.beginPath();
                ctx.moveTo(x - 4, ty + (up ? 2 : -2));
                ctx.lineTo(x, ty + (up ? -2 : 2));
                ctx.lineTo(x + 4, ty + (up ? 2 : -2));
                ctx.stroke();
            };
            chevron(cx - 72, true);
            chevron(cx - 44, false);
            ctx.beginPath();
            ctx.moveTo(cx - 19, ty - 4); ctx.lineTo(cx - 11, ty + 4);
            ctx.moveTo(cx - 11, ty - 4); ctx.lineTo(cx - 19, ty + 4);
            ctx.stroke();
        }

        /* }}} */
    }

    UI.define("code-editor", CodeEditor);

    /* Shift and Ctrl for the mouse */
    window.on("keydown", (e) => {
        if (e.keyCode == 16) s_Keys.shift = true;
        if (e.keyCode == 17) s_Keys.ctrl = true;
    });
    window.on("keyup", (e) => {
        if (e.keyCode == 16) s_Keys.shift = false;
        if (e.keyCode == 17) s_Keys.ctrl = false;
    });
})();
