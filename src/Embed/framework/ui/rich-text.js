/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-rich-text> : rich text laid out and drawn natively (TextLayout), that
    can be selected and edited.

        <ui-rich-text editable columns="2">
            <h1>A title</h1>
            <p dropcap="3" align="justify">Once <b>upon</b> a <i>time</i>...</p>
            <img src="moon.png" float="ellipse" margin="12" draggable
                 style="left: 180, top: 120, width: 160, height: 160"/>
        </ui-rich-text>

    Content : the markup above (p, h1-h3, blockquote, b, i, u, s, a, span,
    mark, code, br), `value` (plain text), or `content` (the paragraphs
    TextLayout.setContent() takes). The fonts, the size and the color of the
    text are the styles of the element (fontFamily, fontSize, color).

    Floats : any other child element. The text flows around it (float="rect",
    "ellipse", or a path : float="M0 0 L100 0 L50 80 Z"), and around
    what exclude() adds. A float with `draggable` follows the mouse, the text
    is laid out again at each move.

    Selection : drag (in any direction, the text scrolls past the edges),
    double click for a word, triple click for a paragraph, Shift + click.
    Keyboard : arrows, Ctrl + arrows by word, Home / End, Ctrl + Home / End,
    Page Up / Down, with Shift to select; Ctrl + A, C, and with `editable`
    X, V, Z, Y, B, I, U, Backspace / Delete (Ctrl : a word), Enter.

    Events : "input" (the text changed), "select", "link" ({ href }).
*/
(function() {
    const BLINK = 530;
    /* Two clicks closer than this are a double click */
    const CLICK_MS = 400, CLICK_PX = 5;

    /* The clipboard of the system (a variable without document) */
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

    /* {{{ Markup : the children of the element that are text */

    const BLOCKS = {
        p:          {},
        h1:         { scale: 2.1, weight: 700, spaceAfter: 0.5, lineHeight: 1.15 },
        h2:         { scale: 1.55, weight: 700, spaceAfter: 0.5, lineHeight: 1.2 },
        h3:         { scale: 1.2, weight: 700, spaceAfter: 0.4, lineHeight: 1.25 },
        blockquote: { italic: true, marginLeft: 1.5, marginRight: 1.5 }
    };

    const INLINES = {
        b: { weight: 700 }, strong: { weight: 700 },
        i: { italic: true }, em: { italic: true },
        u: { underline: true }, s: { strike: true }, del: { strike: true },
        a: {}, span: {}, mark: {}, code: {}, br: {}
    };

    const number = (v) => {
        const n = parseFloat(v);
        return isNaN(n) ? undefined : n;
    };

    /* The attributes of a tag that are styles of TextLayout */
    function styleOf(attributes = {}) {
        const out = {};
        const a = attributes;
        if (a.font) out.font = a.font;
        if (a.color) out.color = a.color;
        if (a.background) out.background = a.background;
        if (a.link || a.href) out.link = a.link || a.href;
        if (a.features !== undefined) out.features = a.features;
        for (const [name, key] of [["size", "size"], ["weight", "weight"], ["spacing", "letterSpacing"],
            ["letterspacing", "letterSpacing"], ["rise", "rise"], ["indent", "indent"],
            ["lineheight", "lineHeight"], ["spacebefore", "spaceBefore"], ["spaceafter", "spaceAfter"],
            ["marginleft", "marginLeft"], ["marginright", "marginRight"], ["dropcap", "dropCap"]]) {
            const v = number(a[name] !== undefined ? a[name] : a[key]);
            if (v !== undefined) out[key] = v;
        }
        if (a.align) out.align = a.align;
        for (const name of ["italic", "underline", "strike", "bold"]) {
            if (a[name] !== undefined) out[name] = a[name] !== "false";
        }
        return out;
    }

    const collapse = (text) => String(text).replace(/\s+/g, " ");

    /* The runs of the inline nodes of a paragraph */
    function runsOf(nodes, style, theme, out = []) {
        for (const node of nodes || []) {
            if (node.type == "textNode") {
                const text = collapse(node.text);
                if (text) {
                    out.push(Object.assign({}, style, { text }));
                }
                continue;
            }
            if (node.type == "br") {
                out.push(Object.assign({}, style, { text: "\u2028" }));
                continue;
            }
            /* Their colors are chosen when the content is applied, from the color of the text */
            const inline = Object.assign({}, INLINES[node.type] || {});
            if (node.type == "a" || node.type == "mark" || node.type == "code") {
                inline.look = node.type;
            }
            runsOf(node.children, Object.assign({}, style, inline, styleOf(node.attributes)), theme, out);
        }
        return out;
    }

    /* The spaces at the ends of a paragraph and around its line breaks don't count */
    function trimRuns(runs) {
        for (let i = 0; i < runs.length; i++) {
            const previous = i > 0 ? runs[i - 1].text : "";
            if (i == 0 || previous.endsWith(" ") || previous.endsWith("\u2028")) {
                runs[i].text = runs[i].text.replace(/^ /, "");
            }
        }
        if (runs.length) {
            const last = runs[runs.length - 1];
            last.text = last.text.replace(/ $/, "");
        }
        return runs.filter(run => run.text !== "");
    }

    /* }}} */

    class RichText extends UI.Component {
        static get props() {
            return {
                /* The text, without its styles */
                value:          { type: String },
                editable:       { type: Boolean, default: false },
                selectable:     { type: Boolean, default: true },
                /* More than one : the text goes from a column to the next, as tall as the element */
                columns:        { type: Number, default: 1 },
                gutter:         { type: Number, default: 28 },
                /* Space around the text */
                inset:          { type: Number, default: 0 },
                align:          { type: String, default: "left" },
                /* Height of the lines, a multiple of the font size (0 : what the font says) */
                leading:        { type: Number, default: 1.45 },
                paragraphSpacing: { type: Number, default: 0.6 },
                /* The element is as tall as its text */
                fit:            { type: Boolean, default: false },
                selectionColor: { type: String },
                caretColor:     { type: String }
            };
        }

        /* Without selection, edition nor float to drag, the mouse is for what contains it */
        get interactive() {
            return !!(this.editable || this.selectable || (this._floats && this._floats.some(f => f.draggable)));
        }
        get focusable() { return this.editable || this.selectable; }
        get acceptsText() { return this.editable; }
        /* The keyboard of a screen : return makes a line */
        textInputOptions() { return { multiline: true }; }
        get wantsTab() { return this.editable; }
        cursorStyle() { return this.editable || this.selectable ? "text" : "default"; }

        constructor(attributes) {
            super(attributes);

            this.style.overflow = false;

            this.layout   = new TextLayout();
            this._content = null;
            this._anchor  = 0;
            this._focus   = 0;
            this._upstream = false;
            this._sy      = 0;
            this._w       = 0;
            this._h       = 0;
            this._floats  = [];
            this._drag    = null;
            this._clicks  = 0;
            this._lastDown = { t: 0, x: 0, y: 0 };
            this._blinkStart = 0;
            this._blinkTimer = null;
            this._scrollTimer = null;
            this._typing  = false;
            this._styleKey = "";
            /* Drawn under and over the text : fn(ctx, x, y, w, h), x and y being where the text starts */
            this.underlay = null;
            this.overlay  = null;
            /* What the last paint did */
            this.stats = { blobs: 0, paint: 0 };

            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollTo(this._sy + (e.relY || 0));
            });

            this.on("mousemove", (e) => this._onHover(e));
        }

        /* {{{ Content */

        createTree(children) {
            const theme = UI.theme;
            const paragraphs = [];
            const rest = [];
            let inline = [];

            const flush = () => {
                /* An empty line between two texts starts a paragraph */
                const runs = trimRuns(runsOf(inline, {}, theme));
                inline = [];
                if (runs.length) {
                    paragraphs.push({ runs });
                }
            };

            for (const child of children || []) {
                if (child.type == "textNode") {
                    const parts = String(child.text).split(/\n\s*\n/);
                    parts.forEach((part, i) => {
                        if (i > 0) flush();
                        if (part.trim() || inline.length) {
                            inline.push({ type: "textNode", text: part });
                        }
                    });
                } else if (BLOCKS[child.type]) {
                    flush();
                    paragraphs.push(Object.assign({ block: child.type, runs: trimRuns(runsOf(child.children, {}, theme)) },
                                                  styleOf(child.attributes)));
                } else if (INLINES[child.type]) {
                    inline.push(child);
                } else {
                    rest.push(child);
                }
            }
            flush();

            if (paragraphs.length) {
                this.content = paragraphs;
            }

            return super.createTree(rest);
        }

        onload() {
            super.onload();
            /* The children that aren't text are floats */
            for (const child of this.getChildren()) {
                if (!this._floats.some(f => f.el === child)) {
                    const a = child.attributes || {};
                    this.addFloat(child, {
                        shape: a.float || "rect",
                        margin: a.margin !== undefined ? parseFloat(a.margin) : 10,
                        wrap: a.wrap || "both",
                        draggable: a.draggable !== undefined && a.draggable !== "false"
                    });
                }
            }
        }

        propChanged(name, value) {
            switch (name) {
                case "value":
                    if (value !== this._emitted) {
                        this.content = String(value === undefined || value === null ? "" : value);
                    }
                    break;
                case "align":
                case "leading":
                case "paragraphSpacing":
                    this._styleKey = "";
                    break;
                case "editable":
                case "selectable":
                    this._uiFocusable = this.focusable;
                    this.style.cursor = this.cursorStyle();
                    break;
            }
            this._w = 0;
            this.requestPaint();
        }

        /* The paragraphs, as TextLayout.setContent() takes them (see docs) */
        get content() {
            return this._content;
        }

        set content(content) {
            this._content = content;
            this._styleKey = "";
            this._anchor = this._focus = 0;
            this._upstream = false;
            this._sy = 0;
            this._applyContent();
            this.requestPaint();
        }

        /* The text, a line per paragraph ("text" is taken by the elements) */
        get plainText() {
            return this.layout.text();
        }

        /* The default styles : the ones of the element, then of the theme */
        _defaults() {
            const s = this.style, t = UI.theme;
            return {
                font: s.fontFamily || t.fontFamily,
                size: +s.fontSize || t.fontSize,
                color: s.color || t.foreground,
                lineHeight: this.leading,
                align: s.textAlign || this.align || "left"
            };
        }

        /* A link, a highlight or code of the markup : what it looks like on this text */
        _look(run, d) {
            if (!run || typeof run != "object" || !run.look) {
                return run;
            }
            const t = UI.theme;
            const out = Object.assign({}, run);
            delete out.look;

            switch (run.look) {
                case "a":
                    if (out.color === undefined) out.color = t.primary;
                    if (out.underline === undefined) out.underline = true;
                    break;
                case "mark":
                    if (out.background === undefined) out.background = UI.alpha(t.warning, 0.35);
                    break;
                case "code":
                    if (out.font === undefined) out.font = t.fontFamilyMono;
                    if (out.background === undefined) out.background = UI.alpha(d.color, 0.09);
                    break;
            }
            return out;
        }

        _applyContent() {
            const d = this._defaults();
            const key = JSON.stringify(d) + this.paragraphSpacing;
            const L = this.layout;

            if (key === this._styleKey) {
                return;
            }
            /* An edited text isn't replaced by what it was made from */
            if (this._styleKey && (L.canUndo || L.canRedo)) {
                this._styleKey = key;
                return;
            }
            this._styleKey = key;

            L.setDefaultStyle(d);

            let content = this._content;
            if (content === null || content === undefined) {
                content = "";
            }
            if (typeof content == "string") {
                content = content.split("\n");
            }

            const space = this.paragraphSpacing * d.size;
            const list = (Array.isArray(content) ? content : [content]).map((p) => {
                if (typeof p == "string") {
                    return { text: p, spaceAfter: space };
                }
                const block = BLOCKS[p.block] || {};
                const out = Object.assign({ spaceAfter: space }, p);
                const size = p.size || d.size * (block.scale || 1);
                if (block.scale) out.size = size;
                if (block.weight && p.weight === undefined) out.weight = block.weight;
                if (block.italic && p.italic === undefined) out.italic = true;
                if (block.lineHeight && p.lineHeight === undefined) out.lineHeight = block.lineHeight;
                if (block.spaceAfter !== undefined && p.spaceAfter === undefined) out.spaceAfter = block.spaceAfter * size;
                if (block.marginLeft && p.marginLeft === undefined) out.marginLeft = block.marginLeft * d.size;
                if (block.marginRight && p.marginRight === undefined) out.marginRight = block.marginRight * d.size;
                delete out.block;
                if (Array.isArray(out.runs)) {
                    out.runs = out.runs.map(run => this._look(run, d));
                }
                return out;
            });

            L.setContent(list);
        }

        /* }}} */
        /* {{{ Geometry */

        _size() {
            const d = this.getDimensions();
            return { w: d.width || 0, h: d.height || 0 };
        }

        /* The frames of the text, from the size of the element */
        _sync(w, h) {
            this._applyContent();

            const key = w + "x" + h + "/" + this.columns + "/" + this.gutter + "/" + this.inset;
            if (key !== this._frameKey) {
                this._frameKey = key;
                const inset = this.inset;
                const n = Math.max(1, Math.round(this.columns));
                const width = Math.max(10, w - inset * 2);

                if (n == 1) {
                    this.layout.width = width;
                } else {
                    const gap = this.gutter;
                    const cw = Math.max(10, (width - gap * (n - 1)) / n);
                    const frames = [];
                    for (let i = 0; i < n; i++) {
                        frames.push({ x: i * (cw + gap), y: 0, width: cw, height: Math.max(10, h - inset * 2) });
                    }
                    this.layout.setFrames(frames);
                }
            }

            for (const f of this._floats) {
                this._syncFloat(f);
            }
        }

        measure() {
            if (!this.fit || !this.layout) {
                return;
            }
            const { w } = this._size();
            if (w > 0) {
                this._sync(w, this._h || 0);
                const height = Math.ceil(this.layout.height + this.inset * 2);
                if (this.style.height !== height) {
                    this.style.height = height;
                }
            }
        }

        /* How far the text is scrolled (scrollTo() changes it) */
        get scrollOffset() {
            return this._sy;
        }

        get contentHeight() {
            return this.layout.height + this.inset * 2;
        }

        get maxScroll() {
            if (this.columns > 1) {
                return 0;
            }
            return Math.max(0, this.contentHeight - this._size().h);
        }

        scrollTo(y) {
            y = Math.max(0, Math.min(this.maxScroll, y));
            if (y !== this._sy) {
                this._sy = y;
                for (const f of this._floats) {
                    this._placeFloat(f);
                }
                this.requestPaint();
                this.emit("scrolled", { top: y });
            }
        }

        /* Scrolls so that the caret is visible */
        reveal() {
            const r = this.layout.caretRect(this._focus, this._upstream);
            const { h } = this._size();
            if (r && h > 0 && this.columns <= 1) {
                const top = r.y + this.inset, bottom = top + r.height;
                /* The first and the last lines are shown with the space around the text */
                if (top - 4 < this._sy) {
                    this.scrollTo(r.y < r.height / 2 ? 0 : top - 4);
                } else if (bottom + 4 > this._sy + h) {
                    this.scrollTo(r.y + r.height * 1.5 > this.layout.height ? this.maxScroll : bottom + 4 - h);
                }
            }
            this._blinkStart = Date.now();
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Floats and exclusions */

        _floatDef(f) {
            const inset = this.inset;
            const def = { x: f.x - inset, y: f.y - inset, width: f.width, height: f.height,
                          margin: f.margin, wrap: f.wrap };
            if (f.shape == "rect" || f.shape == "ellipse" || f.shape == "circle") {
                def.type = f.shape == "circle" ? "ellipse" : f.shape;
                def.radius = f.radius || 0;
            } else {
                /* A path, in the coordinates of the float */
                def.path = f.shape;
            }
            return def;
        }

        /*
            The text flows around |el|, a child of the element placed by its
            left and top : { shape: "rect" | "ellipse" | an SVG path | a
            Path2D | [points], margin, radius, wrap: "both" | "left" | "right"
            | "largest" | "none", draggable, x, y }. (Not a <view> : it fills
            its parent.)
        */
        addFloat(el, options = {}) {
            if (el.getParent && el.getParent() !== this) {
                this.add(el);
            }
            el.style.position = "relative";

            const f = {
                el,
                shape: options.shape || "rect",
                margin: options.margin === undefined ? 10 : options.margin,
                radius: options.radius || 0,
                wrap: options.wrap || "both",
                draggable: !!options.draggable,
                x: options.x !== undefined ? options.x : (+el.style.left || 0),
                y: options.y !== undefined ? options.y : (+el.style.top || 0),
                width: +el.style.width || 0,
                height: +el.style.height || 0,
                id: 0
            };

            f.id = this.layout.addExclusion(this._floatDef(f));
            this._placeFloat(f);
            if (f.draggable) {
                el.style.cursor = "pointer";
            }
            this._floats.push(f);
            this.requestPaint();
            return f;
        }

        removeFloat(el) {
            const i = this._floats.findIndex(f => f.el === el || f === el);
            if (i >= 0) {
                this.layout.removeExclusion(this._floats[i].id);
                this._floats.splice(i, 1);
                this.requestPaint();
            }
        }

        /* A float moved to x, y (from the corner of the element, scroll included) */
        moveFloat(el, x, y) {
            const f = this._floats.find(f => f.el === el || f === el);
            if (f) {
                f.x = x;
                f.y = y;
                this._placeFloat(f);
                this.layout.updateExclusion(f.id, this._floatDef(f));
                this.requestPaint();
            }
        }

        _placeFloat(f) {
            f.el.style.left = f.x;
            f.el.style.top = f.y - this._sy;
        }

        /* The size of a float is the one of its element, once it's laid out */
        _syncFloat(f) {
            const d = f.el.getDimensions ? f.el.getDimensions() : null;
            if (d && d.width > 0 && d.height > 0 && (d.width !== f.width || d.height !== f.height)) {
                f.width = d.width;
                f.height = d.height;
                this.layout.updateExclusion(f.id, this._floatDef(f));
            }
        }

        /*
            An exclusion without element : what TextLayout.addExclusion()
            takes, from the corner of the element. Returns { id,
            update(def), remove() }.
        */
        exclude(def) {
            const shift = (d) => {
                const out = Object.assign({}, d);
                if (out.x !== undefined) out.x -= this.inset;
                if (out.y !== undefined) out.y -= this.inset;
                return out;
            };
            const id = this.layout.addExclusion(shift(def));
            this.requestPaint();
            return {
                id,
                update: (d) => {
                    this.layout.updateExclusion(id, shift(d));
                    this.requestPaint();
                },
                remove: () => {
                    this.layout.removeExclusion(id);
                    this.requestPaint();
                }
            };
        }

        /* }}} */
        /* {{{ Selection */

        get selection() {
            return { start: Math.min(this._anchor, this._focus), end: Math.max(this._anchor, this._focus),
                     anchor: this._anchor, focus: this._focus };
        }

        get hasSelection() {
            return this._anchor != this._focus;
        }

        get selectedText() {
            const s = this.selection;
            return this.layout.text(s.start, s.end);
        }

        select(anchor, focus = anchor, upstream = false) {
            const length = this.layout.length;
            anchor = Math.max(0, Math.min(length, anchor));
            focus = Math.max(0, Math.min(length, focus));
            if (anchor !== this._anchor || focus !== this._focus || upstream !== this._upstream) {
                this._anchor = anchor;
                this._focus = focus;
                this._upstream = upstream;
                this.emit("select", this.selection);
            }
            this._typing = false;
            this.reveal();
        }

        selectAll() {
            this.select(0, this.layout.length);
        }

        _move(how, extend) {
            const r = this.layout.moveCaret(this._focus, how, this._upstream);
            this.select(extend ? this._anchor : r.pos, r.pos, r.upstream);
        }

        /* }}} */
        /* {{{ Editing */

        _changed() {
            this._emitted = this.layout.text();
            this._uiValues.value.value = this._emitted;
            this.measure();
            this.emit("input", { value: this._emitted });
        }

        /* Replaces the selection */
        insert(text, typing = false) {
            const s = this.selection;
            const pos = this.layout.replace(s.start, s.end, text, typing && this._typing && !this.hasSelection);
            this._anchor = this._focus = pos;
            this._upstream = false;
            this._changed();
            this.reveal();
            this._typing = typing;
            this.emit("select", this.selection);
        }

        _delete(how) {
            if (!this.hasSelection) {
                const to = this.layout.moveCaret(this._focus, how, this._upstream).pos;
                if (to == this._focus) {
                    return;
                }
                this._anchor = to;
            }
            this.insert("");
        }

        /* Styles of TextLayout given to the selection : { weight, italic, color, size, align... } */
        format(style) {
            const s = this.selection;
            this.layout.format(s.start, s.end, style);
            this._changed();
            this.requestPaint();
        }

        /* Bold, italic, underline or strike : removed if the start of the selection has it */
        toggleFormat(name) {
            const at = this.layout.styleAt(this.selection.start);
            switch (name) {
                case "bold":      return this.format({ weight: at.weight >= 600 ? 400 : 700 });
                case "italic":    return this.format({ italic: !at.italic });
                case "underline": return this.format({ underline: !at.underline });
                case "strike":    return this.format({ strike: !at.strike });
            }
        }

        undo() {
            const pos = this.layout.undo();
            if (pos >= 0) {
                this._anchor = this._focus = pos;
                this._changed();
                this.reveal();
            }
        }

        redo() {
            const pos = this.layout.redo();
            if (pos >= 0) {
                this._anchor = this._focus = pos;
                this._changed();
                this.reveal();
            }
        }

        copy() {
            if (this.hasSelection) {
                setClipboard(this.selectedText.replace(/\u2028/g, "\n"));
            }
        }

        cut() {
            if (this.hasSelection) {
                this.copy();
                this.editable && this.insert("");
            }
        }

        paste() {
            const text = getClipboard().replace(/\r\n?/g, "\n");
            if (text && this.editable) {
                this.insert(text);
            }
        }

        onText(text) {
            if (this.editable && text) {
                this.insert(text, true);
            }
        }

        /* }}} */
        /* {{{ Keyboard */

        onKeyDown(e) {
            const shift = !!e.shiftKey;
            const ctrl = !!(e.ctrlKey || e.metaKey);
            const L = this.layout;
            const s = this.selection;

            switch (e.keyCode) {
                case 37: /* left */
                    if (this.hasSelection && !shift && !ctrl) return this.select(s.start);
                    return this._move(ctrl ? "wordLeft" : "left", shift);
                case 39: /* right */
                    if (this.hasSelection && !shift && !ctrl) return this.select(s.end);
                    return this._move(ctrl ? "wordRight" : "right", shift);
                case 38: /* up */
                    return this._move(ctrl ? "paragraphStart" : "up", shift);
                case 40: /* down */
                    return this._move(ctrl ? "paragraphEnd" : "down", shift);
                case 36: /* home */
                    return this._move(ctrl ? "docStart" : "lineStart", shift);
                case 35: /* end */
                    return this._move(ctrl ? "docEnd" : "lineEnd", shift);
                case 33: /* page up */
                case 34: { /* page down */
                    const r = L.caretRect(this._focus, this._upstream);
                    const { h } = this._size();
                    if (!r) return;
                    const page = Math.max(r.height, h - r.height * 2) * (e.keyCode == 33 ? -1 : 1);
                    if (this._pageX === undefined) this._pageX = r.x;
                    const hit = L.hitTest(this._pageX, r.y + r.height / 2 + page);
                    const x = this._pageX;
                    this.select(shift ? this._anchor : hit.pos, hit.pos, hit.upstream);
                    this._pageX = x;
                    return;
                }
                case 65: /* A */
                    if (ctrl) return this.selectAll();
                    break;
                case 67: /* C */
                    if (ctrl) return this.copy();
                    break;
                case 88: /* X */
                    if (ctrl) return this.cut();
                    break;
                case 86: /* V */
                    if (ctrl) return this.paste();
                    break;
                case 90: /* Z */
                    if (ctrl && this.editable) return shift ? this.redo() : this.undo();
                    break;
                case 89: /* Y */
                    if (ctrl && this.editable) return this.redo();
                    break;
                case 66: /* B */
                    if (ctrl && this.editable) return this.toggleFormat("bold");
                    break;
                case 73: /* I */
                    if (ctrl && this.editable) return this.toggleFormat("italic");
                    break;
                case 85: /* U */
                    if (ctrl && this.editable) return this.toggleFormat("underline");
                    break;
                case 8: /* backspace */
                    if (this.editable) return this._delete(ctrl ? "wordLeft" : "left");
                    break;
                case 46: /* delete */
                    if (this.editable) return this._delete(ctrl ? "wordRight" : "right");
                    break;
                case 13: /* enter */
                    if (this.editable) return this.insert(shift ? "\u2028" : "\n");
                    break;
                case 9: /* tab */
                    if (this.editable) return this.insert("\t");
                    break;
                case 27: /* escape */
                    if (this.hasSelection) return this.select(this._focus);
                    return super.onKeyDown(e);
            }
        }

        /* }}} */
        /* {{{ Mouse */

        /* A point of the window in the coordinates of the text */
        _textPoint(e) {
            const r = UI.windowRect(this);
            const x = e.x - (r.left || 0), y = e.y - (r.top || 0);
            return { x, y, tx: x - this.inset, ty: y - this.inset + this._sy };
        }

        _floatAt(target) {
            return this._floats.find(f => f.draggable && UI.isInside(f.el, target));
        }

        _onHover(e) {
            if (this._drag || !(this.selectable || this.editable)) {
                return;
            }
            if (e.target !== this) {
                return;
            }
            const p = this._textPoint(e);
            const hit = this.layout.hitTest(p.tx, p.ty);
            const cursor = hit.link && !this.editable ? "pointer" : "text";
            if (this.style.cursor !== cursor) {
                this.style.cursor = cursor;
            }
        }

        onPointerDown(e) {
            const p = this._textPoint(e);
            const float = this._floatAt(e.target);

            this._pageX = undefined;

            if (float) {
                this._drag = { type: "float", float, x: float.x, y: float.y };
                float.el.bringToFront && float.el.bringToFront();
                this.emit("floatstart", { float });
                return;
            }

            if (e.target !== this || !(this.selectable || this.editable)) {
                this._drag = null;
                return;
            }

            const L = this.layout;
            const hit = L.hitTest(p.tx, p.ty);
            const t = Date.now(), last = this._lastDown;
            const again = t - last.t < CLICK_MS && Math.abs(p.x - last.x) < CLICK_PX && Math.abs(p.y - last.y) < CLICK_PX;

            this._clicks = again ? this._clicks % 3 + 1 : 1;
            this._lastDown = { t, x: p.x, y: p.y };
            this._drag = { type: "text", x: p.x, y: p.y, unit: null, moved: false, hit };

            L.resetGoal();

            if (this._clicks == 2) {
                this._drag.unit = L.wordAt(hit.pos);
                this._drag.by = "word";
                this.select(this._drag.unit[0], this._drag.unit[1]);
            } else if (this._clicks == 3) {
                this._drag.unit = L.paragraphAt(hit.pos);
                this._drag.by = "paragraph";
                this.select(this._drag.unit[0], this._drag.unit[1]);
            } else {
                this.select(e.shiftKey ? this._anchor : hit.pos, hit.pos, hit.upstream);
            }
        }

        /* The selection follows the pointer, by character, word or paragraph */
        _dragTo(x, y) {
            const d = this._drag;
            const L = this.layout;
            const hit = L.hitTest(x - this.inset, y - this.inset + this._sy);

            if (!d.unit) {
                this.select(this._anchor, hit.pos, hit.upstream);
                return;
            }

            const unit = d.by == "word" ? L.wordAt(hit.pos) : L.paragraphAt(hit.pos);
            if (hit.pos < d.unit[0]) {
                this.select(d.unit[1], unit[0]);
            } else {
                this.select(d.unit[0], Math.max(unit[1], d.unit[1]));
            }
        }

        onPointerMove(dx, dy, e) {
            const d = this._drag;
            if (!d) {
                return;
            }

            if (d.type == "float") {
                const { w } = this._size();
                const f = d.float;
                const x = Math.max(-f.width / 2, Math.min(w - f.width / 2, d.x + dx));
                const y = Math.max(-f.height / 2, d.y + dy);
                this.moveFloat(f, x, y);
                this.emit("floatmove", { float: f, x, y });
                return;
            }

            const x = d.x + dx, y = d.y + dy;
            const { h } = this._size();

            d.moved = d.moved || Math.abs(dx) > 2 || Math.abs(dy) > 2;
            d.px = x;
            d.py = y;
            this._dragTo(x, y);

            /* Past the top or the bottom : the text scrolls, faster with the distance */
            const out = y < 0 ? y : (y > h ? y - h : 0);
            if (out && !this._scrollTimer && this.maxScroll > 0) {
                this._scrollTimer = setInterval(() => {
                    const d = this._drag;
                    if (!d || d.type != "text") {
                        return this._stopScroll();
                    }
                    const { h } = this._size();
                    const out = d.py < 0 ? d.py : (d.py > h ? d.py - h : 0);
                    if (!out) {
                        return this._stopScroll();
                    }
                    const before = this._sy;
                    this._sy = Math.max(0, Math.min(this.maxScroll, before + Math.max(-40, Math.min(40, out / 3))));
                    if (this._sy !== before) {
                        for (const f of this._floats) {
                            this._placeFloat(f);
                        }
                    }
                    this._dragTo(d.px, Math.max(0, Math.min(h, d.py)));
                }, 16);
            }
        }

        _stopScroll() {
            clearInterval(this._scrollTimer);
            this._scrollTimer = null;
        }

        onPointerUp(dx, dy, e) {
            const d = this._drag;
            this._drag = null;
            this._stopScroll();

            if (!d) {
                return;
            }
            if (d.type == "float") {
                this.emit("floatend", { float: d.float });
                return;
            }
            /* A click on a link (with Ctrl when the text is edited) */
            if (!d.moved && this._clicks == 1 && d.hit.link && (!this.editable || e.ctrlKey)) {
                this.emit("link", { href: d.hit.link });
            }
        }

        /* }}} */
        /* {{{ Painting */

        onFocus() {
            this._blinkStart = Date.now();
            this.requestPaint();
        }

        onBlur() {
            clearTimeout(this._blinkTimer);
            this._blinkTimer = null;
            this._typing = false;
            this.requestPaint();
        }

        _caretVisible() {
            if (!this.focused || !this.editable) {
                return false;
            }
            const t = Date.now() - this._blinkStart;
            if (!this._blinkTimer) {
                this._blinkTimer = setTimeout(() => {
                    this._blinkTimer = null;
                    if (this.focused) this.requestPaint();
                }, BLINK - (t % BLINK) + 5);
            }
            return Math.floor(t / BLINK) % 2 == 0;
        }

        paint(ctx, w, h) {
            const t0 = Date.now();
            const theme = UI.theme, s = this.style;
            const L = this.layout;

            if (s.backgroundColor) {
                ctx.fillStyle = s.backgroundColor;
                ctx.fillRect(0, 0, w, h, s.radius || 0);
            }

            this._w = w;
            this._h = h;
            this._sync(w, h);

            if (this._sy > this.maxScroll) {
                this._sy = this.maxScroll;
            }

            const x = this.inset, y = this.inset - this._sy;
            const sel = this.selection;
            const color = this.selectionColor || UI.alpha(theme.primary, this.focused ? 0.35 : 0.2);

            this.underlay && this.underlay(ctx, x, y, w, h);

            this.stats.blobs = L.draw(ctx, x, y, sel.start, sel.end, color);

            if (!this.hasSelection && this._caretVisible()) {
                const r = L.caretRect(this._focus, this._upstream);
                if (r) {
                    ctx.fillStyle = this.caretColor || s.color || theme.foreground;
                    ctx.fillRect(Math.round(x + r.x) - 0.5, y + r.y, 1.5, r.height);
                }
            }

            /* The scroll bar, while there is something to scroll */
            const total = this.contentHeight;
            if (this.columns <= 1 && total > h + 1) {
                const thumb = Math.max(24, h * h / total);
                const top = this._sy / (total - h) * (h - thumb);
                ctx.fillStyle = UI.alpha(s.color || theme.foreground, 0.22);
                ctx.fillRect(w - 6, top + 2, 4, thumb - 4, 2);
            }

            this.overlay && this.overlay(ctx, x, y, w, h);

            this.stats.paint = Date.now() - t0;
            this.stats.layout = L.layoutTime;
            this.stats.lines = L.lineCount;
        }

        /* }}} */
    }

    UI.define("rich-text", RichText);
})();
