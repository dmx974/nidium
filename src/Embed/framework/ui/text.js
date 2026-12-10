/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-text variant="body">Some text that wraps to its width</ui-text>
    variant : h1, h2, h3, body, muted, small, code
    The text wraps to the width its parent gives, and the element sets its own height.
*/
(function() {
    const VARIANTS = {
        h1:    { fontSize: 30, lineHeight: 38, strong: true },
        h2:    { fontSize: 24, lineHeight: 32, strong: true },
        h3:    { fontSize: 18, lineHeight: 26, strong: true },
        body:  { fontSize: 14, lineHeight: 22 },
        muted: { fontSize: 14, lineHeight: 22, muted: true },
        small: { fontSize: 12, lineHeight: 18, muted: true },
        code:  { fontSize: 13, lineHeight: 22, mono: true, pad: 6 }
    };
    class Text extends UI.Component {
        static get props() {
            return {
                content: { type: String, layout: true },
                variant: { type: String, default: "body", layout: true },
                align:   { type: String, default: "left" }
            };
        }
        static get textProp() { return "content"; }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.measure();
        }
        spec() { return VARIANTS[this.variant] || VARIANTS.body; }
        font() {
            const s = this.spec(), t = UI.theme;
            return { fontSize: s.fontSize, fontFamily: s.mono ? t.fontFamilyMono : s.strong ? t.fontFamilyStrong : t.fontFamily };
        }
        measure() {
            /* One line until the width is known (paint() sets the real height) */
            const s = this.spec();
            this.style.height = s.lineHeight;
            this._lines = null;
            /* paint() has to ask for its height again, also when it's the same as before */
            this._need = null;
            /* In a row nothing gives the width : the text takes its own (one line) */
            const parent = this.getParent && this.getParent();
            const row = parent && parent.style && String(parent.style.flexDirection).indexOf("row") == 0;
            if (row && (this.style.width == null || this._autoWidth)) {
                this._autoWidth = true;
                this.style.width = Math.ceil(UI.measureText(this.content || "", this.font()) + (s.pad || 0) * 2) + 1;
            } else if (this._autoWidth) {
                this._autoWidth = false;
                this.style.width = undefined;
            }
        }
        paint(ctx, w, h) {
            const t = UI.theme, s = this.spec(), font = this.font();
            const pad = s.pad || 0;
            if (!this._lines || this._lineWidth !== w) {
                this._lines = UI.wrapText(this.content, Math.max(10, w - pad * 2), font);
                this._lineWidth = w;
            }
            const need = this._lines.length * s.lineHeight + (pad ? 8 : 0);
            if (Math.abs(need - h) > 0.5 && this._need !== need) {
                this._need = need;
                setTimeout(() => { this.style.height = need; }, 0);
            }
            if (s.mono) {
                ctx.fillStyle = t.muted;
                ctx.fillRect(0, 0, w, h, 6);
            }
            UI.setFont(ctx, font);
            ctx.fillStyle = s.muted ? t.mutedForeground : t.foreground;
            ctx.textBaseline = "middle";
            let y = (pad ? 4 : 0) + s.lineHeight / 2 + 0.5;
            for (const line of this._lines) {
                let x = pad;
                if (this.align == "center") x = (w - UI.measureText(line, font)) / 2;
                else if (this.align == "right") x = w - pad - UI.measureText(line, font);
                ctx.fillText(line, x, y);
                y += s.lineHeight;
            }
        }
    }
    UI.define("text", Text);
})();
