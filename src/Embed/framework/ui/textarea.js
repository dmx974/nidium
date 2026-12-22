/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-textarea rows="4" placeholder="..." value="..."></ui-textarea>

    rows    : the height, in lines
    Events  : input { value }, commit { value } (focus lost after a change),
              submit { value } (Ctrl+Enter)

    The editing of <ui-input> (UI.TextField) on several lines : words wrapped,
    up/down keep the horizontal position, Home/End go to the ends of the
    visual line, Page up/down, the wheel scrolls (smoothly) and the view
    follows the caret.
*/
(function() {
    const PAD_X = 12, PAD_Y = 8;

    class Textarea extends UI.TextField {
        static get props() {
            return {
                rows: { type: Number, default: 4, layout: true }
            };
        }

        get multiline() { return true; }

        constructor(attributes) {
            super(attributes);
            this._scrollY = 0;
            this._layout = null;
            this.style.flexShrink = 0;

            /* The wheel : nidium sends it as "scroll" events to the scrollableY elements */
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this._wheelBy(e.relY || 0);
            });
        }

        _wheelBy(dy) {
            const max = this.maxScroll();
            if (max <= 0 || !dy) {
                return;
            }
            this._scrollY = Math.max(0, Math.min(max, this._scrollY + dy));
            this._scrollShown = Date.now();
            this.requestPaint();
        }

        get lineHeight() { return Math.round(this.font.fontSize * 1.45); }

        measure() {
            this.style.height = Math.max(1, this.rows) * this.lineHeight + PAD_Y * 2;
            if (this.style.width === undefined || this.style.width === null || this.style.width === "") {
                this.style.width = 260;
            }
        }

        /* {{{ Layout : the visual lines, { start, end, text, soft } */

        innerWidth() {
            const w = this.getDimensions().width;
            return Math.max(20, (isNaN(w) ? 260 : w) - PAD_X * 2 - 6);
        }

        lines() {
            const value = this.value, width = this.innerWidth(), font = this.font;
            const key = value + "|" + width + "|" + font.fontSize + font.fontFamily;
            if (this._layout && this._layout.key == key) {
                return this._layout.lines;
            }
            const lines = [];
            let start = 0;
            for (const para of value.split("\n")) {
                const end = start + para.length;
                let ls = start;
                while (true) {
                    const rest = value.slice(ls, end);
                    const widths = UI.prefixWidths(rest, font);
                    if (widths[widths.length - 1] <= width) {
                        lines.push({ start: ls, end, text: rest, soft: false });
                        break;
                    }
                    /* The last break after a space that fits, else the characters that fit */
                    let fit = 1;
                    while (fit < rest.length && widths[fit + 1] <= width) fit++;
                    let brk = -1;
                    for (let i = fit; i > 0; i--) {
                        if (/\s/.test(rest[i - 1]) && !/\s/.test(rest[i] || "")) {
                            brk = i;
                            break;
                        }
                    }
                    if (brk <= 0) {
                        brk = fit;
                    }
                    /* The spaces at the end stay on the line */
                    while (brk < rest.length && /\s/.test(rest[brk])) brk++;
                    lines.push({ start: ls, end: ls + brk, text: rest.slice(0, brk), soft: true });
                    ls += brk;
                    if (ls >= end) {
                        break;
                    }
                }
                start = end + 1;
            }
            this._layout = { key, lines };
            return lines;
        }

        lineOf(index) {
            const lines = this.lines();
            let lo = 0, hi = lines.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (lines[mid].start <= index) {
                    lo = mid;
                } else {
                    hi = mid - 1;
                }
            }
            return lo;
        }

        /* The last index of a line where the caret can be */
        lineEnd(line) {
            return line.soft ? line.end - 1 : line.end;
        }

        caretPos(index) {
            const lines = this.lines();
            const l = this.lineOf(index);
            const line = lines[l];
            const widths = UI.prefixWidths(line.text, this.font);
            return { line: l, x: widths[Math.min(index - line.start, widths.length - 1)], y: l * this.lineHeight };
        }

        indexAt(l, x) {
            const lines = this.lines();
            l = Math.max(0, Math.min(lines.length - 1, l));
            const line = lines[l];
            const widths = UI.prefixWidths(line.text, this.font);
            return Math.min(line.start + UI.nearestIndex(widths, x), this.lineEnd(line));
        }

        hitTest(x, y) {
            const l = Math.floor((y - PAD_Y + this._scrollY) / this.lineHeight);
            if (l < 0) return 0;
            if (l >= this.lines().length) return this.value.length;
            return this.indexAt(l, x - PAD_X);
        }

        lineRange(i) {
            const line = this.lines()[this.lineOf(i)];
            return [line.start, this.lineEnd(line)];
        }

        verticalMove(n, extend) {
            const pos = this.caretPos(this._caret);
            if (this._preferredX === null) {
                this._preferredX = pos.x;
            }
            const target = pos.line + n;
            const count = this.lines().length;
            let index;
            if (target < 0) {
                index = 0;
            } else if (target >= count) {
                index = this.value.length;
            } else {
                index = this.indexAt(target, this._preferredX);
            }
            this.moveTo(index, extend, true);
        }

        pageLines() { return Math.max(1, this.rows - 1); }

        /* }}} */
        /* {{{ Scrolling */

        maxScroll() {
            return Math.max(0, this.lines().length * this.lineHeight - this.rows * this.lineHeight);
        }

        scrollToCaret() {
            if (isNaN(this.getDimensions().width)) {
                return;
            }
            const pos = this.caretPos(this._caret);
            const view = this.rows * this.lineHeight;
            if (pos.y < this._scrollY) {
                this._scrollY = pos.y;
            } else if (pos.y + this.lineHeight > this._scrollY + view) {
                this._scrollY = pos.y + this.lineHeight - view;
            }
            this._scrollY = Math.max(0, Math.min(this.maxScroll(), this._scrollY));
        }

        textChanged() {
            this._caret = Math.min(this._caret, this.value.length);
            this._anchor = Math.min(this._anchor, this.value.length);
            this.scrollToCaret();
        }

        /* }}} */

        onEnter(e) {
            if (e.ctrlKey) {
                this.commit();
                this.emit("submit", { value: this.value });
            } else {
                this.insert("\n");
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const lh = this.lineHeight;
            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            this.paintBox(ctx, w, h);

            const scroll = this.tween("scroll", this._scrollY, 140);
            this.clipTo(ctx, 1, 1, w - 2, h - 2);

            const font = this.font;
            UI.setFont(ctx, font);
            ctx.textBaseline = "middle";

            if (!this.value && this.placeholder) {
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.placeholder, PAD_X, PAD_Y + lh / 2 + 0.5);
            }

            const lines = this.lines();
            const first = Math.max(0, Math.floor(scroll / lh));
            const last = Math.min(lines.length - 1, Math.ceil((scroll + h) / lh));
            const ss = this.selectionStart, se = this.selectionEnd;

            for (let l = first; l <= last; l++) {
                const line = lines[l];
                const y = PAD_Y + l * lh - scroll;
                if (this.hasSelection && se >= line.start && ss <= line.end) {
                    const widths = UI.prefixWidths(line.text, font);
                    const a = widths[Math.max(0, ss - line.start)];
                    let b = widths[Math.min(line.text.length, se - line.start)];
                    /* The end of a selected line break */
                    if (se > line.end && !line.soft) {
                        b += 6;
                    }
                    this.paintSelection(ctx, PAD_X + a, y, b - a, lh);
                }
                const composing = this._composing;
                if (composing && composing.end >= line.start && composing.start <= line.end) {
                    const widths = UI.prefixWidths(line.text, font);
                    const a = widths[Math.max(0, composing.start - line.start)];
                    const b = widths[Math.min(line.text.length, composing.end - line.start)];
                    this.paintComposing(ctx, PAD_X + a, y + lh, b - a);
                }
                if (line.text) {
                    ctx.fillStyle = t.foreground;
                    ctx.fillText(line.text, PAD_X, y + lh / 2 + 0.5);
                }
            }

            const pos = this.caretPos(this._caret);
            this.paintCaret(ctx, PAD_X + pos.x, PAD_Y + pos.y - scroll, lh);
            ctx.restore();

            /* The scroll bar : shown while it overflows, brighter for a moment after a scroll */
            const max = this.maxScroll();
            if (max > 0) {
                const recent = this._scrollShown && Date.now() - this._scrollShown < 900;
                const a = this.tween("bar", recent || this.hovered ? 1 : 0.4, 200);
                if (recent && !this._barTimer) {
                    this._barTimer = setTimeout(() => {
                        this._barTimer = null;
                        this.requestPaint();
                    }, 950 - (Date.now() - this._scrollShown));
                }
                const track = h - 8;
                const thumb = Math.max(24, track * (h - PAD_Y * 2) / (h - PAD_Y * 2 + max));
                const y = 4 + (track - thumb) * (scroll / max);
                ctx.globalAlpha = a * (this.disabled ? 0.5 : 1);
                ctx.fillStyle = UI.alpha(t.foreground, 0.35);
                ctx.fillRect(w - 7, y, 4, thumb, 2);
                ctx.globalAlpha = 1;
            }
        }
    }

    UI.define("textarea", Textarea);
})();
