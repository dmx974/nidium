/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-date-picker value="2026-12-10" placeholder="Pick a date" min="..." max="..."></ui-date-picker>

    A trigger like <ui-select> that opens a <ui-calendar> below it. The
    picker keeps the focus and gives the keys to the calendar : arrows, Page
    up/down, Enter chooses, Escape closes. Backspace/Delete clear it.
    value  : "YYYY-MM-DD"
    Events : select { value, date }, open, close
*/
(function() {
    const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    class DatePicker extends UI.Component {
        static get props() {
            return {
                value:       { type: String },
                placeholder: { type: String, default: "Pick a date" },
                min:         { type: String },
                max:         { type: String },
                weekStart:   { type: Number, default: 1 },
                size:        { type: String, default: "md", layout: true }
            };
        }

        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
        }

        measure() {
            const s = UI.inputSizes[this.size] || UI.inputSizes.md;
            this.style.height = s.height;
            if (this.style.width === undefined || this.style.width === null || this.style.width === "") {
                this.style.width = 200;
            }
        }

        get label() {
            const d = UI.parseDate(this.value);
            return d ? `${SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : "";
        }

        /* {{{ The calendar */

        get isOpen() { return !!(this._cal && this._cal.getParent()); }

        open() {
            if (this.disabled || this.isOpen) return;
            if (!this._cal) {
                const cal = this._cal = UI.create("calendar", { embedded: true });
                cal.coating = 24;
                cal.style.position = "absolute";
                cal.on("select", (e) => {
                    this.value = e.value;
                    this.emit("select", { value: e.value, date: e.date });
                    this.close();
                    UI.focus(this);
                });
                /* A click in it (an arrow) took the focus : give it back */
                cal.on("press", () => this.isOpen && UI.focus(this));
            }
            const cal = this._cal;
            cal.min = this.min;
            cal.max = this.max;
            cal.weekStart = this.weekStart;
            cal.value = this.value;
            cal.measure();
            if (!this.value) {
                cal._active = new Date();
                cal._month = new Date(cal._active.getFullYear(), cal._active.getMonth(), 1);
            }

            /* Below, or above when there is no room */
            const b = UI.bounds(this);
            const win = document.canvas.getDimensions();
            const h = cal.style.height, w = cal.style.width;
            const below = b.top + b.height + 6;
            const top = below + h > win.height - 8 && b.top - h - 6 > 8 ? b.top - h - 6 : below;
            cal.style.left = Math.round(Math.min(b.left, win.width - w - 8));
            cal.style.top = Math.round(top);
            cal._up = top < b.top;
            cal._uiTweens.open = { value: 0, from: 0, target: 0, start: Date.now() };

            const host = UI.Overlays && UI.Overlays.host ? UI.Overlays.host() : UI.layer();
            host.add(cal);
            UI.focus(this);
            this.emit("open", {});
            this.requestPaint();
        }

        close() {
            if (!this.isOpen) return;
            this._cal.removeFromParent();
            this.emit("close", {});
            this.requestPaint();
        }

        /* }}} */

        onPress() {
            this.isOpen ? this.close() : this.open();
        }

        onBlur() {
            if (this._cal && this._cal.pressed) {
                return;
            }
            this.close();
        }

        onKeyDown(e) {
            if (this.disabled) return;
            if (!this.isOpen) {
                switch (e.keyCode) {
                    case 13: case 32: case 40: return this.open();
                    case 8: case 46:
                        if (this.value) {
                            this.value = "";
                            this.emit("select", { value: "", date: null });
                        }
                        return;
                    case 27: return UI.blur();
                }
                return;
            }
            if (e.keyCode == 27) {
                return this.close();
            }
            this._cal.onKeyDown(e);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const s = UI.inputSizes[this.size] || UI.inputSizes.md;
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const open = this.tween("open", this.isOpen ? 1 : 0, 180);
            const focus = this.tween("focus", this.focused && UI.keyboardFocus() ? 1 : 0, 140);
            const r = t.radius;
            const alpha = this.disabled ? 0.5 : 1;

            ctx.globalAlpha = alpha;
            ctx.fillStyle = UI.alpha(t.background, 0.6);
            ctx.fillRect(0, 0, w, h, r);
            if (hover > 0) {
                ctx.globalAlpha = alpha * hover;
                ctx.fillStyle = t.accent;
                ctx.fillRect(0, 0, w, h, r);
            }
            const ring = Math.max(open, focus);
            if (ring > 0) {
                ctx.globalAlpha = alpha * ring * 0.35;
                ctx.lineWidth = 3;
                ctx.strokeStyle = t.ring;
                ctx.strokeRect(-1.5, -1.5, w + 3, h + 3, r + 1.5);
            }
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 1;
            ctx.strokeStyle = ring > 0.5 ? t.ring : t.input;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, r);

            UI.drawIcon(ctx, "ion-calendar", s.padding + s.iconSize / 2, h / 2, s.iconSize, t.mutedForeground);
            const label = this.label;
            UI.setFont(ctx, { fontSize: s.fontSize });
            ctx.textBaseline = "middle";
            ctx.fillStyle = label ? t.foreground : t.mutedForeground;
            ctx.fillText(label || this.placeholder, s.padding + s.iconSize + 8, h / 2 + 0.5);
            ctx.globalAlpha = 1;
        }
    }

    UI.define("date-picker", DatePicker);
})();
