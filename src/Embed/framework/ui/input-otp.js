/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-input-otp length="6" separator="3" pattern="digits"></ui-input-otp>

    length    : the number of boxes (default 6)
    separator : a dash after this many boxes (0 : none)
    pattern   : digits (default), alphanumeric or any
    mask      : dots instead of the characters
    value     : what is typed

    Typing fills the boxes from the caret and goes to the next one, a paste
    (Ctrl+V, or several characters at once) fills the boxes that follow,
    Backspace empties the box or goes back to the previous one, Delete empties
    it, the arrows, Home and End move. A click puts the caret in a box (the
    first empty one at most).
    Events : input { value }, complete { value } once every box is filled
*/
(function() {
    const BOX_W = 44, BOX_H = 52, GAP = 8, SEP = 24, BLINK = 530;
    const FILTERS = {
        digits: /[0-9]/,
        alphanumeric: /[0-9A-Za-z]/,
        any: /[^\s]/
    };

    class InputOTP extends UI.Component {
        static get props() {
            return {
                length:    { type: Number, default: 6, layout: true },
                separator: { type: Number, default: 0, layout: true },
                pattern:   { type: String, default: "digits" },
                mask:      { type: Boolean },
                value:     { type: String, default: "" }
            };
        }

        get focusable() { return !this.disabled; }
        get acceptsText() { return !this.disabled; }
        cursorStyle() { return "text"; }

        /* The keyboard of a screen : digits for a code of digits, and nothing corrected */
        textInputOptions() {
            return {
                type: this.pattern == "digits" ? "number" : "text",
                enterKey: "done", autocapitalize: "none", autocorrect: false
            };
        }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.index = 0;
            this._blinkStart = 0;
        }

        measure() {
            const n = Math.max(1, this.length);
            this.style.width = n * BOX_W + (n - 1) * GAP + (this.hasSeparator() ? SEP : 0);
            this.style.height = BOX_H;
        }

        hasSeparator() {
            return this.separator > 0 && this.separator < this.length;
        }

        propChanged(name) {
            if (name == "value") {
                const v = this.clean(this.value).slice(0, this.length);
                if (v !== this.value) {
                    this.value = v;
                    return;
                }
                this.index = Math.min(this.index, v.length, this.length - 1);
            }
            this.requestPaint();
        }

        /* The characters the pattern accepts */
        clean(text) {
            const re = FILTERS[this.pattern] || FILTERS.digits;
            return Array.from(String(text || "")).filter((c) => re.test(c)).join("");
        }

        /* The boxes : [{ x, w }] */
        boxes() {
            const out = [];
            let x = 0;
            for (let i = 0; i < this.length; i++) {
                if (this.hasSeparator() && i == this.separator) x += SEP;
                out.push({ x, w: BOX_W });
                x += BOX_W + GAP;
            }
            return out;
        }

        /* Puts |text| from the box |at| (a character per box) */
        fill(text, at = this.index) {
            const chars = Array.from(this.clean(text));
            if (!chars.length) return;
            const v = Array.from(this.value.padEnd(this.length, " ")).slice(0, this.length);
            at = Math.min(at, this.value.length);
            for (const c of chars) {
                if (at >= this.length) break;
                v[at++] = c;
            }
            this.setValue(v.join("").replace(/\s+$/, ""), Math.min(at, this.length - 1));
        }

        setValue(value, index) {
            const old = this.value;
            this.value = value;
            this.index = Math.max(0, Math.min(index, this.length - 1, this.value.length));
            this._blinkStart = Date.now();
            this.requestPaint();
            if (old !== this.value) {
                this.emit("input", { value: this.value });
                if (this.value.length == this.length) {
                    this.emit("complete", { value: this.value });
                }
            }
        }

        reset() {
            this.setValue("", 0);
        }

        onText(text) {
            this.fill(text);
        }

        onKeyDown(e) {
            if (this.disabled) return;
            const k = e.keyCode, ctrl = !!(e.ctrlKey || e.metaKey);
            const v = this.value;
            const i = this.index;
            switch (k) {
                case 8: /* Backspace : this box, or the previous one when it's empty */
                    if (i < v.length) return this.setValue(v.slice(0, i) + v.slice(i + 1), i);
                    if (i > 0) return this.setValue(v.slice(0, i - 1) + v.slice(i), i - 1);
                    return;
                case 46: /* Delete */
                    if (i < v.length) this.setValue(v.slice(0, i) + v.slice(i + 1), i);
                    return;
                case 37: return this.moveTo(i - 1);
                case 39: return this.moveTo(i + 1);
                case 36: return this.moveTo(0);
                case 35: return this.moveTo(v.length);
                case 86: /* Ctrl+V */
                    if (ctrl && document.getPasteBuffer) {
                        const text = document.getPasteBuffer();
                        if (text) this.fill(text, 0 + Math.min(i, v.length));
                    }
                    return;
            }
            super.onKeyDown(e);
        }

        moveTo(i) {
            this.index = Math.max(0, Math.min(i, this.length - 1, this.value.length));
            this._blinkStart = Date.now();
            this.requestPaint();
        }

        onPointerDown(e) {
            const b = this.boxes();
            let i = b.findIndex((r) => e.layerX < r.x + r.w + GAP / 2);
            if (i < 0) i = b.length - 1;
            this.moveTo(i);
        }

        onFocus() {
            this._blinkStart = Date.now();
            this.requestPaint();
        }

        onBlur() {
            this.requestPaint();
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const focused = this.focused && !this.disabled;
            const caretOn = focused && Math.floor((Date.now() - this._blinkStart) / BLINK) % 2 == 0;
            if (focused) {
                clearTimeout(this._blinkTimer);
                this._blinkTimer = setTimeout(() => this.requestPaint(),
                    BLINK - (Date.now() - this._blinkStart) % BLINK + 5);
            }
            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            ctx.textBaseline = "middle";
            this.boxes().forEach((r, i) => {
                const active = focused && i == this.index;
                const ch = this.value[i];
                ctx.fillStyle = t.background;
                ctx.fillRect(r.x, 0, r.w, h, t.radius);
                ctx.lineWidth = active ? 2 : 1;
                ctx.strokeStyle = active ? t.ring : t.input;
                const o = active ? 1 : 0.5;
                ctx.strokeRect(r.x + o, o, r.w - o * 2, h - o * 2, t.radius);
                if (ch) {
                    if (this.mask) {
                        ctx.fillStyle = t.foreground;
                        ctx.beginPath();
                        ctx.arc(r.x + r.w / 2, h / 2, 5, 0, Math.PI * 2);
                        ctx.fill();
                    } else {
                        UI.setFont(ctx, { fontSize: 22, fontFamily: t.fontFamilyStrong });
                        ctx.fillStyle = t.foreground;
                        const cw = ctx.measureText(ch).width;
                        ctx.fillText(ch, r.x + (r.w - cw) / 2, h / 2 + 1);
                    }
                } else if (active && caretOn) {
                    ctx.fillStyle = t.foreground;
                    ctx.fillRect(r.x + r.w / 2 - 1, h / 2 - 11, 2, 22);
                }
            });
            if (this.hasSeparator()) {
                const b = this.boxes()[this.separator];
                ctx.fillStyle = t.mutedForeground;
                ctx.fillRect(b.x - (SEP + GAP) / 2 - 5, h / 2 - 1, 10, 2, 1);
            }
            ctx.globalAlpha = 1;
        }
    }

    UI.define("input-otp", InputOTP);
})();
