/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-input placeholder="Email" value="" type="text" icon="ion-email" clearable="true">

    type        : text, password (bullets, and an eye that reveals the text)
    icon        : a shape on the left (ionicons "ion-...", fontawesome "fa-...")
    clearable   : a cross on the right that empties it
    invalid     : the border and the ring in the destructive color
    readonly, maxLength, size (sm, md, lg)
    Events      : input { value } (each change), submit { value } (Enter),
                  commit { value } (Enter, or the focus lost after a change)

    Keyboard: arrows, Home/End, Ctrl+arrows (by word), Shift+any of them
    (selection), Ctrl+A, Backspace/Delete (Ctrl: a word). Mouse: click,
    drag, double click (a word), triple click (all). No clipboard yet (nidium
    has no clipboard API).

    UI.TextField is the editing shared with <ui-textarea> and <ui-combobox>:
    a subclass gives its geometry (caretPos(), hitTest(), lineRange()...).
*/
(function() {
    const SIZES = {
        sm: { height: 32, padding: 10, fontSize: 13, iconSize: 14 },
        md: { height: 38, padding: 12, fontSize: 14, iconSize: 16 },
        lg: { height: 46, padding: 14, fontSize: 16, iconSize: 18 }
    };
    UI.inputSizes = SIZES;

    const BLINK = 530;

    const isWord = (c) => !!c && /[\p{L}\p{N}_]/u.test(c);

    /* Widths of the prefixes of a text : widths[i] = width of text.slice(0, i) */
    const s_Widths = new Map();
    function prefixWidths(text, font) {
        const key = font.fontSize + "|" + font.fontFamily + "|" + text;
        let w = s_Widths.get(key);
        if (w) {
            return w;
        }
        w = new Float32Array(text.length + 1);
        for (let i = 1; i <= text.length; i++) {
            w[i] = UI.measureText(text.slice(0, i), font);
        }
        if (s_Widths.size > 500) {
            s_Widths.clear();
        }
        s_Widths.set(key, w);
        return w;
    }
    UI.prefixWidths = prefixWidths;

    /* The index of |widths| closest to |x| */
    function nearest(widths, x) {
        let lo = 0, hi = widths.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (widths[mid] < x) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if (lo > 0 && x - widths[lo - 1] < widths[lo] - x) {
            lo--;
        }
        return lo;
    }
    UI.nearestIndex = nearest;

    /* {{{ TextField : the editing (caret, selection, keyboard, mouse) */

    class TextField extends UI.Component {
        static get props() {
            return {
                value:       { type: String, default: "" },
                placeholder: { type: String },
                readonly:    { type: Boolean },
                invalid:     { type: Boolean },
                maxLength:   { type: Number, default: 0 },
                size:        { type: String, default: "md", layout: true }
            };
        }

        get focusable() { return true; }
        get acceptsText() { return !this.readonly && !this.disabled; }
        cursorStyle() { return "text"; }

        /* The keyboard of a screen : the one of its type, and nothing corrected in an address or a password */
        textInputOptions() {
            const type = ["email", "url", "tel", "number", "decimal", "search", "password"].includes(this.type)
                         ? this.type : "text";
            const verbatim = type == "email" || type == "url" || type == "password";

            return {
                type, multiline: this.multiline,
                enterKey: type == "search" ? "search" : "enter",
                autocapitalize: verbatim ? "none" : "sentences",
                autocorrect: !verbatim
            };
        }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this._caret = this.value.length;
            this._anchor = this._caret;
            this._blinkStart = 0;
            this._preferredX = null;
            this._clicks = 0;
            this._lastDown = 0;
            this._committed = this.value;
        }

        get sizes() { return SIZES[this.size] || SIZES.md; }
        get font() { return { fontSize: this.sizes.fontSize, fontFamily: UI.theme.fontFamily }; }
        get multiline() { return false; }

        /* What is drawn for the value (bullets for a password) */
        displayText() { return this.value; }

        /* {{{ Selection */

        get selectionStart() { return Math.min(this._caret, this._anchor); }
        get selectionEnd() { return Math.max(this._caret, this._anchor); }
        get hasSelection() { return this._caret != this._anchor; }

        select(start = 0, end = this.value.length) {
            const n = this.value.length;
            this._anchor = Math.max(0, Math.min(n, start));
            this._caret = Math.max(0, Math.min(n, end));
            this._moved();
        }

        selectAll() { this.select(0, this.value.length); }

        get selectedText() { return this.value.slice(this.selectionStart, this.selectionEnd); }

        /* Moves the caret to |index|, extending the selection or not */
        moveTo(index, extend = false, keepX = false) {
            index = Math.max(0, Math.min(this.value.length, index));
            this._caret = index;
            if (!extend) {
                this._anchor = index;
            }
            if (!keepX) {
                this._preferredX = null;
            }
            this._moved();
        }

        _moved() {
            this._blinkStart = Date.now();
            this.scrollToCaret();
            this.requestPaint();
        }

        wordLeft(i) {
            const v = this.value;
            while (i > 0 && !isWord(v[i - 1])) i--;
            while (i > 0 && isWord(v[i - 1])) i--;
            return i;
        }

        wordRight(i) {
            const v = this.value;
            while (i < v.length && isWord(v[i])) i++;
            while (i < v.length && !isWord(v[i]) && v[i] != "\n") i++;
            return i;
        }

        wordAt(i) {
            const v = this.value;
            if (!isWord(v[i]) && isWord(v[i - 1])) {
                i--;
            }
            let s = i, e = i;
            if (isWord(v[i])) {
                while (s > 0 && isWord(v[s - 1])) s--;
                while (e < v.length && isWord(v[e])) e++;
            } else {
                while (s > 0 && v[s - 1] == v[i] && v[i] != "\n") s--;
                while (e < v.length && v[e] == v[i] && v[i] != "\n") e++;
            }
            return [s, Math.max(e, s)];
        }

        /* }}} */
        /* {{{ Editing */

        /* Replaces the selection with |text| */
        insert(text) {
            if (this.readonly || this.disabled) {
                return;
            }
            text = String(text);
            if (!this.multiline) {
                text = text.replace(/\r?\n/g, " ");
            }
            const s = this.selectionStart, e = this.selectionEnd;
            if (this.maxLength > 0) {
                const room = this.maxLength - (this.value.length - (e - s));
                text = Array.from(text).slice(0, Math.max(0, room)).join("");
            }
            if (!text && s == e) {
                return;
            }
            this._edit(this.value.slice(0, s) + text + this.value.slice(e), s + text.length);
        }

        deleteBackward(word = false) {
            if (this.hasSelection) {
                return this.insert("");
            }
            const i = this._caret;
            if (i == 0) return;
            let from = word ? this.wordLeft(i) : i - 1;
            /* A surrogate pair goes as one character */
            if (!word && from > 0 && /[\uDC00-\uDFFF]/.test(this.value[from])) from--;
            this._anchor = from;
            this.insert("");
        }

        deleteForward(word = false) {
            if (this.hasSelection) {
                return this.insert("");
            }
            const i = this._caret;
            if (i >= this.value.length) return;
            let to = word ? this.wordRight(i) : i + 1;
            if (!word && /[\uD800-\uDBFF]/.test(this.value[i])) to++;
            this._anchor = to;
            this.insert("");
        }

        _edit(value, caret) {
            this._editing = true;
            this.value = value;
            this._editing = false;
            this._caret = this._anchor = caret;
            this._preferredX = null;
            this._moved();
            this.emit("input", { value });
        }

        propChanged(name, value, old, initial) {
            if (name == "value" && !this._editing && this._caret !== undefined) {
                /* Set from outside : the caret goes to the end */
                this._caret = this._anchor = String(value || "").length;
                this._composing = null;
                this._committed = value;
            }
            if (name == "value") {
                this.textChanged && this.textChanged();
            }
        }

        commit() {
            if (this.value !== this._committed) {
                this._committed = this.value;
                this.emit("commit", { value: this.value });
            }
        }

        /* }}} */
        /* {{{ Keyboard */

        onText(text) {
            /* The system can end a composition with its text alone */
            this._composing && this.onCompose("");
            this.insert(text);
        }

        /*
            |text| is being composed, its caret at |start| : it's in the value, underlined, and each
            step replaces the one before. An empty one ends it, what is typed then comes by onText().
        */
        onCompose(text, start) {
            if (this.readonly || this.disabled || (!text && !this._composing)) {
                return;
            }
            if (this._composing) {
                this._anchor = this._composing.start;
                this._caret = this._composing.end;
            }

            const from = this.selectionStart;

            this._composing = null;
            this.insert(text);
            if (text) {
                this._composing = { start: from, end: this._caret };
                this.moveTo(from + Math.min(start >= 0 ? start : text.length, this._caret - from));
                const b = UI.bounds(this);
                window.setTextInputArea(b.left, b.top, b.width, b.height);
            }
            this.requestPaint();
        }

        /* The clipboard of the system. A password isn't given to it */
        copy() {
            if (this.hasSelection && this.displayText() === this.value) {
                document.setPasteBuffer(this.selectedText);
                return true;
            }
            return false;
        }

        cut() {
            !this.readonly && this.copy() && this.insert("");
        }

        paste() {
            const text = document.getPasteBuffer();

            text && this.insert(text);
        }

        onKeyDown(e) {
            if (this.disabled) {
                return;
            }
            const shift = !!e.shiftKey, ctrl = !!(e.ctrlKey || e.metaKey);
            const i = this._caret;

            switch (e.keyCode) {
                case 37: /* left */
                    if (this.hasSelection && !shift) {
                        return this.moveTo(this.selectionStart);
                    }
                    return this.moveTo(ctrl ? this.wordLeft(i) : i - 1, shift);
                case 39: /* right */
                    if (this.hasSelection && !shift) {
                        return this.moveTo(this.selectionEnd);
                    }
                    return this.moveTo(ctrl ? this.wordRight(i) : i + 1, shift);
                case 36: /* home */
                    return this.moveTo(ctrl ? 0 : this.lineRange(i)[0], shift);
                case 35: /* end */
                    return this.moveTo(ctrl ? this.value.length : this.lineRange(i)[1], shift);
                case 38: /* up */
                    return this.verticalMove(-1, shift);
                case 40: /* down */
                    return this.verticalMove(1, shift);
                case 33: /* page up */
                    return this.verticalMove(-this.pageLines(), shift);
                case 34: /* page down */
                    return this.verticalMove(this.pageLines(), shift);
                case 8:
                    return this.deleteBackward(ctrl);
                case 46:
                    return this.deleteForward(ctrl);
                case 65: /* A */
                    if (ctrl) {
                        this.selectAll();
                    }
                    return;
                case 67: /* C */
                    ctrl && this.copy();
                    return;
                case 88: /* X */
                    ctrl && this.cut();
                    return;
                case 86: /* V */
                    ctrl && this.paste();
                    return;
                case 13:
                    return this.onEnter(e);
                case 27:
                    if (this.hasSelection) {
                        return this.moveTo(this._caret);
                    }
                    UI.blur();
                    return;
            }
        }

        onEnter(e) {
            this.commit();
            this.emit("submit", { value: this.value });
        }

        /* [start, end] of the line of |i| (the whole text for one line) */
        lineRange(i) { return [0, this.value.length]; }
        verticalMove(lines, extend) {
            this.moveTo(lines < 0 ? 0 : this.value.length, extend);
        }
        pageLines() { return 1; }

        /* }}} */
        /* {{{ Mouse */

        onPointerDown(e) {
            if (this.onAdornmentDown && this.onAdornmentDown(e.layerX, e.layerY)) {
                this._adornment = true;
                return;
            }
            this._adornment = false;
            const now = Date.now();
            const index = this.hitTest(e.layerX, e.layerY);
            this._clicks = now - this._lastDown < 400 && Math.abs(index - this._lastIndex) <= 1
                ? this._clicks % 3 + 1 : 1;
            this._lastDown = now;
            this._lastIndex = index;
            this._downX = e.layerX;
            this._downY = e.layerY;

            if (this._clicks == 2) {
                const [s, en] = this.wordAt(index);
                this._wordAnchor = [s, en];
                this.select(s, en);
            } else if (this._clicks == 3) {
                const [s, en] = this.multiline ? this.paragraphAt(index) : [0, this.value.length];
                this._wordAnchor = [s, en];
                this.select(s, en);
            } else {
                this._wordAnchor = null;
                this.moveTo(index, !!e.shiftKey);
            }
        }

        onPointerMove(dx, dy, e) {
            if (this._adornment) {
                return;
            }
            const index = this.hitTest(this._downX + dx, this._downY + dy);
            if (this._wordAnchor) {
                /* Double click and drag : by words */
                const [ws, we] = this._wordAnchor;
                const [s, en] = this._clicks == 2 ? this.wordAt(index) : [index, index];
                if (index < ws) {
                    this._anchor = we;
                    this._caret = s;
                } else {
                    this._anchor = ws;
                    this._caret = Math.max(en, we);
                }
                this._moved();
            } else {
                this.moveTo(index, true);
            }
        }

        paragraphAt(i) {
            const v = this.value;
            let s = i, e = i;
            while (s > 0 && v[s - 1] != "\n") s--;
            while (e < v.length && v[e] != "\n") e++;
            return [s, e];
        }

        /* }}} */
        /* {{{ Focus */

        onFocus() {
            this._blinkStart = Date.now();
            this.requestPaint();
        }

        onBlur() {
            this._composing = null;
            this.commit();
            clearTimeout(this._blinkTimer);
            this._blinkTimer = null;
            this.requestPaint();
        }

        /* Visible : the caret (blinks while focused, solid right after a move) */
        caretVisible() {
            if (!this.focused || this.disabled || this.hasSelection) {
                return false;
            }
            const t = Date.now() - this._blinkStart;
            const on = Math.floor(t / BLINK) % 2 == 0;
            /* The next blink : a timer, only while focused */
            if (!this._blinkTimer) {
                this._blinkTimer = setTimeout(() => {
                    this._blinkTimer = null;
                    if (this.focused) {
                        this.requestPaint();
                    }
                }, BLINK - (t % BLINK) + 5);
            }
            return on;
        }

        /* The box : border, focus ring (also with the mouse : one types in it) */
        paintBox(ctx, w, h) {
            const t = UI.theme;
            const r = t.radius;
            const focus = this.tween("focus", this.focused ? 1 : 0, 140);
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const ring = this.invalid ? t.destructive : t.ring;

            ctx.fillStyle = this.readonly || this.disabled ? t.muted : UI.alpha(t.background, 0.6);
            ctx.fillRect(0, 0, w, h, r);

            if (focus > 0) {
                ctx.globalAlpha = focus * 0.35;
                ctx.lineWidth = 3;
                ctx.strokeStyle = ring;
                ctx.strokeRect(-1.5, -1.5, w + 3, h + 3, r + 1.5);
                ctx.globalAlpha = 1;
            }

            ctx.lineWidth = 1;
            const base = this.invalid ? t.destructive : (hover > 0.5 ? UI.alpha(t.foreground, 0.28) : t.input);
            ctx.strokeStyle = focus > 0.5 ? ring : base;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, r);
        }

        paintSelection(ctx, x, y, w, h) {
            ctx.fillStyle = UI.alpha(UI.theme.ring, this.focused ? 0.38 : 0.18);
            ctx.fillRect(x, y, Math.max(w, 1), h);
        }

        /* Under the text being composed */
        paintComposing(ctx, x, y, w) {
            ctx.fillStyle = UI.theme.foreground;
            ctx.fillRect(x, y - 2, Math.max(w, 1), 1);
        }

        paintCaret(ctx, x, y, h) {
            /* The caret glides to where it goes */
            const cx = this.tween("caretX", x, 70);
            const cy = this.tween("caretY", y, 70);
            if (this.caretVisible()) {
                ctx.fillStyle = this.invalid ? UI.theme.destructive : UI.theme.ring;
                ctx.fillRect(Math.round(cx), cy, 1.5, h);
            }
        }

        clipTo(ctx, x, y, w, h) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
        }

        /* }}} */
    }

    UI.TextField = TextField;
    require("ElementsStyles").ElementStyle.Inherit(TextField);

    /* }}} */
    /* {{{ Input */

    class Input extends TextField {
        static get props() {
            return {
                type:      { type: String, default: "text" },
                icon:      { type: String },
                clearable: { type: Boolean }
            };
        }

        constructor(attributes) {
            super(attributes);
            this._scrollX = 0;
            this._revealed = false;
            this.style.flexShrink = 0;
        }

        measure() {
            this.style.height = this.sizes.height;
            if (this.style.width === undefined || this.style.width === null || this.style.width === "") {
                this.style.width = 240;
            }
        }

        get isPassword() { return this.type == "password"; }

        displayText() {
            return this.isPassword && !this._revealed ? "•".repeat(this.value.length) : this.value;
        }

        /* {{{ Geometry */

        get padLeft() {
            const s = this.sizes;
            return this.icon ? s.padding + s.iconSize + 8 : s.padding;
        }

        /* The buttons on the right : clear, reveal */
        adornments() {
            const list = [];
            if (this.clearable && this.value && !this.disabled && !this.readonly) {
                list.push("clear");
            }
            if (this.isPassword) {
                list.push("reveal");
            }
            if (this.extraAdornments) {
                list.push(...this.extraAdornments());
            }
            return list;
        }

        get padRight() {
            const n = this.adornments().length;
            return this.sizes.padding + n * (this.sizes.iconSize + 10);
        }

        textWidth() {
            const d = this.getDimensions();
            return Math.max(10, (d.width || 240) - this.padLeft - this.padRight);
        }

        widths() {
            return prefixWidths(this.displayText(), this.font);
        }

        hitTest(x, y) {
            return nearest(this.widths(), x - this.padLeft + this._scrollX);
        }

        scrollToCaret() {
            const widths = this.widths();
            const cx = widths[Math.min(this._caret, widths.length - 1)];
            const tw = this.textWidth();
            const total = widths[widths.length - 1];
            const margin = Math.min(24, tw / 4);
            if (cx - this._scrollX > tw - 2) {
                this._scrollX = Math.min(cx - tw + margin, total - tw + 2);
            } else if (cx - this._scrollX < 0) {
                this._scrollX = Math.max(0, cx - margin);
            }
            this._scrollX = Math.max(0, Math.min(this._scrollX, Math.max(0, total - tw + 2)));
        }

        textChanged() {
            this._caret = Math.min(this._caret, this.value.length);
            this._anchor = Math.min(this._anchor, this.value.length);
            if (!isNaN(this.getDimensions().width)) {
                this.scrollToCaret();
            }
        }

        /* }}} */
        /* {{{ Adornments (the buttons on the right) */

        adornmentAt(x) {
            const d = this.getDimensions();
            const list = this.adornments();
            const step = this.sizes.iconSize + 10;
            let right = d.width - this.sizes.padding + 5;
            for (let i = list.length - 1; i >= 0; i--) {
                if (x >= right - step && x <= right) {
                    return list[i];
                }
                right -= step;
            }
            return null;
        }

        onAdornmentDown(x, y) {
            const which = this.adornmentAt(x);
            if (!which) {
                return false;
            }
            this.onAdornment(which);
            return true;
        }

        onAdornment(which) {
            if (which == "clear") {
                this.selectAll();
                this.insert("");
            } else if (which == "reveal") {
                this._revealed = !this._revealed;
                this.scrollToCaret();
                this.requestPaint();
            }
        }

        adornmentIcon(which) {
            switch (which) {
                case "clear": return "ion-close-circled";
                case "reveal": return this._revealed ? "ion-eye-disabled" : "ion-eye";
            }
            return null;
        }

        /* }}} */

        paint(ctx, w, h) {
            const t = UI.theme;
            const s = this.sizes;
            ctx.globalAlpha = 1;

            if (this.disabled) {
                ctx.globalAlpha = 0.5;
            }
            this.paintBox(ctx, w, h);

            const cy = h / 2;
            if (this.icon) {
                UI.drawIcon(ctx, this.icon, s.padding + s.iconSize / 2, cy,
                            s.iconSize, this.focused ? t.foreground : t.mutedForeground);
            }

            /* The buttons on the right */
            const list = this.adornments();
            let ax = w - s.padding - s.iconSize / 2;
            for (let i = list.length - 1; i >= 0; i--) {
                UI.drawIcon(ctx, this.adornmentIcon(list[i]), ax, cy, list[i] == "toggle" ? 12 : s.iconSize, t.mutedForeground);
                ax -= s.iconSize + 10;
            }

            /* The text, clipped and scrolled */
            const left = this.padLeft;
            const tw = w - left - this.padRight;
            this.clipTo(ctx, left - 2, 0, tw + 4, h);

            const text = this.displayText();
            const font = this.font;
            UI.setFont(ctx, font);
            ctx.textBaseline = "middle";
            const x0 = left - this._scrollX;
            const lineH = Math.round(font.fontSize * 1.45);
            const top = Math.round(cy - lineH / 2);

            if (!text && this.placeholder) {
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.placeholder, left, cy + 0.5);
            }

            const widths = this.widths();
            if (this.hasSelection) {
                const a = widths[this.selectionStart], b = widths[this.selectionEnd];
                this.paintSelection(ctx, x0 + a, top, b - a, lineH);
            }
            if (this._composing) {
                const a = widths[this._composing.start], b = widths[this._composing.end];
                this.paintComposing(ctx, x0 + a, top + lineH, b - a);
            }

            if (text) {
                ctx.fillStyle = t.foreground;
                ctx.fillText(text, x0, cy + 0.5);
            }

            this.paintCaret(ctx, x0 + widths[Math.min(this._caret, widths.length - 1)], top, lineH);
            ctx.restore();

            /* Fades at the edges when the text is scrolled */
            ctx.globalAlpha = 1;
        }
    }

    UI.define("input", Input);
})();
